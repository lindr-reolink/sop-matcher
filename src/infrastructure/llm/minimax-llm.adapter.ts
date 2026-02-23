import { Inject, Injectable } from '@nestjs/common';

import {
  ConversationPlannerInput,
  ConversationPlannerPort,
  IntentInferenceInput,
  IntentInferencePort,
  IntentInferenceResult,
  ScenarioAnswerClassifierPort,
  ScenarioAnswerResult,
  ScenarioFactExtractionPort,
  ScenarioFactMatch,
  StructuredFactExtractionInput,
  StructuredFactExtractionPort,
  StructuredFactExtractionResult,
} from '../../application/ports/llm.ports';
import { ConversationPlanResult } from '../../domain/conversation/conversation.models';
import { MinimaxService } from '../../llm/minimax.service';

@Injectable()
export class MinimaxLlmAdapter
  implements
    IntentInferencePort,
    ScenarioFactExtractionPort,
    ScenarioAnswerClassifierPort,
    StructuredFactExtractionPort,
    ConversationPlannerPort
{
  constructor(@Inject(MinimaxService) private readonly minimaxService: MinimaxService) {}

  inferCoreIntent(input: IntentInferenceInput): Promise<IntentInferenceResult> {
    return this.minimaxService.inferCoreIntent({
      trace: input.trace,
      sessionId: input.sessionId,
      traceId: input.traceId,
      userMessage: input.userMessage,
      recentConversation: input.recentConversation,
      answeredScenarios: input.answeredScenarios,
      goalOptions: input.goalOptions,
      ...(input.goalOptionHints ? { goalOptionHints: input.goalOptionHints } : {}),
    });
  }

  extractScenarioFacts(input: {
    trace: unknown;
    sessionId: string;
    traceId: string;
    userMessage: string;
    recentConversation: string;
    answeredScenarios: Record<string, string>;
    scenarioCatalog: {
      sopId: string;
      sopTitle: string;
      scenarioName: string;
      selectedValue: string;
      availableOptions: string[];
    }[];
  }): Promise<ScenarioFactMatch[]> {
    return this.minimaxService.extractScenarioFacts({
      trace: input.trace,
      sessionId: input.sessionId,
      traceId: input.traceId,
      userMessage: input.userMessage,
      recentConversation: input.recentConversation,
      answeredScenarios: input.answeredScenarios,
      scenarioCatalog: input.scenarioCatalog,
    });
  }

  classifyScenarioAnswer(input: {
    trace: unknown;
    sessionId: string;
    traceId: string;
    scenarioName: string;
    options: string[];
    userAnswer: string;
  }): Promise<ScenarioAnswerResult> {
    return this.minimaxService.classifyScenarioAnswer({
      trace: input.trace,
      sessionId: input.sessionId,
      traceId: input.traceId,
      scenarioName: input.scenarioName,
      options: input.options,
      userAnswer: input.userAnswer,
    });
  }

  extractStructuredFacts(input: StructuredFactExtractionInput): Promise<StructuredFactExtractionResult> {
    return this.minimaxService.extractStructuredFacts({
      trace: input.trace,
      sessionId: input.sessionId,
      traceId: input.traceId,
      userMessage: input.userMessage,
      recentConversation: input.recentConversation,
      knownDeviceTypes: input.knownDeviceTypes,
      scenarioDimensions: input.scenarioDimensions,
    });
  }

  planConversationTurn(input: ConversationPlannerInput): Promise<ConversationPlanResult> {
    return this.minimaxService.planConversationTurn({
      trace: input.trace,
      sessionId: input.sessionId,
      traceId: input.traceId,
      userMessage: input.userMessage,
      recentConversation: input.recentConversation,
      answeredScenarios: input.answeredScenarios,
      topGoalHint: input.topGoalHint,
      hasPendingQuestion: input.hasPendingQuestion,
    });
  }
}
