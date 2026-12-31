#!/usr/bin/env node
/**
 * One-shot, event-driven WebSocket waiter for Current Session Inbox tasks.
 * Zero polling, zero sleep loops, zero stdout while waiting.
 *
 * Usage:
 *   node scripts/wait-inbox.mjs [--timeout-sec 1500] [--base-url http://127.0.0.1:3001]
 */

function parseArgs(argv) {
  let timeoutSec = 1500;
  let baseUrl = process.env.OFFICE_API_URL || 'http://127.0.0.1:3001';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--timeout-sec' && i + 1 < argv.length) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed > 0) {
        timeoutSec = parsed;
      }
    } else if (arg.startsWith('--timeout-sec=')) {
      const parsed = Number(arg.slice('--timeout-sec='.length));
      if (Number.isFinite(parsed) && parsed > 0) {
        timeoutSec = parsed;
      }
    } else if (arg === '--base-url' && i + 1 < argv.length) {
      baseUrl = argv[++i];
    } else if (arg.startsWith('--base-url=')) {
      baseUrl = arg.slice('--base-url='.length);
    }
  }

  baseUrl = baseUrl.replace(/\/+$/, '');
  return { timeoutSec, baseUrl };
}

function isPendingInboxTask(task) {
  return Boolean(
    task &&
      task.dispatchMode === 'current_session_inbox' &&
      task.status === 'pending'
  );
}

async function fetchPendingInbox(baseUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${baseUrl}/api/inbox`, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`GET /api/inbox failed with HTTP ${res.status}`);
    }
    const data = await res.json();
    const tasks = Array.isArray(data?.tasks) ? data.tasks : [];
    return tasks.filter((t) => t && t.status === 'pending');
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const { timeoutSec, baseUrl } = parseArgs(process.argv.slice(2));
  const wsUrl = `${baseUrl.replace(/^http/i, 'ws')}/ws`;

  // 1. Immediate one-shot HTTP check
  try {
    const pending = await fetchPendingInbox(baseUrl);
    if (pending.length > 0) {
      process.stdout.write(`${JSON.stringify({ event: 'inbox_task_ready', tasks: pending })}\n`);
      process.exit(0);
    }
  } catch (err) {
    process.stderr.write(
      `${JSON.stringify({ event: 'error', message: err instanceof Error ? err.message : String(err) })}\n`
    );
    process.exit(1);
  }

  // 2. Event-driven WebSocket wait with finite timeout & up to 3 reconnect attempts
  let finished = false;
  let activeWs = null;
  let reconnectTimer = null;
  let attempts = 0;
  const maxRetries = 3;

  const cleanup = () => {
    clearTimeout(deadlineTimer);
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (activeWs) {
      try {
        activeWs.close();
      } catch {
        // ignore
      }
      activeWs = null;
    }
  };

  const finish = (code, line, stream = process.stdout) => {
    if (finished) return;
    finished = true;
    cleanup();
    if (line) {
      stream.write(`${line}\n`);
    }
    process.exit(code);
  };

  process.on('SIGINT', () => finish(0, null));
  process.on('SIGTERM', () => finish(0, null));

  const deadlineTimer = setTimeout(() => {
    finish(0, JSON.stringify({ event: 'timeout' }));
  }, Math.round(timeoutSec * 1000));

  const connect = () => {
    if (finished) return;
    const ws = new WebSocket(wsUrl);
    activeWs = ws;
    let settledThisSocket = false;

    ws.addEventListener('open', () => {
      attempts = 0;
    });

    ws.addEventListener('message', (ev) => {
      if (finished) return;
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
      } catch {
        return;
      }

      if (msg?.type === 'task:update' && isPendingInboxTask(msg.payload)) {
        finish(0, JSON.stringify({ event: 'inbox_task_ready', task: msg.payload }));
        return;
      }

      if (msg?.type === 'chat:message' && msg.payload?.role === 'user') {
        finish(0, JSON.stringify({ event: 'inbox_message_ready', message: msg.payload }));
        return;
      }

      if (msg?.type === 'state:sync' && Array.isArray(msg.payload?.tasks)) {
        const pending = msg.payload.tasks.filter(isPendingInboxTask);
        if (pending.length > 0) {
          finish(0, JSON.stringify({ event: 'inbox_task_ready', tasks: pending }));
        }
      }
    });

    const handleDisconnect = (reason) => {
      if (finished || settledThisSocket) return;
      settledThisSocket = true;
      activeWs = null;
      attempts += 1;
      if (attempts > maxRetries) {
        finish(
          1,
          JSON.stringify({ event: 'error', message: reason || 'WebSocket disconnected' }),
          process.stderr
        );
        return;
      }
      reconnectTimer = setTimeout(connect, 1000 * attempts);
    };

    ws.addEventListener('error', () => {
      handleDisconnect(`WebSocket error connecting to ${wsUrl}`);
    });

    ws.addEventListener('close', () => {
      handleDisconnect(`WebSocket closed (${wsUrl})`);
    });
  };

  connect();
}

main();
