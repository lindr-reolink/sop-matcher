import { ConversationTurn, PendingQuestion } from '../../domain/conversation/conversation.models';
import { FinalRecommendation, GoalCandidate, NextAction, SopCandidate } from '../../domain/matching/matching.models';
import { DecisionReasonCode, InputClass, InputClassificationReasonCode } from '../../domain/ops/ops.models';

export type SessionFacts = {
  deviceType: string | null;
  persistentScenarios: Record<string, string>;
};

export type ExtractedFacts = {
  deviceType: string | null;
  deviceTypeConfidence: number;
  symptoms: string[];
  errorMessages: string[];
  scenarioFacts: Array<{ scenarioName: string; selectedValue: string; confidence: number; evidence: string }>;
};

export type RoutingMetadata = {
  candidateSetSize: number;
  deviceTypeDistribution: Record<string, number>;
  goalOptionsCountPassedToIntent?: number;
  lexicalGoalTop1Score?: number;
  lexicalGoalGapTop1Top2?: number;
  goalHintPresent?: boolean;
  intentEvidenceCount?: number;
  intentEvidenceAnchored?: boolean;
  structuredFactEnhancementTriggered?: boolean;
  structuredFactEnhancementLatencyMs?: number;
  scenarioCatalogCountUsed?: number;
  scenarioFactConflictCount?: number;
  topSopGapTop1Top2?: number;
  clarificationInfoGainScore?: number;
  clarificationSuppressed?: boolean;
  clarificationSuppressedReason?: 'NONE' | 'NO_QUESTION' | 'LOW_INFO_GAIN' | 'OPTION_COUNT' | 'BUDGET';
};

export type SopWorkflowState = {
  sessionId: string;
  trace: unknown;
  traceId: string;
  userMessage: string;
  conversation: ConversationTurn[];
  answeredScenarios: Record<string, string>;
  pendingQuestion: PendingQuestion | null;
  skipIntentInference: boolean;
  inferredIntent: string;
  intentConfidence: number;
  intentEvidence: string[];
  goalHint: string;
  goalHintConfidence: number;
  goalCandidates: GoalCandidate[];
  sopCandidates: SopCandidate[];
  nextAction: NextAction;
  retryPendingQuestion: boolean;
  responseText: string;
  done: boolean;
  finalRecommendation: FinalRecommendation | null;
  confidence: number;
  sessionFacts: SessionFacts;
  extractedFacts: ExtractedFacts;
  routingMetadata: RoutingMetadata;
  inputClass?: InputClass;
  classificationReasonCodes?: InputClassificationReasonCode[];
  clarifyRoundsUsed?: number;
  clarifyBudget?: number;
  decisionReasonCode?: DecisionReasonCode;
  decisionReasonCodes?: DecisionReasonCode[];
};

export function initialWorkflowState(sessionId: string): SopWorkflowState {
  return {
    sessionId,
    trace: null,
    traceId: '',
    userMessage: '',
    conversation: [],
    answeredScenarios: {},
    pendingQuestion: null,
    skipIntentInference: false,
    inferredIntent: '',
    intentConfidence: 0,
    intentEvidence: [],
    goalHint: '',
    goalHintConfidence: 0,
    goalCandidates: [],
    sopCandidates: [],
    nextAction: 'fallback',
    retryPendingQuestion: false,
    responseText: '',
    done: false,
    finalRecommendation: null,
    confidence: 0,
    sessionFacts: { deviceType: null, persistentScenarios: {} },
    extractedFacts: { deviceType: null, deviceTypeConfidence: 0, symptoms: [], errorMessages: [], scenarioFacts: [] },
    routingMetadata: { candidateSetSize: 0, deviceTypeDistribution: {} },
    inputClass: 'B',
    classificationReasonCodes: [],
    clarifyRoundsUsed: 0,
    clarifyBudget: 3,
    decisionReasonCode: 'UNKNOWN',
    decisionReasonCodes: ['UNKNOWN'],
  };
}
