import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { HandleTurnUseCase } from './application/use-cases/handle-turn.use-case';
import { GetBacktestRunUseCase } from './application/use-cases/get-backtest-run.use-case';
import { ListBacktestRunsUseCase } from './application/use-cases/list-backtest-runs.use-case';
import { ListEditablePromptsUseCase } from './application/use-cases/list-editable-prompts.use-case';
import { ListMatchAuditEventsUseCase } from './application/use-cases/list-match-audit-events.use-case';
import { ListMissQueueUseCase } from './application/use-cases/list-miss-queue.use-case';
import { ResetSessionUseCase } from './application/use-cases/reset-session.use-case';
import { RunBacktestUseCase } from './application/use-cases/run-backtest.use-case';
import { UpdateEditablePromptUseCase } from './application/use-cases/update-editable-prompt.use-case';
import { SopKnowledgeGraphWorkflowEngine } from './application/workflow/sop-knowledge-graph-workflow.engine';
import { SopToolAgentWorkflowEngine } from './application/workflow/sop-tool-agent-workflow.engine';
import { SopTurnWorkflowEngine } from './application/workflow/sop-turn-workflow.engine';
import { TOKENS } from './application/ports/tokens';
import { validateEnv } from './config/env.validation';
import { FileKnowledgeRepository } from './infrastructure/knowledge/file-knowledge.repository';
import { PostgresKnowledgeRepository } from './infrastructure/knowledge/postgres-knowledge.repository';
import { MinimaxLlmAdapter } from './infrastructure/llm/minimax-llm.adapter';
import { LangfuseObservabilityAdapter } from './infrastructure/observability/langfuse-observability.adapter';
import { FileMatchAuditRepository } from './infrastructure/ops/file-match-audit.repository';
import { FileBacktestReportRepository } from './infrastructure/ops/file-backtest-report.repository';
import { FileMissQueueRepository } from './infrastructure/ops/file-miss-queue.repository';
import { FilePromptTemplateAdminAdapter } from './infrastructure/ops/file-prompt-template-admin.adapter';
import { FileBackedSessionRepository } from './infrastructure/session-store/file-backed-session.repository';
import { ChatV1Controller } from './interfaces/http/v1/chat-v1.controller';
import { OpsV2Controller } from './interfaces/http/v2/ops-v2.controller';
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
  controllers: [ChatV1Controller, ChatV2Controller, OpsV2Controller],
  providers: [
    HandleTurnUseCase,
    GetBacktestRunUseCase,
    ListBacktestRunsUseCase,
    ListEditablePromptsUseCase,
    ListMatchAuditEventsUseCase,
    ListMissQueueUseCase,
    ResetSessionUseCase,
    RunBacktestUseCase,
    UpdateEditablePromptUseCase,
    SopTurnWorkflowEngine,
    SopToolAgentWorkflowEngine,
    SopKnowledgeGraphWorkflowEngine,
    FileKnowledgeRepository,
    PostgresKnowledgeRepository,
    MinimaxLlmAdapter,
    LangfuseObservabilityAdapter,
    FileMatchAuditRepository,
    FileBacktestReportRepository,
    FileMissQueueRepository,
    FilePromptTemplateAdminAdapter,
    FileBackedSessionRepository,
    MinimaxService,
    LangfuseService,
    { provide: TOKENS.KnowledgeRepository, useExisting: FileKnowledgeRepository },
    { provide: TOKENS.GraphKnowledgeRepository, useExisting: PostgresKnowledgeRepository },
    { provide: TOKENS.IntentInferencePort, useExisting: MinimaxLlmAdapter },
    { provide: TOKENS.ScenarioFactExtractionPort, useExisting: MinimaxLlmAdapter },
    { provide: TOKENS.ScenarioAnswerClassifierPort, useExisting: MinimaxLlmAdapter },
    { provide: TOKENS.ConversationPlannerPort, useExisting: MinimaxLlmAdapter },
    { provide: TOKENS.StructuredFactExtractionPort, useExisting: MinimaxLlmAdapter },
    { provide: TOKENS.ObservabilityPort, useExisting: LangfuseObservabilityAdapter },
    { provide: TOKENS.SessionRepository, useExisting: FileBackedSessionRepository },
    { provide: TOKENS.MatchAuditRepository, useExisting: FileMatchAuditRepository },
    { provide: TOKENS.MissQueueRepository, useExisting: FileMissQueueRepository },
    { provide: TOKENS.BacktestReportRepository, useExisting: FileBacktestReportRepository },
    { provide: TOKENS.PromptTemplateAdminPort, useExisting: FilePromptTemplateAdminAdapter },
  ],
})
export class AppModule {}
