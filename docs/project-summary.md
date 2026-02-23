# 项目逻辑摘要（自动生成）

## Bounded Context
- Conversation Context：会话状态、pending question、多轮消息轨迹。
- SOP Matching Context：召回、排序、决策（finalize/clarify/fallback）。
- Knowledge Context：知识文件加载、目标与 SOP 候选计算。
- Observability Context：trace/span 记录与链路透传。

## Use Case 流程
1. HTTP 控制器接收请求（v1 / v2）。
2. `HandleTurnUseCase` 拉取会话、开启 trace、调用 LangGraph 工作流。
3. 工作流执行槽位解析、意图推断、候选检索、决策与回复生成。
4. 结果写入 SessionRepository（内存 + 异步文件）。
5. 返回 v2 结构；v1 通过 mapper 兼容旧协议。

## Ports / Adapters
- KnowledgeRepository -> FileKnowledgeRepository
- IntentInferencePort / ScenarioFactExtractionPort / ScenarioAnswerClassifierPort -> MinimaxLlmAdapter
- ObservabilityPort -> LangfuseObservabilityAdapter
- SessionRepository -> FileBackedSessionRepository

## API 对照
- v1: `POST /chat/turn`, `POST /chat/reset`, `GET /healthz`
- v2: `POST /v2/chat/sessions/:sessionId/turns`, `POST /v2/chat/sessions/:sessionId/reset`, `GET /v2/health`

## 关键领域规则
- 决策阈值在 `domain/matching/services/decision-policy.ts` 统一定义。
- SOP 召回/重排与追问问题选择在 `domain/matching/services/sop-ranking.policy.ts`。
- 会话持久化策略：500ms 事件缓冲、10 次或 30 秒快照。

## 代码清单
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
