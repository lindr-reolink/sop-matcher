import { END, START, StateGraph } from '@langchain/langgraph';
import { Inject, Injectable } from '@nestjs/common';

import { appendAssistantTurn, formatScenarioQuestion } from '../../domain/conversation/conversation.models';
import { buildCustomerFacingRecommendationResponse } from '../../domain/conversation/services/conversation-policy';
import { SopConfig } from '../../domain/knowledge/knowledge.models';
import { DECISION_RULES, decideNextAction } from '../../domain/matching/services/decision-policy';
import { KnowledgeRepository } from '../ports/knowledge.repository.port';
import {
  IntentInferencePort,
  ScenarioAnswerClassifierPort,
  ScenarioCatalogItem,
  ScenarioFactExtractionPort,
  ScenarioFactMatch,
} from '../ports/llm.ports';
import { ObservabilityPort } from '../ports/observability.port';
import { TOKENS } from '../ports/tokens';
import { SopWorkflowState } from './sop-workflow.state';
import {
  TOOL_AGENT_TOOL_DECLARATIONS,
  ToolAgentToolName,
  ToolAgentWorkflowAnnotation,
  ToolAgentWorkflowState,
} from './sop-tool-agent.workflow.declaration';

@Injectable()
export class SopToolAgentWorkflowEngine {
  private readonly app: any;

  constructor(
    @Inject(TOKENS.KnowledgeRepository) private readonly knowledgeRepository: KnowledgeRepository,
    @Inject(TOKENS.IntentInferencePort) private readonly intentInferencePort: IntentInferencePort,
    @Inject(TOKENS.ScenarioFactExtractionPort)
    private readonly scenarioFactExtractionPort: ScenarioFactExtractionPort,
    @Inject(TOKENS.ScenarioAnswerClassifierPort)
    private readonly scenarioAnswerClassifierPort: ScenarioAnswerClassifierPort,
    @Inject(TOKENS.ObservabilityPort) private readonly observabilityPort: ObservabilityPort,
  ) {
    this.app = this.buildGraph();
  }

  async invoke(state: SopWorkflowState): Promise<SopWorkflowState> {
    const result = (await this.app.invoke({
      ...state,
      plannedTools: [],
      toolExecutionLog: [],
    })) as ToolAgentWorkflowState;

    const { plannedTools, toolExecutionLog, ...nextState } = result;
    void plannedTools;
    void toolExecutionLog;
    return nextState;
  }

  private buildGraph() {
    return new StateGraph(ToolAgentWorkflowAnnotation)
      .addNode('appendUserMessage', this.appendUserMessageNode.bind(this))
      .addNode('resolvePendingScenario', this.resolvePendingScenarioNode.bind(this))
      .addNode('emitRetryPrompt', this.emitRetryPromptNode.bind(this))
      .addNode('executeToolPipeline', this.executeToolPipelineNode.bind(this))
      .addNode('decideNextStep', this.decideNextStepNode.bind(this))
      .addNode('askClarification', this.askClarificationNode.bind(this))
      .addNode('finalizeRecommendation', this.finalizeRecommendationNode.bind(this))
      .addNode('fallbackResponse', this.fallbackResponseNode.bind(this))
      .addEdge(START, 'appendUserMessage')
      .addEdge('appendUserMessage', 'resolvePendingScenario')
      .addConditionalEdges('resolvePendingScenario', this.routeAfterPendingScenario.bind(this))
      .addEdge('emitRetryPrompt', END)
      .addEdge('executeToolPipeline', 'decideNextStep')
      .addConditionalEdges('decideNextStep', this.routeAfterDecision.bind(this))
      .addEdge('askClarification', END)
      .addEdge('finalizeRecommendation', END)
      .addEdge('fallbackResponse', END)
      .compile();
  }

  private async appendUserMessageNode(state: ToolAgentWorkflowState) {
    const span = this.observabilityPort.startSpan(state.trace, 'agent.append_user_message', {
      userMessage: state.userMessage,
    });

    const conversation = [
      ...state.conversation,
      {
        role: 'user' as const,
        content: state.userMessage,
        at: new Date().toISOString(),
      },
    ];

    this.observabilityPort.endSpan(span, { conversationLength: conversation.length });

    return {
      conversation,
      responseText: '',
      done: false,
      finalRecommendation: null,
      retryPendingQuestion: false,
      skipIntentInference: false,
      nextAction: 'fallback' as const,
      plannedTools: [],
      toolExecutionLog: [],
    };
  }

