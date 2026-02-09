# SOP Matcher Agent Guide / 项目协作规范

## 1) Project Mission / 项目目标
- Build a maintainable SOP matching service with clear DDD boundaries.
- 构建可维护的 SOP 匹配服务，保持清晰的 DDD 分层边界。

## 2) Layer Rules / 分层红线
- `src/interfaces`: HTTP adapters only; no domain logic.
- `src/application`: use cases + workflow orchestration; depends on ports.
- `src/domain`: pure business rules; no Nest, no IO, no external clients.
- `src/infrastructure`: adapter implementations for ports, filesystem, LLM, observability.
- `src/shared`: cross-cutting utilities/value objects.

## 3) Dependency Direction / 依赖方向
- Allowed: `interfaces -> application -> domain`.
- Allowed: `infrastructure -> application + domain`.
- Disallowed: `domain -> application/infrastructure/interfaces`.

## 4) API Strategy / API 策略
- Keep v1 compatibility (`/chat/turn`, `/chat/reset`, `/healthz`).
- Evolve with v2 (`/v2/...`) and map to v1 via mapper.

## 5) Quality Gates / 质量门禁
- Must pass `npm run lint`, `npm run typecheck`, `npm test`, `npm run summary:check`.
- Use strict TypeScript and keep boundary-safe imports.

## 6) Session Persistence / 会话存储
- Repository is memory-first with async file persistence under `.runtime/sessions`.
- `.runtime` is runtime-only and must not be committed.

## 7) Documentation / 文档要求
- Keep `docs/project-summary.md` and `docs/project-summary.en.md` generated and up-to-date.
- Update AGENTS files when boundaries or workflows change.
