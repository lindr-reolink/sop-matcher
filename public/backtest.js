const WORKFLOW_STORAGE_KEY = 'sop.backtest.workflow_mode';
const CONCURRENCY = 5;

const COLUMN_ALIASES = {
  conversation: ['前三句用户消息', '会话内容', '会话', '用户会话'],
  expectedGoal: ['期望核心目标', '期望用户核心目标'],
  expectedSopTitle: ['期望SOP Title', '期望SOP标题', '期望SOP'],
};

const FILTERED_EXPECTED_GOALS = new Set(['待补充', '不明确']);

const state = {
  workflowMode: loadWorkflowMode(),
  health: 'checking',
  importedRows: [],
  runnableRows: [],
  results: [],
  running: false,
  cancelling: false,
  runId: '',
  completed: 0,
  total: 0,
  success: 0,
  failed: 0,
  abortController: null,
  fileName: '',
  columnMap: null,
  promptEditor: {
    loading: false,
    saving: false,
    modules: [],
    selectedTemplateId: 'infer_core_intent',
    message: '加载中...',
    messageType: 'info',
  },
};

const fileInput = document.getElementById('fileInput');
const workflowModeSelect = document.getElementById('workflowMode');
const startBtn = document.getElementById('startBtn');
const cancelBtn = document.getElementById('cancelBtn');
const healthBadge = document.getElementById('healthBadge');
const progressBar = document.getElementById('progressBar');
const progressText = document.getElementById('progressText');
const fileSummary = document.getElementById('fileSummary');
const runMessage = document.getElementById('runMessage');
const runStatusText = document.getElementById('runStatusText');
const resultBody = document.getElementById('resultBody');
const resultCount = document.getElementById('resultCount');
const emptyState = document.getElementById('emptyState');
const summaryTimestamp = document.getElementById('summaryTimestamp');
const metricTotal = document.getElementById('metricTotal');
const metricSuccess = document.getElementById('metricSuccess');
const metricFailed = document.getElementById('metricFailed');
const metricGoalRate = document.getElementById('metricGoalRate');
const metricSopRate = document.getElementById('metricSopRate');
const promptEditorStatusText = document.getElementById('promptEditorStatusText');
const promptEditorMessage = document.getElementById('promptEditorMessage');
const promptTemplateSelect = document.getElementById('promptTemplateSelect');
const promptReloadBtn = document.getElementById('promptReloadBtn');
const promptSaveBtn = document.getElementById('promptSaveBtn');
const promptSystemFileName = document.getElementById('promptSystemFileName');
const promptUserFileName = document.getElementById('promptUserFileName');
const promptSystemInput = document.getElementById('promptSystemInput');
const promptUserInput = document.getElementById('promptUserInput');

workflowModeSelect.value = state.workflowMode;
promptTemplateSelect.value = state.promptEditor.selectedTemplateId;
render();
checkHealth();
setInterval(checkHealth, 15000);
loadPromptTemplates();

fileInput.addEventListener('change', async (event) => {
  const file = event.target.files?.[0] ?? null;
  await handleFileChange(file);
});

workflowModeSelect.addEventListener('change', () => {
  state.workflowMode = normalizeWorkflowMode(workflowModeSelect.value);
  localStorage.setItem(WORKFLOW_STORAGE_KEY, state.workflowMode);
  render();
});

startBtn.addEventListener('click', async () => {
  await runBatchBacktest();
});

cancelBtn.addEventListener('click', () => {
  requestCancel();
});

promptTemplateSelect.addEventListener('change', () => {
  state.promptEditor.selectedTemplateId = promptTemplateSelect.value;
  renderPromptEditor();
});

promptReloadBtn.addEventListener('click', async () => {
  await loadPromptTemplates();
});

promptSaveBtn.addEventListener('click', async () => {
  await savePromptTemplates();
});

promptSystemInput.addEventListener('input', () => {
  const current = getSelectedPromptModule();
  if (!current) return;
  current.files.system.content = promptSystemInput.value;
});

promptUserInput.addEventListener('input', () => {
  const current = getSelectedPromptModule();
  if (!current) return;
  current.files.user.content = promptUserInput.value;
});

