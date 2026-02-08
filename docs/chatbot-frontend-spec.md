# Chatbot Frontend 规格设计（V1）

## 1. 目标
构建一个简洁可用的 Web Chatbot 前端，用于：
- 发起多轮排障对话
- 实时查看每一轮的 LLM 决策依据
- 帮助客服/运营快速理解“为什么匹配到这个 SOP”

## 2. 面向对象
- 一线客服：需要快速知道当前推荐是否可信
- 运营/标注人员：需要复盘每轮意图与候选变化
- 技术同学：需要排查模型输出与工作流行为

## 3. 页面信息架构
单页面，左右两栏：
- 左栏：对话区
- 右栏：决策可视化区（按轮次展示）

顶部为会话控制区：
- `Session ID` 输入框
- `新会话` 按钮（调用 `/chat/reset`）
- 服务状态标识（在线/离线）

## 4. 核心交互流程
1. 用户输入消息并发送
2. 前端调用 `POST /chat/turn`
3. 左栏追加 assistant 回复
4. 右栏新增“本轮决策卡片”
5. 若返回 `pendingQuestion`，在下一次用户输入中继续回答
6. 若返回 `recommendation` 或 `done=true`，在决策区高亮“已收敛”状态

## 5. 与后端字段映射
每轮决策卡片展示以下内容：
- `traceId` -> 追踪 ID
- `intent.core` -> 核心意图
- `intent.confidence` -> 意图置信度
- `intent.goalHint` -> 模型建议目标（受候选目标约束）
- `intent.goalHintConfidence` -> 目标建议置信度
- `intent.evidence[]` -> 意图证据
- `topCandidates[]` -> Top 候选 SOP（goal/sopId/sopTitle/score）
- `answeredScenarios` -> 已确认场景槽位
- `pendingQuestion` -> 当前待澄清问题
- `recommendation` -> 最终推荐 SOP（若存在）
- `done` -> 是否完成

## 6. UI 组件清单
- `SessionBar`：会话 ID、重置按钮、健康状态
- `ChatTimeline`：用户/助手消息气泡
- `Composer`：输入框 + 发送按钮
- `DecisionTimeline`：按轮次渲染决策卡
- `DecisionCard`：单轮详情（可折叠）

## 7. 状态管理
前端内存状态：
- `sessionId: string`
- `messages: Array<{role, content, at, turn}>`
- `decisions: Array<ChatTurnResponse>`
- `loading: boolean`
- `health: online | offline`

V1 不做持久化，刷新页面后状态丢失。

## 8. 异常与降级
- `/healthz` 失败：顶部显示离线
- `/chat/turn` 失败：在对话区显示错误系统消息
- 返回结构缺失字段：对应模块显示 `N/A`
- 加载中：发送按钮禁用，显示“思考中”动画

## 9. 视觉规范（V1）
- 字体：`Space Grotesk` + `Noto Sans SC`
- 主色：青蓝 + 暖橙强调
- 背景：渐变 + 轻噪点质感
- 动效：
  - 页面初次进入淡入
  - 新消息/新决策卡片上浮
- 响应式：
  - 桌面：左右分栏
  - 移动端：上下堆叠（聊天在上，决策在下）

## 10. 验收标准
- 能在浏览器访问 `/` 打开前端
- 能发送消息并看到回复
- 每轮都能看到对应的 LLM 决策信息
- 能触发并显示澄清问题与最终推荐
- 在手机宽度下页面不溢出、可正常操作

## 11. 后续增强（非 V1）
- 每轮卡片 diff（对比上一轮候选变化）
- traceId 一键跳转到 Langfuse
- 决策导出 JSON
- 会话历史本地缓存
