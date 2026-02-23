import { KnowledgeSnapshot, ScenarioConfig, SopConfig } from '../../knowledge/knowledge.models';
import { clamp } from '../../../shared/kernel/value-objects';
import { ClarificationQuestion, GoalCandidate, SopCandidate } from '../matching.models';

export function rankGoals(snapshot: KnowledgeSnapshot, query: string, topK = 8): GoalCandidate[] {
  const cleaned = normalize(expandGoalRankingQuery(query));

  return snapshot.goals
    .map((goal) => ({
      goal,
      score: scoreTextSimilarity(cleaned, normalize(goal)),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

function expandGoalRankingQuery(query: string): string {
  const raw = String(query ?? '');
  const lower = raw.toLowerCase();
  const expansions: string[] = [];

  // Startup / power-on aliases: avoid misrouting "can't start" to generic connection goals.
  const startupLike =
    /\bcant\s*start/i.test(lower) ||
    /\bcan't\s*start/i.test(lower) ||
    /\bcannot\s*start/i.test(lower) ||
    /\bwon'?t\s*start/i.test(lower) ||
    /\bnot\s*start(?:ing)?\b/i.test(lower) ||
    /\bcant\s*starting/i.test(lower) ||
    /\bpower\s*on\b/i.test(lower) ||
    /\bwon'?t\s*power\s*on\b/i.test(lower) ||
    /\bno\s*power\b/i.test(lower) ||
    /\bnot\s*turn(?:ing)?\s*on\b/i.test(lower);

  if (startupLike) {
    expansions.push('不能开机', '无法开机', '无法启动', '开不了机', 'power on failure');
  }

  return expansions.length > 0 ? `${raw} ${expansions.join(' ')}` : raw;
}

export function boostGoalCandidates(
  snapshot: KnowledgeSnapshot,
  goalCandidates: GoalCandidate[],
  goalHint: string,
  goalHintConfidence: number,
  topK = 8,
): GoalCandidate[] {
  const normalizedConfidence = clamp(goalHintConfidence, 0, 1);
  if (!goalHint || !snapshot.goals.includes(goalHint) || normalizedConfidence < 0.55) {
    return goalCandidates.slice(0, topK);
  }

  const map = new Map(goalCandidates.map((item) => [item.goal, item.score]));
  const baseline = map.get(goalHint) ?? 0;
  const boosted = clamp(Math.max(baseline, normalizedConfidence), 0, 1);
  map.set(goalHint, boosted);

  const reranked = Array.from(map.entries())
    .map(([goal, score]) => ({ goal, score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  if (!reranked.find((item) => item.goal === goalHint)) {
    reranked.unshift({ goal: goalHint, score: boosted });
  }

  return reranked.slice(0, topK);
}

export function rankSops(
  snapshot: KnowledgeSnapshot,
  goalCandidates: GoalCandidate[],
  answeredScenarios: Record<string, string>,
): SopCandidate[] {
  const output: SopCandidate[] = [];

  for (const goalCandidate of goalCandidates) {
    const sops = snapshot.goalToSops[goalCandidate.goal] ?? [];

    for (const sop of sops) {
      const scenarioResult = scoreScenarioMatch(sop, answeredScenarios);
      let score = goalCandidate.score * 0.58 + scenarioResult.score * 0.42;
      if (scenarioResult.conflicts.length > 0) {
        score *= 0.14;
      } else if (scenarioResult.matched.length > 0 && scenarioResult.missing.length > 0) {
        score = clamp(score + 0.08, 0, 1);
      }

      output.push({
        goal: goalCandidate.goal,
        sopId: sop.sop_id,
        sopTitle: sop.sop_title,
        remark: sop.remark,
        score,
        scenarioMatchScore: scenarioResult.score,
        matchedScenarioCount: scenarioResult.matched.length,
        conflictScenarioCount: scenarioResult.conflicts.length,
        matchedScenarios: scenarioResult.matched,
        missingScenarios: scenarioResult.missing,
        conflictScenarios: scenarioResult.conflicts,
        requiredScenarios: sop.scenarios,
      });
    }
  }

  return output.sort((a, b) => b.score - a.score);
}

export function pickBestClarificationQuestion(
  candidates: SopCandidate[],
  answeredScenarios: Record<string, string>,
): ClarificationQuestion | null {
  const consistentCandidates = candidates
    .filter((candidate) => candidate.conflictScenarioCount === 0)
    .sort((a, b) => b.score - a.score);

  const partialMatched = candidates
    .filter((candidate) => candidate.conflictScenarioCount === 0)
    .filter((candidate) => candidate.matchedScenarioCount > 0 && candidate.missingScenarios.length > 0)
    .sort((a, b) => b.score - a.score);

  if (partialMatched.length > 0) {
    const target = partialMatched[0];
    const nextMissing = [...target.missingScenarios].sort((a, b) => a.scenario_number - b.scenario_number)[0];
    if (nextMissing) {
      return {
        name: nextMissing.scenario_name,
        options: Array.from(new Set([...(nextMissing.available_options ?? []), nextMissing.selected_value])),
        score: target.score + 0.2,
        sampleOrder: nextMissing.scenario_number,
      };
    }
  }

  const topSop = consistentCandidates[0];
  if (topSop && topSop.missingScenarios.length > 0) {
    const nextMissing = [...topSop.missingScenarios].sort((a, b) => a.scenario_number - b.scenario_number)[0];
    if (nextMissing) {
      return {
        name: nextMissing.scenario_name,
        options: Array.from(new Set([...(nextMissing.available_options ?? []), nextMissing.selected_value])),
        score: topSop.score + 0.1,
        sampleOrder: nextMissing.scenario_number,
      };
    }
  }

  const topCandidates = consistentCandidates.slice(0, 5);
  const scenarioStats: Record<string, { score: number; options: Set<string>; optionVotes: Map<string, number>; sampleOrder: number }> = {};

  for (const candidate of topCandidates) {
    for (const scenario of candidate.requiredScenarios) {
      if (answeredScenarios[scenario.scenario_name]) {
        continue;
      }

      const stat = scenarioStats[scenario.scenario_name] ?? {
        score: 0,
        options: new Set<string>(),
        optionVotes: new Map<string, number>(),
        sampleOrder: scenario.scenario_number,
      };

      stat.score += candidate.score;
      stat.options.add(scenario.selected_value);
      for (const option of scenario.available_options ?? []) {
        stat.options.add(option);
      }
      const prevVotes = stat.optionVotes.get(scenario.selected_value) ?? 0;
      stat.optionVotes.set(scenario.selected_value, prevVotes + candidate.score);
      scenarioStats[scenario.scenario_name] = stat;
    }
  }

  const rankedScenarios = Object.entries(scenarioStats)
    .map(([name, stat]) => {
      const separability = stat.optionVotes.size <= 1 ? 0 : stat.optionVotes.size / Math.max(topCandidates.length, 1);
      return {
        name,
        options: Array.from(stat.options),
        score: stat.score * (1 + separability),
        sampleOrder: stat.sampleOrder,
      };
    })
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }
      return a.sampleOrder - b.sampleOrder;
    });

  return rankedScenarios[0] ?? null;
}

function scoreScenarioMatch(sop: SopConfig, answeredScenarios: Record<string, string>) {
  if (!sop.scenarios || sop.scenarios.length === 0) {
    return {
      score: 0.2,
      matched: [] as ScenarioConfig[],
      missing: [] as ScenarioConfig[],
      conflicts: [] as ScenarioConfig[],
    };
  }

  let matched = 0;
  let conflicts = 0;
  const matchedList: ScenarioConfig[] = [];
  const missing: ScenarioConfig[] = [];
  const conflictList: ScenarioConfig[] = [];

  for (const scenario of sop.scenarios) {
    const answeredValue = answeredScenarios[scenario.scenario_name];
    if (!answeredValue) {
      missing.push(scenario);
      continue;
    }

    if (normalize(answeredValue) === normalize(scenario.selected_value)) {
      matched += 1;
      matchedList.push(scenario);
    } else {
      conflicts += 1;
      conflictList.push(scenario);
    }
  }

  const total = sop.scenarios.length;
  const raw = (matched - conflicts * 0.8 + total * 0.35) / Math.max(total, 1);

  return {
    score: clamp(raw, 0, 1),
    matched: matchedList,
    missing,
    conflicts: conflictList,
  };
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[，。！？,.!?、:：;；"'“”‘’()（）\[\]{}]/g, '');
}

function scoreTextSimilarity(a: string, b: string): number {
  if (!a || !b) {
    return 0;
  }
  if (a === b) {
    return 1;
  }

  const aBigrams = buildBigrams(a);
  const bBigrams = buildBigrams(b);
  const intersection = setIntersectionSize(aBigrams, bBigrams);
  const dice = (2 * intersection) / Math.max(aBigrams.size + bBigrams.size, 1);

  const includesBoost = a.includes(b) || b.includes(a) ? 0.2 : 0;
  const keywordBoost = textOverlapRatio(a, b) * 0.25;

  return clamp(dice * 0.75 + includesBoost + keywordBoost, 0, 1);
}

function buildBigrams(text: string): Set<string> {
  const grams = new Set<string>();
  if (text.length < 2) {
    grams.add(text);
    return grams;
  }

  for (let i = 0; i < text.length - 1; i += 1) {
    grams.add(text.slice(i, i + 2));
  }

  return grams;
}

function setIntersectionSize(a: Set<string>, b: Set<string>): number {
  let count = 0;
  for (const item of a) {
    if (b.has(item)) {
      count += 1;
    }
  }
  return count;
}

function textOverlapRatio(a: string, b: string): number {
  if (!a || !b) {
    return 0;
  }

  const short = a.length <= b.length ? a : b;
  const long = a.length <= b.length ? b : a;

  let hits = 0;
  for (const char of short) {
    if (long.includes(char)) {
      hits += 1;
    }
  }

  return hits / Math.max(short.length, 1);
}
