import { DeviceType } from './device-type.extractor';
import { Goal, GoalSopMapping, RoutingRule, ScenarioDimension, ScenarioOption, Sop } from './graph.models';
import { SopConfig } from './knowledge.models';

export class KnowledgeGraphIndex {
  readonly goalsByText = new Map<string, Goal>();
  readonly goalsById = new Map<string, Goal>();
  readonly sopsByDeviceType = new Map<string, Sop[]>();
  readonly sopsById = new Map<string, Sop>();
  readonly dimensionsByName = new Map<string, ScenarioDimension>();
  readonly dimensionsById = new Map<string, ScenarioDimension>();
  readonly optionsById = new Map<string, ScenarioOption>();
  readonly rulesByGoalAndSop = new Map<string, Map<string, RoutingRule[]>>();
  readonly goalSopMappings = new Map<string, string[]>();
  readonly allGoalTexts: string[] = [];

  constructor(
    goals: Goal[],
    sops: Sop[],
    dimensions: ScenarioDimension[],
    options: ScenarioOption[],
    rules: RoutingRule[],
    mappings: GoalSopMapping[],
  ) {
    for (const goal of goals) {
      this.goalsByText.set(goal.goalText, goal);
      this.goalsById.set(goal.id, goal);
      this.allGoalTexts.push(goal.goalText);
    }

    for (const sop of sops) {
      this.sopsById.set(sop.id, sop);
      const list = this.sopsByDeviceType.get(sop.deviceType) ?? [];
      list.push(sop);
      this.sopsByDeviceType.set(sop.deviceType, list);
    }

    for (const dim of dimensions) {
      this.dimensionsByName.set(dim.dimensionName, dim);
      this.dimensionsById.set(dim.id, dim);
    }

    for (const opt of options) {
      this.optionsById.set(opt.id, opt);
    }

    for (const rule of rules) {
      let goalMap = this.rulesByGoalAndSop.get(rule.goalId);
      if (!goalMap) {
        goalMap = new Map();
        this.rulesByGoalAndSop.set(rule.goalId, goalMap);
      }
      const sopRules = goalMap.get(rule.sopId) ?? [];
      sopRules.push(rule);
      goalMap.set(rule.sopId, sopRules);
    }

    for (const mapping of mappings) {
      const list = this.goalSopMappings.get(mapping.goalId) ?? [];
      list.push(mapping.sopId);
      this.goalSopMappings.set(mapping.goalId, list);
    }
  }

  getSopsByGoal(goalText: string): SopConfig[] {
    const goal = this.goalsByText.get(goalText);
    if (!goal) return [];
    const sopIds = this.goalSopMappings.get(goal.id) ?? [];
    return sopIds.map((sopId) => this.buildSopConfig(goal.id, sopId)).filter(Boolean) as SopConfig[];
  }

  getSopsByDeviceType(deviceType: DeviceType): Sop[] {
    return this.sopsByDeviceType.get(deviceType) ?? [];
  }

  getScenarioDimension(name: string): ScenarioDimension | undefined {
    return this.dimensionsByName.get(name);
  }

  getAllDeviceTypes(): string[] {
    return Array.from(this.sopsByDeviceType.keys());
  }

  getAllScenarioDimensionCatalog(): Array<{ dimensionName: string; possibleValues: string[] }> {
    const result: Array<{ dimensionName: string; possibleValues: string[] }> = [];
    for (const dim of this.dimensionsByName.values()) {
      result.push({
        dimensionName: dim.dimensionName,
        possibleValues: dim.options.map((o) => o.optionValue),
      });
    }
    return result;
  }

  getRulesForGoalSop(goalId: string, sopId: string): RoutingRule[] {
    return this.rulesByGoalAndSop.get(goalId)?.get(sopId) ?? [];
  }

  getSopIdsForGoal(goalId: string): string[] {
    return this.goalSopMappings.get(goalId) ?? [];
  }

  private buildSopConfig(goalId: string, sopId: string): SopConfig | null {
    const sop = this.sopsById.get(sopId);
    if (!sop) return null;
    const rules = this.getRulesForGoalSop(goalId, sopId);
    const scenarios = rules
      .sort((a, b) => a.scenarioNumber - b.scenarioNumber)
      .map((rule) => {
        const dim = this.dimensionsById.get(rule.dimensionId);
        const opt = this.optionsById.get(rule.requiredOptionId);
        if (!dim || !opt) return null;
        return {
          scenario_name: dim.dimensionName,
          selected_value: opt.optionValue,
          available_options: dim.options.map((o) => o.optionValue),
          scenario_number: rule.scenarioNumber,
        };
      })
      .filter(Boolean) as SopConfig['scenarios'];

    return {
      sop_id: sop.sopId,
      sop_title: sop.sopTitle,
      remark: sop.remark,
      scenarios,
    };
  }
}
