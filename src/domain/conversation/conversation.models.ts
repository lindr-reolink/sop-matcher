import { FinalRecommendation, GoalCandidate, NextAction, SopCandidate } from '../matching/matching.models';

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

export type ConversationSessionState = {
  sessionId: string;
  conversation: ConversationTurn[];
  answeredScenarios: Record<string, string>;
  pendingQuestion: PendingQuestion | null;
  inferredIntent: string;
  intentConfidence: number;
  intentEvidence: string[];
  goalHint: string;
  goalHintConfidence: number;
  goalCandidates: GoalCandidate[];
  sopCandidates: SopCandidate[];
  nextAction: NextAction;
  responseText: string;
  done: boolean;
  finalRecommendation: FinalRecommendation | null;
  confidence: number;
};

export function appendAssistantTurn(
  state: Pick<ConversationSessionState, 'conversation'>,
  content: string,
): ConversationTurn[] {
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
