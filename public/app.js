const state = {
  sessionId: makeSessionId(),
  workflowMode: 'classic',
  messages: [],
  decisions: [],
  loading: false,
  health: 'checking',
};

const sessionInput = document.getElementById('sessionId');
const workflowModeSelect = document.getElementById('workflowMode');
const newSessionBtn = document.getElementById('newSessionBtn');
const healthBadge = document.getElementById('healthBadge');
const messagesEl = document.getElementById('messages');
const decisionsEl = document.getElementById('decisions');
const turnCountEl = document.getElementById('turnCount');
const decisionCountEl = document.getElementById('decisionCount');
const composer = document.getElementById('composer');
const inputEl = document.getElementById('messageInput');
const sendBtn = document.getElementById('sendBtn');
let isComposing = false;

sessionInput.value = state.sessionId;
workflowModeSelect.value = state.workflowMode;

appendSystemMessage('会话已创建。请输入问题开始排障。');
render();
checkHealth();
setInterval(checkHealth, 15000);

composer.addEventListener('submit', async (event) => {
  event.preventDefault();
  await handleSend();
});

inputEl.addEventListener('keydown', async (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !isComposing) {
    event.preventDefault();
    await handleSend();
  }
});

inputEl.addEventListener('compositionstart', () => {
  isComposing = true;
});

inputEl.addEventListener('compositionend', () => {
  isComposing = false;
});

newSessionBtn.addEventListener('click', async () => {
  await resetSession();
});

sessionInput.addEventListener('change', () => {
  const next = sessionInput.value.trim();
  if (next) {
    state.sessionId = next;
    render();
  }
});

workflowModeSelect.addEventListener('change', () => {
  state.workflowMode = normalizeWorkflowMode(workflowModeSelect.value);
});

async function handleSend() {
  const content = inputEl.value.trim();
  if (!content || state.loading) {
    return;
  }

  const sessionId = sessionInput.value.trim() || state.sessionId;
  const workflowMode = normalizeWorkflowMode(workflowModeSelect.value);
  state.sessionId = sessionId;
  state.workflowMode = workflowMode;

  state.messages.push({
    role: 'user',
    content,
    at: new Date().toISOString(),
    turn: state.decisions.length + 1,
  });

  composer.reset();
  inputEl.value = '';
  inputEl.dispatchEvent(new Event('input', { bubbles: true }));
  state.loading = true;
  render();

  try {
    const response = await fetch('/chat/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, message: content, workflowMode }),
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(`HTTP ${response.status}: ${errorBody}`);
    }

    const data = await response.json();
    const normalizedDecision = {
      ...data,
      __workflowMode: data?.meta?.workflowMode ?? workflowMode,
    };
    state.decisions.push(normalizedDecision);
    state.messages.push({
      role: 'assistant',
      content: normalizedDecision.reply ?? 'N/A',
      at: new Date().toISOString(),
      turn: state.decisions.length,
    });
  } catch (error) {
    appendSystemMessage(`请求失败：${error.message}`);
  } finally {
    // Force-clear once more in case browser/input method restores value.
    inputEl.value = '';
    state.loading = false;
    render();
  }
}

async function resetSession() {
  const sessionId = sessionInput.value.trim() || state.sessionId;

  try {
    await fetch('/chat/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }),
    });
  } catch {
    // ignore reset errors for UX continuity
  }

  state.sessionId = makeSessionId();
  sessionInput.value = state.sessionId;
  state.messages = [];
  state.decisions = [];
  appendSystemMessage('已重置会话。你可以开始新的排障对话。');
  render();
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

function appendSystemMessage(content) {
  state.messages.push({
    role: 'system',
    content,
    at: new Date().toISOString(),
    turn: state.decisions.length,
  });
}

function normalizeWorkflowMode(input) {
  if (input === 'tool_agent') return 'tool_agent';
  if (input === 'knowledge_graph') return 'knowledge_graph';
  return 'classic';
}

function render() {
  renderMessages();
  renderDecisions();
  renderHealth();

  sendBtn.disabled = state.loading;
  sendBtn.textContent = state.loading ? '思考中...' : '发送';

  turnCountEl.textContent = `${state.decisions.length} 轮`;
  decisionCountEl.textContent = `${state.decisions.length} 条`;
}

