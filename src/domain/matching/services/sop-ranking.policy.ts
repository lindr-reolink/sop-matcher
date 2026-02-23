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
    const hasExplicitConnectionFailure =
      /\boffline\b/i.test(lower) ||
      /\bconnect(?:ion)?\b/i.test(lower) ||
      /\bcan'?t\s*(?:connect|add|access|reach)\b/i.test(lower) ||
      /连不上|无法连接|离线|无法添加|不能被连接/.test(raw);

    if (!hasExplicitConnectionFailure) {
      expansions.push('不能开机', '无法开机', '无法启动', '开不了机', 'power on failure');
    }
  }

  const connectionLike =
    /\boffline\b/i.test(lower) ||
    /\bdisconnect(?:ed)?\b/i.test(lower) ||
    /\bcan'?t\s*(?:connect|add|access|reach)\b/i.test(lower) ||
    /\bnot\s*(?:connecting|connected|reachable)\b/i.test(lower) ||
    /连不上|无法连接|离线|无法添加|不能被连接|找不到设备/.test(raw);
  if (connectionLike) {
    expansions.push('不能被连接', '无法连接', '离线', 'network connection failure');
  }

  const videoPreviewLike =
    /\bblack\s*screen\b/i.test(lower) ||
    /\bno\s*video\b/i.test(lower) ||
    /\bno\s*image\b/i.test(lower) ||
    /\bpreview\b/i.test(lower) ||
    /\bcan'?t\s*view\b/i.test(lower) ||
    /黑屏|无画面|看不到画面|预览|打不开画面/.test(raw);
  if (videoPreviewLike) {
    expansions.push('无画面', '预览异常', '黑屏', 'video preview issue');
  }

  const recordingLike =
    /\bcan'?t\s*record\b/i.test(lower) ||
    /\bno\s*record(?:ing)?\b/i.test(lower) ||
    /\bplayback\b/i.test(lower) ||
    /\bno\s*playback\b/i.test(lower) ||
    /不能录像|无法录像|没有录像|无回放|回放找不到/.test(raw);
  if (recordingLike) {
    expansions.push('不能录像', '无回放', '录像异常', 'recording failure');
  }

  const chargingLike =
    /\bcharg(?:e|ing)\b/i.test(lower) ||
    /\bbattery\b/i.test(lower) ||
    /\bdrain(?:ing)?\b/i.test(lower) ||
    /充不了电|无法充电|续航|耗电快|电池/.test(raw);
  if (chargingLike) {
    expansions.push('充电异常', '电池异常', '续航异常', 'battery charging issue');
  }

  if (startupLike && /\bbut\b/i.test(lower) && connectionLike) {
    expansions.push('无法连接', '离线');
  }

  const deduped = Array.from(new Set(expansions.filter(Boolean)));
  return deduped.length > 0 ? `${raw} ${deduped.join(' ')}` : raw;
}

