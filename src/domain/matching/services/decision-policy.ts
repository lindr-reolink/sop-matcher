import { clamp } from '../../../shared/kernel/value-objects';
import { ClarificationQuestion, FinalRecommendation, NextAction, SopCandidate } from '../matching.models';
import { DecisionReasonCode } from '../../ops/ops.models';

export const DECISION_RULES = {
  strongScore: 0.56,
  strongGap: 0.07,
  relaxedScore: 0.5,
  relaxedGap: 0.06,
  fallbackLowScore: 0.3,
  clarificationMinInfoGain: 0.12,
  clarificationMinOptions: 2,
  clarificationMaxOptions: 6,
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
  reasonCode: DecisionReasonCode;
  reasonCodes: DecisionReasonCode[];
};

export function decideNextAction(input: {
  sopCandidates: SopCandidate[];
  answeredScenarios: Record<string, string>;
  inferredIntent: string;
  userMessage: string;
  clarification: ClarificationQuestion | null;
  clarifyRoundsUsed?: number;
  clarifyBudget?: number;
}): DecisionResult {
  const rankedCandidates = rankByConflictPreference(input.sopCandidates);
  const top = rankedCandidates[0];
  const second = rankedCandidates[1];

  if (!top) {
    return withReason(
      { nextAction: 'fallback', confidence: 0, recommendation: null, clarification: null },
      'FALLBACK_NO_CANDIDATE',
    );
  }

  const topWindow = rankedCandidates.slice(0, DECISION_RULES.topCandidateWindow);

  if (shouldFallbackForNoSelectedValueMatch(rankedCandidates, input.answeredScenarios)) {
    return withReason(
      { nextAction: 'fallback', confidence: top.score, recommendation: null, clarification: null },
      'FALLBACK_NO_SCENARIO_MATCH',
    );
  }

  if (shouldDirectFinalizeForNoScenarioSop(top)) {
    const recommendation: FinalRecommendation = {
      goal: top.goal,
      sopId: top.sopId,
      sopTitle: top.sopTitle,
      confidence: round(top.score),
      reasoning: [
        `核心意图匹配: ${input.inferredIntent || input.userMessage}`,
        `目标匹配: ${top.goal}`,
        '该目标下命中的 SOP 无场景约束，直接返回排障步骤',
      ],
    };
    return withReason(
      { nextAction: 'finalize', confidence: top.score, recommendation, clarification: null },
      'FINALIZE',
    );
  }

  if (isAllLowOrConflicted(topWindow, DECISION_RULES.fallbackLowScore)) {
    const allConflicted = topWindow.every((candidate) => candidate.conflictScenarios.length > 0);
    return withReason(
      { nextAction: 'fallback', confidence: top.score, recommendation: null, clarification: null },
      allConflicted ? 'FALLBACK_CONFLICT' : 'FALLBACK_LOW_CONFIDENCE',
    );
  }

  const gap = top.score - (second?.score ?? 0);
  const clarificationUsable = isClarificationUsable(input.clarification, input.clarifyRoundsUsed, input.clarifyBudget);

  if (shouldFinalize(top, gap, input.clarification, clarificationUsable)) {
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
    return withReason(
      { nextAction: 'finalize', confidence: top.score, recommendation, clarification: null },
      'FINALIZE',
    );
  }

  if (input.clarification && clarificationUsable) {
    return withReason(
      { nextAction: 'clarify', confidence: top.score, recommendation: null, clarification: input.clarification },
      'CLARIFY',
    );
  }

  const fallbackReason = top.conflictScenarios.length > 0 ? 'FALLBACK_CONFLICT' : 'FALLBACK_LOW_CONFIDENCE';
  return withReason(
    { nextAction: 'fallback', confidence: top.score, recommendation: null, clarification: null },
    fallbackReason,
  );
}

export function shouldFinalize(
  top: SopCandidate,
  gap: number,
  clarification: ClarificationQuestion | null,
  clarificationUsable = isClarificationUsable(clarification),
): boolean {
  const strongEnough =
    top.score >= DECISION_RULES.strongScore &&
    gap >= DECISION_RULES.strongGap &&
    top.conflictScenarios.length === 0 &&
    top.missingScenarios.length === 0;

  const goodEnoughWithoutMoreQuestion =
    !clarificationUsable &&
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

function isClarificationUsable(
  clarification: ClarificationQuestion | null,
  clarifyRoundsUsed = 0,
  clarifyBudget = Number.POSITIVE_INFINITY,
): boolean {
  if (!clarification) {
    return false;
  }

  if (clarifyRoundsUsed >= clarifyBudget) {
    return false;
  }

  const optionCount = clarification.optionCount || clarification.options.length;
  if (optionCount < DECISION_RULES.clarificationMinOptions || optionCount > DECISION_RULES.clarificationMaxOptions) {
    return false;
  }

  const infoGainScore = Number.isFinite(clarification.infoGainScore) ? clarification.infoGainScore : 1;
  return infoGainScore >= DECISION_RULES.clarificationMinInfoGain;
}

function shouldDirectFinalizeForNoScenarioSop(top: SopCandidate): boolean {
  return top.conflictScenarios.length === 0 && top.requiredScenarios.length === 0 && top.missingScenarios.length === 0;
}

function withReason(
  result: Omit<DecisionResult, 'reasonCode' | 'reasonCodes'>,
  reasonCode: DecisionReasonCode,
  reasonCodes?: DecisionReasonCode[],
): DecisionResult {
  return {
    ...result,
    reasonCode,
    reasonCodes: reasonCodes ?? [reasonCode],
  };
}