async function handleFileChange(file) {
  clearRunState();

  if (!file) {
    state.fileName = '';
    state.importedRows = [];
    state.runnableRows = [];
    state.columnMap = null;
    setRunMessage('请先导入文件。', 'info');
    render();
    return;
  }

  if (!window.XLSX) {
    setRunMessage('XLSX 解析库未加载，请刷新页面重试。', 'error');
    render();
    return;
  }

  state.fileName = file.name;

  try {
    const arrayBuffer = await file.arrayBuffer();
    const workbook = window.XLSX.read(arrayBuffer, { type: 'array' });
    const sheetName = workbook.SheetNames[0];

    if (!sheetName) {
      throw new Error('文件中没有可用工作表');
    }

    const sheet = workbook.Sheets[sheetName];
    const rawRows = window.XLSX.utils.sheet_to_json(sheet, { defval: '' });
    const headers = extractHeaders(rawRows);
    const columnMap = detectColumnMap(headers);

    if (!columnMap.conversation || !columnMap.expectedGoal) {
      throw new Error(
        `缺少必要列。已识别列: ${headers.join(' / ') || '无'}。必须包含会话列(${COLUMN_ALIASES.conversation.join('、')})和期望核心目标列(${COLUMN_ALIASES.expectedGoal.join('、')})`,
      );
    }

    const importedRows = rawRows.map((row, index) => normalizeImportedRow(row, index, columnMap));
    const runnableRows = importedRows.filter((row) => shouldRunRow(row.expectedGoal));

    state.importedRows = importedRows;
    state.runnableRows = runnableRows;
    state.columnMap = columnMap;

    setRunMessage('文件解析成功，可开始回测。', 'success');
  } catch (error) {
    state.importedRows = [];
    state.runnableRows = [];
    state.columnMap = null;
    setRunMessage(`文件解析失败：${(error).message}`, 'error');
  }

  render();
}

async function runBatchBacktest() {
  if (state.running) {
    return;
  }

  if (!state.runnableRows.length) {
    setRunMessage('当前没有可回测样本，请先导入有效文件。', 'error');
    render();
    return;
  }

  state.running = true;
  state.cancelling = false;
  state.runId = `${Date.now()}`;
  sharedTaskIndex = 0;
  state.results = [];
  state.completed = 0;
  state.total = state.runnableRows.length;
  state.success = 0;
  state.failed = 0;
  state.abortController = new AbortController();
  setRunMessage('', 'info');
  render();

  const workers = Array.from({ length: Math.min(CONCURRENCY, state.total) }, () => createWorker());

  await Promise.all(workers);

  state.running = false;
  state.abortController = null;
  summaryTimestamp.textContent = formatTime(new Date().toISOString());

  if (state.cancelling) {
    setRunMessage('回测已取消，已保留当前结果。', 'info');
  } else {
    setRunMessage('批量回测已完成。', 'success');
  }

  render();
}

function createWorker() {
  return (async () => {
    while (true) {
      if (state.cancelling) {
        break;
      }

      const next = getNextTask();
      if (!next) {
        break;
      }

      const startAt = Date.now();
      let result;

      try {
        result = await executeRow(next, state.abortController.signal);
      } catch (error) {
        const isAbortError = error instanceof DOMException && error.name === 'AbortError';
        const previewMessages = extractFirstThreeUserMessages(next.conversationSource);
        result = {
          rowIndex: next.rowIndex,
          workflowMode: state.workflowMode,
          firstThreeMessages: previewMessages.join('\n'),
          expectedGoal: next.expectedGoal,
          expectedSopTitle: next.expectedSopTitle,
          actualGoal: '',
          goalHintReason: '',
          actualReply: isAbortError ? '任务已取消' : '',
          actualSopTitle: '',
          goalMatched: false,
          sopMatched: null,
          error: isAbortError ? '请求已取消' : (error).message,
          durationMs: 0,
        };
      }

      result.durationMs = Date.now() - startAt;
      state.results[next.taskIndex] = result;
      state.completed += 1;
      if (result.error) {
        state.failed += 1;
      } else {
        state.success += 1;
      }
      render();
    }
  })();
}

let sharedTaskIndex = 0;

function getNextTask() {
  if (sharedTaskIndex >= state.runnableRows.length) {
    return null;
  }
  const row = state.runnableRows[sharedTaskIndex];
  const task = {
    ...row,
    taskIndex: sharedTaskIndex,
  };
  sharedTaskIndex += 1;
  return task;
}

