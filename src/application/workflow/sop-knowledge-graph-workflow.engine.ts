import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { Inject, Injectable, Logger } from '@nestjs/common';

import { appendAssistantTurn, formatScenarioQuestion } from '../../domain/conversation/conversation.models';
import {
  buildCustomerFacingRecommendationResponse,
  decideFallbackResponse,
} from '../../domain/conversation/services/conversation-policy';
import { KnowledgeGraphIndex } from '../../domain/knowledge/knowledge-graph-index';
import { routeCandidates, SopCandidateResult } from '../../domain/matching/services/graph-routing.engine';
import { selectBestQuestion } from '../../domain/matching/services/information-gain.calculator';
import { ConversationPlannerPort, ScenarioAnswerClassifierPort, StructuredFactExtractionPort } from '../ports/llm.ports';
import { ObservabilityPort } from '../ports/observability.port';
import { TOKENS } from '../ports/tokens';
import { GraphKnowledgeRepository } from '../ports/graph-knowledge.repository.port';
import { SopWorkflowState } from './sop-workflow.state';

const DEVICE_TYPE_LABEL_TO_KEY: Record<string, string> = {
  'battery wifi camera (电池wifi相机)': 'battery_wifi',
  'battery 4g camera (电池4g相机)': 'battery_4g',
  'dc wifi / wired camera (有线wifi相机)': 'dc_wifi',
  'dc 4g camera (有线4g相机)': 'dc_4g',
  'poe camera (poe相机)': 'poe',
  'nvr (网络录像机)': 'nvr',
  'home hub (智能家居中心)': 'home_hub',
};

