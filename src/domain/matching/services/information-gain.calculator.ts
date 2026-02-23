import { KnowledgeGraphIndex } from '../../knowledge/knowledge-graph-index';
import { SopCandidateResult } from './graph-routing.engine';
import { normalizeForMatch } from '../../../shared/kernel/value-objects';

export type BestQuestion = {
  dimensionName: string;
  options: string[];
  informationGain: number;
  isDeviceTypeQuestion: boolean;
};

export function selectBestQuestion(
  index: KnowledgeGraphIndex,
  candidates: SopCandidateResult[],
  answeredScenarios: Record<string, string>,
  deviceType: string | null,
  deviceTypeRequired: boolean,
): BestQuestion | null {
  if (candidates.length === 0) return null;

  // Priority: ask device type first if unknown and candidates span multiple device types
  if (deviceTypeRequired && !deviceType) {
    const deviceTypes = collectDeviceTypes(candidates);
    if (deviceTypes.length >= 2) {
      return {
        dimensionName: '设备类型',
        options: deviceTypes.map((dt) => formatDeviceTypeLabel(dt)),
        informationGain: 1.0,
        isDeviceTypeQuestion: true,
      };
    }
  }

  // Collect all unanswered dimensions that appear in candidate routing rules
  const dimensionScores = new Map<string, { gain: number; options: string[] }>();

  for (const dim of index.dimensionsByName.values()) {
    if (answeredScenarios[dim.dimensionName]) continue;

    // Check if this dimension is relevant to any candidate
    const relevantOptions = collectRelevantOptions(index, candidates, dim.id);
    if (relevantOptions.length < 2) continue;

    // Calculate information gain: average elimination per option
    const totalCandidates = candidates.length;
    let totalEliminated = 0;

    for (const optValue of relevantOptions) {
      let eliminatedCount = 0;
      for (const candidate of candidates) {
        const rules = index.getRulesForGoalSop(candidate.goalId, candidate.sopDbId);
        const ruleForDim = rules.find((r) => r.dimensionId === dim.id);
        if (!ruleForDim) continue;

        const requiredOpt = index.optionsById.get(ruleForDim.requiredOptionId);
        if (!requiredOpt) continue;

        if (normalizeForMatch(requiredOpt.optionValue) !== normalizeForMatch(optValue)) {
          eliminatedCount++;
        }
      }
      totalEliminated += eliminatedCount;
    }

    const gain = totalCandidates > 0 ? totalEliminated / (relevantOptions.length * totalCandidates) : 0;

    if (gain > 0) {
      dimensionScores.set(dim.dimensionName, { gain, options: relevantOptions });
    }
  }

  if (dimensionScores.size === 0) return null;

  // Pick the dimension with highest information gain
  let bestDim = '';
  let bestGain = 0;
  let bestOptions: string[] = [];

  for (const [dimName, { gain, options }] of dimensionScores) {
    if (gain > bestGain) {
      bestDim = dimName;
      bestGain = gain;
      bestOptions = options;
    }
  }

  if (!bestDim) return null;

  return {
    dimensionName: bestDim,
    options: bestOptions,
    informationGain: bestGain,
    isDeviceTypeQuestion: false,
  };
}

function collectDeviceTypes(candidates: SopCandidateResult[]): string[] {
  const types = new Set<string>();
  for (const c of candidates) {
    if (c.deviceType !== 'unknown') {
      types.add(c.deviceType);
    }
  }
  return Array.from(types).sort();
}

function collectRelevantOptions(
  index: KnowledgeGraphIndex,
  candidates: SopCandidateResult[],
  dimensionId: string,
): string[] {
  const optionValues = new Set<string>();
  for (const candidate of candidates) {
    const rules = index.getRulesForGoalSop(candidate.goalId, candidate.sopDbId);
    for (const rule of rules) {
      if (rule.dimensionId !== dimensionId) continue;
      const opt = index.optionsById.get(rule.requiredOptionId);
      if (opt) optionValues.add(opt.optionValue);
    }
  }
  return Array.from(optionValues);
}

function formatDeviceTypeLabel(dt: string): string {
  const labels: Record<string, string> = {
    battery_wifi: 'Battery WiFi Camera (电池WiFi相机)',
    battery_4g: 'Battery 4G Camera (电池4G相机)',
    dc_wifi: 'DC WiFi / Wired Camera (有线WiFi相机)',
    dc_4g: 'DC 4G Camera (有线4G相机)',
    poe: 'PoE Camera (PoE相机)',
    nvr: 'NVR (网络录像机)',
    home_hub: 'Home Hub (智能家居中心)',
  };
  return labels[dt] ?? dt;
}
