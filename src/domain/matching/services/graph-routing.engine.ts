import { KnowledgeGraphIndex } from '../../knowledge/knowledge-graph-index';
import { Goal, Sop } from '../../knowledge/graph.models';
import { normalizeForMatch } from '../../../shared/kernel/value-objects';

export type GraphRoutingInput = {
  goalText: string | null;
  goalHint: string | null;
  deviceType: string | null;
  answeredScenarios: Record<string, string>;
};

export type SopCandidateResult = {
  goalId: string;
  goalText: string;
  sopId: string;
  sopDbId: string;
  sopTitle: string;
  deviceType: string;
  score: number;
  matchedCount: number;
  conflictCount: number;
  missingCount: number;
  totalRules: number;
};

export type GraphRoutingResult = {
  candidates: SopCandidateResult[];
  deviceTypeRequired: boolean;
  deviceTypeCoverage: Record<string, number>;
};

export function routeCandidates(index: KnowledgeGraphIndex, input: GraphRoutingInput): GraphRoutingResult {
  // 1. Find matching goals
  const matchedGoals = findMatchingGoals(index, input.goalText, input.goalHint);
  if (matchedGoals.length === 0) {
    return { candidates: [], deviceTypeRequired: false, deviceTypeCoverage: {} };
  }

  // 2. Collect all candidate SOPs across matched goals
  const rawCandidates: SopCandidateResult[] = [];
  for (const goal of matchedGoals) {
    const sopIds = index.getSopIdsForGoal(goal.id);
    for (const sopDbId of sopIds) {
      const sop = index.sopsById.get(sopDbId);
      if (!sop) continue;

      // Device type filter
      if (input.deviceType && sop.deviceType !== 'unknown' && sop.deviceType !== input.deviceType) {
        continue;
      }

      const result = scoreSopCandidate(index, goal, sop, input.answeredScenarios);
      rawCandidates.push(result);
    }
  }

  // 3. Remove conflicted and sort by score
  const nonConflicted = rawCandidates.filter((c) => c.conflictCount === 0);
  const candidates = (nonConflicted.length > 0 ? nonConflicted : rawCandidates)
    .sort((a, b) => b.score - a.score);

  // 4. Compute device type distribution
  const deviceTypeCoverage: Record<string, number> = {};
  for (const c of candidates) {
    deviceTypeCoverage[c.deviceType] = (deviceTypeCoverage[c.deviceType] ?? 0) + 1;
  }

  const deviceTypeRequired =
    !input.deviceType && Object.keys(deviceTypeCoverage).filter((k) => k !== 'unknown').length >= 2;

  return { candidates, deviceTypeRequired, deviceTypeCoverage };
}

function findMatchingGoals(index: KnowledgeGraphIndex, goalText: string | null, goalHint: string | null): Goal[] {
  const goals: Goal[] = [];

  // Exact match on goalText
  if (goalText) {
    const exact = index.goalsByText.get(goalText);
    if (exact) goals.push(exact);
  }

  // Exact match on goalHint (if different from goalText)
  if (goalHint && goalHint !== goalText) {
    const hintMatch = index.goalsByText.get(goalHint);
    if (hintMatch && !goals.some((g) => g.id === hintMatch.id)) {
      goals.push(hintMatch);
    }
  }

  // If no exact matches, try fuzzy matching on all goals
  if (goals.length === 0 && (goalText || goalHint)) {
    const query = goalText || goalHint || '';
    const fuzzy = fuzzyMatchGoals(index, query, 3);
    goals.push(...fuzzy);
  }

  return goals;
}

function fuzzyMatchGoals(index: KnowledgeGraphIndex, query: string, topK: number): Goal[] {
  const normalizedQuery = normalizeForMatch(query);
  if (!normalizedQuery) return [];

  const scored: Array<{ goal: Goal; score: number }> = [];
  for (const goalText of index.allGoalTexts) {
    const goal = index.goalsByText.get(goalText)!;
    const score = overlapScore(normalizedQuery, normalizeForMatch(goalText));
    if (score >= 0.35) {
      scored.push({ goal, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((s) => s.goal);
}

function scoreSopCandidate(
  index: KnowledgeGraphIndex,
  goal: Goal,
  sop: Sop,
  answeredScenarios: Record<string, string>,
): SopCandidateResult {
  const rules = index.getRulesForGoalSop(goal.id, sop.id);
  const totalRules = rules.length;

  let matchedCount = 0;
  let conflictCount = 0;
  let missingCount = 0;

  for (const rule of rules) {
    const dim = index.dimensionsById.get(rule.dimensionId);
    if (!dim) continue;

    const answeredValue = answeredScenarios[dim.dimensionName];
    if (!answeredValue) {
      missingCount++;
      continue;
    }

    const requiredOpt = index.optionsById.get(rule.requiredOptionId);
    if (!requiredOpt) {
      missingCount++;
      continue;
    }

    if (normalizeForMatch(answeredValue) === normalizeForMatch(requiredOpt.optionValue)) {
      matchedCount++;
    } else {
      conflictCount++;
    }
  }

  const score = totalRules === 0
    ? 0.5
    : (matchedCount - conflictCount * 0.9) / totalRules;

  return {
    goalId: goal.id,
    goalText: goal.goalText,
    sopId: sop.sopId,
    sopDbId: sop.id,
    sopTitle: sop.sopTitle,
    deviceType: sop.deviceType,
    score,
    matchedCount,
    conflictCount,
    missingCount,
    totalRules,
  };
}

function overlapScore(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  let hit = 0;
  for (const char of a) {
    if (b.includes(char)) hit++;
  }
  return hit / Math.max(Math.min(a.length, b.length), 1);
}