async function executeRow(row, signal) {
  const messages = extractFirstThreeUserMessages(row.conversationSource);
  if (!messages.length) {
    throw new Error('无法提取有效用户消息');
  }

  const sessionId = `bt-${state.runId}-${row.rowIndex}`;
  let lastTurn = null;

  for (const message of messages) {
    if (state.cancelling) {
      throw new DOMException('aborted', 'AbortError');
    }

    const response = await fetch('/chat/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        message,
        workflowMode: state.workflowMode,
      }),
      signal,
    });

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`HTTP ${response.status}: ${body}`);
    }

    lastTurn = await response.json();
  }

  const goalHint = String(lastTurn?.intent?.goalHint ?? '').trim();
  const goalHintConfidence = Number(lastTurn?.intent?.goalHintConfidence ?? 0);
  const knowledgeGoalFromRecommendation = String(lastTurn?.recommendation?.goal ?? '').trim();
  const knowledgeGoalFromTopCandidate = String(lastTurn?.topCandidates?.[0]?.goal ?? '').trim();
  const actualGoal =
    goalHint || knowledgeGoalFromRecommendation || knowledgeGoalFromTopCandidate || String(lastTurn?.intent?.core ?? '').trim();
  const intentEvidence = Array.isArray(lastTurn?.intent?.evidence)
    ? lastTurn.intent.evidence.map((item) => String(item).trim()).filter(Boolean)
    : [];
  const goalHintReason = buildGoalHintReason(goalHint, goalHintConfidence, intentEvidence);
  const actualReply = String(lastTurn?.reply ?? '').trim();
  const actualSopTitle = String(lastTurn?.recommendation?.sopTitle ?? '').trim();

  return {
    rowIndex: row.rowIndex,
    workflowMode: state.workflowMode,
    firstThreeMessages: messages.join('\n'),
    expectedGoal: row.expectedGoal,
    expectedSopTitle: row.expectedSopTitle,
    actualGoal,
    goalHintReason,
    actualReply,
    actualSopTitle,
    goalMatched: normalizeForCompare(row.expectedGoal) === normalizeForCompare(actualGoal),
    sopMatched: row.expectedSopTitle
      ? normalizeForCompare(row.expectedSopTitle) === normalizeForCompare(actualSopTitle)
      : null,
    error: null,
    durationMs: 0,
  };
}

function requestCancel() {
  if (!state.running || state.cancelling) {
    return;
  }

  state.cancelling = true;
  if (state.abortController) {
    state.abortController.abort();
  }
  setRunMessage('正在取消任务...', 'info');
  render();
}

function normalizeImportedRow(row, index, columnMap) {
  return {
    rowIndex: index + 2,
    conversationSource: String(row[columnMap.conversation] ?? '').trim(),
    expectedGoal: String(row[columnMap.expectedGoal] ?? '').trim(),
    expectedSopTitle: columnMap.expectedSopTitle ? String(row[columnMap.expectedSopTitle] ?? '').trim() : '',
    firstThreeMessages: '',
  };
}

function shouldRunRow(expectedGoal) {
  const normalized = normalizeForCompare(expectedGoal);
  if (!normalized) {
    return false;
  }
  return !FILTERED_EXPECTED_GOALS.has(normalized);
}

function detectColumnMap(headers) {
  return {
    conversation: findHeader(headers, COLUMN_ALIASES.conversation),
    expectedGoal: findHeader(headers, COLUMN_ALIASES.expectedGoal),
    expectedSopTitle: findHeader(headers, COLUMN_ALIASES.expectedSopTitle),
  };
}

function findHeader(headers, aliases) {
  const normalizedHeaderMap = new Map();
  for (const header of headers) {
    normalizedHeaderMap.set(normalizeHeader(header), header);
  }

  for (const alias of aliases) {
    const hit = normalizedHeaderMap.get(normalizeHeader(alias));
    if (hit) {
      return hit;
    }
  }

  return null;
}

function extractHeaders(rows) {
  if (!rows.length) {
    return [];
  }

  return Object.keys(rows[0]).map((item) => String(item).replace(/^\uFEFF/, '').trim());
}

function extractFirstThreeUserMessages(text) {
  const source = String(text ?? '').trim();
  if (!source) {
    return [];
  }

  const lines = source
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const markedUserLines = lines
    .map((line) => {
      const matched = line.match(/^(?:\[?用户\]?|user)\s*[:：-]\s*(.+)$/i);
      return matched ? matched[1].trim() : null;
    })
    .filter(Boolean);

  if (markedUserLines.length > 0) {
    return dedupeAndPick(markedUserLines, 3);
  }

  if (lines.length >= 3) {
    return dedupeAndPick(lines, 3);
  }

  const sentenceParts = source
    .replace(/\r?\n/g, ' ')
    .split(/[。！？!?]+|\.(?:\s|$)/g)
    .map((part) => part.trim())
    .filter(Boolean);

  if (sentenceParts.length > 0) {
    return dedupeAndPick(sentenceParts, 3);
  }

  return [source.slice(0, 2000)];
}

