export const TOKENS = {
  KnowledgeRepository: Symbol('KnowledgeRepository'),
  SessionRepository: Symbol('SessionRepository'),
  ObservabilityPort: Symbol('ObservabilityPort'),
  IntentInferencePort: Symbol('IntentInferencePort'),
  ScenarioFactExtractionPort: Symbol('ScenarioFactExtractionPort'),
  ScenarioAnswerClassifierPort: Symbol('ScenarioAnswerClassifierPort'),
} as const;
