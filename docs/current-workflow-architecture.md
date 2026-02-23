# 当前流程架构图（Reolink 专家版）

```mermaid
flowchart TD
  A["用户消息 /chat/turn"] --> B["会话状态加载(SessionStore)"]
  B --> C["LangGraph: appendUserMessage"]
  C --> D{"存在待澄清问题?"}

  D -- "是" --> E["resolvePendingScenario\n(序号直解 + LLM 场景分类)"]
  E --> F{"场景已识别?"}
  F -- "否" --> G["专家化重问\n同一场景重试"] --> Z["返回回复"]
  F -- "是" --> H["inferIntent\nReolink专家提示词\n+ 候选目标约束"]

  D -- "否" --> H

  H --> I["retrieveCandidates\n词法召回 + goal_hint加权"]
  I --> J["rankSops\ngoal分 + scenario分"]
  J --> K{"是否可收敛?"}

  K -- "可收敛" --> L["finalizeRecommendation\n输出SOP+置信度+备选"] --> Z
  K -- "需澄清" --> M["pickBestClarificationQuestion\n信息增益最大场景"] --> N["专家化追问"] --> Z
  K -- "低置信兜底" --> O["专业兜底引导\n只追关键事实"] --> Z

  Z --> P["Langfuse trace/span 记录"]
  P --> Q["保存会话状态并返回前端"]
```

## 关键改动
- 意图识别升级为 `Reolink 专家` 提示词，不再是通用分类器话术。
- 在意图阶段引入 `候选目标列表`，让模型输出 `goal_hint`，减少候选跑偏。
- 召回阶段加入 `goal_hint` 加权，优先贴近用户真实故障方向。
- 收敛阈值下调并结合候选区分度，避免“反复追问后仍不收敛”。
- 兜底和追问话术改成客服专家风格，避免笼统三连问。

## Classic 简化版（第一性原理）
核心原则：一轮对话只做 4 件事：接收输入、消费待回答槽位、执行主推理管线、输出回复。

```mermaid
flowchart TD
  A["appendUserMessage"] --> B{"resolvePendingScenario"}
  B -- "未识别" --> C["emitRetryPrompt"] --> END1["END"]
  B -- "已消费或无待回答" --> D["executeClassicPipeline"]
  D --> E["emitAssistant"] --> END2["END"]
```

`executeClassicPipeline` 内部顺序固定：
1. `infer_intent`（必要时跳过）
2. `retrieve_candidates`（goal + scenario 事实融合）
3. `decide_next_step`（finalize / clarify / fallback）
4. `fallback_response`（仅在低置信时触发 planner）

## 离线回测页面
- 新增静态页面 `/backtest.html`，用于导入 `xlsx/csv` 批量回测，不引入新的后端 API。
- 回测页面复用 `/chat/turn`，按行构造独立 `sessionId` 并逐条回放用户消息，避免样本间状态串扰。
- 支持选择 workflow（classic/tool_agent/knowledge_graph）、5 路并发执行、取消任务、失败记录继续。
- 输出固定 6 列结果，并在顶部给出核心目标匹配率与 SOP 匹配率汇总。
