import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { HandleTurnUseCase } from './application/use-cases/handle-turn.use-case';
import { ResetSessionUseCase } from './application/use-cases/reset-session.use-case';
import { SopToolAgentWorkflowEngine } from './application/workflow/sop-tool-agent-workflow.engine';
import { SopTurnWorkflowEngine } from './application/workflow/sop-turn-workflow.engine';
import { TOKENS } from './application/ports/tokens';
import { validateEnv } from './config/env.validation';
import { FileKnowledgeRepository } from './infrastructure/knowledge/file-knowledge.repository';
import { MinimaxLlmAdapter } from './infrastructure/llm/minimax-llm.adapter';
import { LangfuseObservabilityAdapter } from './infrastructure/observability/langfuse-observability.adapter';
import { FileBackedSessionRepository } from './infrastructure/session-store/file-backed-session.repository';
import { ChatV1Controller } from './interfaces/http/v1/chat-v1.controller';
import { ChatV2Controller } from './interfaces/http/v2/chat-v2.controller';
import { MinimaxService } from './llm/minimax.service';
import { LangfuseService } from './observability/langfuse.service';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
    }),
  ],
  controllers: [ChatV1Controller, ChatV2Controller],
  providers: [
    HandleTurnUseCase,
    ResetSessionUseCase,
    SopTurnWorkflowEngine,
    SopToolAgentWorkflowEngine,
    FileKnowledgeRepository,
    MinimaxLlmAdapter,
    LangfuseObservabilityAdapter,
    FileBackedSessionRepository,
    MinimaxService,
    LangfuseService,
    { provide: TOKENS.KnowledgeRepository, useExisting: FileKnowledgeRepository },
    { provide: TOKENS.IntentInferencePort, useExisting: MinimaxLlmAdapter },
    { provide: TOKENS.ScenarioFactExtractionPort, useExisting: MinimaxLlmAdapter },
    { provide: TOKENS.ScenarioAnswerClassifierPort, useExisting: MinimaxLlmAdapter },
    { provide: TOKENS.ObservabilityPort, useExisting: LangfuseObservabilityAdapter },
    { provide: TOKENS.SessionRepository, useExisting: FileBackedSessionRepository },
  ],
})
export class AppModule {}
