import { Inject, Injectable } from '@nestjs/common';

import {
  IntentInferenceInput,
  IntentInferencePort,
  IntentInferenceResult,
  ScenarioAnswerClassifierPort,
  ScenarioAnswerResult,
  ScenarioFactExtractionPort,
  ScenarioFactMatch,
} from '../../application/ports/llm.ports';
import { MinimaxService } from '../../llm/minimax.service';

@Injectable()
export class MinimaxLlmAdapter
  implements IntentInferencePort, ScenarioFactExtractionPort, ScenarioAnswerClassifierPort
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
}
