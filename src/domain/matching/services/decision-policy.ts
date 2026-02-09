import { clamp } from '../../../shared/kernel/value-objects';
import { ClarificationQuestion, FinalRecommendation, NextAction, SopCandidate } from '../matching.models';

export const DECISION_RULES = {
  strongScore: 0.58,
  strongGap: 0.08,
  relaxedScore: 0.42,
  relaxedGap: 0.03,
  fallbackLowScore: 0.28,
  topCandidateWindow: 5,
  goalCandidateTopK: 8,
  lexicalGoalTopK: 10,
  intentGoalOptionsTopK: 12,
  sopCandidateTopK: 12,
} as const;

export type DecisionResult = {
  nextAction: NextAction;
  confidence: number;
  recommendation: FinalRecommendation | null;
  clarification: ClarificationQuestion | null;
};

export function decideNextAction(input: {
  sopCandidates: SopCandidate[];
  answeredScenarios: Record<string, string>;
  inferredIntent: string;
  userMessage: string;
  clarification: ClarificationQuestion | null;
}): DecisionResult {
  const rankedCandidates = rankByConflictPreference(input.sopCandidates);
  const top = rankedCandidates[0];
  const second = rankedCandidates[1];

  if (!top) {
    return { nextAction: 'fallback', confidence: 0, recommendation: null, clarification: null };
  }

  const topWindow = rankedCandidates.slice(0, DECISION_RULES.topCandidateWindow);

  if (shouldFallbackForNoSelectedValueMatch(rankedCandidates, input.answeredScenarios)) {
    return { nextAction: 'fallback', confidence: top.score, recommendation: null, clarification: null };
  }

  if (isAllLowOrConflicted(topWindow, DECISION_RULES.fallbackLowScore)) {
    return { nextAction: 'fallback', confidence: top.score, recommendation: null, clarification: null };
  }

  const gap = top.score - (second?.score ?? 0);

  if (shouldFinalize(top, gap, input.clarification)) {
    const recommendation: FinalRecommendation = {
      goal: top.goal,
      sopId: top.sopId,
      sopTitle: top.sopTitle,
      confidence: round(top.score),
      reasoning: [
        `核心意图匹配: ${input.inferredIntent || input.userMessage}`,
        `目标匹配: ${top.goal}`,
        `场景匹配得分: ${round(top.scenarioMatchScore)}`,
        `候选区分度: ${round(gap)}`,
      ],
    };
    return { nextAction: 'finalize', confidence: top.score, recommendation, clarification: null };
  }

  if (input.clarification) {
    return { nextAction: 'clarify', confidence: top.score, recommendation: null, clarification: input.clarification };
  }

  return { nextAction: 'fallback', confidence: top.score, recommendation: null, clarification: null };
}

export function shouldFinalize(top: SopCandidate, gap: number, clarification: ClarificationQuestion | null): boolean {
  const strongEnough =
    top.score >= DECISION_RULES.strongScore &&
    gap >= DECISION_RULES.strongGap &&
    top.conflictScenarios.length === 0 &&
    top.missingScenarios.length === 0;

  const goodEnoughWithoutMoreQuestion =
    !clarification &&
    top.score >= DECISION_RULES.relaxedScore &&
    gap >= DECISION_RULES.relaxedGap &&
    top.conflictScenarios.length === 0;

  return strongEnough || goodEnoughWithoutMoreQuestion;
}

export function shouldFallbackForNoSelectedValueMatch(
  candidates: SopCandidate[],
  answeredScenarios: Record<string, string>,
): boolean {
  const answeredScenarioCount = Object.keys(answeredScenarios).length;
  if (answeredScenarioCount === 0) {
    return false;
  }
  return !candidates.some((candidate) => candidate.matchedScenarioCount > 0);
}

export function isAllLowOrConflicted(candidates: SopCandidate[], minScore: number): boolean {
  return candidates.every((candidate) => candidate.score < minScore || candidate.conflictScenarios.length > 0);
}

export function rankByConflictPreference(candidates: SopCandidate[]): SopCandidate[] {
  const conflictFree = candidates.filter((candidate) => candidate.conflictScenarios.length === 0);
  return conflictFree.length > 0 ? conflictFree : candidates;
}

function round(value: number): number {
  return clamp(Math.round(value * 100) / 100, 0, 1);
}