const KGWorkflowAnnotation = Annotation.Root({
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
export class SopKnowledgeGraphWorkflowEngine {
  private readonly logger = new Logger(SopKnowledgeGraphWorkflowEngine.name);
  private readonly app: any;

  constructor(
    @Inject(TOKENS.GraphKnowledgeRepository) private readonly graphKnowledgeRepository: GraphKnowledgeRepository,
    @Inject(TOKENS.StructuredFactExtractionPort) private readonly structuredFactExtractionPort: StructuredFactExtractionPort,
    @Inject(TOKENS.ScenarioAnswerClassifierPort) private readonly scenarioAnswerClassifierPort: ScenarioAnswerClassifierPort,
    @Inject(TOKENS.ConversationPlannerPort) private readonly conversationPlannerPort: ConversationPlannerPort,
    @Inject(TOKENS.ObservabilityPort) private readonly observabilityPort: ObservabilityPort,
  ) {
    this.app = this.buildGraph();
  }

  async invoke(state: SopWorkflowState): Promise<SopWorkflowState> {
    return (await this.app.invoke(state)) as SopWorkflowState;
  }

  private buildGraph() {
    return new StateGraph(KGWorkflowAnnotation)
      .addNode('appendUserMessage', this.appendUserMessageNode.bind(this))
      .addNode('resolvePendingScenario', this.resolvePendingScenarioNode.bind(this))
      .addNode('emitRetryPrompt', this.emitRetryPromptNode.bind(this))
      .addNode('extractFacts', this.extractFactsNode.bind(this))
      .addNode('routeCandidates', this.routeCandidatesNode.bind(this))
      .addNode('selectBestQuestion', this.selectBestQuestionNode.bind(this))
      .addNode('decideNextStep', this.decideNextStepNode.bind(this))
      .addNode('askClarification', this.askClarificationNode.bind(this))
      .addNode('finalizeRecommendation', this.finalizeRecommendationNode.bind(this))
      .addNode('fallbackResponse', this.fallbackResponseNode.bind(this))
      .addEdge(START, 'appendUserMessage')
      .addEdge('appendUserMessage', 'resolvePendingScenario')
      .addConditionalEdges('resolvePendingScenario', this.routeAfterPendingScenario.bind(this))
      .addEdge('emitRetryPrompt', END)
      .addEdge('extractFacts', 'routeCandidates')
      .addEdge('routeCandidates', 'selectBestQuestion')
      .addEdge('selectBestQuestion', 'decideNextStep')
      .addConditionalEdges('decideNextStep', this.routeAfterDecision.bind(this))
      .addEdge('askClarification', END)
      .addEdge('finalizeRecommendation', END)
      .addEdge('fallbackResponse', END)
      .compile();
  }

  private getIndex(): KnowledgeGraphIndex {
    return this.graphKnowledgeRepository.getIndex();
  }

  private async appendUserMessageNode(state: SopWorkflowState) {
    const conversation = [
      ...state.conversation,
      { role: 'user' as const, content: state.userMessage, at: new Date().toISOString() },
    ];
    return {
      conversation,
      responseText: '',
      done: false,
      finalRecommendation: null,
      retryPendingQuestion: false,
      nextAction: 'fallback' as const,
    };
  }

  private async resolvePendingScenarioNode(state: SopWorkflowState) {
    if (!state.pendingQuestion) {
      return { retryPendingQuestion: false };
    }

    const { scenarioName, options } = state.pendingQuestion;

    // Check if this is a device type question
    if (scenarioName === '设备类型') {
      const deviceKey = resolveDeviceTypeFromAnswer(state.userMessage, options);
      if (deviceKey) {
        const sessionFacts = { ...state.sessionFacts, deviceType: deviceKey };
        return {
          sessionFacts,
          pendingQuestion: null,
          retryPendingQuestion: false,
          skipIntentInference: true,
        };
      }
    }

    // Try direct matching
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
      const answeredScenarios = { ...state.answeredScenarios, [scenarioName]: selectedOption };
      const sessionFacts = {
        ...state.sessionFacts,
        persistentScenarios: { ...state.sessionFacts.persistentScenarios, [scenarioName]: selectedOption },
      };
      return {
        answeredScenarios,
        sessionFacts,
        pendingQuestion: null,
        retryPendingQuestion: false,
        skipIntentInference: isLikelySlotOnlyReply(state.userMessage, options),
      };
    }

    return {
      retryPendingQuestion: true,
      responseText: buildRetryText(scenarioName, options),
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

  private async extractFactsNode(state: SopWorkflowState) {
    const span = this.observabilityPort.startSpan(state.trace, 'kg.extract_facts');
    const index = this.getIndex();

    const recentConversation = state.conversation
      .slice(-6)
      .map((t) => `${t.role}: ${t.content}`)
      .join('\n');

    const extracted = await this.structuredFactExtractionPort.extractStructuredFacts({
      trace: state.trace,
      sessionId: state.sessionId,
      traceId: state.traceId,
      userMessage: state.userMessage,
      recentConversation,
      knownDeviceTypes: index.getAllDeviceTypes(),
      scenarioDimensions: index.getAllScenarioDimensionCatalog(),
    });

    // Merge session facts
    const deviceType = extracted.deviceType ?? state.sessionFacts.deviceType;
    const sessionFacts = {
      deviceType,
      persistentScenarios: { ...state.sessionFacts.persistentScenarios },
    };

    // Merge answered scenarios
    const mergedScenarios = { ...state.answeredScenarios };
    for (const fact of extracted.scenarioFacts) {
      if (fact.confidence >= 0.6 && !mergedScenarios[fact.scenarioName]) {
        mergedScenarios[fact.scenarioName] = fact.selectedValue;
        sessionFacts.persistentScenarios[fact.scenarioName] = fact.selectedValue;
      }
    }

    // Also restore persistent scenarios from session
    for (const [key, val] of Object.entries(state.sessionFacts.persistentScenarios)) {
      if (!mergedScenarios[key]) {
        mergedScenarios[key] = val;
      }
    }

    // Use extracted intent as goalHint if not already set
    const goalHint = state.goalHint || (extracted.symptoms.length > 0 ? extracted.symptoms[0] : '');

    this.observabilityPort.endSpan(span, { extracted, deviceType, scenarioCount: Object.keys(mergedScenarios).length });

    return {
      sessionFacts,
      extractedFacts: extracted,
      answeredScenarios: mergedScenarios,
      goalHint: goalHint || state.goalHint,
    };
  }

  private async routeCandidatesNode(state: SopWorkflowState) {
    const span = this.observabilityPort.startSpan(state.trace, 'kg.route_candidates');
    const index = this.getIndex();

    const result = routeCandidates(index, {
      goalText: state.goalHint || null,
      goalHint: state.inferredIntent || state.userMessage,
      deviceType: state.sessionFacts.deviceType,
      answeredScenarios: state.answeredScenarios,
    });

    // Convert to SopCandidate format for compatibility
    const sopCandidates = result.candidates.slice(0, 12).map((c) => toSopCandidate(index, c, state.answeredScenarios));

    // Select best question using raw candidates (before conversion) to avoid redundant routing
    const bestQ = selectBestQuestion(
      index,
      result.candidates,
      state.answeredScenarios,
      state.sessionFacts.deviceType,
      result.deviceTypeRequired,
    );

    this.observabilityPort.endSpan(span, {
      candidateCount: result.candidates.length,
      deviceTypeRequired: result.deviceTypeRequired,
      topSop: result.candidates[0]?.sopId,
    });

    const updates: Record<string, unknown> = {
      sopCandidates,
      routingMetadata: {
        candidateSetSize: result.candidates.length,
        deviceTypeDistribution: result.deviceTypeCoverage,
      },
    };

    if (bestQ) {
      const responseText = formatScenarioQuestion(bestQ.dimensionName, bestQ.options);
      updates.pendingQuestion = {
        scenarioName: bestQ.dimensionName,
        options: bestQ.options,
        askedAt: new Date().toISOString(),
      };
      updates.responseText = responseText;
      updates.nextAction = 'clarify' as const;
    }

    return updates;
  }

  private async selectBestQuestionNode() {
    // Best question selection is now handled in routeCandidatesNode to avoid redundant routing
    return {};
  }

  private async decideNextStepNode(state: SopWorkflowState) {
    const top = state.sopCandidates[0];
    const second = state.sopCandidates[1];

    if (!top) {
      return { nextAction: 'fallback' as const, confidence: 0 };
    }

    const gap = top.score - (second?.score ?? 0);

    // Finalize: high score + clear gap + no conflicts
    const shouldFinalize =
      (top.score >= 0.55 && gap >= 0.08 && top.conflictScenarios.length === 0 && top.missingScenarios.length === 0) ||
      (top.score >= 0.40 && gap >= 0.03 && top.conflictScenarios.length === 0 && !state.pendingQuestion);

    if (shouldFinalize) {
      return {
        nextAction: 'finalize' as const,
        finalRecommendation: {
          goal: top.goal,
          sopId: top.sopId,
          sopTitle: top.sopTitle,
          confidence: Math.round(top.score * 100) / 100,
          reasoning: [
            `匹配目标: ${top.goal}`,
            `场景匹配得分: ${Math.round(top.scenarioMatchScore * 100) / 100}`,
            `候选区分度: ${Math.round(gap * 100) / 100}`,
          ],
        },
        confidence: top.score,
      };
    }

    // Clarify: if we have a pending question from selectBestQuestion
    if (state.pendingQuestion) {
      return { nextAction: 'clarify' as const, confidence: top.score };
    }

    // Fallback
    return { nextAction: 'fallback' as const, confidence: top.score };
  }

  private async askClarificationNode(state: SopWorkflowState) {
    const responseText = state.responseText || '请提供更多信息以帮助我定位问题。';
    return {
      responseText,
      conversation: appendAssistantTurn(state, responseText),
      done: false,
    };
  }

  private async finalizeRecommendationNode(state: SopWorkflowState) {
    const rec = state.finalRecommendation ?? state.sopCandidates[0];
    const responseText = rec
      ? buildCustomerFacingRecommendationResponse({
          sopTitle: rec.sopTitle,
          goal: rec.goal,
        })
      : '我还需要补充一点信息来确认最合适的排障步骤。';

    return {
      responseText,
      conversation: appendAssistantTurn(state, responseText),
      done: true,
    };
  }

  private async fallbackResponseNode(state: SopWorkflowState) {
    const span = this.observabilityPort.startSpan(state.trace, 'kg.fallback_response');
    const topGoal = state.sopCandidates[0]?.goal;
    const confirmedFacts = Object.entries(state.answeredScenarios)
      .map(([k, v]) => `${k}: ${v}`)
      .join('；');
    const hasSelectedValueMatch = state.sopCandidates.some((candidate) => candidate.matchedScenarioCount > 0);
    const recentConversation = state.conversation
      .slice(-8)
      .map((turn) => `${turn.role}: ${turn.content}`)
      .join('\n');

    let plannerResult = null;
    let plannerError = '';
    try {
      plannerResult = await this.conversationPlannerPort.planConversationTurn({
        trace: state.trace,
        sessionId: state.sessionId,
        traceId: state.traceId,
        userMessage: state.userMessage,
        recentConversation,
        answeredScenarios: state.answeredScenarios,
        topGoalHint: topGoal ?? '',
        hasPendingQuestion: Boolean(state.pendingQuestion),
      });
    } catch (error) {
      plannerError = (error as Error).message;
    }

    const decision = decideFallbackResponse({
      plannerResult,
      topGoalHint: topGoal,
      confirmedFacts,
      hasSelectedValueMatch,
    });
    this.observabilityPort.endSpan(span, {
      source: decision.source,
      plannerIntent: plannerResult?.intentType ?? 'none',
      plannerAction: plannerResult?.proposedAction ?? 'none',
      plannerConfidence: plannerResult?.confidence ?? 0,
      plannerError,
    });

    const responseText = decision.responseText;
    return {
      responseText,
      conversation: appendAssistantTurn(state, responseText),
      done: false,
    };
  }

  private routeAfterPendingScenario(state: { retryPendingQuestion: boolean }) {
    return state.retryPendingQuestion ? 'emitRetryPrompt' : 'extractFacts';
  }

  private routeAfterDecision(state: { nextAction: 'clarify' | 'finalize' | 'fallback' }) {
    if (state.nextAction === 'finalize') return 'finalizeRecommendation';
    if (state.nextAction === 'clarify') return 'askClarification';
    return 'fallbackResponse';
  }
}

function toSopCandidate(index: KnowledgeGraphIndex, c: SopCandidateResult, answeredScenarios: Record<string, string>) {
  const rules = index.getRulesForGoalSop(c.goalId, c.sopDbId);

  const allScenarios = rules
    .filter((r) => {
      const dim = index.dimensionsById.get(r.dimensionId);
      const opt = index.optionsById.get(r.requiredOptionId);
      return dim && opt;
    })
    .map((r) => {
      const dim = index.dimensionsById.get(r.dimensionId)!;
      const opt = index.optionsById.get(r.requiredOptionId)!;
      return {
        scenario_name: dim.dimensionName,
        selected_value: opt.optionValue,
        available_options: dim.options.map((o) => o.optionValue),
        scenario_number: r.scenarioNumber,
      };
    });

  const matched: typeof allScenarios = [];
  const conflict: typeof allScenarios = [];
  const missing: typeof allScenarios = [];

  for (const s of allScenarios) {
    const answer = answeredScenarios[s.scenario_name];
    if (answer === undefined) {
      missing.push(s);
    } else if (answer === s.selected_value) {
      matched.push(s);
    } else {
      conflict.push(s);
    }
  }

  return {
    goal: c.goalText,
    sopId: c.sopId,
    sopTitle: c.sopTitle,
    remark: '',
    score: c.score,
    scenarioMatchScore: c.totalRules > 0 ? c.matchedCount / c.totalRules : 0,
    matchedScenarioCount: c.matchedCount,
    conflictScenarioCount: c.conflictCount,
    missingScenarios: missing,
    matchedScenarios: matched,
    conflictScenarios: conflict,
    requiredScenarios: allScenarios,
  };
}

function resolveDeviceTypeFromAnswer(userMessage: string, options: string[]): string | null {
  const trimmed = userMessage.trim();

  // Try numeric
  const idx = Number(trimmed);
  if (!Number.isNaN(idx) && idx >= 1 && idx <= options.length) {
    const label = options[idx - 1].toLowerCase();
    return DEVICE_TYPE_LABEL_TO_KEY[label] ?? null;
  }

  // Try exact match
  const exactLabel = options.find((o) => o === trimmed);
  if (exactLabel) {
    return DEVICE_TYPE_LABEL_TO_KEY[exactLabel.toLowerCase()] ?? null;
  }

  // Try fuzzy: check if user mentions a known device type keyword
  const lower = trimmed.toLowerCase();
  if (lower.includes('battery') && lower.includes('4g')) return 'battery_4g';
  if (lower.includes('battery') || lower.includes('电池')) return 'battery_wifi';
  if (lower.includes('dc') && lower.includes('4g')) return 'dc_4g';
  if (lower.includes('wired') || lower.includes('有线') || lower.includes('plug')) return 'dc_wifi';
  if (lower.includes('poe')) return 'poe';
  if (lower.includes('nvr') || lower.includes('录像')) return 'nvr';
  if (lower.includes('hub') || lower.includes('家居')) return 'home_hub';

  return null;
}

function pickOptionFromUserMessage(userMessage: string, options: string[]): string | null {
  const trimmed = userMessage.trim();

  const index = Number(trimmed);
  if (!Number.isNaN(index) && index >= 1 && index <= options.length) {
    return options[index - 1];
  }

  return options.find((o) => o === trimmed) ?? null;
}

function isLikelySlotOnlyReply(userMessage: string, options: string[]): boolean {
  const trimmed = userMessage.trim();
  if (!trimmed) return false;
  const numeric = Number(trimmed);
  if (!Number.isNaN(numeric) && numeric >= 1 && numeric <= options.length) return true;
  if (options.includes(trimmed)) return true;
  return trimmed.length <= 12;
}

function buildRetryText(scenarioName: string, options: string[]): string {
  return [
    `我是 Reolink 技术支持工程师，我还不能准确判断你在"${scenarioName}"上的选择。`,
    ...options.map((o, i) => `${i + 1}. ${o}`),
    '请回复选项文字或数字序号，我会继续为你定位。',
  ].join('\n');
}