  private async resolvePendingScenarioNode(state: ToolAgentWorkflowState) {
    const span = this.observabilityPort.startSpan(state.trace, 'agent.resolve_pending_scenario', {
      pendingQuestion: state.pendingQuestion,
    });

    if (!state.pendingQuestion) {
      this.observabilityPort.endSpan(span, { skipped: true });
      return { retryPendingQuestion: false };
    }

    const { scenarioName, options } = state.pendingQuestion;
    let selectedOption = pickOptionFromUserMessage(state.userMessage, options);
    let confidence = selectedOption ? 0.9 : 0;

    if (!selectedOption) {
      const llmResult = await this.scenarioAnswerClassifierPort.classifyScenarioAnswer({
        trace: state.trace,
        sessionId: state.sessionId,
        traceId: state.traceId,
        scenarioName,
        options,
        userAnswer: state.userMessage,
      });
      selectedOption = llmResult.selectedOption;
      confidence = llmResult.confidence;
    }

    if (selectedOption && confidence >= 0.5) {
      const answeredScenarios = {
        ...state.answeredScenarios,
        [scenarioName]: selectedOption,
      };
      const skipIntentInference = isLikelySlotOnlyReply(state.userMessage, options);

      this.observabilityPort.endSpan(span, {
        resolved: true,
        scenarioName,
        selectedOption,
        confidence,
        skipIntentInference,
      });

      return {
        answeredScenarios,
        pendingQuestion: null,
        retryPendingQuestion: false,
        skipIntentInference,
      };
    }

    const retryText = buildPendingScenarioRetryText(scenarioName, options);
    this.observabilityPort.endSpan(span, { resolved: false, confidence });

    return {
      retryPendingQuestion: true,
      responseText: retryText,
      done: false,
      nextAction: 'clarify' as const,
    };
  }

  private async emitRetryPromptNode(state: ToolAgentWorkflowState) {
    return {
      conversation: appendAssistantTurn(state, state.responseText),
      done: false,
    };
  }