function renderMessages() {
  messagesEl.innerHTML = state.messages
    .map((message) => {
      return `
      <article class="msg ${message.role}">
        <div class="msg-meta">${roleLabel(message.role)} · ${formatTime(message.at)}${message.turn ? ` · 第${message.turn}轮` : ''}</div>
        <div class="msg-body">${escapeHtml(message.content).replace(/\n/g, '<br/>')}</div>
      </article>`;
    })
    .join('');

  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function renderDecisions() {
  if (state.decisions.length === 0) {
    decisionsEl.innerHTML = '<div class="empty-placeholder">暂无决策记录，发送第一条消息后会显示意图识别、候选 SOP 和澄清问题。</div>';
    return;
  }

  decisionsEl.innerHTML = state.decisions
    .map((decision, index) => {
      const turn = index + 1;
      const intentCore = decision.intent?.core ?? 'N/A';
      const intentConfidence = safeNumber(decision.intent?.confidence);
      const goalHint = decision.intent?.goalHint ?? '';
      const goalHintConfidence = safeNumber(decision.intent?.goalHintConfidence);
      const evidence = Array.isArray(decision.intent?.evidence) ? decision.intent.evidence : [];
      const topCandidates = Array.isArray(decision.topCandidates) ? decision.topCandidates : [];
      const answeredScenarios = decision.answeredScenarios ?? {};
      const pending = decision.pendingQuestion;
      const recommendation = decision.recommendation;
      const workflowMode = decision.__workflowMode ?? decision.meta?.workflowMode ?? 'classic';

      return `
      <article class="turn-card ${decision.done ? 'is-done' : 'is-pending'}">
        <header class="turn-head">
          <span class="turn-index">第 ${turn} 轮</span>
          <span class="badge ${decision.done ? 'done' : 'pending'}">${decision.done ? '已收敛' : '进行中'}</span>
        </header>

        <div class="turn-block compact">
          <div class="turn-label">Workflow</div>
          <div class="turn-value"><code>${escapeHtml(String(workflowMode))}</code></div>
        </div>

        <div class="turn-block compact">
          <div class="turn-label">Trace ID</div>
          <div class="turn-value"><code>${escapeHtml(decision.traceId ?? 'N/A')}</code></div>
        </div>

        <div class="turn-block wide">
          <div class="turn-label">核心意图（置信度 ${intentConfidence}）</div>
          <div class="turn-value">${escapeHtml(intentCore)}</div>
          ${
            evidence.length
              ? `<ul class="candidate-list">${evidence.map((item) => `<li>${escapeHtml(String(item))}</li>`).join('')}</ul>`
              : '<div class="turn-value">无 evidence</div>'
          }
        </div>

        <div class="turn-block">
          <div class="turn-label">目标提示（Goal Hint）</div>
          <div class="turn-value">${goalHint ? `${escapeHtml(goalHint)}（置信度 ${goalHintConfidence}）` : '无'}</div>
        </div>

        <div class="turn-block wide">
          <div class="turn-label">Top SOP 候选</div>
          ${
            topCandidates.length
              ? `<ol class="candidate-list">${topCandidates
                  .map(
                    (item) =>
                      `<li>${escapeHtml(item.sopTitle)} <code>${escapeHtml(item.sopId)}</code> · score=${safeNumber(item.score)} · goal=${escapeHtml(item.goal)}</li>`,
                  )
                  .join('')}</ol>`
              : '<div class="turn-value">无候选</div>'
          }
        </div>

        <div class="turn-block wide">
          <div class="turn-label">已确认场景</div>
          <div class="kv-list">${renderScenarioChips(answeredScenarios)}</div>
        </div>

        <div class="turn-block wide">
          <div class="turn-label">待澄清问题</div>
          <div class="turn-value">${
            pending
              ? `${escapeHtml(pending.scenarioName)}：${(pending.options || []).map((x) => escapeHtml(String(x))).join(' / ')}`
              : '无'
          }</div>
        </div>

        <div class="turn-block wide">
          <div class="turn-label">最终推荐</div>
          <div class="turn-value">${
            recommendation
              ? `${escapeHtml(recommendation.sopTitle)}（ID: ${escapeHtml(recommendation.sopId)}，confidence: ${safeNumber(recommendation.confidence)}）`
              : '无'
          }</div>
        </div>
      </article>`;
    })
    .join('');

  decisionsEl.scrollTop = decisionsEl.scrollHeight;
}

function renderScenarioChips(answeredScenarios) {
  const entries = Object.entries(answeredScenarios);
  if (entries.length === 0) {
    return '<span class="kv-chip empty">暂无</span>';
  }

  return entries
    .map(([key, value]) => `<span class="kv-chip">${escapeHtml(key)}: ${escapeHtml(String(value))}</span>`)
    .join('');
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

function roleLabel(role) {
  if (role === 'user') {
    return '用户';
  }
  if (role === 'assistant') {
    return '助手';
  }
  return '系统';
}

function makeSessionId() {
  return `web-${Date.now().toString(36)}`;
}

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString('zh-CN', { hour12: false });
  } catch {
    return 'N/A';
  }
}

function safeNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num.toFixed(3) : 'N/A';
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
