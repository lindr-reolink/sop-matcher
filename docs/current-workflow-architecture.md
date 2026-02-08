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