  private async executeToolPipelineNode(state: ToolAgentWorkflowState) {
    const span = this.observabilityPort.startSpan(state.trace, 'agent.execute_tool_pipeline', {
      availableTools: TOOL_AGENT_TOOL_DECLARATIONS,
      skipIntentInference: state.skipIntentInference,
      inferredIntent: state.inferredIntent,
    });

    const plannedTools: ToolAgentToolName[] =
      state.skipIntentInference && state.inferredIntent
        ? ['retrieve_goals', 'extract_scenario_facts', 'rank_sops']
        : ['infer_intent', 'retrieve_goals', 'extract_scenario_facts', 'rank_sops'];
    const toolExecutionLog: ToolAgentToolName[] = [];
    let inferredIntent = state.inferredIntent;
    let intentConfidence = state.intentConfidence;
    let intentEvidence = state.intentEvidence;
    let goalHint = state.goalHint;
    let goalHintConfidence = state.goalHintConfidence;
    let skipIntentInference = state.skipIntentInference;
    let answeredScenarios = state.answeredScenarios;
    let goalCandidates = state.goalCandidates;
    let sopCandidates = state.sopCandidates;

    if (plannedTools.includes('infer_intent')) {
      const inferSpan = this.observabilityPort.startSpan(state.trace, 'agent.tool_infer_intent');
      const recentConversation = buildRecentConversation(state.conversation, 6);
      const recentUserFacts = buildRecentUserFacts(state.conversation, 4, '\n');
      const confirmedScenarioFacts = buildScenarioFacts(answeredScenarios, ': ', '；');
      const goalOptionQuery = [state.userMessage, recentUserFacts, confirmedScenarioFacts].filter(Boolean).join(' ');
      const { goalOptions, lexicalTopScore } = buildIntentGoalOptions(this.knowledgeRepository, goalOptionQuery);

      const intent = await this.intentInferencePort.inferCoreIntent({
        trace: state.trace,
        sessionId: state.sessionId,
        traceId: state.traceId,
        userMessage: state.userMessage,
        recentConversation,
        answeredScenarios,
        goalOptions,
      });

      this.observabilityPort.endSpan(inferSpan, {
        ...intent,
        intentGoalOptionsSize: goalOptions.length,
        intentGoalTopScore: round(lexicalTopScore),
      });
      inferredIntent = intent.coreIntent;
      intentConfidence = intent.intentConfidence;
      intentEvidence = intent.evidence;
      goalHint = intent.goalHint;
      goalHintConfidence = intent.goalHintConfidence;
      skipIntentInference = false;
      toolExecutionLog.push('infer_intent');
    }

    const retrieveSpan = this.observabilityPort.startSpan(state.trace, 'agent.tool_retrieve_goals');
    const recentUserFacts = buildRecentUserFacts(state.conversation, 4, ' ');
    const confirmedScenarioFacts = buildScenarioFacts(answeredScenarios, ' ', ' ');
    const query = [state.userMessage, recentUserFacts, confirmedScenarioFacts, inferredIntent, goalHint]
      .filter(Boolean)
      .join(' ')
      .trim();
    const lexicalGoalCandidates = this.knowledgeRepository.rankGoals(query, DECISION_RULES.lexicalGoalTopK);
    goalCandidates = this.knowledgeRepository.boostGoalCandidates(
      lexicalGoalCandidates,
      goalHint,
      goalHintConfidence,
      DECISION_RULES.goalCandidateTopK,
    );
    this.observabilityPort.endSpan(retrieveSpan, { query, topGoal: goalCandidates[0] });
    toolExecutionLog.push('retrieve_goals');

    const extractSpan = this.observabilityPort.startSpan(state.trace, 'agent.tool_extract_scenario_facts');
    const topGoal = goalCandidates[0]?.goal ?? '';
    const topGoalSops = topGoal ? this.knowledgeRepository.getSopsByGoal(topGoal) : [];
    const scenarioCatalog = buildScenarioCatalogFromSops(topGoalSops);
    const recentConversation = buildRecentConversation(state.conversation, 6);
    const extractedScenarioFacts = await this.scenarioFactExtractionPort.extractScenarioFacts({
      trace: state.trace,
      sessionId: state.sessionId,
      traceId: state.traceId,
      userMessage: state.userMessage,
      recentConversation,
      answeredScenarios,
      scenarioCatalog,
    });
    answeredScenarios = mergeScenarioFacts(answeredScenarios, extractedScenarioFacts);
    this.observabilityPort.endSpan(extractSpan, {
      topGoal,
      scenarioCatalogSize: scenarioCatalog.length,
      extractedScenarioFacts,
      answeredScenariosAfter: answeredScenarios,
    });
    toolExecutionLog.push('extract_scenario_facts');

    const rankSpan = this.observabilityPort.startSpan(state.trace, 'agent.tool_rank_sops');
    sopCandidates = this.knowledgeRepository
      .rankSops(goalCandidates, answeredScenarios)
      .slice(0, DECISION_RULES.sopCandidateTopK);
    this.observabilityPort.endSpan(rankSpan, { topSop: sopCandidates[0] });
    toolExecutionLog.push('rank_sops');

    this.observabilityPort.endSpan(span, {
      plannedTools,
      toolExecutionLog,
      topGoal: goalCandidates[0],
      topSop: sopCandidates[0],
    });

    return {
      plannedTools,
      toolExecutionLog,
      inferredIntent,
      intentConfidence,
      intentEvidence,
      goalHint,
      goalHintConfidence,
      skipIntentInference,
      goalCandidates,
      answeredScenarios,
      sopCandidates,
    };
  }