function dedupeAndPick(items, maxCount) {
  const output = [];
  const seen = new Set();

  for (const item of items) {
    if (!item) {
      continue;
    }
    const key = normalizeForCompare(item);
    if (!key || seen.has(key)) {
      continue;
    }

    seen.add(key);
    output.push(item.slice(0, 2000));

    if (output.length >= maxCount) {
      break;
    }
  }

  return output;
}

function normalizeHeader(value) {
  return String(value).replace(/^\uFEFF/, '').replace(/\s+/g, '').toLowerCase();
}

function normalizeForCompare(value) {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[，。！？；：、“”‘’（）【】《》]/g, '')
    .toLowerCase();
}

function clearRunState() {
  sharedTaskIndex = 0;
  state.results = [];
  state.completed = 0;
  state.total = 0;
  state.success = 0;
  state.failed = 0;
  state.running = false;
  state.cancelling = false;
  state.abortController = null;
  summaryTimestamp.textContent = '-';
}

function render() {
  renderHealth();
  renderProgress();
  renderSummary();
  renderResults();
  renderControls();
  renderPromptEditor();
}

function renderControls() {
  workflowModeSelect.disabled = state.running;
  fileInput.disabled = state.running;
  startBtn.disabled = state.running || !state.runnableRows.length;
  cancelBtn.disabled = !state.running;

  if (!state.fileName) {
    fileSummary.textContent = '请先导入文件。';
  } else {
    const mappedConversation = state.columnMap?.conversation ?? '未识别';
    const mappedGoal = state.columnMap?.expectedGoal ?? '未识别';
    const mappedSop = state.columnMap?.expectedSopTitle ?? '未识别';

    fileSummary.textContent = `文件: ${state.fileName} | 总行数: ${state.importedRows.length} | 可执行: ${state.runnableRows.length} | 映射: 会话=${mappedConversation}, 期望核心目标=${mappedGoal}, 期望SOP Title=${mappedSop}`;
  }

  if (state.running) {
    runStatusText.classList.remove('status-done', 'status-cancel', 'status-error');
    runStatusText.textContent = state.cancelling ? '取消中' : '执行中';
    return;
  }

  if (state.completed > 0) {
    runStatusText.classList.remove('status-error');
    runStatusText.classList.toggle('status-cancel', state.cancelling);
    runStatusText.classList.toggle('status-done', !state.cancelling);
    runStatusText.textContent = state.cancelling ? '已取消' : '已完成';
    return;
  }

  runStatusText.classList.remove('status-done', 'status-cancel', 'status-error');
  runStatusText.textContent = '未开始';
}

function renderProgress() {
  const total = state.total || state.runnableRows.length;
  const completed = state.completed;
  const percentage = total > 0 ? Math.floor((completed / total) * 100) : 0;

  progressBar.style.width = `${percentage}%`;
  progressText.textContent = `${completed} / ${total} (${percentage}%)`;
  progressBar.parentElement.setAttribute('aria-valuenow', String(percentage));
}

function renderSummary() {
  metricTotal.textContent = String(state.total || state.runnableRows.length);
  metricSuccess.textContent = String(state.success);
  metricFailed.textContent = String(state.failed);

  const validGoalRows = state.results.filter((row) => row && !row.error);
  const goalMatchHits = validGoalRows.filter((row) => row.goalMatched).length;
  const goalRate = validGoalRows.length > 0 ? (goalMatchHits / validGoalRows.length) * 100 : 0;

  const validSopRows = validGoalRows.filter((row) => row.expectedSopTitle);
  const sopMatchHits = validSopRows.filter((row) => row.sopMatched === true).length;
  const sopRate = validSopRows.length > 0 ? (sopMatchHits / validSopRows.length) * 100 : 0;

  metricGoalRate.textContent = `${goalRate.toFixed(2)}%`;
  metricSopRate.textContent = `${sopRate.toFixed(2)}%`;
}

