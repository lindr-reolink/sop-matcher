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

export type KnowledgeSummary = {
  total_goals: number;
  total_mappings: number;
  goals_with_scenarios: number;
  total_scenarios: number;
  description: string;
};

export type KnowledgeFile = {
  mapping_info: KnowledgeSummary;
  goal_to_sops: Record<string, SopConfig[]>;
};

export type KnowledgeSnapshot = {
  summary: KnowledgeSummary;
  goalToSops: Record<string, SopConfig[]>;
  goals: string[];
};
