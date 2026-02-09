import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync, statSync } from 'fs';

import { KnowledgeRepository } from '../../application/ports/knowledge.repository.port';
import { KnowledgeFile, KnowledgeSnapshot, KnowledgeSummary, SopConfig } from '../../domain/knowledge/knowledge.models';
import { ClarificationQuestion, GoalCandidate, SopCandidate } from '../../domain/matching/matching.models';
import {
  boostGoalCandidates,
  pickBestClarificationQuestion,
  rankGoals,
  rankSops,
} from '../../domain/matching/services/sop-ranking.policy';

@Injectable()
export class FileKnowledgeRepository implements KnowledgeRepository, OnModuleInit {
  private readonly logger = new Logger(FileKnowledgeRepository.name);
  private snapshot: KnowledgeSnapshot | null = null;
  private knowledgePath = '';
  private loadedAt = '';
  private fileMtimeMs = 0;

  constructor(@Inject(ConfigService) private readonly configService: ConfigService) {}

  onModuleInit() {
    this.knowledgePath = this.configService.get<string>('KNOWLEDGE_FILE_PATH') ?? './goal_to_sop_mapping_with_scenarios.json';
    this.reloadFromDisk();
  }

  getSummary(): KnowledgeSummary {
    return this.ensureSnapshot().summary;
  }

  getSopsByGoal(goal: string): SopConfig[] {
    return this.ensureSnapshot().goalToSops[goal] ?? [];
  }

  rankGoals(query: string, topK = 8): GoalCandidate[] {
    return rankGoals(this.ensureSnapshot(), query, topK);
  }

  boostGoalCandidates(
    goalCandidates: GoalCandidate[],
    goalHint: string,
    goalHintConfidence: number,
    topK = 8,
  ): GoalCandidate[] {
    return boostGoalCandidates(this.ensureSnapshot(), goalCandidates, goalHint, goalHintConfidence, topK);
  }

  rankSops(goalCandidates: GoalCandidate[], answeredScenarios: Record<string, string>): SopCandidate[] {
    return rankSops(this.ensureSnapshot(), goalCandidates, answeredScenarios);
  }

  pickBestClarificationQuestion(
    candidates: SopCandidate[],
    answeredScenarios: Record<string, string>,
  ): ClarificationQuestion | null {
    return pickBestClarificationQuestion(candidates, answeredScenarios);
  }

  getMetadata() {
    return {
      path: this.knowledgePath,
      loadedAt: this.loadedAt,
      fileMtimeMs: this.fileMtimeMs,
    };
  }

  private ensureSnapshot(): KnowledgeSnapshot {
    if (!this.snapshot) {
      this.reloadFromDisk();
    }
    return this.snapshot as KnowledgeSnapshot;
  }

  private reloadFromDisk() {
    const text = readFileSync(this.knowledgePath, 'utf-8');
    const file = JSON.parse(text) as KnowledgeFile;
    this.snapshot = {
      summary: file.mapping_info,
      goalToSops: file.goal_to_sops,
      goals: Object.keys(file.goal_to_sops),
    };
    this.fileMtimeMs = statSync(this.knowledgePath).mtimeMs;
    this.loadedAt = new Date().toISOString();
    this.logger.log(
      `Knowledge loaded from ${this.knowledgePath}, goals=${this.snapshot.goals.length}, loadedAt=${this.loadedAt}`,
    );
  }
}
