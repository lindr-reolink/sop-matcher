import { Annotation } from '@langchain/langgraph';

import { SopWorkflowState } from './sop-workflow.state';

export type ToolAgentToolName = 'infer_intent' | 'retrieve_goals' | 'extract_scenario_facts' | 'rank_sops';

export const TOOL_AGENT_TOOL_DECLARATIONS: Array<{ name: ToolAgentToolName; description: string }> = [
  {
    name: 'infer_intent',
    description: 'Infer user core intent and constrained goal_hint from conversation context.',
  },
  {
    name: 'retrieve_goals',
    description: 'Retrieve lexical goal candidates and boost candidates using goal hint confidence.',
  },
  {
    name: 'extract_scenario_facts',
    description: 'Extract high-confidence scenario facts from top-goal SOP scenario catalog.',
  },
  {
    name: 'rank_sops',
    description: 'Rank SOP candidates from goal candidates and accumulated scenario slots.',
  },
];

export type ToolAgentWorkflowState = SopWorkflowState & {
  plannedTools: ToolAgentToolName[];
  toolExecutionLog: ToolAgentToolName[];
};

export const ToolAgentWorkflowAnnotation = Annotation.Root({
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
  plannedTools: Annotation<ToolAgentToolName[]>({ reducer: (_x, y) => y, default: () => [] }),
  toolExecutionLog: Annotation<ToolAgentToolName[]>({ reducer: (_x, y) => y, default: () => [] }),
});
