import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const cwd = process.cwd();
const docsDir = join(cwd, 'docs');
const zhPath = join(docsDir, 'project-summary.md');
const enPath = join(docsDir, 'project-summary.en.md');
const checkMode = process.argv.includes('--check');

function listTsFiles(relDir) {
  const root = join(cwd, relDir);
  const output = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.ts')) {
        output.push(full.replace(`${cwd}/`, ''));
      }
    }
  };
  walk(root);
  return output.sort();
}

function buildMarkdown(lang) {
  const domainFiles = listTsFiles('src/domain');
  const appFiles = listTsFiles('src/application');
  const infraFiles = listTsFiles('src/infrastructure');
  const interfaceFiles = listTsFiles('src/interfaces');

  if (lang === 'zh') {
    return `# 项目逻辑摘要（自动生成）

## Bounded Context
- Conversation Context：会话状态、pending question、多轮消息轨迹。
- SOP Matching Context：召回、排序、决策（finalize/clarify/fallback）。
- Knowledge Context：知识文件加载、目标与 SOP 候选计算。
- Observability Context：trace/span 记录与链路透传。

## Use Case 流程
1. HTTP 控制器接收请求（v1 / v2）。
2. \`HandleTurnUseCase\` 拉取会话、开启 trace、调用 LangGraph 工作流。
3. 工作流执行槽位解析、意图推断、候选检索、决策与回复生成。
4. 结果写入 SessionRepository（内存 + 异步文件）。
5. 返回 v2 结构；v1 通过 mapper 兼容旧协议。

## Ports / Adapters
- KnowledgeRepository -> FileKnowledgeRepository
- IntentInferencePort / ScenarioFactExtractionPort / ScenarioAnswerClassifierPort -> MinimaxLlmAdapter
- ObservabilityPort -> LangfuseObservabilityAdapter
- SessionRepository -> FileBackedSessionRepository

## API 对照
- v1: \`POST /chat/turn\`, \`POST /chat/reset\`, \`GET /healthz\`
- v2: \`POST /v2/chat/sessions/:sessionId/turns\`, \`POST /v2/chat/sessions/:sessionId/reset\`, \`GET /v2/health\`

## 关键领域规则
- 决策阈值在 \`domain/matching/services/decision-policy.ts\` 统一定义。
- SOP 召回/重排与追问问题选择在 \`domain/matching/services/sop-ranking.policy.ts\`。
- 会话持久化策略：500ms 事件缓冲、10 次或 30 秒快照。

## 代码清单
### Domain
${domainFiles.map((file) => `- ${file}`).join('\n')}

### Application
${appFiles.map((file) => `- ${file}`).join('\n')}

### Infrastructure
${infraFiles.map((file) => `- ${file}`).join('\n')}

### Interfaces
${interfaceFiles.map((file) => `- ${file}`).join('\n')}
`;
  }

  return `# Project Logic Summary (Auto-generated)

## Bounded Contexts
- Conversation Context: session state, pending questions, multi-turn timeline.
- SOP Matching Context: retrieval, ranking, and action decisions.
- Knowledge Context: JSON knowledge loading and candidate calculation.
- Observability Context: trace/span lifecycle management.

## Use-case Flow
1. HTTP controllers receive v1/v2 requests.
2. \`HandleTurnUseCase\` loads session state, starts trace, and invokes LangGraph workflow.
3. Workflow runs slot resolution, intent inference, candidate retrieval, decision, and response generation.
4. SessionRepository persists state in memory and async file storage.
5. v2 response is returned directly; v1 is mapped for backward compatibility.

## Ports / Adapters
- KnowledgeRepository -> FileKnowledgeRepository
- IntentInferencePort / ScenarioFactExtractionPort / ScenarioAnswerClassifierPort -> MinimaxLlmAdapter
- ObservabilityPort -> LangfuseObservabilityAdapter
- SessionRepository -> FileBackedSessionRepository

## API Comparison
- v1: \`POST /chat/turn\`, \`POST /chat/reset\`, \`GET /healthz\`
- v2: \`POST /v2/chat/sessions/:sessionId/turns\`, \`POST /v2/chat/sessions/:sessionId/reset\`, \`GET /v2/health\`

## Core Domain Rules
- Decision thresholds are defined in \`domain/matching/services/decision-policy.ts\`.
- SOP ranking and clarification strategy are defined in \`domain/matching/services/sop-ranking.policy.ts\`.
- Session persistence policy: 500ms event buffer, snapshot every 10 operations or 30 seconds.

## File Inventory
### Domain
${domainFiles.map((file) => `- ${file}`).join('\n')}

### Application
${appFiles.map((file) => `- ${file}`).join('\n')}

### Infrastructure
${infraFiles.map((file) => `- ${file}`).join('\n')}

### Interfaces
${interfaceFiles.map((file) => `- ${file}`).join('\n')}
`;
}

function writeOrCheck(path, content) {
  if (!checkMode) {
    writeFileSync(path, content, 'utf-8');
    return;
  }
  const current = readFileSync(path, 'utf-8');
  if (current !== content) {
    throw new Error(`${path} is out of date. Run: npm run generate:summary`);
  }
}

const zhContent = buildMarkdown('zh');
const enContent = buildMarkdown('en');
writeOrCheck(zhPath, zhContent);
writeOrCheck(enPath, enContent);
