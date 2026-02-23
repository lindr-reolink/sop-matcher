export type SessionId = string & { readonly __brand: 'SessionId' };
export type ScenarioName = string & { readonly __brand: 'ScenarioName' };
export type SopId = string & { readonly __brand: 'SopId' };
export type ConfidenceScore = number & { readonly __brand: 'ConfidenceScore' };

export function toSessionId(value: string): SessionId {
  return value as SessionId;
}

export function toScenarioName(value: string): ScenarioName {
  return value as ScenarioName;
}

export function toSopId(value: string): SopId {
  return value as SopId;
}

export function toConfidenceScore(value: number): ConfidenceScore {
  return clamp(value, 0, 1) as ConfidenceScore;
}

export function clamp(value: number, min: number, max: number): number {
  if (value < min) {
    return min;
  }
  if (value > max) {
    return max;
  }
  return value;
}

export function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[，。！？,.!?、:：;；"'""''()（）\[\]{}]/g, '');
}
