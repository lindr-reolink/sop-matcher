import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { Inject, Injectable } from '@nestjs/common';

import { appendAssistantTurn, formatScenarioQuestion } from '../../domain/conversation/conversation.models';
import {
  buildCustomerFacingRecommendationResponse,
  decideFallbackResponse,
} from '../../domain/conversation/services/conversation-policy';
import { SopConfig } from '../../domain/knowledge/knowledge.models';
import { DECISION_RULES, decideNextAction } from '../../domain/matching/services/decision-policy';
import { classifyClassicInput } from '../../domain/matching/services/input-classification.policy';
import { KnowledgeRepository } from '../ports/knowledge.repository.port';
import {
  ConversationPlannerPort,
  IntentInferencePort,
  ScenarioAnswerClassifierPort,
  ScenarioCatalogItem,
  ScenarioFactExtractionPort,
  ScenarioFactMatch,
  StructuredFactExtractionPort,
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
  inputClass: Annotation<SopWorkflowState['inputClass']>({
    reducer: (_x, y) => y,
    default: () => 'B',
  }),
  classificationReasonCodes: Annotation<SopWorkflowState['classificationReasonCodes']>({
    reducer: (_x, y) => y,
    default: () => [],
  }),
  clarifyRoundsUsed: Annotation<SopWorkflowState['clarifyRoundsUsed']>({
    reducer: (_x, y) => y,
    default: () => 0,
  }),
  clarifyBudget: Annotation<SopWorkflowState['clarifyBudget']>({
    reducer: (_x, y) => y,
    default: () => 3,
  }),
  decisionReasonCode: Annotation<SopWorkflowState['decisionReasonCode']>({
    reducer: (_x, y) => y,
    default: () => 'UNKNOWN',
  }),
  decisionReasonCodes: Annotation<SopWorkflowState['decisionReasonCodes']>({
    reducer: (_x, y) => y,
    default: () => ['UNKNOWN'],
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
    @Inject(TOKENS.StructuredFactExtractionPort)
    private readonly structuredFactExtractionPort: StructuredFactExtractionPort,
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
      decisionReasonCode: 'UNKNOWN' as const,
      decisionReasonCodes: ['UNKNOWN' as const],
      classificationReasonCodes: [],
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

    const retryText = buildPendingScenarioRetryText(scenarioName, options, {
      includeIntroduction: shouldIncludeIntroduction(state.conversation),
    });
    this.observabilityPort.endSpan(span, { resolved: false, confidence });

    return {
      retryPendingQuestion: true,
      responseText: retryText,
      done: false,
      nextAction: 'clarify' as const,
      decisionReasonCode: 'PENDING_SCENARIO_UNRESOLVED' as const,
      decisionReasonCodes: ['PENDING_SCENARIO_UNRESOLVED' as const],
    };
  }

  private async emitRetryPromptNode(state: SopWorkflowState) {
    const clarifyRoundsUsed = (state.clarifyRoundsUsed ?? 0) + 1;
    return {
      conversation: appendAssistantTurn(state, state.responseText),
      done: false,
      clarifyRoundsUsed,
    };
  }

  private async executeClassicPipelineNode(state: SopWorkflowState) {
    const pipelineSpan = this.observabilityPort.startSpan(state.trace, 'graph.execute_classic_pipeline');
    const recentConversation = buildRecentConversation(state.conversation, 6);
    const includeIntroduction = shouldIncludeIntroduction(state.conversation);
    const inputClassification = classifyClassicInput({
      userMessage: state.userMessage,
      pendingQuestion: state.pendingQuestion
        ? { scenarioName: state.pendingQuestion.scenarioName, options: state.pendingQuestion.options }
        : null,
      answeredScenarios: state.answeredScenarios,
      recentConversation: state.conversation.slice(-6).map((turn) => ({ role: turn.role, content: turn.content })),
    });
    const recentUserFactsForIntent = buildRecentUserFacts(state.conversation, 4, '\n');
    const confirmedScenarioFactsForIntent = buildScenarioFacts(state.answeredScenarios, ': ', '；');
    const clarifyBudget = state.clarifyBudget ?? 3;
    let clarifyRoundsUsed = state.clarifyRoundsUsed ?? 0;

    let inferredIntent = state.inferredIntent;
    let intentConfidence = state.intentConfidence;
    let intentEvidence = state.intentEvidence;
    let goalHint = state.goalHint;
    let goalHintConfidence = state.goalHintConfidence;
    let sessionFacts = state.sessionFacts;
    let extractedFacts = state.extractedFacts;
    let goalOptionsCountPassedToIntent = 0;
    let lexicalGoalTop1Score = 0;
    let lexicalGoalGapTop1Top2 = 0;
    let structuredFactEnhancementTriggered = false;
    let structuredFactEnhancementLatencyMs = 0;
    const skipIntentInference = false;

    let goalOptions: string[] = [];
    let goalOptionHints: Array<{ goal: string; positiveCues: string[]; negativeCues: string[] }> = [];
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
      const intentGoalOptions = buildIntentGoalOptions(this.knowledgeRepository, goalOptionQuery);
      goalOptions = intentGoalOptions.goalOptions;
      goalOptionHints = intentGoalOptions.goalOptionHints;
      goalOptionsCountPassedToIntent = goalOptions.length;
      lexicalGoalTop1Score = intentGoalOptions.lexicalTopScore;
      lexicalGoalGapTop1Top2 = intentGoalOptions.lexicalTopGap;

      const intent = await this.intentInferencePort.inferCoreIntent({
        trace: state.trace,
        sessionId: state.sessionId,
        traceId: state.traceId,
        userMessage: state.userMessage,
        recentConversation,
        answeredScenarios: state.answeredScenarios,
        goalOptions,
        goalOptionHints,
      });

      inferredIntent = intent.coreIntent;
      intentConfidence = intent.intentConfidence;
      intentEvidence = intent.evidence;
      goalHint = intent.goalHint;
      goalHintConfidence = intent.goalHintConfidence;
      this.observabilityPort.endSpan(inferSpan, {
        ...intent,
        intentGoalOptionsSize: goalOptions.length,
        intentGoalTopScore: round(lexicalGoalTop1Score),
        intentGoalTopGap: round(lexicalGoalGapTop1Top2),
      });
    }

    const retrieveSpan = this.observabilityPort.startSpan(state.trace, 'graph.retrieve_candidates');
    const recentUserFactsForRetrieve = buildRecentUserFacts(state.conversation, 4, ' ');
    const confirmedScenarioFactsForRetrieve = buildScenarioFacts(state.answeredScenarios, ' ', ' ');
    const intentEvidenceCount = intentEvidence.length;
    const intentEvidenceAnchored = isIntentEvidenceAnchored({
      evidence: intentEvidence,
      userMessage: state.userMessage,
      recentConversation,
      answeredScenarios: state.answeredScenarios,
    });
    const shouldEnhanceWithStructuredFacts =
      !state.skipIntentInference &&
      inputClassification.inputClass !== 'C' &&
      (goalHint === '' ||
        intentEvidenceCount === 0 ||
        lexicalGoalTop1Score < 0.22 ||
        lexicalGoalGapTop1Top2 < 0.05);

    let structuredFactTerms = '';
    if (shouldEnhanceWithStructuredFacts) {
      const enhanceStart = Date.now();
      structuredFactEnhancementTriggered = true;
      const structuredScenarioDimensions = buildScenarioDimensionsFromGoals(this.knowledgeRepository, goalOptions);
      const structured = await this.structuredFactExtractionPort.extractStructuredFacts({
        trace: state.trace,
        sessionId: state.sessionId,
        traceId: state.traceId,
        userMessage: state.userMessage,
        recentConversation,
        knownDeviceTypes: [],
        scenarioDimensions: structuredScenarioDimensions,
      });
      structuredFactEnhancementLatencyMs = Date.now() - enhanceStart;
      extractedFacts = structured;
      if (structured.deviceType && structured.deviceTypeConfidence >= 0.7 && !sessionFacts.deviceType) {
        sessionFacts = {
          ...sessionFacts,
          deviceType: structured.deviceType,
        };
      }
      structuredFactTerms = buildStructuredFactQueryTerms(structured);
    }

    const retrievalQuery = [
      state.userMessage,
      recentUserFactsForRetrieve,
      confirmedScenarioFactsForRetrieve,
      inferredIntent,
      goalHint,
      structuredFactTerms,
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
    const mergedScenarioFacts = mergeScenarioFacts(state.answeredScenarios, extractedScenarioFacts);
    const answeredScenarios = mergedScenarioFacts.answeredScenarios;
    const sopCandidates = this.knowledgeRepository
      .rankSops(goalCandidates, answeredScenarios)
      .slice(0, DECISION_RULES.sopCandidateTopK);

    this.observabilityPort.endSpan(retrieveSpan, {
      query: retrievalQuery,
      topGoal: goalCandidates[0],
      topSop: sopCandidates[0],
      scenarioCatalogSize: scenarioCatalog.length,
      extractedScenarioFacts,
      extractedStructuredFacts: structuredFactEnhancementTriggered ? extractedFacts : undefined,
      answeredScenariosBefore: state.answeredScenarios,
      answeredScenariosAfter: answeredScenarios,
      scenarioFactConflicts: mergedScenarioFacts.conflicts,
    });

    const decideSpan = this.observabilityPort.startSpan(state.trace, 'graph.decide_next_step');
    const clarification = this.knowledgeRepository.pickBestClarificationQuestion(sopCandidates, answeredScenarios);
    const clarificationInfoGainScore = clarification?.infoGainScore ?? 0;
    const decision = decideNextAction({
      sopCandidates,
      answeredScenarios,
      inferredIntent,
      userMessage: state.userMessage,
      clarification,
      clarifyRoundsUsed,
      clarifyBudget,
    });

    let nextAction = decision.nextAction;
    let done = false;
    let responseText = '';
    let pendingQuestion = state.pendingQuestion;
    let finalRecommendation = state.finalRecommendation;
    let decisionReasonCode = decision.reasonCode;
    let decisionReasonCodes = decision.reasonCodes;
    let clarificationSuppressed = false;
    let clarificationSuppressedReason: SopWorkflowState['routingMetadata']['clarificationSuppressedReason'] = 'NO_QUESTION';

    if (clarification) {
      clarificationSuppressedReason = 'NONE';
      if (clarification.optionCount < DECISION_RULES.clarificationMinOptions || clarification.optionCount > DECISION_RULES.clarificationMaxOptions) {
        clarificationSuppressed = true;
        clarificationSuppressedReason = 'OPTION_COUNT';
      } else if (clarification.infoGainScore < DECISION_RULES.clarificationMinInfoGain) {
        clarificationSuppressed = true;
        clarificationSuppressedReason = 'LOW_INFO_GAIN';
      }
    }

    if (decision.nextAction === 'finalize' && decision.recommendation) {
      finalRecommendation = decision.recommendation;
      pendingQuestion = null;
      done = true;
      responseText = buildCustomerFacingRecommendationResponse({
        sopTitle: decision.recommendation.sopTitle,
        goal: decision.recommendation.goal,
        includeIntroduction,
      });
      this.observabilityPort.endSpan(decideSpan, { path: 'finalize', recommendation: decision.recommendation });
    } else if (decision.nextAction === 'clarify' && decision.clarification) {
      if (clarifyRoundsUsed >= clarifyBudget) {
        nextAction = 'fallback';
        decisionReasonCode = 'BUDGET_EXHAUSTED';
        decisionReasonCodes = ['BUDGET_EXHAUSTED'];
        clarificationSuppressed = true;
        clarificationSuppressedReason = 'BUDGET';
      } else {
        clarifyRoundsUsed += 1;
      }
    }

    if (nextAction === 'clarify' && decision.clarification) {
      pendingQuestion = {
        scenarioName: decision.clarification.name,
        options: decision.clarification.options,
        askedAt: new Date().toISOString(),
      };
      clarificationSuppressed = false;
      clarificationSuppressedReason = 'NONE';
      responseText = formatScenarioQuestion(decision.clarification.name, decision.clarification.options, {
        includeIntroduction,
      });
      this.observabilityPort.endSpan(decideSpan, {
        path: 'clarify',
        scenario: decision.clarification.name,
        infoGainScore: round(decision.clarification.infoGainScore),
      });
    } else if (nextAction !== 'finalize') {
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
        includeIntroduction,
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
      inputClass: inputClassification.inputClass,
      classificationReasonCodes: inputClassification.reasonCodes,
      sessionFacts,
      extractedFacts,
      routingMetadata: {
        candidateSetSize: sopCandidates.length,
        deviceTypeDistribution: {},
        goalOptionsCountPassedToIntent,
        lexicalGoalTop1Score,
        lexicalGoalGapTop1Top2,
        goalHintPresent: Boolean(goalHint),
        intentEvidenceCount,
        intentEvidenceAnchored,
        structuredFactEnhancementTriggered,
        structuredFactEnhancementLatencyMs,
        scenarioCatalogCountUsed: scenarioCatalog.length,
        scenarioFactConflictCount: mergedScenarioFacts.conflicts.length,
        topSopGapTop1Top2: computeTopCandidateGap(sopCandidates),
        clarificationInfoGainScore,
        clarificationSuppressed,
        clarificationSuppressedReason,
      },
      goalCandidates,
      sopCandidates,
      answeredScenarios,
      nextAction,
      clarifyRoundsUsed,
      clarifyBudget,
      decisionReasonCode,
      decisionReasonCodes,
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

  private routeAfterPendingScenario(state: { retryPendingQuestion: boolean }) {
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
): {
  answeredScenarios: Record<string, string>;
  acceptedFacts: ScenarioFactMatch[];
  conflicts: Array<{
    scenarioName: string;
    existingValue: string;
    extractedValue: string;
    confidence: number;
    evidence: string;
  }>;
} {
  const merged = { ...answeredScenarios };
  const acceptedFacts: ScenarioFactMatch[] = [];
  const conflicts: Array<{
    scenarioName: string;
    existingValue: string;
    extractedValue: string;
    confidence: number;
    evidence: string;
  }> = [];
  for (const fact of extractedScenarioFacts) {
    if (fact.confidence < 0.6) {
      continue;
    }

    const existing = merged[fact.scenarioName];
    if (!existing) {
      merged[fact.scenarioName] = fact.selectedValue;
      acceptedFacts.push(fact);
      continue;
    }

    if (normalizeScenarioValue(existing) === normalizeScenarioValue(fact.selectedValue)) {
      continue;
    }

    conflicts.push({
      scenarioName: fact.scenarioName,
      existingValue: existing,
      extractedValue: fact.selectedValue,
      confidence: fact.confidence,
      evidence: fact.evidence,
    });
  }

  return {
    answeredScenarios: merged,
    acceptedFacts,
    conflicts,
  };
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
  goalOptionHints: Array<{ goal: string; positiveCues: string[]; negativeCues: string[] }>;
  lexicalTopScore: number;
  lexicalTopGap: number;
} {
  const lexicalGoalOptions = knowledgeRepository.rankGoals(goalOptionQuery, 64);
  const lexicalTopScore = lexicalGoalOptions[0]?.score ?? 0;
  const lexicalTopGap = lexicalTopScore - (lexicalGoalOptions[1]?.score ?? 0);
  const goalOptions = Array.from(new Set(lexicalGoalOptions.map((item) => item.goal).filter(Boolean))).slice(0, 64);

  return {
    goalOptions,
    // Temporary rollback: keep candidate input symmetric while evaluating goal_hint regression.
    goalOptionHints: [],
    lexicalTopScore,
    lexicalTopGap,
  };
}

function buildPendingScenarioRetryText(
  scenarioName: string,
  options: string[],
  input?: { includeIntroduction?: boolean },
): string {
  const includeIntroduction = input?.includeIntroduction ?? false;
  return [
    includeIntroduction ? '我是 Reolink 技术支持工程师。' : '',
    `收到，但我没完全识别到你在“${scenarioName}”这个问题上的选择。`,
    ...options.map((option, idx) => `${idx + 1}. ${option}`),
    options.length > 4 ? '请回复选项文字或数字序号（直接复制选项也可以）。' : '请回复选项文字或数字序号。',
  ]
    .filter(Boolean)
    .join('\n');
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

function buildScenarioDimensionsFromGoals(
  knowledgeRepository: KnowledgeRepository,
  goals: string[],
): Array<{ dimensionName: string; possibleValues: string[] }> {
  const dimensions = new Map<string, Set<string>>();

  for (const goal of goals.slice(0, 5)) {
    const sops = knowledgeRepository.getSopsByGoal(goal);
    for (const sop of sops) {
      for (const scenario of sop.scenarios ?? []) {
        const set = dimensions.get(scenario.scenario_name) ?? new Set<string>();
        for (const option of scenario.available_options ?? []) {
          if (option) {
            set.add(option);
          }
        }
        if (scenario.selected_value) {
          set.add(scenario.selected_value);
        }
        dimensions.set(scenario.scenario_name, set);
      }
    }
  }

  return Array.from(dimensions.entries())
    .slice(0, 80)
    .map(([dimensionName, values]) => ({ dimensionName, possibleValues: Array.from(values).slice(0, 16) }));
}

function buildStructuredFactQueryTerms(extractedFacts: SopWorkflowState['extractedFacts']): string {
  const scenarioTerms = (extractedFacts.scenarioFacts ?? [])
    .filter((fact) => fact.confidence >= 0.6)
    .slice(0, 3)
    .map((fact) => `${fact.scenarioName} ${fact.selectedValue}`);

  return [
    ...(extractedFacts.symptoms ?? []).slice(0, 3),
    ...(extractedFacts.errorMessages ?? []).slice(0, 2),
    ...scenarioTerms,
    extractedFacts.deviceType ?? '',
  ]
    .filter(Boolean)
    .join(' ');
}

function isIntentEvidenceAnchored(input: {
  evidence: string[];
  userMessage: string;
  recentConversation: string;
  answeredScenarios: Record<string, string>;
}): boolean {
  if (!input.evidence.length) {
    return false;
  }

  const sourceText = normalizeText(
    [input.userMessage, input.recentConversation, buildScenarioFacts(input.answeredScenarios, '', '')].join(' '),
  );
  if (!sourceText) {
    return false;
  }

  return input.evidence.some((item) => {
    const normalizedEvidence = normalizeText(stripGenericEvidencePhrases(item));
    if (!normalizedEvidence || normalizedEvidence.length < 2) {
      return false;
    }
    if (sourceText.includes(normalizedEvidence) || normalizedEvidence.includes(sourceText.slice(0, 20))) {
      return true;
    }
    return overlapScore(normalizedEvidence, sourceText) >= 0.25;
  });
}

function stripGenericEvidencePhrases(text: string): string {
  return String(text ?? '')
    .replace(/为何命中该\s*goal_hint/gi, '')
    .replace(/命中依据|用户表达|用户提到|根据输入/gi, '')
    .trim();
}

function shouldIncludeIntroduction(conversation: SopWorkflowState['conversation']): boolean {
  return !conversation.some((turn) => turn.role === 'assistant');
}

function computeTopCandidateGap(candidates: SopWorkflowState['sopCandidates']): number {
  const top = candidates[0]?.score ?? 0;
  const second = candidates[1]?.score ?? 0;
  return Math.max(0, top - second);
}
