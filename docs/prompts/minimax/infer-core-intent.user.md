用户最新输入: {{userMessage}}
历史对话: {{recentConversation}}
已确认场景: {{answeredScenarios}}
候选目标列表:
{{goalOptionsText}} 
候选目标边界提示（可选，仅用于区分高混淆目标）:
{{goalOptionHintsText}}
请按格式输出 core_intent、goal_hint 与 evidence。
若无法确定 goal_hint，必须返回空字符串，且 goal_confidence=0。
若确定了 goal_hint，evidence 的第一条请直接说明“为何命中该 goal_hint”。
