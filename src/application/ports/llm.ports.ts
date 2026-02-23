import { ConversationPlanResult } from '../../domain/conversation/conversation.models';

export type IntentInferenceInput = {
  trace: unknown;
  sessionId: string;
  traceId: string;
  userMessage: string;
  recentConversation: string;
  answeredScenarios: Record<string, string>;
  goalOptions: string[];
  goalOptionHints?: Array<{ goal: string; positiveCues: string[]; negativeCues: string[] }>;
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

export type StructuredFactExtractionInput = {
  trace: unknown;
  sessionId: string;
  traceId: string;
  userMessage: string;
  recentConversation: string;
  knownDeviceTypes: string[];
  scenarioDimensions: Array<{ dimensionName: string; possibleValues: string[] }>;
};

export type StructuredFactExtractionResult = {
  deviceType: string | null;
  deviceTypeConfidence: number;
  symptoms: string[];
  errorMessages: string[];
  scenarioFacts: Array<{ scenarioName: string; selectedValue: string; confidence: number; evidence: string }>;
};

export interface StructuredFactExtractionPort {
  extractStructuredFacts(input: StructuredFactExtractionInput): Promise<StructuredFactExtractionResult>;
}

export type ConversationPlannerInput = {
  trace: unknown;
  sessionId: string;
  traceId: string;
  userMessage: string;
  recentConversation: string;
  answeredScenarios: Record<string, string>;
  topGoalHint: string;
  hasPendingQuestion: boolean;
};

export interface ConversationPlannerPort {
  planConversationTurn(input: ConversationPlannerInput): Promise<ConversationPlanResult>;
}