function renderResults() {
  const rows = state.results.filter(Boolean);
  resultCount.textContent = `${rows.length} 条`;

  if (!rows.length) {
    resultBody.innerHTML = '';
    emptyState.style.display = 'block';
    return;
  }

  emptyState.style.display = 'none';

  resultBody.innerHTML = rows
    .map((row) => {
      const rowClass = `result-row ${classifyResultRow(row)}`;
      const replyText = row.error ? `[ERROR] ${row.error}` : row.actualReply;
      const goalBadge = renderMatchBadge('Goal', row.goalMatched);
      const sopBadge = renderMatchBadge('SOP', row.sopMatched);
      const durationText = Number.isFinite(row.durationMs) ? `${row.durationMs}ms` : '-';

      return `
      <tr class="${rowClass}">
        <td>
          <div class="cell-stack">
            <div class="cell-meta">#${escapeHtml(String(row.rowIndex))} · ${escapeHtml(String(row.workflowMode || state.workflowMode))} · ${escapeHtml(durationText)}</div>
            <div class="cell-line">${escapeHtml(row.firstThreeMessages)}</div>
          </div>
        </td>
        <td>
          <div class="cell-stack">
            ${goalBadge}
            <div class="cell-line">${escapeHtml(row.expectedGoal)}</div>
          </div>
        </td>
        <td>
          <div class="cell-stack">
            ${sopBadge}
            <div class="cell-line">${escapeHtml(row.expectedSopTitle)}</div>
          </div>
        </td>
        <td><div class="cell-line">${escapeHtml(row.actualGoal)}</div></td>
        <td><div class="cell-line">${escapeHtml(row.goalHintReason || '')}</div></td>
        <td>
          <div class="cell-stack">
            ${row.error ? '<div class="match-badge bad">请求错误</div>' : '<div class="match-badge na">模型回复</div>'}
            <div class="cell-line reply-preview">${escapeHtml(replyText)}</div>
          </div>
        </td>
        <td><div class="cell-line">${escapeHtml(row.actualSopTitle)}</div></td>
      </tr>`;
    })
    .join('');
}

function classifyResultRow(row) {
  if (row.error) {
    return 'error';
  }

  if (row.goalMatched && (row.sopMatched === true || row.sopMatched === null)) {
    return 'success';
  }

  if (row.goalMatched || row.sopMatched === true) {
    return 'partial';
  }

  return 'mismatch';
}

function renderMatchBadge(label, matched) {
  if (matched === true) {
    return `<div class="match-badge ok">${escapeHtml(label)} 命中</div>`;
  }

  if (matched === false) {
    return `<div class="match-badge bad">${escapeHtml(label)} 未命中</div>`;
  }

  return `<div class="match-badge warn">${escapeHtml(label)} 无期望值</div>`;
}

function buildGoalHintReason(goalHint, goalHintConfidence, evidence) {
  if (!goalHint) {
    return '';
  }

  const reasonText = evidence.length > 0 ? evidence.join('；') : '无模型证据';
  const confidenceText = Number.isFinite(goalHintConfidence) ? goalHintConfidence.toFixed(2) : '0.00';
  return `goal_hint=${goalHint} | conf=${confidenceText} | reason=${reasonText}`;
}

function setRunMessage(message, type) {
  runMessage.textContent = message;
  runMessage.classList.remove('hint-success', 'hint-error');

  if (type === 'success') {
    runMessage.classList.add('hint-success');
  } else if (type === 'error') {
    runMessage.classList.add('hint-error');
  }
}

