# SOP Matcher (Nest.js + LangGraph + Langfuse + MiniMax)

一个面向智能客服排障场景的多轮对话 SOP 匹配服务。

目标：根据用户输入，识别核心意图，并基于知识库 `goal_to_sop_mapping_with_scenarios.json` 做最准确的 SOP 命中。

## 架构

- **Nest.js**：API 服务层
- **LangGraph**：多轮流程编排（状态机）
- **MiniMax**：意图识别 + 场景答案分类
- **Langfuse**：每轮 trace、每个节点 span、LLM 调用可观测性

## LangGraph 流程图

```mermaid
flowchart TD
  U["用户输入消息"] --> A["POST /chat/turn"]
  A --> B["ChatService.handleTurn"]
  B --> C["加载会话状态(SessionStore)"]
  C --> D["LangGraph.invoke(state)"]

  D --> N1["appendUserMessage"]
  N1 --> N2["resolvePendingScenario"]

  N2 --> Q1{"待澄清问题解析成功?"}
  Q1 -- "否" --> N3["emitRetryPrompt"]
  N3 --> E["返回本轮回复"]

  Q1 -- "是/无待澄清" --> N4["inferIntent"]
  N4 --> Q2{"skipIntentInference?"}
  Q2 -- "是(数字/槽位短回复)" --> N5["复用上一轮意图"]
  Q2 -- "否" --> L1["MinimaxService.inferCoreIntent"]

  L1 --> N6["retrieveCandidates"]
  N5 --> N6

  N6 --> K1["KnowledgeService.rankGoals"]
  K1 --> K2["boostGoalCandidates(goal_hint)"]
  K2 --> K3["rankSops"]
  K3 --> N7["decideNextStep"]

  N7 --> Q3{"nextAction"}
  Q3 -- "finalize" --> N8["finalizeRecommendation"]
  Q3 -- "clarify" --> N9["askClarification"]
  Q3 -- "fallback" --> N10["fallbackResponse"]

  N8 --> E
  N9 --> E
  N10 --> E

  E --> T1["Langfuse trace/span 结束"]
  T1 --> T2["保存会话状态并返回JSON"]
```

## 项目架构图

```mermaid
flowchart LR
  subgraph Client["前端/用户侧"]
    UI["Browser Chatbot UI (/public)"]
  end

  subgraph App["Nest.js 应用"]
    MAIN["main.ts\n静态资源 + HTTP服务"]
    CTRL["ChatController\n/healthz /chat/turn /chat/reset"]
    CHAT["ChatService\n会话编排入口"]
    WF["SopWorkflowFactory\nLangGraph状态机"]
    STORE["SessionStoreService\n内存会话状态"]
    KNOW["KnowledgeService\n召回/重排"]
    LLM["MinimaxService\n意图+场景分类"]
    OBS["LangfuseService\ntrace/span"]
  end

  KB["goal_to_sop_mapping_with_scenarios.json"]
  MM["MiniMax API\n(Anthropic兼容)"]
  LF["Langfuse"]

  UI --> CTRL
  MAIN --> CTRL
  CTRL --> CHAT
  CHAT --> STORE
  CHAT --> WF
  WF --> KNOW
  WF --> LLM
  CHAT --> OBS
  KNOW --> KB
  LLM --> MM
  OBS --> LF
```

## 多轮流程设计（排障最佳实践）

1. **意图提炼而不是直接分类**
- 把用户最新输入 + 历史对话 + 已确认场景一起送入 LLM，得到核心意图。
- 降低“只看当前一句话”导致的误判。

2. **先粗召回，再精排**
- 先按 goal 文本相似度召回候选 goal。
- 再结合 scenario 命中情况对 SOP 重排序。

3. **优先问“信息增益最大”的问题**
- 从 Top 候选 SOP 中选出最能区分候选集的 scenario 进行追问。
- 降低对话轮次，提升命中率。

4. **置信度门控**
- 高分且区分度足够时直接给 SOP。
- 否则继续追问，避免“过早下结论”。

5. **显式可回退**
- 用户回复“不是这个问题”时，可继续追问并重匹配（你可以在上层渠道把这句转发回 `/chat/turn`）。

## 目录结构

```txt
src/
  app.module.ts
  main.ts
  chat/
    chat.controller.ts
    chat.service.ts
    dto/chat-turn.dto.ts
  config/
    env.validation.ts
  knowledge/
    knowledge.service.ts
    knowledge.types.ts
  llm/
    minimax.service.ts
  observability/
    langfuse.service.ts
  workflow/
    session-store.service.ts
    sop-workflow.factory.ts
    sop-workflow.state.ts
```

## 快速开始

1. 安装依赖

```bash
npm install
```

2. 配置环境变量

```bash
cp .env.example .env
# 填 MINIMAX_API_KEY / LANGFUSE_*（Langfuse 可选）
# 当前默认使用 MiniMax Anthropic 兼容地址: https://api.minimaxi.com/anthropic
```

3. 启动

```bash
npm run start:dev
```

## 接口

## 前端（Chatbot 控制台）

已内置一个简版前端，启动后直接访问：

```bash
http://localhost:3000/
```

前端能力：
- 多轮对话聊天窗口
- 每轮 LLM 决策可视化（核心意图、evidence、Top 候选、场景槽位、待澄清问题、最终推荐）
- 会话重置与服务健康状态显示

规格文档：
- `/Users/lindarui/projects/sop-matcher/docs/chatbot-frontend-spec.md`

### 健康检查

```bash
curl http://localhost:3000/healthz
```

### 聊天单轮

```bash
curl -X POST http://localhost:3000/chat/turn \
  -H 'Content-Type: application/json' \
  -d '{
    "sessionId":"demo-user-001",
    "message":"我的相机有通知但是没有声音" 
  }'
```

返回包含：
- `reply`：当前轮机器人回复
- `pendingQuestion`：若需澄清，返回待确认场景问题
- `recommendation`：若已命中，返回最终 SOP
- `topCandidates`：Top3 候选
- `traceId`：Langfuse trace id

### 重置会话

```bash
curl -X POST http://localhost:3000/chat/reset \
  -H 'Content-Type: application/json' \
  -d '{"sessionId":"demo-user-001"}'
```

## 关键调参建议

- `MINIMAX_TIMEOUT_MS`: 15000~30000
- Finalize 阈值：`top.score >= 0.8` 且 `gap >= 0.12`
- 低置信度时优先追问 scenario，不要直接给 SOP
- 建议把每次对话的 `traceId` 回写到客服系统工单，便于复盘

## 下一步增强

- 使用向量召回（Embedding）替换纯词法召回
- 把会话状态从内存迁移到 Redis
- 增加“是否解决问题”闭环反馈，做在线阈值优化
