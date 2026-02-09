import { KnowledgeSummary, SopConfig } from '../../domain/knowledge/knowledge.models';
import { ClarificationQuestion, GoalCandidate, SopCandidate } from '../../domain/matching/matching.models';

export interface KnowledgeRepository {
  getSummary(): KnowledgeSummary;
  getSopsByGoal(goal: string): SopConfig[];
  rankGoals(query: string, topK?: number): GoalCandidate[];
  boostGoalCandidates(
    goalCandidates: GoalCandidate[],
    goalHint: string,
    goalHintConfidence: number,
    topK?: number,
  ): GoalCandidate[];
  rankSops(goalCandidates: GoalCandidate[], answeredScenarios: Record<string, string>): SopCandidate[];
  pickBestClarificationQuestion(
    candidates: SopCandidate[],
    answeredScenarios: Record<string, string>,
  ): ClarificationQuestion | null;
}
