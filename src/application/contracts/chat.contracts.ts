import { PendingQuestion } from '../../domain/conversation/conversation.models';
import { KnowledgeSummary } from '../../domain/knowledge/knowledge.models';
import { FinalRecommendation, NextAction } from '../../domain/matching/matching.models';
import { DecisionReasonCode, InputClass, MissReasonCode } from '../../domain/ops/ops.models';
import { WorkflowMode } from '../workflow/workflow-mode';

export type TurnCommand = {
  sessionId: string;
  message: string;
  workflowMode?: WorkflowMode;
};

export type TurnIntentResult = {
  core: string;
  confidence: number;
  goalHint: string;
  goalHintConfidence: number;
  evidence: string[];
};

export type TurnTopCandidate = {
  goal: string;
  sopId: string;
  sopTitle: string;
  score: number;
};

export type TurnResult = {
  sessionId: string;
  traceId: string;
  done: boolean;
  reply: string;
  intent: TurnIntentResult;
  pendingQuestion: PendingQuestion | null;
  answeredScenarios: Record<string, string>;
  recommendation: FinalRecommendation | null;
  topCandidates: TurnTopCandidate[];
  knowledgeSummary: KnowledgeSummary;
  decision: {
    action: NextAction;
    confidence: number;
    reasoning: string[];
    topCandidates: TurnTopCandidate[];
    reasonCode?: DecisionReasonCode;
    reasonCodes?: DecisionReasonCode[];
  };
  routing?: {
    inputClass?: InputClass;
    deviceType?: string | null;
    clarifyRoundsUsed?: number;
    clarifyBudget?: number;
    intentGatePassed?: boolean | null;
  };
  audit?: {
    eventId?: string;
    missCandidate?: boolean;
    missReasonCodes?: MissReasonCode[];
  };
  meta: {
    version: 'v2';
    latencyMs: number;
    workflowMode: WorkflowMode;
  };
};
