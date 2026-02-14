import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

function randomPort() {
  return Math.floor(Math.random() * 1000) + 31000;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHealth(port, retries = 30) {
  for (let i = 0; i < retries; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (response.ok) {
        return true;
      }
    } catch {
      // keep retrying while the app boots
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

  return { child, stop, getLogs: () => logs };
}

test('service boots and health endpoint is reachable', async () => {
  const port = randomPort();
  const server = startServer(port);

  try {
    const ok = await waitForHealth(port, 40);
    assert.equal(ok, true, `Service did not become healthy. Logs:\n${server.getLogs()}`);

    const healthResponse = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(healthResponse.status, 200);
    const payload = await healthResponse.json();
    assert.deepEqual(payload, { ok: true });
  } finally {
    await server.stop();
  }
});

test('chat turn endpoint responds with structured payload', async () => {
  const port = randomPort();
  const server = startServer(port);

  try {
    const ok = await waitForHealth(port, 40);
    assert.equal(ok, true, `Service did not become healthy. Logs:\n${server.getLogs()}`);

    const response = await fetch(`http://127.0.0.1:${port}/chat/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'test-session-001',
        message: '我的相机有通知但是没有声音',
        workflowMode: 'tool_agent',
      }),
    });

    assert.equal(response.status, 201);
    const payload = await response.json();
    assert.equal(typeof payload.reply, 'string');
    assert.equal(typeof payload.sessionId, 'string');
    assert.equal(Array.isArray(payload.topCandidates), true);
  } finally {
    await server.stop();
  }
});
