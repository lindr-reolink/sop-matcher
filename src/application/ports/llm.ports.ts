export type IntentInferenceInput = {
  trace: unknown;
  sessionId: string;
  traceId: string;
  userMessage: string;
  recentConversation: string;
  answeredScenarios: Record<string, string>;
  goalOptions: string[];
};

export type IntentInferenceResult = {
  coreIntent: string;
  intentConfidence: number;
  goalHint: string;
  goalHintConfidence: number;
  evidence: string[];
};

export type ScenarioCatalogItem = {
  sopId: string;
  sopTitle: string;
  scenarioName: string;
  selectedValue: string;
  availableOptions: string[];
};

export type ScenarioFactMatch = {
  scenarioName: string;
  selectedValue: string;
  confidence: number;
  evidence: string;
};

export type ScenarioAnswerResult = {
  selectedOption: string | null;
  confidence: number;
  reason: string;
};

export interface IntentInferencePort {
  inferCoreIntent(input: IntentInferenceInput): Promise<IntentInferenceResult>;
}

export interface ScenarioFactExtractionPort {
  extractScenarioFacts(input: {
    trace: unknown;
    sessionId: string;
    traceId: string;
    userMessage: string;
    recentConversation: string;
    answeredScenarios: Record<string, string>;
    scenarioCatalog: ScenarioCatalogItem[];
  }): Promise<ScenarioFactMatch[]>;
}

export interface ScenarioAnswerClassifierPort {
  classifyScenarioAnswer(input: {
    trace: unknown;
    sessionId: string;
    traceId: string;
    scenarioName: string;
    options: string[];
    userAnswer: string;
  }): Promise<ScenarioAnswerResult>;
}
