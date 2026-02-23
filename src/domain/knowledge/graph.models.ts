export type { DeviceType } from './device-type.extractor';

export type Goal = {
  id: string;
  goalText: string;
  normalizedText: string;
};

export type Sop = {
  id: string;
  sopId: string;
  sopTitle: string;
  deviceType: string;
  remark: string;
};

export type ScenarioDimension = {
  id: string;
  dimensionName: string;
  options: ScenarioOption[];
};

export type ScenarioOption = {
  id: string;
  dimensionId: string;
  optionValue: string;
  normalizedValue: string;
};

export type RoutingRule = {
  id: string;
  goalId: string;
  sopId: string;
  dimensionId: string;
  requiredOptionId: string;
  scenarioNumber: number;
};

export type GoalSopMapping = {
  goalId: string;
  sopId: string;
};
