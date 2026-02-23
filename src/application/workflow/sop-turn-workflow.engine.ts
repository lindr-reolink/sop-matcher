import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { Inject, Injectable } from '@nestjs/common';

import { appendAssistantTurn, formatScenarioQuestion } from '../../domain/conversation/conversation.models';
import {
  buildCustomerFacingRecommendationResponse,
  decideFallbackResponse,
} from '../../domain/conversation/services/conversation-policy';
import { SopConfig } from '../../domain/knowledge/knowledge.models';
import { DECISION_RULES, decideNextAction } from '../../domain/matching/services/decision-policy';
import { KnowledgeRepository } from '../ports/knowledge.repository.port';
import {
  ConversationPlannerPort,
  IntentInferencePort,
  ScenarioAnswerClassifierPort,
  ScenarioCatalogItem,
  ScenarioFactExtractionPort,
  ScenarioFactMatch,
} from '../ports/llm.ports';
import { ObservabilityPort } from '../ports/observability.port';
import { TOKENS } from '../ports/tokens';
import { SopWorkflowState } from './sop-workflow.state';

const WorkflowAnnotation = Annotation.Root({
  sessionId: Annotation<string>({ reducer: (_x, y) => y, default: () => '' }),
  trace: Annotation<unknown>({ reducer: (_x, y) => y, default: () => null }),
  traceId: Annotation<string>({ reducer: (_x, y) => y, default: () => '' }),
  userMessage: Annotation<string>({ reducer: (_x, y) => y, default: () => '' }),
  conversation: Annotation<SopWorkflowState['conversation']>({ reducer: (_x, y) => y, default: () => [] }),
  answeredScenarios: Annotation<Record<string, string>>({ reducer: (_x, y) => y, default: () => ({}) }),
  pendingQuestion: Annotation<SopWorkflowState['pendingQuestion']>({ reducer: (_x, y) => y, default: () => null }),
  skipIntentInference: Annotation<boolean>({ reducer: (_x, y) => y, default: () => false }),
  inferredIntent: Annotation<string>({ reducer: (_x, y) => y, default: () => '' }),
  intentConfidence: Annotation<number>({ reducer: (_x, y) => y, default: () => 0 }),
  intentEvidence: Annotation<string[]>({ reducer: (_x, y) => y, default: () => [] }),
  goalHint: Annotation<string>({ reducer: (_x, y) => y, default: () => '' }),
  goalHintConfidence: Annotation<number>({ reducer: (_x, y) => y, default: () => 0 }),
  goalCandidates: Annotation<SopWorkflowState['goalCandidates']>({ reducer: (_x, y) => y, default: () => [] }),
  sopCandidates: Annotation<SopWorkflowState['sopCandidates']>({ reducer: (_x, y) => y, default: () => [] }),
  nextAction: Annotation<SopWorkflowState['nextAction']>({ reducer: (_x, y) => y, default: () => 'fallback' }),
  retryPendingQuestion: Annotation<boolean>({ reducer: (_x, y) => y, default: () => false }),
  responseText: Annotation<string>({ reducer: (_x, y) => y, default: () => '' }),
  done: Annotation<boolean>({ reducer: (_x, y) => y, default: () => false }),
  finalRecommendation: Annotation<SopWorkflowState['finalRecommendation']>({ reducer: (_x, y) => y, default: () => null }),
  confidence: Annotation<number>({ reducer: (_x, y) => y, default: () => 0 }),
  sessionFacts: Annotation<SopWorkflowState['sessionFacts']>({
    reducer: (_x, y) => y,
    default: () => ({ deviceType: null, persistentScenarios: {} }),
  }),
  extractedFacts: Annotation<SopWorkflowState['extractedFacts']>({
    reducer: (_x, y) => y,
    default: () => ({ deviceType: null, deviceTypeConfidence: 0, symptoms: [], errorMessages: [], scenarioFacts: [] }),
  }),
  routingMetadata: Annotation<SopWorkflowState['routingMetadata']>({
    reducer: (_x, y) => y,
    default: () => ({ candidateSetSize: 0, deviceTypeDistribution: {} }),
  }),
});

@Injectable()
export class SopTurnWorkflowEngine {
  private readonly app: any;

  constructor(
    @Inject(TOKENS.KnowledgeRepository) private readonly knowledgeRepository: KnowledgeRepository,
    @Inject(TOKENS.IntentInferencePort) private readonly intentInferencePort: IntentInferencePort,
    @Inject(TOKENS.ScenarioFactExtractionPort)
    private readonly scenarioFactExtractionPort: ScenarioFactExtractionPort,
    @Inject(TOKENS.ScenarioAnswerClassifierPort)
    private readonly scenarioAnswerClassifierPort: ScenarioAnswerClassifierPort,
    @Inject(TOKENS.ConversationPlannerPort) private readonly conversationPlannerPort: ConversationPlannerPort,
    @Inject(TOKENS.ObservabilityPort) private readonly observabilityPort: ObservabilityPort,
  ) {
    this.app = this.buildGraph();
  }