async function loadPromptTemplates() {
  state.promptEditor.loading = true;
  setPromptEditorMessage('正在加载 prompt 文件...', 'info');
  renderPromptEditor();

  try {
    const response = await fetch('/v2/ops/prompts/minimax/templates', { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    }

    const data = await response.json();
    state.promptEditor.modules = Array.isArray(data?.items) ? data.items : [];
    if (!state.promptEditor.modules.find((item) => item.id === state.promptEditor.selectedTemplateId)) {
      state.promptEditor.selectedTemplateId = state.promptEditor.modules[0]?.id || 'infer_core_intent';
      promptTemplateSelect.value = state.promptEditor.selectedTemplateId;
    }

    setPromptEditorMessage('Prompt 文件已加载。', 'success');
  } catch (error) {
    setPromptEditorMessage(`加载失败：${error.message}`, 'error');
  } finally {
    state.promptEditor.loading = false;
    renderPromptEditor();
  }
}

async function savePromptTemplates() {
  const current = getSelectedPromptModule();
  if (!current || state.promptEditor.saving) {
    return;
  }

  state.promptEditor.saving = true;
  setPromptEditorMessage('正在保存到项目 prompt 文件...', 'info');
  renderPromptEditor();

  try {
    const response = await fetch(`/v2/ops/prompts/minimax/templates/${encodeURIComponent(current.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemContent: promptSystemInput.value,
        userContent: promptUserInput.value,
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    }

    const data = await response.json();
    const updated = data?.item;
    const index = state.promptEditor.modules.findIndex((item) => item.id === current.id);
    if (updated && index >= 0) {
      state.promptEditor.modules[index] = updated;
    }
    setPromptEditorMessage('已保存，并已刷新服务端 prompt 缓存。', 'success');
  } catch (error) {
    setPromptEditorMessage(`保存失败：${error.message}`, 'error');
  } finally {
    state.promptEditor.saving = false;
    renderPromptEditor();
  }
}

function renderPromptEditor() {
  promptReloadBtn.disabled = state.promptEditor.loading || state.promptEditor.saving;
  promptSaveBtn.disabled = state.promptEditor.loading || state.promptEditor.saving || !getSelectedPromptModule();
  promptTemplateSelect.disabled = state.promptEditor.loading || state.promptEditor.saving;

  const current = getSelectedPromptModule();
  const statusClass = state.promptEditor.messageType === 'error' ? 'status-error' : state.promptEditor.messageType === 'success' ? 'status-done' : '';
  promptEditorStatusText.classList.remove('status-done', 'status-error');
  if (statusClass) {
    promptEditorStatusText.classList.add(statusClass);
  }
  promptEditorStatusText.textContent = state.promptEditor.loading
    ? '加载中'
    : state.promptEditor.saving
      ? '保存中'
      : current?.title || '未加载';

  promptEditorMessage.textContent = state.promptEditor.message;
  promptEditorMessage.classList.remove('hint-success', 'hint-error');
  if (state.promptEditor.messageType === 'success') {
    promptEditorMessage.classList.add('hint-success');
  } else if (state.promptEditor.messageType === 'error') {
    promptEditorMessage.classList.add('hint-error');
  }

  if (!current) {
    promptSystemFileName.textContent = '-';
    promptUserFileName.textContent = '-';
    promptSystemInput.value = '';
    promptUserInput.value = '';
    promptSystemInput.disabled = true;
    promptUserInput.disabled = true;
    return;
  }

  promptSystemFileName.textContent = current.files?.system?.templateName || '-';
  promptUserFileName.textContent = current.files?.user?.templateName || '-';
  if (document.activeElement !== promptSystemInput) {
    promptSystemInput.value = current.files?.system?.content || '';
  }
  if (document.activeElement !== promptUserInput) {
    promptUserInput.value = current.files?.user?.content || '';
  }
  promptSystemInput.disabled = false;
  promptUserInput.disabled = false;
}

function getSelectedPromptModule() {
  return state.promptEditor.modules.find((item) => item.id === state.promptEditor.selectedTemplateId) || null;
}

function setPromptEditorMessage(message, type = 'info') {
  state.promptEditor.message = message;
  state.promptEditor.messageType = type;
}

async function checkHealth() {
  try {
    const response = await fetch('/healthz', { cache: 'no-store' });
    state.health = response.ok ? 'online' : 'offline';
  } catch {
    state.health = 'offline';
  }
  renderHealth();
}

function renderHealth() {
  healthBadge.classList.remove('online', 'offline');
  if (state.health === 'online') {
    healthBadge.classList.add('online');
    healthBadge.textContent = '服务在线';
    return;
  }

  if (state.health === 'offline') {
    healthBadge.classList.add('offline');
    healthBadge.textContent = '服务离线';
    return;
  }

  healthBadge.textContent = '检查中';
}

function normalizeWorkflowMode(input) {
  if (input === 'tool_agent') {
    return 'tool_agent';
  }
  if (input === 'knowledge_graph') {
    return 'knowledge_graph';
  }
  return 'classic';
}

function loadWorkflowMode() {
  const stored = localStorage.getItem(WORKFLOW_STORAGE_KEY);
  return normalizeWorkflowMode(stored ?? 'tool_agent');
}

function escapeHtml(input) {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\n/g, '<br/>');
}

function formatTime(iso) {
  return new Date(iso).toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}