export function boostGoalCandidates(
  snapshot: KnowledgeSnapshot,
  goalCandidates: GoalCandidate[],
  goalHint: string,
  _goalHintConfidence: number,
  topK = 8,
): GoalCandidate[] {
  if (!goalHint || !snapshot.goals.includes(goalHint)) {
    return goalCandidates.slice(0, topK);
  }

  const goalHintRank = goalCandidates.findIndex((item) => item.goal === goalHint);
  if (goalHintRank < 0 || goalHintRank > 4) {
    return goalCandidates.slice(0, topK);
  }

  const map = new Map(goalCandidates.map((item) => [item.goal, item.score]));
  const baseline = map.get(goalHint) ?? 0;
  const lexicalTopScore = goalCandidates[0]?.score ?? baseline;
  const boosted =
    goalHintRank === 0
      ? clamp(Math.max(baseline, lexicalTopScore + 0.08), 0, 1)
      : clamp(Math.max(baseline, baseline + 0.04), 0, 1);
  map.set(goalHint, boosted);

  const reranked = Array.from(map.entries())
    .map(([goal, score]) => ({ goal, score }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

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
  const topCandidates = consistentCandidates.slice(0, 5);

  if (partialMatched.length > 0) {
    const target = partialMatched[0];
    const nextMissing = [...target.missingScenarios].sort((a, b) => a.scenario_number - b.scenario_number)[0];
    if (nextMissing) {
      const disambiguationOptions = collectCandidateSelectedValueOptions(topCandidates, nextMissing.scenario_name);
      const options =
        disambiguationOptions.length >= 2
          ? disambiguationOptions
          : Array.from(new Set([...(nextMissing.available_options ?? []), nextMissing.selected_value]));
      const candidateCoverage = computeCandidateCoverage(nextMissing.scenario_name, topCandidates);
      const infoGainScore = computeInfoGainScore({
        coverage: candidateCoverage,
        optionVotesSize: Math.max(disambiguationOptions.length, new Set(options).size > 1 ? 2 : 1),
        candidateCount: Math.max(topCandidates.length, 1),
        optionCount: options.length,
      });
      return {
        name: nextMissing.scenario_name,
        options,
        score: target.score + 0.2,
        infoGainScore,
        candidateCoverage,
        optionCount: options.length,
        sampleOrder: nextMissing.scenario_number,
      };
    }
  }
  const scenarioStats: Record<
    string,
    {
      score: number;
      optionVotes: Map<string, number>;
      sampleOrder: number;
      candidateRefs: Set<string>;
    }
  > = {};

  for (const candidate of topCandidates) {
    for (const scenario of candidate.requiredScenarios) {
      if (answeredScenarios[scenario.scenario_name]) {
        continue;
      }

      const stat = scenarioStats[scenario.scenario_name] ?? {
        score: 0,
        optionVotes: new Map<string, number>(),
        sampleOrder: scenario.scenario_number,
        candidateRefs: new Set<string>(),
      };

      stat.score += candidate.score;
      stat.candidateRefs.add(candidate.sopId);
      const prevVotes = stat.optionVotes.get(scenario.selected_value) ?? 0;
      stat.optionVotes.set(scenario.selected_value, prevVotes + candidate.score);
      scenarioStats[scenario.scenario_name] = stat;
    }
  }

  const rankedScenarios = Object.entries(scenarioStats)
    .map(([name, stat]) => {
      const sortedOptions = Array.from(stat.optionVotes.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([value]) => value);
      const optionCount = sortedOptions.length;
      const candidateRefCount = stat.candidateRefs.size;
      const separability = stat.optionVotes.size <= 1 ? 0 : stat.optionVotes.size / Math.max(topCandidates.length, 1);
      const coverage = clamp(
        stat.score /
          Math.max(
            topCandidates.reduce((sum, candidate) => sum + candidate.score, 0),
            0.0001,
          ),
        0,
        1,
      );
      const infoGainScore = computeInfoGainScore({
        coverage,
        optionVotesSize: stat.optionVotes.size,
        candidateCount: Math.max(topCandidates.length, 1),
        optionCount,
      });
      const isDisambiguationQuestion = candidateRefCount >= 2 && stat.optionVotes.size >= 2;
      return {
        name,
        options: sortedOptions,
        score: stat.score * (1 + separability) * optionPenalty(optionCount),
        infoGainScore,
        candidateCoverage: coverage,
        optionCount,
        isDisambiguationQuestion,
        sampleOrder: stat.sampleOrder,
      };
    })
    .filter((item) => item.isDisambiguationQuestion)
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

function computeCandidateCoverage(scenarioName: string, candidates: SopCandidate[]): number {
  if (candidates.length === 0) {
    return 0;
  }

  const totalScore = candidates.reduce((sum, candidate) => sum + candidate.score, 0);
  if (totalScore <= 0) {
    return 0;
  }

  const coveredScore = candidates.reduce((sum, candidate) => {
    const hasScenario = candidate.requiredScenarios.some((scenario) => scenario.scenario_name === scenarioName);
    return sum + (hasScenario ? candidate.score : 0);
  }, 0);

  return clamp(coveredScore / totalScore, 0, 1);
}

function collectCandidateSelectedValueOptions(candidates: SopCandidate[], scenarioName: string): string[] {
  const votes = new Map<string, number>();
  for (const candidate of candidates) {
    const scenario = candidate.requiredScenarios.find((item) => item.scenario_name === scenarioName);
    if (!scenario) {
      continue;
    }
    votes.set(scenario.selected_value, (votes.get(scenario.selected_value) ?? 0) + candidate.score);
  }

  return Array.from(votes.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([value]) => value);
}

function computeInfoGainScore(input: {
  coverage: number;
  optionVotesSize: number;
  candidateCount: number;
  optionCount: number;
}): number {
  const separability =
    input.optionVotesSize <= 1 ? 0 : clamp(input.optionVotesSize / Math.max(input.candidateCount, 1), 0, 1);
  const blended = input.coverage * 0.55 + separability * 0.45;
  return clamp(blended * optionPenalty(input.optionCount), 0, 1);
}

function optionPenalty(optionCount: number): number {
  if (optionCount <= 6) {
    return 1;
  }
  return clamp(1 - (optionCount - 6) * 0.12, 0.4, 1);
}