  private async decideNextStepNode(state: ToolAgentWorkflowState) {
    const span = this.observabilityPort.startSpan(state.trace, 'agent.decide_next_step', {
      toolExecutionLog: state.toolExecutionLog,
    });

    const clarification = this.knowledgeRepository.pickBestClarificationQuestion(state.sopCandidates, state.answeredScenarios);
    const decision = decideNextAction({
      sopCandidates: state.sopCandidates,
      answeredScenarios: state.answeredScenarios,
      inferredIntent: state.inferredIntent,
      userMessage: state.userMessage,
      clarification,
    });

    if (decision.nextAction === 'finalize' && decision.recommendation) {
      this.observabilityPort.endSpan(span, { path: 'finalize', recommendation: decision.recommendation });
      return {
        nextAction: 'finalize' as const,
        finalRecommendation: decision.recommendation,
        confidence: decision.confidence,
      };
    }

    if (decision.nextAction === 'clarify' && decision.clarification) {
      const responseText = formatScenarioQuestion(decision.clarification.name, decision.clarification.options);
      this.observabilityPort.endSpan(span, { path: 'clarify', scenario: decision.clarification.name });
      return {
        nextAction: 'clarify' as const,
        pendingQuestion: {
          scenarioName: decision.clarification.name,
          options: decision.clarification.options,
          askedAt: new Date().toISOString(),
        },
        responseText,
        confidence: decision.confidence,
      };
    }

    this.observabilityPort.endSpan(span, { path: 'fallback.low_confidence' });
    return { nextAction: 'fallback' as const, confidence: decision.confidence };
  }

  private async askClarificationNode(state: ToolAgentWorkflowState) {
    const responseText = state.responseText || '我需要补充一个关键条件来继续匹配 SOP。';
    return {
      responseText,
      conversation: appendAssistantTurn(state, responseText),
      done: false,
    };
  }

  private async finalizeRecommendationNode(state: ToolAgentWorkflowState) {
    const recommendation = state.finalRecommendation ?? state.sopCandidates[0];
    const responseText = recommendation
      ? buildCustomerFacingRecommendationResponse({
          sopTitle: recommendation.sopTitle,
          goal: recommendation.goal,
        })
      : '我还需要补充一点信息来确认最合适的排障步骤。';

    return {
      responseText,
      conversation: appendAssistantTurn(state, responseText),
      done: true,
    };
  }

  private async fallbackResponseNode(state: ToolAgentWorkflowState) {
    const topGoalHint = state.goalCandidates[0]?.goal;
    const confirmedFacts = buildScenarioFacts(state.answeredScenarios, ': ', '；');
    const hasSelectedValueMatch = state.sopCandidates.some((candidate) => candidate.matchedScenarioCount > 0);

    const lines = [
      '我是 Reolink 技术支持工程师。当前信息还不足以精确命中 SOP。',
      topGoalHint ? `当前判定的问题方向：${topGoalHint}` : '',
      confirmedFacts ? `已确认信息：${confirmedFacts}` : '',
      confirmedFacts && !hasSelectedValueMatch
        ? '当前已确认场景与候选 SOP 的预期场景值不一致，请补充更具体故障表现。'
        : '',
      '请再补充 1-2 条关键信息：',
      '1) 设备型号 + 当前供电方式（电池/DC/Solar）',
      '2) 按下 Reset / 开机键 后是否有语音播报或指示灯变化',
    ];

    const responseText = lines.filter(Boolean).join('\n');
    return {
      responseText,
      conversation: appendAssistantTurn(state, responseText),
      done: false,
    };
  }

  private routeAfterPendingScenario(state: { retryPendingQuestion: boolean }) {
    return state.retryPendingQuestion ? 'emitRetryPrompt' : 'executeToolPipeline';
  }

  private routeAfterDecision(state: { nextAction: 'clarify' | 'finalize' | 'fallback' }) {
    if (state.nextAction === 'finalize') {
      return 'finalizeRecommendation';
    }
    if (state.nextAction === 'clarify') {
      return 'askClarification';
    }
    return 'fallbackResponse';
  }
}

function buildScenarioCatalogFromSops(sops: SopConfig[]): ScenarioCatalogItem[] {
  const output: ScenarioCatalogItem[] = [];
  for (const sop of sops) {
    for (const scenario of sop.scenarios ?? []) {
      output.push({
        sopId: sop.sop_id,
        sopTitle: sop.sop_title,
        scenarioName: scenario.scenario_name,
        selectedValue: scenario.selected_value,
        availableOptions: Array.from(new Set([...(scenario.available_options ?? []), scenario.selected_value])),
      });
    }
  }
  return output;
}

