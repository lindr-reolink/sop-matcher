import { Inject, Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync } from 'fs';

import { GoalCandidate, KnowledgeFile, ScenarioConfig, SopCandidate, SopConfig } from './knowledge.types';

@Injectable()
export class KnowledgeService implements OnModuleInit {
  private knowledge!: KnowledgeFile;
  private goals: string[] = [];

  constructor(@Inject(ConfigService) private readonly configService: ConfigService) {}

  onModuleInit() {
    const knowledgePath = this.configService.get<string>('KNOWLEDGE_FILE_PATH')!;
    const text = readFileSync(knowledgePath, 'utf-8');
    this.knowledge = JSON.parse(text) as KnowledgeFile;
    this.goals = Object.keys(this.knowledge.goal_to_sops);
  }

  getSummary() {
    return this.knowledge.mapping_info;
  }

  getSopsByGoal(goal: string): SopConfig[] {
    return this.knowledge.goal_to_sops[goal] ?? [];
  }

  rankGoals(query: string, topK = 8): GoalCandidate[] {
    const cleaned = normalize(query);

    const ranked = this.goals
      .map((goal) => ({
        goal,
        score: scoreTextSimilarity(cleaned, normalize(goal)),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);

    return ranked;
  }

  boostGoalCandidates(
    goalCandidates: GoalCandidate[],
    goalHint: string,
    goalHintConfidence: number,
    topK = 8,
  ): GoalCandidate[] {
    if (!goalHint || !this.goals.includes(goalHint)) {
      return goalCandidates.slice(0, topK);
    }

    const map = new Map(goalCandidates.map((item) => [item.goal, item.score]));
    const baseline = map.get(goalHint) ?? Math.max(goalCandidates[0]?.score ?? 0.25, 0.25);
    const boosted = clamp(baseline + clamp(goalHintConfidence, 0, 1) * 0.4 + 0.12, 0, 1);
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

  rankSops(goalCandidates: GoalCandidate[], answeredScenarios: Record<string, string>): SopCandidate[] {
    const output: SopCandidate[] = [];

    for (const goalCandidate of goalCandidates) {
      const sops = this.knowledge.goal_to_sops[goalCandidate.goal] ?? [];

      for (const sop of sops) {
        const scenarioResult = scoreScenarioMatch(sop, answeredScenarios);
        let score = goalCandidate.score * 0.58 + scenarioResult.score * 0.42;
        if (scenarioResult.conflicts.length > 0) {
          // Strongly down-rank SOPs that conflict with selected_value.
          score *= 0.14;
        } else if (scenarioResult.matched.length > 0 && scenarioResult.missing.length > 0) {
          // Encourage continuing slot filling on the same SOP path.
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

  pickBestClarificationQuestion(candidates: SopCandidate[], answeredScenarios: Record<string, string>) {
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

    // Goal -> SOP -> scenarios order: prioritize missing scenarios of the current top consistent SOP.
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
    const scenarioStats: Record<
      string,
      { score: number; options: Set<string>; optionVotes: Map<string, number>; sampleOrder: number }
    > = {};

    for (const candidate of topCandidates) {
      for (const scenario of candidate.requiredScenarios) {
        if (answeredScenarios[scenario.scenario_name]) {
          continue;
        }

        const stat =
          scenarioStats[scenario.scenario_name] ??
          {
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

function setIntersectionSize(a: Set<string>, b: Set<string>) {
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

function clamp(value: number, min: number, max: number) {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}
