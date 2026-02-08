import { ScenarioConfig, GoalCandidate, SopCandidate } from '../knowledge/knowledge.types';

export type ConversationTurn = {
  role: 'user' | 'assistant';
  content: string;
  at: string;
};

export type PendingQuestion = {
  scenarioName: string;
  options: string[];
  askedAt: string;
};

export type FinalRecommendation = {
  goal: string;
  sopId: string;
  sopTitle: string;
  confidence: number;
  reasoning: string[];
};

export type NextAction = 'clarify' | 'finalize' | 'fallback';

export type SopWorkflowState = {
  sessionId: string;
  trace: any;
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

export function appendAssistantTurn(state: SopWorkflowState, content: string): ConversationTurn[] {
  const turn: ConversationTurn = {
    role: 'assistant',
    content,
    at: new Date().toISOString(),
  };

  return [...state.conversation, turn];
}

export function formatScenarioQuestion(scenarioName: string, options: string[]): string {
  const optionLines = options.map((option, idx) => `${idx + 1}. ${option}`).join('\n');

  return [
    `我是 Reolink 技术支持工程师。为了精准定位问题，请确认：${scenarioName}。`,
    optionLines,
    '请直接回复选项内容，或回复序号。',
  ].join('\n');
}

export function dedupeScenarios(scenarios: ScenarioConfig[]): ScenarioConfig[] {
  const seen = new Set<string>();
  const output: ScenarioConfig[] = [];

  for (const scenario of scenarios) {
    const key = `${scenario.scenario_name}::${scenario.selected_value}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    output.push(scenario);
  }

  return output;
}
