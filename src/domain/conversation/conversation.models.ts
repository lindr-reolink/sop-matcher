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

export type ConversationIntentType =
  | 'troubleshoot'
  | 'onboarding'
  | 'meta'
  | 'greeting'
  | 'small_talk'
  | 'other';

export type ConversationProposedAction = 'guide' | 'collect_info' | 'continue_troubleshoot';

export type ConversationPlanResult = {
  intentType: ConversationIntentType;
  proposedAction: ConversationProposedAction;
  confidence: number;
  replyDraft: string;
  evidence: string[];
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

export function formatScenarioQuestion(
  scenarioName: string,
  options: string[],
  input?: { includeIntroduction?: boolean },
): string {
  const optionLines = options.map((option, idx) => `${idx + 1}. ${option}`).join('\n');
  const includeIntroduction = input?.includeIntroduction ?? true;

  const lines = [
    includeIntroduction ? '我是 Reolink 技术支持工程师。' : '',
    '收到，我先确认一个关键信息，这样能更快定位。',
    `请确认：${scenarioName}`,
    optionLines,
    '回复选项文字或序号即可。',
  ];

  return lines.filter(Boolean).join('\n');
}
