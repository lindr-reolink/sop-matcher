import { ScenarioConfig } from '../knowledge/knowledge.models';

export type GoalCandidate = {
  goal: string;
  score: number;
};

export type SopCandidate = {
  goal: string;
  sopId: string;
  sopTitle: string;
  remark: string;
  score: number;
  scenarioMatchScore: number;
  matchedScenarioCount: number;
  conflictScenarioCount: number;
  missingScenarios: ScenarioConfig[];
  matchedScenarios: ScenarioConfig[];
  conflictScenarios: ScenarioConfig[];
  requiredScenarios: ScenarioConfig[];
};

export type ClarificationQuestion = {
  name: string;
  options: string[];
  score: number;
  infoGainScore: number;
  candidateCoverage: number;
  optionCount: number;
  sampleOrder: number;
};

export type FinalRecommendation = {
  goal: string;
  sopId: string;
  sopTitle: string;
  confidence: number;
  reasoning: string[];
};

export type NextAction = 'clarify' | 'finalize' | 'fallback';
