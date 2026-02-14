import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

function randomPort() {
  return Math.floor(Math.random() * 1000) + 32000;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(url, retries = 30) {
  for (let i = 0; i < retries; i += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return true;
      }
    } catch {
      // retry until boot complete
    }
    await sleep(300);
  }
  return false;
}

function startServer(port) {
  const env = {
    ...process.env,
    PORT: String(port),
  };

  const child = spawn('node', ['dist/main.js'], {
    cwd: process.cwd(),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let logs = '';
  child.stdout.on('data', (chunk) => {
    logs += chunk.toString();
  });
  child.stderr.on('data', (chunk) => {
    logs += chunk.toString();
  });

  const stop = async () => {
    if (!child.killed) {
      child.kill('SIGTERM');
      await sleep(200);
    }
  };

  return { stop, getLogs: () => logs };
}

test('v2 health endpoint returns versioned payload', async () => {
  const port = randomPort();
  const server = startServer(port);

  try {
    const ok = await waitFor(`http://127.0.0.1:${port}/v2/health`, 50);
    assert.equal(ok, true, `Service did not become healthy. Logs:\n${server.getLogs()}`);

    const response = await fetch(`http://127.0.0.1:${port}/v2/health`);
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.version, 'v2');
  } finally {
    await server.stop();
  }
});

test('v2 turn endpoint returns decision/intent/trace/meta contracts', async () => {
  const port = randomPort();
  const server = startServer(port);

  try {
    const ok = await waitFor(`http://127.0.0.1:${port}/v2/health`, 50);
    assert.equal(ok, true, `Service did not become healthy. Logs:\n${server.getLogs()}`);

    const response = await fetch(`http://127.0.0.1:${port}/v2/chat/sessions/test-v2-001/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: '我的相机有通知但是没有声音',
      }),
    });

    assert.equal(response.status, 201);
    const payload = await response.json();
    assert.equal(typeof payload.reply, 'string');
    assert.equal(typeof payload.intent?.core, 'string');
    assert.equal(typeof payload.decision?.action, 'string');
    assert.equal(typeof payload.trace?.traceId, 'string');
    assert.equal(typeof payload.meta?.latencyMs, 'number');
    assert.equal(payload.meta?.version, 'v2');
    assert.equal(payload.meta?.workflowMode, 'classic');
  } finally {
    await server.stop();
  }
});

test('v2 turn endpoint supports tool_agent workflow mode', async () => {
  const port = randomPort();
  const server = startServer(port);

  try {
    const ok = await waitFor(`http://127.0.0.1:${port}/v2/health`, 50);
    assert.equal(ok, true, `Service did not become healthy. Logs:\n${server.getLogs()}`);

    const response = await fetch(`http://127.0.0.1:${port}/v2/chat/sessions/test-v2-tool-001/turns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: '我的相机有通知但是没有声音',
        workflowMode: 'tool_agent',
      }),
    });

    assert.equal(response.status, 201);
    const payload = await response.json();
    assert.equal(typeof payload.reply, 'string');
    assert.equal(payload.meta?.workflowMode, 'tool_agent');
  } finally {
    await server.stop();
  }
});
