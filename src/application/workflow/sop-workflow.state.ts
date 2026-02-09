import { ConversationTurn, PendingQuestion } from '../../domain/conversation/conversation.models';
import { FinalRecommendation, GoalCandidate, NextAction, SopCandidate } from '../../domain/matching/matching.models';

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
  };
}
