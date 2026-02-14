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
- src/domain/index.ts
- src/domain/knowledge/knowledge.models.ts
- src/domain/matching/matching.models.ts
- src/domain/matching/services/decision-policy.ts
- src/domain/matching/services/sop-ranking.policy.ts

### Application
- src/application/contracts/chat.contracts.ts
- src/application/index.ts
- src/application/mappers/v1-chat-response.mapper.ts
- src/application/ports/knowledge.repository.port.ts
- src/application/ports/llm.ports.ts
- src/application/ports/observability.port.ts
- src/application/ports/session.repository.port.ts
- src/application/ports/tokens.ts
- src/application/use-cases/handle-turn.use-case.ts
- src/application/use-cases/reset-session.use-case.ts
- src/application/workflow/sop-tool-agent-workflow.engine.ts
- src/application/workflow/sop-tool-agent.workflow.declaration.ts
- src/application/workflow/sop-turn-workflow.engine.ts
- src/application/workflow/sop-workflow.state.ts
- src/application/workflow/workflow-mode.ts

### Infrastructure
- src/infrastructure/index.ts
- src/infrastructure/knowledge/file-knowledge.repository.ts
- src/infrastructure/llm/minimax-llm.adapter.ts
- src/infrastructure/observability/langfuse-observability.adapter.ts
- src/infrastructure/session-store/file-backed-session.repository.ts

### Interfaces
- src/interfaces/http/dto/chat-turn.dto.ts
- src/interfaces/http/v1/chat-v1.controller.ts
- src/interfaces/http/v2/chat-v2.controller.ts