  async invoke(state: SopWorkflowState): Promise<SopWorkflowState> {
    return (await this.app.invoke(state)) as SopWorkflowState;
  }

  private buildGraph() {
    return new StateGraph(WorkflowAnnotation)
      .addNode('appendUserMessage', this.appendUserMessageNode.bind(this))
      .addNode('resolvePendingScenario', this.resolvePendingScenarioNode.bind(this))
      .addNode('emitRetryPrompt', this.emitRetryPromptNode.bind(this))
      .addNode('executeClassicPipeline', this.executeClassicPipelineNode.bind(this))
      .addNode('emitAssistant', this.emitAssistantNode.bind(this))
      .addEdge(START, 'appendUserMessage')
      .addEdge('appendUserMessage', 'resolvePendingScenario')
      .addConditionalEdges('resolvePendingScenario', this.routeAfterPendingScenario.bind(this))
      .addEdge('emitRetryPrompt', END)
      .addEdge('executeClassicPipeline', 'emitAssistant')
      .addEdge('emitAssistant', END)
      .compile();
  }

  private async appendUserMessageNode(state: SopWorkflowState) {
    const span = this.observabilityPort.startSpan(state.trace, 'graph.append_user_message', {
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
    };
  }

  private async resolvePendingScenarioNode(state: SopWorkflowState) {
    const span = this.observabilityPort.startSpan(state.trace, 'graph.resolve_pending_scenario', {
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

  private async emitRetryPromptNode(state: SopWorkflowState) {
    return {
      conversation: appendAssistantTurn(state, state.responseText),
      done: false,
    };
  }

  private async executeClassicPipelineNode(state: SopWorkflowState) {
    const pipelineSpan = this.observabilityPort.startSpan(state.trace, 'graph.execute_classic_pipeline');
    const recentConversation = buildRecentConversation(state.conversation, 6);
    const recentUserFactsForIntent = buildRecentUserFacts(state.conversation, 4, '\n');
    const confirmedScenarioFactsForIntent = buildScenarioFacts(state.answeredScenarios, ': ', '；');

    let inferredIntent = state.inferredIntent;
    let intentConfidence = state.intentConfidence;
    let intentEvidence = state.intentEvidence;
    let goalHint = state.goalHint;
    let goalHintConfidence = state.goalHintConfidence;
    const skipIntentInference = false;

    const inferSpan = this.observabilityPort.startSpan(state.trace, 'graph.infer_intent');
    if (state.skipIntentInference && state.inferredIntent) {
      this.observabilityPort.endSpan(inferSpan, {
        skipped: true,
        reason: 'slot_only_reply',
        inferredIntent: state.inferredIntent,
      });
    } else {
      const goalOptionQuery = [state.userMessage, recentUserFactsForIntent, confirmedScenarioFactsForIntent]
        .filter(Boolean)
        .join(' ');
      const { goalOptions, lexicalTopScore } = buildIntentGoalOptions(this.knowledgeRepository, goalOptionQuery);

      const intent = await this.intentInferencePort.inferCoreIntent({
        trace: state.trace,
        sessionId: state.sessionId,
        traceId: state.traceId,
        userMessage: state.userMessage,
        recentConversation,
        answeredScenarios: state.answeredScenarios,
        goalOptions,
      });

      inferredIntent = intent.coreIntent;
      intentConfidence = intent.intentConfidence;
      intentEvidence = intent.evidence;
      goalHint = intent.goalHint;
      goalHintConfidence = intent.goalHintConfidence;
      this.observabilityPort.endSpan(inferSpan, {
        ...intent,
        intentGoalOptionsSize: goalOptions.length,
        intentGoalTopScore: round(lexicalTopScore),
      });
    }

    const retrieveSpan = this.observabilityPort.startSpan(state.trace, 'graph.retrieve_candidates');
    const recentUserFactsForRetrieve = buildRecentUserFacts(state.conversation, 4, ' ');
    const confirmedScenarioFactsForRetrieve = buildScenarioFacts(state.answeredScenarios, ' ', ' ');
    const retrievalQuery = [
      state.userMessage,
      recentUserFactsForRetrieve,
      confirmedScenarioFactsForRetrieve,
      inferredIntent,
      goalHint,
    ]
      .filter(Boolean)
      .join(' ')
      .trim();

    const lexicalGoalCandidates = this.knowledgeRepository.rankGoals(retrievalQuery, DECISION_RULES.lexicalGoalTopK);
    const goalCandidates = this.knowledgeRepository.boostGoalCandidates(
      lexicalGoalCandidates,
      goalHint,
      goalHintConfidence,
      DECISION_RULES.goalCandidateTopK,
    );
    const topGoal = goalCandidates[0]?.goal ?? '';
    const topGoalSops = topGoal ? this.knowledgeRepository.getSopsByGoal(topGoal) : [];
    const scenarioCatalog = buildScenarioCatalogFromSops(topGoalSops);
    const extractedScenarioFacts = await this.scenarioFactExtractionPort.extractScenarioFacts({
      trace: state.trace,
      sessionId: state.sessionId,
      traceId: state.traceId,
      userMessage: state.userMessage,
      recentConversation,
      answeredScenarios: state.answeredScenarios,
      scenarioCatalog,
    });
    const answeredScenarios = mergeScenarioFacts(state.answeredScenarios, extractedScenarioFacts);
    const sopCandidates = this.knowledgeRepository
      .rankSops(goalCandidates, answeredScenarios)
      .slice(0, DECISION_RULES.sopCandidateTopK);

    this.observabilityPort.endSpan(retrieveSpan, {
      query: retrievalQuery,
      topGoal: goalCandidates[0],
      topSop: sopCandidates[0],
      scenarioCatalogSize: scenarioCatalog.length,
      extractedScenarioFacts,
      answeredScenariosBefore: state.answeredScenarios,
      answeredScenariosAfter: answeredScenarios,
    });

    const decideSpan = this.observabilityPort.startSpan(state.trace, 'graph.decide_next_step');
    const clarification = this.knowledgeRepository.pickBestClarificationQuestion(sopCandidates, answeredScenarios);
    const decision = decideNextAction({
      sopCandidates,
      answeredScenarios,
      inferredIntent,
      userMessage: state.userMessage,
      clarification,
    });

    let nextAction = decision.nextAction;
    let done = false;
    let responseText = '';
    let pendingQuestion = state.pendingQuestion;
    let finalRecommendation = state.finalRecommendation;

    if (decision.nextAction === 'finalize' && decision.recommendation) {
      finalRecommendation = decision.recommendation;
      pendingQuestion = null;
      done = true;
      responseText = buildCustomerFacingRecommendationResponse({
        sopTitle: decision.recommendation.sopTitle,
        goal: decision.recommendation.goal,
      });
      this.observabilityPort.endSpan(decideSpan, { path: 'finalize', recommendation: decision.recommendation });
    } else if (decision.nextAction === 'clarify' && decision.clarification) {
      pendingQuestion = {
        scenarioName: decision.clarification.name,
        options: decision.clarification.options,
        askedAt: new Date().toISOString(),
      };
      responseText = formatScenarioQuestion(decision.clarification.name, decision.clarification.options);
      this.observabilityPort.endSpan(decideSpan, { path: 'clarify', scenario: decision.clarification.name });
    } else {
      const fallbackSpan = this.observabilityPort.startSpan(state.trace, 'graph.fallback_response');
      const confirmedFacts = buildScenarioFacts(answeredScenarios, ': ', '；');
      const hasSelectedValueMatch = sopCandidates.some((candidate) => candidate.matchedScenarioCount > 0);
      const plannerConversation = buildRecentConversation(state.conversation, 8);
      let plannerResult = null;
      let plannerError = '';
      try {
        plannerResult = await this.conversationPlannerPort.planConversationTurn({
          trace: state.trace,
          sessionId: state.sessionId,
          traceId: state.traceId,
          userMessage: state.userMessage,
          recentConversation: plannerConversation,
          answeredScenarios,
          topGoalHint: topGoal,
          hasPendingQuestion: Boolean(pendingQuestion),
        });
      } catch (error) {
        plannerError = (error as Error).message;
      }

      const fallback = decideFallbackResponse({
        plannerResult,
        topGoalHint: topGoal,
        confirmedFacts,
        hasSelectedValueMatch,
      });
      responseText = fallback.responseText;
      nextAction = 'fallback';
      pendingQuestion = null;
      finalRecommendation = null;
      done = false;
      this.observabilityPort.endSpan(fallbackSpan, {
        source: fallback.source,
        plannerIntent: plannerResult?.intentType ?? 'none',
        plannerAction: plannerResult?.proposedAction ?? 'none',
        plannerConfidence: plannerResult?.confidence ?? 0,
        plannerError,
      });
      this.observabilityPort.endSpan(decideSpan, { path: 'fallback.low_confidence' });
    }

    this.observabilityPort.endSpan(pipelineSpan, {
      nextAction,
      done,
      topGoal: goalCandidates[0],
      topSop: sopCandidates[0],
    });

    return {
      inferredIntent,
      intentConfidence,
      intentEvidence,
      goalHint,
      goalHintConfidence,
      skipIntentInference,
      goalCandidates,
      sopCandidates,
      answeredScenarios,
      nextAction,
      pendingQuestion,
      finalRecommendation,
      confidence: decision.confidence,
      responseText,
      done,
    };
  }

  private async emitAssistantNode(state: SopWorkflowState) {
    const responseText = state.responseText || '我需要补充一个关键条件来继续匹配 SOP。';
    return {
      responseText,
      conversation: appendAssistantTurn(state, responseText),
      done: state.done,
    };
  }

  private routeAfterPendingScenario(state: SopWorkflowState) {
    return state.retryPendingQuestion ? 'emitRetryPrompt' : 'executeClassicPipeline';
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