function mergeScenarioFacts(
  answeredScenarios: Record<string, string>,
  extractedScenarioFacts: ScenarioFactMatch[],
): Record<string, string> {
  const merged = { ...answeredScenarios };
  for (const fact of extractedScenarioFacts) {
    if (fact.confidence < 0.6) {
      continue;
    }

    const existing = merged[fact.scenarioName];
    if (!existing) {
      merged[fact.scenarioName] = fact.selectedValue;
      continue;
    }

    if (normalizeScenarioValue(existing) === normalizeScenarioValue(fact.selectedValue)) {
      continue;
    }
  }

  return merged;
}

function buildRecentConversation(conversation: SopWorkflowState['conversation'], takeLast: number): string {
  return conversation
    .slice(-takeLast)
    .map((turn) => `${turn.role}: ${turn.content}`)
    .join('\n');
}

function normalizeScenarioValue(value: string): string {
  return value
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[，。！？,.!?、:：;；"'“”‘’()（）\[\]{}]/g, '');
}

function buildRecentUserFacts(conversation: SopWorkflowState['conversation'], takeLast: number, separator: string): string {
  return conversation
    .filter((turn) => turn.role === 'user')
    .slice(-takeLast)
    .map((turn) => turn.content)
    .join(separator);
}

function buildScenarioFacts(answeredScenarios: Record<string, string>, kvSeparator: string, pairSeparator: string): string {
  return Object.entries(answeredScenarios)
    .map(([key, value]) => `${key}${kvSeparator}${value}`)
    .join(pairSeparator);
}

function buildIntentGoalOptions(
  knowledgeRepository: KnowledgeRepository,
  goalOptionQuery: string,
): {
  goalOptions: string[];
  lexicalTopScore: number;
} {
  const lexicalGoalOptions = knowledgeRepository.rankGoals(goalOptionQuery, 256);
  const lexicalTopScore = lexicalGoalOptions[0]?.score ?? 0;

  return {
    goalOptions: Array.from(new Set(lexicalGoalOptions.map((item) => item.goal).filter(Boolean))),
    lexicalTopScore,
  };
}

function buildPendingScenarioRetryText(scenarioName: string, options: string[]): string {
  return [
    `我是 Reolink 技术支持工程师，我还不能准确判断你在“${scenarioName}”上的选择。`,
    ...options.map((option, idx) => `${idx + 1}. ${option}`),
    '请回复选项文字或数字序号，我会继续为你定位。',
  ].join('\n');
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function pickOptionFromUserMessage(userMessage: string, options: string[]): string | null {
  const trimmed = userMessage.trim();

  const index = Number(trimmed);
  if (!Number.isNaN(index) && index >= 1 && index <= options.length) {
    return options[index - 1];
  }

  const exact = options.find((option) => option === trimmed);
  if (exact) {
    return exact;
  }

  const fuzzy = options
    .map((option) => ({ option, score: overlapScore(trimmed, option) }))
    .sort((a, b) => b.score - a.score)[0];

  if (!fuzzy || fuzzy.score < 0.25) {
    return null;
  }

  return fuzzy.option;
}

function isLikelySlotOnlyReply(userMessage: string, options: string[]): boolean {
  const trimmed = userMessage.trim();
  if (!trimmed) {
    return false;
  }

  const numeric = Number(trimmed);
  if (!Number.isNaN(numeric) && numeric >= 1 && numeric <= options.length) {
    return true;
  }

  if (options.includes(trimmed)) {
    return true;
  }

  return trimmed.length <= 12;
}

function overlapScore(a: string, b: string): number {
  const x = normalizeText(a);
  const y = normalizeText(b);
  if (!x || !y) {
    return 0;
  }
  if (x === y) {
    return 1;
  }

  let hit = 0;
  for (const char of x) {
    if (y.includes(char)) {
      hit += 1;
    }
  }

  return hit / Math.max(Math.min(x.length, y.length), 1);
}

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[，。！？,.!?、:：;；"'“”‘’()（）\[\]{}]/g, '');
}
