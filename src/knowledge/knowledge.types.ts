export type ScenarioConfig = {
  scenario_name: string;
  selected_value: string;
  available_options: string[];
  scenario_number: number;
};

export type SopConfig = {
  sop_id: string;
  sop_title: string;
  remark: string;
  scenarios: ScenarioConfig[];
};

export type KnowledgeFile = {
  mapping_info: {
    total_goals: number;
    total_mappings: number;
    goals_with_scenarios: number;
    total_scenarios: number;
    description: string;
  };
  goal_to_sops: Record<string, SopConfig[]>;
};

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
