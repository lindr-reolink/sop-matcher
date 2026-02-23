# Project Logic Summary (Auto-generated)

## Bounded Contexts
- Conversation Context: session state, pending questions, multi-turn timeline.
- SOP Matching Context: retrieval, ranking, and action decisions.
- Knowledge Context: JSON knowledge loading and candidate calculation.
- Observability Context: trace/span lifecycle management.

## Use-case Flow
1. HTTP controllers receive v1/v2 requests.
2. `HandleTurnUseCase` loads session state, starts trace, and invokes LangGraph workflow.
3. Workflow runs slot resolution, intent inference, candidate retrieval, decision, and response generation.
4. SessionRepository persists state in memory and async file storage.
5. v2 response is returned directly; v1 is mapped for backward compatibility.

## Ports / Adapters
- KnowledgeRepository -> FileKnowledgeRepository
- IntentInferencePort / ScenarioFactExtractionPort / ScenarioAnswerClassifierPort -> MinimaxLlmAdapter
- ObservabilityPort -> LangfuseObservabilityAdapter
- SessionRepository -> FileBackedSessionRepository

## API Comparison
- v1: `POST /chat/turn`, `POST /chat/reset`, `GET /healthz`
- v2: `POST /v2/chat/sessions/:sessionId/turns`, `POST /v2/chat/sessions/:sessionId/reset`, `GET /v2/health`

## Core Domain Rules
- Decision thresholds are defined in `domain/matching/services/decision-policy.ts`.
- SOP ranking and clarification strategy are defined in `domain/matching/services/sop-ranking.policy.ts`.
- Session persistence policy: 500ms event buffer, snapshot every 10 operations or 30 seconds.

## File Inventory
### Domain
- src/domain/conversation/conversation.models.ts
- src/domain/conversation/services/conversation-policy.ts
- src/domain/index.ts
- src/domain/knowledge/device-type.extractor.ts
- src/domain/knowledge/graph.models.ts
- src/domain/knowledge/knowledge-graph-index.ts
- src/domain/knowledge/knowledge.models.ts
- src/domain/matching/config/goal-disambiguation-hints.ts
- src/domain/matching/matching.models.ts
- src/domain/matching/services/decision-policy.ts
- src/domain/matching/services/graph-routing.engine.ts
- src/domain/matching/services/information-gain.calculator.ts
- src/domain/matching/services/input-classification.policy.ts
- src/domain/matching/services/miss-detection.policy.ts
- src/domain/matching/services/sop-ranking.policy.ts
- src/domain/ops/miss-queue.materializer.ts
- src/domain/ops/ops.models.ts

### Application
- src/application/contracts/chat.contracts.ts
- src/application/index.ts
- src/application/mappers/v1-chat-response.mapper.ts
- src/application/ports/backtest-report.repository.port.ts
- src/application/ports/embedding.port.ts
- src/application/ports/graph-knowledge.repository.port.ts
- src/application/ports/knowledge.repository.port.ts
- src/application/ports/llm.ports.ts
- src/application/ports/match-audit.repository.port.ts
- src/application/ports/miss-queue.repository.port.ts
- src/application/ports/notification.port.ts
- src/application/ports/observability.port.ts
- src/application/ports/ops-job-runner.port.ts
- src/application/ports/ops-job.repository.port.ts
- src/application/ports/review-draft.repository.port.ts
- src/application/ports/session.repository.port.ts
- src/application/ports/tokens.ts
- src/application/ports/version-registry.port.ts
- src/application/use-cases/get-backtest-run.use-case.ts
- src/application/use-cases/handle-turn.use-case.ts
- src/application/use-cases/list-backtest-runs.use-case.ts
- src/application/use-cases/list-match-audit-events.use-case.ts
- src/application/use-cases/list-miss-queue.use-case.ts
- src/application/use-cases/reset-session.use-case.ts
- src/application/use-cases/run-backtest.use-case.ts
- src/application/workflow/sop-knowledge-graph-workflow.engine.ts
- src/application/workflow/sop-tool-agent-workflow.engine.ts
- src/application/workflow/sop-tool-agent.workflow.declaration.ts
- src/application/workflow/sop-turn-workflow.engine.ts
- src/application/workflow/sop-workflow.state.ts
- src/application/workflow/workflow-mode.ts

### Infrastructure
- src/infrastructure/index.ts
- src/infrastructure/knowledge/file-knowledge.repository.ts
- src/infrastructure/knowledge/postgres-knowledge.repository.ts
- src/infrastructure/llm/minimax-llm.adapter.ts
- src/infrastructure/observability/langfuse-observability.adapter.ts
- src/infrastructure/ops/file-backtest-report.repository.ts
- src/infrastructure/ops/file-match-audit.repository.ts
- src/infrastructure/ops/file-miss-queue.repository.ts
- src/infrastructure/session-store/file-backed-session.repository.ts

### Interfaces
- src/interfaces/http/dto/chat-turn.dto.ts
- src/interfaces/http/dto/ops-backtest.dto.ts
- src/interfaces/http/v1/chat-v1.controller.ts
- src/interfaces/http/v2/chat-v2.controller.ts
- src/interfaces/http/v2/ops-v2.controller.ts
