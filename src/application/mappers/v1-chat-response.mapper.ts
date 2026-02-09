import { TurnResult } from '../contracts/chat.contracts';

export function mapTurnResultToV1(result: TurnResult) {
  return {
    sessionId: result.sessionId,
    traceId: result.traceId,
    done: result.done,
    reply: result.reply,
    intent: result.intent,
    pendingQuestion: result.pendingQuestion,
    answeredScenarios: result.answeredScenarios,
    recommendation: result.recommendation,
    topCandidates: result.topCandidates,
    knowledgeSummary: result.knowledgeSummary,
  };
}
