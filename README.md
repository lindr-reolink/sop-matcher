# SOP Matcher (Nest.js + LangGraph + Langfuse + MiniMax)

一个面向智能客服排障场景的多轮对话 SOP 匹配服务，已重构为 **DDD + Hexagonal** 架构。

## 架构分层

- `interfaces`：HTTP v1/v2 控制器、DTO、协议映射
- `application`：UseCase + LangGraph 编排
- `domain`：纯业务规则（召回、重排、决策）
- `infrastructure`：LLM、知识库、会话持久化、可观测性适配器
- `shared`：通用值对象与工具

## 目录结构

```txt
src/
  interfaces/http/
  application/
  domain/
  infrastructure/
  shared/
```

## 快速开始

```bash
npm install
cp .env.example .env
npm run start:dev
```

## API

### v1（兼容层）
- `GET /healthz`
- `POST /chat/turn`
- `POST /chat/reset`

### v2（标准化）
- `GET /v2/health`
- `POST /v2/chat/sessions/:sessionId/turns`
- `POST /v2/chat/sessions/:sessionId/reset`

### v1 示例

```bash
curl -X POST http://localhost:3000/chat/turn \
  -H 'Content-Type: application/json' \
  -d '{"sessionId":"demo-user-001","message":"我的相机有通知但是没有声音"}'
```

### v2 示例

```bash
curl -X POST http://localhost:3000/v2/chat/sessions/demo-user-001/turns \
  -H 'Content-Type: application/json' \
  -d '{"message":"我的相机有通知但是没有声音"}'
```

## 会话持久化

- 内存优先读取与写入
- 异步文件落盘到 `.runtime/sessions/`
- 事件日志：`events/*.ndjson`
- 快照：`snapshots/*.json`

## 文档与协作规范

- AGENTS:
  - `/Users/lindarui/projects/sop-matcher/AGENTS.md`
  - `/Users/lindarui/projects/sop-matcher/src/domain/AGENTS.md`
  - `/Users/lindarui/projects/sop-matcher/src/application/AGENTS.md`
  - `/Users/lindarui/projects/sop-matcher/src/infrastructure/AGENTS.md`
  - `/Users/lindarui/projects/sop-matcher/src/interfaces/AGENTS.md`
- 自动摘要：
  - `npm run generate:summary`
  - 输出到 `docs/project-summary.md` 与 `docs/project-summary.en.md`

## 质量门禁

```bash
npm run lint
npm run typecheck
npm test
npm run summary:check
```
