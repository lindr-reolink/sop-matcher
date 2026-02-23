import { FinalRecommendation } from '../matching/matching.models';

export type RuntimeWorkflowMode = 'classic' | 'tool_agent' | 'knowledge_graph';

export type InputClass = 'A' | 'B' | 'C';

export type InputClassificationReasonCode =
  | 'HAS_PENDING_QUESTION'
  | 'HAS_DEVICE_AND_SYMPTOM'
  | 'HAS_SYMPTOM_ONLY'
  | 'LOW_INFORMATION'
  | 'NON_TROUBLESHOOT';

export type DecisionReasonCode =
  | 'FINALIZE'
  | 'CLARIFY'
  | 'FALLBACK_NO_CANDIDATE'
  | 'FALLBACK_LOW_CONFIDENCE'
  | 'FALLBACK_CONFLICT'
  | 'FALLBACK_NO_SCENARIO_MATCH'
  | 'PENDING_SCENARIO_UNRESOLVED'
  | 'BUDGET_EXHAUSTED'
  | 'UNKNOWN';

export type MissReasonCode =
  | 'FALLBACK'
  | 'BUDGET_EXHAUSTED'
  | 'LOW_CONFIDENCE'
  | 'NO_CANDIDATE'
  | 'NO_SCENARIO_MATCH';

export type ReviewDraftType =
  | 'miss_prelabel'
  | 'disambiguation_tree'
  | 'intent_expansion'
  | 'scenario_coverage_review'
  | 'prompt_optimization'
  | 'intent_special_optimization_brief';

export type ReviewDraftStatus = 'drafted' | 'in_review' | 'approved' | 'rejected' | 'applied';

export type OpsJobType =
  | 'materialize_miss_queue'
  | 'backtest_run'
  | 'miss_prelabel'
  | 'cluster_miss_cases'
  | 'weekly_report'
  | 'alert_scan';

export type OpsJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export type TurnTopCandidateAudit = {
  goal: string;
  sopId: string;
  sopTitle: string;
  score: number;
};

export type MatchTurnAuditEvent = {
  eventId: string;
  at: string;
  sessionId: string;
  turnIndex: number;
  workflowMode: RuntimeWorkflowMode;
  userMessage: string;
  inputClass: InputClass;
  classificationReasonCodes: InputClassificationReasonCode[];
  pendingQuestionBefore: { scenarioName: string; options: string[] } | null;
  pendingQuestionAfter: { scenarioName: string; options: string[] } | null;
  answeredScenarios: Record<string, string>;
  deviceType: string | null;
  inferredIntent: string;
  intentConfidence: number;
  goalHint: string;
  goalHintConfidence: number;
  goalOptionsCountPassedToIntent?: number | undefined;
  lexicalGoalTop1Score?: number | undefined;
  lexicalGoalGapTop1Top2?: number | undefined;
  intentEvidenceCount?: number | undefined;
  intentEvidenceAnchored?: boolean | undefined;
  structuredFactEnhancementTriggered?: boolean | undefined;
  structuredFactEnhancementLatencyMs?: number | undefined;
  intentGatePassed: boolean | null;
  topCandidates: TurnTopCandidateAudit[];
  topSopGapTop1Top2?: number | undefined;
  scenarioCatalogCountUsed?: number | undefined;
  scenarioFactConflictCount?: number | undefined;
  decisionAction: 'clarify' | 'finalize' | 'fallback';
  decisionConfidence: number;
  decisionReasonCode: DecisionReasonCode;
  decisionReasonCodes: DecisionReasonCode[];
  clarificationInfoGainScore?: number | undefined;
  clarificationSuppressed?: boolean | undefined;
  clarificationSuppressedReason?: 'NONE' | 'NO_QUESTION' | 'LOW_INFO_GAIN' | 'OPTION_COUNT' | 'BUDGET' | undefined;
  finalRecommendation: FinalRecommendation | null;
  clarifyRoundsUsed: number;
  clarifyBudget: number;
  latencyMs: number;
  traceId: string;
  missCandidate: boolean;
  missReasonCodes: MissReasonCode[];
};

export type CreateMatchTurnAuditEventInput = Omit<MatchTurnAuditEvent, 'eventId' | 'at'> & {
  eventId?: string;
  at?: string;
};

export type MissQueueItem = {
  missId: string;
  dedupeKey: string;
  firstSeenAt: string;
  lastSeenAt: string;
  count: number;
  sampleMessages: string[];
  deviceTypes: string[];
  topGoals: Array<{ goal: string; count: number }>;
  reasonCodeDistribution: Record<string, number>;
  labelStatus: 'unreviewed' | 'reviewing' | 'resolved' | 'ignored';
  expertLabelGoal: string | null;
  expertLabelSop: string | null;
  expertNote: string;
  lastPrelabelDraftId: string | null;
  prelabelConfidenceSummary: string | null;
};

export type MissQueueSnapshot = {
  generatedAt: string;
  sourceEventCount: number;
  items: MissQueueItem[];
};

export type OpsJob = {
  jobId: string;
  type: OpsJobType;
  payload: Record<string, unknown>;
  status: OpsJobStatus;
  priority: number;
  idempotencyKey: string | null;
  attempts: number;
  progress: number;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  resultRef: string | null;
  error: string | null;
};

export type ReviewDraft = {
  draftId: string;
  type: ReviewDraftType;
  status: ReviewDraftStatus;
  inputSnapshot: Record<string, unknown>;
  aiOutput: Record<string, unknown>;
  sourceRefs: string[];
  metrics: Record<string, number>;
  createdByJobId: string | null;
  reviewDecision: string | null;
  reviewNote: string | null;
  appliedRef: string | null;
  updatedAt: string;
  createdAt: string;
};

export type BacktestRun = {
  runId: string;
  workflowMode: RuntimeWorkflowMode;
  datasetName: string;
  datasetVersion: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  metrics: Record<string, number>;
  rowCount: number;
  errorCount: number;
  durationMs: number;
  versionSnapshot: Record<string, string>;
  jobId: string | null;
  createdAt: string;
};

export type BacktestRowResult = {
  runId: string;
  rowIndex: number;
  workflowMode: RuntimeWorkflowMode;
  sessionId: string;
  messages: string[];
  expectedGoal: string;
  expectedSopTitle: string;
  expectedSopId: string | null;
  actualGoal: string;
  actualSopTitle: string;
  actualSopId: string;
  decisionAction: 'clarify' | 'finalize' | 'fallback' | '';
  decisionReasonCode: DecisionReasonCode | null;
  goalMatched: boolean | null;
  sopMatched: boolean | null;
  missCandidate: boolean | null;
  clarifyRoundsUsed: number | null;
  latencyMs: number;
  error: string | null;
};

export type BacktestRunDetail = {
  run: BacktestRun;
  rows: BacktestRowResult[];
};

export type AlertEvent = {
  alertId: string;
  ruleKey: string;
  objectKey: string;
  triggeredAt: string;
  status: 'open' | 'suppressed' | 'closed';
  summary: string;
};
