import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WsEvent } from '../../../shared/types.js';
import { OfficeDatabase } from '../db/database.js';
import { createApp } from '../app.js';

function createTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function initGitFixture(dir: string): void {
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'Test Dev'], { cwd: dir });
  writeFileSync(join(dir, 'README.md'), '# Demo App\nA local test repository for Virtual Office.');
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'demo-app',
      description: 'Demo TS project',
      dependencies: { fastify: '^5.0.0', typescript: '^5.0.0' },
    })
  );
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'Initial commit'], { cwd: dir });
  // Leave one untracked file to test git status detection
  writeFileSync(join(dir, 'draft.txt'), 'untracked change\n');
}

test('SQLite persistence restores settings, projects, agents, tasks, and logs across restart', () => {
  const dir = createTempDir('office-db-test-');
  const dbPath = join(dir, 'office.db');

  try {
    const db1 = new OfficeDatabase(dbPath);
    db1.saveSettings({
      scanRoots: [dir],
      antigravityApiUrl: 'http://127.0.0.1:41234',
      defaultTaskTimeoutSeconds: 90,
      autoScanOnStartup: false,
    });
    const { project } = db1.upsertProject({
      name: 'Persisted Project',
      path: join(dir, 'proj-a'),
      description: 'Survives restart',
      techStack: ['TypeScript', 'Vue 3'],
    });
    assert.equal(project.progressPercent, null);
    assert.equal(project.progressStatus, 'unknown');

    const agent = db1.createAgent({
      name: 'Alice',
      role: 'Lead Dev',
      projectId: project.id,
      adapterType: 'cli',
      workDir: project.path,
    });

    const task = db1.createTask({
      title: 'Verify persistence',
      projectId: project.id,
      agentId: agent.id,
      priority: 'high',
    });
    db1.appendLog({
      agentId: agent.id,
      taskId: task.id,
      level: 'stdout',
      message: 'Hello persistent world',
    });
    db1.close();

    // Re-open database from disk
    const db2 = new OfficeDatabase(dbPath);
    const settings = db2.getSettings();
    assert.equal(settings.defaultTaskTimeoutSeconds, 90);
    assert.equal(settings.antigravityApiUrl, 'http://127.0.0.1:41234');
    assert.equal(settings.scanRoots.length, 1);

    const restoredProject = db2.getProject(project.id);
    assert.ok(restoredProject);
    assert.equal(restoredProject.name, 'Persisted Project');
    assert.equal(restoredProject.taskStats.total, 1);
    assert.equal(restoredProject.progressPercent, 0);
    assert.equal(restoredProject.progressStatus, 'known');

    const restoredAgents = db2.listAgents();
    assert.equal(restoredAgents.length, 1);
    assert.equal(restoredAgents[0].name, 'Alice');

    const restoredLogs = db2.listAgentLogs(agent.id);
    assert.equal(restoredLogs.length, 1);
    assert.equal(restoredLogs[0].message, 'Hello persistent world');
    db2.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Project scanner discovers repos, extracts Git metadata, and enforces honest Unknown progress', async () => {
  const rootDir = createTempDir('office-scan-test-');
  const dbPath = join(rootDir, 'test.db');
  const repoWithoutTodo = join(rootDir, 'alpha-repo');
  const repoWithTodo = join(rootDir, 'beta-python');
  const ignoredNodeModules = join(rootDir, 'node_modules', 'fake-pkg');

  mkdirSync(repoWithoutTodo, { recursive: true });
  mkdirSync(repoWithTodo, { recursive: true });
  mkdirSync(ignoredNodeModules, { recursive: true });

  initGitFixture(repoWithoutTodo);
  writeFileSync(join(repoWithTodo, 'pyproject.toml'), '[project]\nname = "beta"\n');
  writeFileSync(
    join(repoWithTodo, 'TODO.md'),
    '- [x] Setup repo\n- [x] Add parser\n- [ ] Ship UI\n- [ ] Write docs\n'
  );
  writeFileSync(join(ignoredNodeModules, 'package.json'), '{"name":"ignored"}');

  const { app } = await createApp({ dbPath, skipInitialScan: true });
  try {
    const addRootRes = await app.inject({
      method: 'POST',
      url: '/api/settings/scan-roots',
      payload: { path: rootDir, scanNow: true },
    });
    assert.equal(addRootRes.statusCode, 200);
    const body = addRootRes.json() as {
      settings: { scanRoots: string[] };
      scanResult: { scannedCount: number; projects: Array<{ name: string; progressPercent: number | null; progressStatus: string; gitBranch: string | null; recentCommits: unknown[]; fileChanges: unknown[]; techStack: string[] }> };
    };

    assert.equal(body.scanResult.scannedCount, 2);
    const alpha = body.scanResult.projects.find((p) => p.name === 'alpha-repo');
    const beta = body.scanResult.projects.find((p) => p.name === 'beta-python');
    assert.ok(alpha, 'alpha-repo should be discovered');
    assert.ok(beta, 'beta-python should be discovered');

    // Honest Unknown progress when no tracked tasks and no checklist exist
    assert.equal(alpha.progressPercent, null);
    assert.equal(alpha.progressStatus, 'unknown');
    assert.equal(alpha.gitBranch, 'main');
    assert.equal(alpha.recentCommits.length, 1);
    assert.ok(alpha.fileChanges.length >= 1);
    assert.ok(alpha.techStack.includes('Fastify'));

    // Real checklist progress (2/4 = 50%)
    assert.equal(beta.progressPercent, 50);
    assert.equal(beta.progressStatus, 'known');
    assert.ok(beta.techStack.includes('Python'));
  } finally {
    await app.close();
    rmSync(rootDir, { recursive: true, force: true });
  }
});

test('CliAdapter executes real commands, streams logs over WebSocket, handles stop and retry, and drives Meeting Room sessions', async () => {
  const workDir = createTempDir('office-task-test-');
  const dbPath = join(workDir, 'tasks.db');
  const { app, office } = await createApp({ dbPath, skipInitialScan: true });

  const address = await app.listen({ port: 0, host: '127.0.0.1' });
  const wsUrl = address.replace(/^http/, 'ws') + '/ws';

  const receivedEvents: WsEvent[] = [];
  const ws = new WebSocket(wsUrl);

  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', (err) => reject(err), { once: true });
  });

  ws.addEventListener('message', (event) => {
    try {
      receivedEvents.push(JSON.parse(String(event.data)) as WsEvent);
    } catch {
      // ignore
    }
  });

  // Wait briefly for initial state:sync
  await new Promise((r) => setTimeout(r, 150));
  assert.ok(
    receivedEvents.some((e) => e.type === 'state:sync'),
    'WebSocket should deliver initial state:sync'
  );

  try {
    // 1. Create a project and two CLI agents
    const projRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Runtime Lab', path: workDir },
    });
    assert.equal(projRes.statusCode, 201);
    const project = projRes.json() as { id: string; agentIds: string[] };
    assert.equal(project.agentIds.length, 1);
    const leadAgentId = project.agentIds[0];

    const subAgentRes = await app.inject({
      method: 'POST',
      url: '/api/agents',
      payload: {
        name: 'Helper Bot',
        role: 'Sub-Agent',
        projectId: project.id,
        adapterType: 'cli',
        workDir,
        parentAgentId: leadAgentId,
      },
    });
    assert.equal(subAgentRes.statusCode, 201);
    const subAgent = subAgentRes.json() as { id: string; connectionMode: string };
    assert.equal(subAgent.connectionMode, 'spawned_real');

    // 2. Dispatch a parent task with a sub-task (triggers Meeting Room session)
    const createTaskRes = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        title: 'Run real CLI diagnostics',
        projectId: project.id,
        agentId: leadAgentId,
        command: 'echo "lead-output-ok"',
        subTasks: [
          {
            title: 'Helper verification',
            agentId: subAgent.id,
            command: 'echo "sub-output-ok"',
          },
        ],
      },
    });
    assert.equal(createTaskRes.statusCode, 201);
    const created = createTaskRes.json() as {
      task: { id: string };
      subTasks: Array<{ id: string }>;
      meeting: { id: string; active: boolean; leadAgentId: string; subAgentIds: string[] } | null;
    };
    assert.ok(created.meeting, 'Multi-agent task should create a meeting session');
    assert.equal(created.meeting.leadAgentId, leadAgentId);
    assert.deepEqual(created.meeting.subAgentIds, [subAgent.id]);

    await office.tasks.waitForTask(created.task.id);
    await office.tasks.waitForTask(created.subTasks[0].id);

    const finishedTask = office.db.getTask(created.task.id)!;
    assert.equal(finishedTask.status, 'completed');
    assert.ok(finishedTask.resultSummary?.includes('lead-output-ok'));

    const updatedProject = office.db.getProject(project.id)!;
    assert.equal(updatedProject.progressPercent, 100);
    assert.equal(updatedProject.progressStatus, 'known');

    const logs = office.db.listAgentLogs(leadAgentId, 50, created.task.id);
    assert.ok(logs.some((l) => l.level === 'stdout' && l.message.includes('lead-output-ok')));

    // 3. Test stopping a long-running task and then retrying it
    const longTaskRes = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        title: 'Long sleeping command',
        projectId: project.id,
        agentId: leadAgentId,
        command: 'sleep 10',
      },
    });
    const longTask = (longTaskRes.json() as { task: { id: string } }).task;
    await new Promise((r) => setTimeout(r, 150));

    const stopRes = await app.inject({
      method: 'POST',
      url: `/api/tasks/${longTask.id}/stop`,
    });
    assert.equal(stopRes.statusCode, 200);
    const stopped = stopRes.json() as { status: string; errorMessage: string | null };
    assert.equal(stopped.status, 'failed');

    // Patch command to fast succeeding command and retry
    office.db.updateTask(longTask.id, { command: 'echo "retried-successfully"' });
    const retryRes = await app.inject({
      method: 'POST',
      url: `/api/tasks/${longTask.id}/retry`,
    });
    assert.equal(retryRes.statusCode, 200);
    await office.tasks.waitForTask(longTask.id);
    const retried = office.db.getTask(longTask.id)!;
    assert.equal(retried.status, 'completed');
    assert.equal(retried.retryCount, 1);

    // 4. Verify WebSocket received live broadcasts
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(receivedEvents.some((e) => e.type === 'task:update'));
    assert.ok(receivedEvents.some((e) => e.type === 'agent:update'));
    assert.ok(receivedEvents.some((e) => e.type === 'log:append'));
    assert.ok(receivedEvents.some((e) => e.type === 'meeting:update'));
    assert.ok(receivedEvents.some((e) => e.type === 'project:update'));
  } finally {
    ws.close();
    await app.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('AntigravityAdapter reports unavailable honestly without env vars and connects via documented ConversationService when present', async () => {
  const prevAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const prevToken = process.env.ANTIGRAVITY_CSRF_TOKEN;
  delete process.env.ANTIGRAVITY_LS_ADDRESS;
  delete process.env.ANTIGRAVITY_CSRF_TOKEN;

  const { app: appOffline } = await createApp({ dbPath: ':memory:', skipInitialScan: true });
  try {
    const health = (await appOffline.inject({ method: 'GET', url: '/api/health' })).json() as {
      adapters: Array<{ adapterType: string; available: boolean; connectionMode: string }>;
    };
    const ag = health.adapters.find((a) => a.adapterType === 'antigravity');
    assert.ok(ag);
    assert.equal(ag.available, false);
    assert.equal(ag.connectionMode, 'connected_real');
  } finally {
    await appOffline.close();
  }

  // Now spin up a mock Connect HTTP+JSON ConversationService server
  const mockServer = createServer((req, res) => {
    assert.equal(req.headers['connect-protocol-version'], '1');
    assert.equal(req.headers['x-antigravity-csrf-token'], 'test-csrf-token');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url?.endsWith('/ListConversations')) {
      res.end(
        JSON.stringify({
          conversations: [
            {
              conversationId: 'conv-real-001',
              annotations: { title: 'Backend Architect Session' },
              state: { runState: 'RUN_STATE_RUNNING', updateTime: new Date().toISOString() },
            },
          ],
        })
      );
    } else if (req.url?.endsWith('/CreateConversation')) {
      res.end(
        JSON.stringify({
          conversation: {
            conversationId: 'conv-created-999',
            state: { runState: 'RUN_STATE_RUNNING' },
          },
        })
      );
    } else if (req.url?.endsWith('/GetConversation')) {
      res.end(
        JSON.stringify({
          conversationId: 'conv-created-999',
          state: { runState: 'RUN_STATE_IDLE', summary: 'Completed via Antigravity API' },
        })
      );
    } else {
      res.end(JSON.stringify({}));
    }
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = mockServer.address();
  assert.ok(addr && typeof addr === 'object');

  process.env.ANTIGRAVITY_LS_ADDRESS = `127.0.0.1:${addr.port}`;
  process.env.ANTIGRAVITY_CSRF_TOKEN = 'test-csrf-token';

  const { app: appOnline } = await createApp({ dbPath: ':memory:', skipInitialScan: true });
  try {
    const discRes = await appOnline.inject({ method: 'POST', url: '/api/agents/discover' });
    assert.equal(discRes.statusCode, 200);
    const discBody = discRes.json() as {
      adapters: Array<{ adapterType: string; available: boolean; discoveredSessions: unknown[] }>;
      importedAgents: Array<{ sessionId: string; connectionMode: string; status: string }>;
    };
    const ag = discBody.adapters.find((a) => a.adapterType === 'antigravity');
    assert.ok(ag?.available);
    assert.equal(discBody.importedAgents.length, 1);
    assert.equal(discBody.importedAgents[0].sessionId, 'conv-real-001');
    assert.equal(discBody.importedAgents[0].connectionMode, 'connected_real');
    assert.equal(discBody.importedAgents[0].status, 'working');
  } finally {
    await appOnline.close();
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    if (prevAddr !== undefined) process.env.ANTIGRAVITY_LS_ADDRESS = prevAddr;
    else delete process.env.ANTIGRAVITY_LS_ADDRESS;
    if (prevToken !== undefined) process.env.ANTIGRAVITY_CSRF_TOKEN = prevToken;
    else delete process.env.ANTIGRAVITY_CSRF_TOKEN;
  }
});

test('POST /api/projects/scan syncs Antigravity projects + connected_real sessions, maps local paths honestly, deduplicates, and polls live runState', async () => {
  const prevAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const prevToken = process.env.ANTIGRAVITY_CSRF_TOKEN;
  const prevProjId = process.env.ANTIGRAVITY_PROJECT_ID;

  const rootDir = createTempDir('office-ag-scan-');
  const workspaceDir = join(rootDir, 'current-workspace');
  const summaryLinkedDir = join(rootDir, 'quant-project');
  mkdirSync(workspaceDir, { recursive: true });
  mkdirSync(summaryLinkedDir, { recursive: true });
  initGitFixture(workspaceDir);

  let currentRunState = 'RUN_STATE_RUNNING';

  const mockServer = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url?.endsWith('/ListConversations')) {
      res.end(
        JSON.stringify({
          conversations: [
            {
              id: 'conv-ws-001',
              metadata: { projectId: 'ag-proj-workspace' },
              annotations: { title: 'Current Workspace App' },
              state: {
                summary: 'Working on local workspace',
                runState: currentRunState,
                updateTime: '2026-12-31T10:00:00Z',
              },
            },
            {
              id: 'conv-quant-001',
              metadata: { projectId: 'ag-proj-quant' },
              annotations: { title: 'Quant Analytics' },
              state: {
                summary: `Analyzing strategy in '${summaryLinkedDir}'`,
                runState: 'RUN_STATE_IDLE',
                updateTime: '2026-12-30T10:00:00Z',
              },
            },
            {
              id: 'conv-cloud-001',
              metadata: { projectId: 'ag-proj-remote' },
              annotations: { title: 'Remote Design Concept' },
              state: {
                summary: 'No local path mentioned here',
                runState: 'RUN_STATE_IDLE',
                updateTime: '2026-12-29T10:00:00Z',
              },
            },
          ],
        })
      );
    } else {
      res.end(JSON.stringify({}));
    }
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = mockServer.address();
  assert.ok(addr && typeof addr === 'object');

  process.env.ANTIGRAVITY_LS_ADDRESS = `127.0.0.1:${addr.port}`;
  process.env.ANTIGRAVITY_CSRF_TOKEN = 'scan-test-token';
  process.env.ANTIGRAVITY_PROJECT_ID = 'ag-proj-workspace';

  const { app, office } = await createApp({
    dbPath: ':memory:',
    skipInitialScan: true,
    defaultWorkspacePath: workspaceDir,
    disablePolling: true,
  });

  try {
    // Seed local workspace project first to verify deduplication when Antigravity matches it
    await office.addOrRefreshProjectFromPath(workspaceDir);
    assert.equal(office.db.listProjects().length, 1);

    // Trigger Scan All (POST /api/projects/scan) with 0 local scanRoots configured!
    const scanRes = await app.inject({ method: 'POST', url: '/api/projects/scan' });
    assert.equal(scanRes.statusCode, 200);
    const body = scanRes.json() as {
      antigravityAvailable: boolean;
      antigravityProjectsCount: number;
      antigravityAgentsCount: number;
      projects: Array<{
        id: string;
        name: string;
        path: string;
        isGitRepo: boolean;
        gitBranch: string | null;
        techStack: string[];
        progressPercent: number | null;
        progressStatus: string;
        antigravityProjectId?: string | null;
        agentIds: string[];
      }>;
    };

    assert.equal(body.antigravityAvailable, true);
    assert.equal(body.antigravityProjectsCount, 3);
    assert.equal(body.antigravityAgentsCount, 3);
    assert.equal(body.projects.length, 3, 'Should link existing workspace without duplicating');

    const wsProj = body.projects.find((p) => p.antigravityProjectId === 'ag-proj-workspace');
    assert.ok(wsProj);
    assert.equal(wsProj.isGitRepo, true);
    assert.equal(wsProj.gitBranch, 'main');
    assert.ok(wsProj.techStack.includes('Antigravity'));
    assert.equal(wsProj.progressPercent, null);
    assert.equal(wsProj.progressStatus, 'unknown');

    const remoteProj = body.projects.find((p) => p.antigravityProjectId === 'ag-proj-remote');
    assert.ok(remoteProj);
    assert.equal(remoteProj.path, 'antigravity://project/ag-proj-remote');
    assert.equal(remoteProj.isGitRepo, false);
    assert.equal(remoteProj.progressPercent, null);
    assert.equal(remoteProj.progressStatus, 'unknown');

    const connectedAgents = office.db
      .listAgents()
      .filter((a) => a.connectionMode === 'connected_real');
    assert.equal(connectedAgents.length, 3);
    const wsAgent = connectedAgents.find((a) => a.sessionId === 'conv-ws-001');
    assert.ok(wsAgent);
    assert.equal(wsAgent.status, 'working');

    // Re-scanning must be idempotent (no duplicate projects or agents)
    const rescanRes = await app.inject({ method: 'POST', url: '/api/projects/scan' });
    assert.equal(rescanRes.statusCode, 200);
    assert.equal(office.db.listProjects().length, 3);
    assert.equal(
      office.db.listAgents().filter((a) => a.connectionMode === 'connected_real').length,
      3
    );

    // Idle polling skips when wsClients === 0 and no active Antigravity tasks
    currentRunState = 'RUN_STATE_IDLE';
    const skippedCount = await office.pollConnectedAntigravityAgents(false);
    assert.equal(skippedCount, 0);

    // Forced/active polling detects RUN_STATE_RUNNING -> RUN_STATE_IDLE transition
    const updatedCount = await office.pollConnectedAntigravityAgents(true);
    assert.equal(updatedCount, 1);
    const polledAgent = office.db.getAgentBySessionId('conv-ws-001')!;
    assert.equal(polledAgent.status, 'completed');
  } finally {
    await app.close();
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    rmSync(rootDir, { recursive: true, force: true });
    if (prevAddr !== undefined) process.env.ANTIGRAVITY_LS_ADDRESS = prevAddr;
    else delete process.env.ANTIGRAVITY_LS_ADDRESS;
    if (prevToken !== undefined) process.env.ANTIGRAVITY_CSRF_TOKEN = prevToken;
    else delete process.env.ANTIGRAVITY_CSRF_TOKEN;
    if (prevProjId !== undefined) process.env.ANTIGRAVITY_PROJECT_ID = prevProjId;
    else delete process.env.ANTIGRAVITY_PROJECT_ID;
  }
});

test('Strict project-scoped agent validation (400), task.title persistence on antigravity:// projects, newest-first ordering, and WS task:update emission', async () => {
  const prevAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const prevToken = process.env.ANTIGRAVITY_CSRF_TOKEN;

  const mockServer = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url?.endsWith('/ListConversations')) {
      res.end(
        JSON.stringify({
          conversations: [
            {
              id: 'conv-ag-only-1',
              metadata: { projectId: 'ag-remote-uuid-42' },
              annotations: { title: 'Remote AG Project' },
              state: { runState: 'RUN_STATE_IDLE', updateTime: '2026-12-31T10:00:00Z' },
            },
          ],
        })
      );
    } else if (req.url?.endsWith('/CreateConversation')) {
      res.end(
        JSON.stringify({
          conversation: {
            conversationId: 'conv-dispatched-777',
            state: { runState: 'RUN_STATE_IDLE', summary: 'Dispatched cleanly' },
          },
        })
      );
    } else if (req.url?.endsWith('/GetConversation')) {
      res.end(
        JSON.stringify({
          conversationId: 'conv-dispatched-777',
          state: { runState: 'RUN_STATE_IDLE', summary: 'Completed AG task' },
        })
      );
    } else {
      res.end(JSON.stringify({}));
    }
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = mockServer.address();
  assert.ok(addr && typeof addr === 'object');

  process.env.ANTIGRAVITY_LS_ADDRESS = `127.0.0.1:${addr.port}`;
  process.env.ANTIGRAVITY_CSRF_TOKEN = 'strict-scope-token';

  const { app, office } = await createApp({
    dbPath: ':memory:',
    skipInitialScan: true,
    disablePolling: true,
  });

  const listenAddr = await app.listen({ port: 0, host: '127.0.0.1' });
  const wsUrl = listenAddr.replace(/^http/, 'ws') + '/ws';
  const receivedEvents: WsEvent[] = [];
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', (err) => reject(err), { once: true });
  });
  ws.addEventListener('message', (event) => {
    try {
      receivedEvents.push(JSON.parse(String(event.data)) as WsEvent);
    } catch {
      // ignore
    }
  });

  try {
    // Sync Antigravity remote project (path = antigravity://project/ag-remote-uuid-42)
    await office.syncAntigravityProjectsAndAgents();
    const agProject = office.db.getProjectByAntigravityId('ag-remote-uuid-42')!;
    assert.ok(agProject);
    assert.equal(agProject.path, 'antigravity://project/ag-remote-uuid-42');
    const agAgent = office.db.getAgentBySessionId('conv-ag-only-1')!;
    assert.ok(agAgent);
    assert.equal(agAgent.projectId, agProject.id);

    // Create a second independent project with its own agent
    const { project: otherProject } = office.db.upsertProject({
      name: 'Other Project',
      path: '/tmp/other-project-scope-test',
    });
    const otherAgent = office.db.createAgent({
      name: 'Other Agent',
      role: 'Engineer',
      projectId: otherProject.id,
      adapterType: 'simulated',
    });

    // 1. Cross-project POST /api/tasks must be rejected with HTTP 400
    const crossPost = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        title: 'Illegal cross-project task',
        projectId: agProject.id,
        agentId: otherAgent.id,
      },
    });
    assert.equal(crossPost.statusCode, 400);
    assert.match(String((crossPost.json() as { error: string }).error), /Cross-project agent assignment/);

    // 2. Cross-project subTask must also be rejected with HTTP 400
    const crossSub = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        title: 'Parent valid, sub invalid',
        projectId: agProject.id,
        agentId: agAgent.id,
        subTasks: [{ title: 'Bad sub', agentId: otherAgent.id }],
      },
    });
    assert.equal(crossSub.statusCode, 400);
    assert.match(String((crossSub.json() as { error: string }).error), /Cross-project agent assignment/);

    // 3. Create pending task and verify PATCH /api/tasks/:id rejects cross-project reassignment
    const pendingRes = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        title: '  Keep My Exact Title  ',
        description: 'Task stored before dispatch',
        projectId: agProject.id,
        agentId: agAgent.id,
        dispatchImmediately: false,
      },
    });
    assert.equal(pendingRes.statusCode, 201);
    const pendingTask = (pendingRes.json() as { task: { id: string; title: string } }).task;
    assert.equal(pendingTask.title, 'Keep My Exact Title');

    const crossPatch = await app.inject({
      method: 'PATCH',
      url: `/api/tasks/${pendingTask.id}`,
      payload: { agentId: otherAgent.id },
    });
    assert.equal(crossPatch.statusCode, 400);

    // 4. Verify POST /api/tasks/:id/dispatch rejects cross-project mismatch if agent moved projects
    office.db.updateAgent(agAgent.id, { projectId: otherProject.id });
    const crossDispatch = await app.inject({
      method: 'POST',
      url: `/api/tasks/${pendingTask.id}/dispatch`,
    });
    assert.equal(crossDispatch.statusCode, 400);
    // Restore agent to agProject
    office.db.updateAgent(agAgent.id, { projectId: agProject.id });

    // 5. Dispatch a real task to connected_real Antigravity agent on antigravity:// project
    receivedEvents.length = 0;
    const dispatchRes = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        title: '  优化虚拟办公室任务看板  ',
        description: 'Ensure exact CJK title persists and appears immediately on Task Board',
        projectId: agProject.id,
        agentId: agAgent.id,
        timeoutSeconds: 15,
      },
    });
    assert.equal(dispatchRes.statusCode, 201);
    const dispatched = (dispatchRes.json() as { task: { id: string; title: string; status: string } }).task;
    assert.equal(dispatched.title, '优化虚拟办公室任务看板');

    // Verify immediate visibility in GET /api/tasks (newest first) & GET /api/state
    const listTasksRes = await app.inject({ method: 'GET', url: '/api/tasks' });
    const allTasks = listTasksRes.json() as Array<{ id: string; title: string }>;
    assert.equal(allTasks[0].id, dispatched.id);
    assert.equal(allTasks[0].title, '优化虚拟办公室任务看板');

    const stateRes = await app.inject({ method: 'GET', url: '/api/state' });
    const stateTasks = (stateRes.json() as { tasks: Array<{ id: string; title: string }> }).tasks;
    assert.ok(stateTasks.some((t) => t.id === dispatched.id && t.title === '优化虚拟办公室任务看板'));

    // Verify WebSocket emitted task:update with verbatim title and overview:update
    await new Promise((r) => setTimeout(r, 120));
    assert.ok(
      receivedEvents.some(
        (e) =>
          e.type === 'task:update' &&
          e.payload.id === dispatched.id &&
          e.payload.title === '优化虚拟办公室任务看板'
      ),
      'WebSocket should broadcast task:update with exact saved title'
    );
    assert.ok(
      receivedEvents.some((e) => e.type === 'overview:update'),
      'WebSocket should broadcast overview:update on dispatch'
    );

    // 6. Verify fallback title derivation when only description is sent
    const descOnlyRes = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        title: '   ',
        description: 'Derived title from description text cleanly',
        projectId: otherProject.id,
        agentId: otherAgent.id,
        dispatchImmediately: false,
      },
    });
    assert.equal(descOnlyRes.statusCode, 201);
    const descOnlyTask = (descOnlyRes.json() as { task: { title: string } }).task;
    assert.equal(descOnlyTask.title, 'Derived title from description text cleanly');

    // Stop the background Antigravity poll cleanly before closing
    await office.tasks.stopTask(dispatched.id);
  } finally {
    ws.close();
    await app.close();
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    if (prevAddr !== undefined) process.env.ANTIGRAVITY_LS_ADDRESS = prevAddr;
    else delete process.env.ANTIGRAVITY_LS_ADDRESS;
    if (prevToken !== undefined) process.env.ANTIGRAVITY_CSRF_TOKEN = prevToken;
    else delete process.env.ANTIGRAVITY_CSRF_TOKEN;
  }
});

test('CliAdapter refuses to fake-complete without command/template; AntigravityAdapter saves externalSessionId and waits for real RUN_STATE_RUNNING -> RUN_STATE_IDLE', async () => {
  const prevAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const prevToken = process.env.ANTIGRAVITY_CSRF_TOKEN;
  const prevPoll = process.env.ANTIGRAVITY_POLL_INTERVAL_MS;
  const prevIdleConfirm = process.env.ANTIGRAVITY_IDLE_CONFIRM_MS;
  const prevNoStart = process.env.ANTIGRAVITY_NO_START_TIMEOUT_MS;

  const workDir = createTempDir('office-real-exec-');
  let getPollCount = 0;

  const mockServer = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    if (req.url?.endsWith('/CreateConversation')) {
      res.end(
        JSON.stringify({
          conversation: {
            conversationId: 'conv-real-exec-888',
            state: {
              runState: 'RUN_STATE_IDLE',
              summary: '',
              updateTime: '2026-12-31T12:00:00Z',
            },
          },
        })
      );
    } else if (req.url?.endsWith('/GetConversation')) {
      getPollCount++;
      if (getPollCount <= 2) {
        // First 2 polls remain RUN_STATE_IDLE with unchanged summary/updateTime — must NOT prematurely complete!
        res.end(
          JSON.stringify({
            conversationId: 'conv-real-exec-888',
            state: {
              runState: 'RUN_STATE_IDLE',
              summary: '',
              updateTime: '2026-12-31T12:00:00Z',
            },
          })
        );
      } else if (getPollCount === 3) {
        res.end(
          JSON.stringify({
            conversationId: 'conv-real-exec-888',
            state: {
              runState: 'RUN_STATE_RUNNING',
              summary: 'Editing files in workspace',
              updateTime: '2026-12-31T12:00:05Z',
            },
          })
        );
      } else {
        res.end(
          JSON.stringify({
            conversationId: 'conv-real-exec-888',
            state: {
              runState: 'RUN_STATE_IDLE',
              summary: 'Implemented real feature cleanly',
              updateTime: '2026-12-31T12:00:12Z',
            },
          })
        );
      }
    } else {
      res.end(JSON.stringify({ conversations: [] }));
    }
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = mockServer.address();
  assert.ok(addr && typeof addr === 'object');

  process.env.ANTIGRAVITY_LS_ADDRESS = `127.0.0.1:${addr.port}`;
  process.env.ANTIGRAVITY_CSRF_TOKEN = 'real-exec-token';
  process.env.ANTIGRAVITY_POLL_INTERVAL_MS = '60';
  process.env.ANTIGRAVITY_IDLE_CONFIRM_MS = '600';
  process.env.ANTIGRAVITY_NO_START_TIMEOUT_MS = '1800';

  const { app, office } = await createApp({
    dbPath: ':memory:',
    skipInitialScan: true,
    disablePolling: true,
  });

  try {
    const projRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Real Exec Studio', path: workDir },
    });
    const project = projRes.json() as { id: string; agentIds: string[] };
    const cliAgentId = project.agentIds[0];

    // 1. CliAdapter without explicit command or commandTemplate MUST fail honestly (never fake echo!)
    const cliNoCmdRes = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        title: 'Natural language prompt sent to bare CLI agent',
        projectId: project.id,
        agentId: cliAgentId,
        dispatchMode: 'cli',
      },
    });
    assert.equal(cliNoCmdRes.statusCode, 201);
    const cliTask = (cliNoCmdRes.json() as { task: { id: string } }).task;
    await office.tasks.waitForTask(cliTask.id);
    const failedCliTask = office.db.getTask(cliTask.id)!;
    assert.equal(failedCliTask.status, 'failed');
    assert.match(failedCliTask.errorMessage ?? '', /No CLI command configured/);

    // 2. Add a connected_real Antigravity agent to the same project and verify default auto-selection prefers it
    const agAgent = office.db.createAgent({
      name: 'AGY Lead',
      role: 'Antigravity Agent',
      projectId: project.id,
      adapterType: 'antigravity',
      connectionMode: 'connected_real',
      sessionId: 'conv-existing-lead',
      workDir,
    });

    const agTaskRes = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        title: 'Build real dashboard chart',
        description: 'Run inside Antigravity session',
        projectId: project.id,
        dispatchMode: 'antigravity_session',
        timeoutSeconds: 30,
      },
    });
    assert.equal(agTaskRes.statusCode, 201);
    const agTask = (agTaskRes.json() as { task: { id: string; agentId: string } }).task;
    assert.equal(agTask.agentId, agAgent.id, 'Should auto-prefer connected_real Antigravity agent');

    // Wait briefly (after 1st early idle poll) — must STILL be in_progress and have externalSessionId saved!
    await new Promise((r) => setTimeout(r, 110));
    const midTask = office.db.getTask(agTask.id)!;
    assert.equal(midTask.status, 'in_progress', 'Must NOT prematurely complete on early RUN_STATE_IDLE');
    assert.equal(midTask.externalSessionId, 'conv-real-exec-888');

    // Wait for RUN_STATE_RUNNING (poll 3) -> RUN_STATE_IDLE (poll 4)
    await office.tasks.waitForTask(agTask.id);
    const doneAgTask = office.db.getTask(agTask.id)!;
    assert.equal(doneAgTask.status, 'completed');
    assert.equal(doneAgTask.externalSessionId, 'conv-real-exec-888');
    assert.ok(doneAgTask.resultSummary?.includes('Implemented real feature cleanly'));
    assert.ok(getPollCount >= 4, 'Should have waited through early idle polls until real run finished');
  } finally {
    await app.close();
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    rmSync(workDir, { recursive: true, force: true });
    if (prevAddr !== undefined) process.env.ANTIGRAVITY_LS_ADDRESS = prevAddr;
    else delete process.env.ANTIGRAVITY_LS_ADDRESS;
    if (prevToken !== undefined) process.env.ANTIGRAVITY_CSRF_TOKEN = prevToken;
    else delete process.env.ANTIGRAVITY_CSRF_TOKEN;
    if (prevPoll !== undefined) process.env.ANTIGRAVITY_POLL_INTERVAL_MS = prevPoll;
    else delete process.env.ANTIGRAVITY_POLL_INTERVAL_MS;
    if (prevIdleConfirm !== undefined) process.env.ANTIGRAVITY_IDLE_CONFIRM_MS = prevIdleConfirm;
    else delete process.env.ANTIGRAVITY_IDLE_CONFIRM_MS;
    if (prevNoStart !== undefined) process.env.ANTIGRAVITY_NO_START_TIMEOUT_MS = prevNoStart;
    else delete process.env.ANTIGRAVITY_NO_START_TIMEOUT_MS;
  }
});

test('Current Session Inbox lifecycle: stays pending -> GET /api/inbox -> claim -> log -> complete', async () => {
  const workDir = createTempDir('office-inbox-test-');
  const { app, office } = await createApp({
    dbPath: ':memory:',
    skipInitialScan: true,
    disablePolling: true,
  });

  try {
    const projRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Inbox Project', path: workDir },
    });
    const project = projRes.json() as { id: string; agentIds: string[] };
    const agentId = project.agentIds[0];

    // 1. Create inbox task — must stay pending and never fake-complete!
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        title: 'Review API contract in current chat',
        description: 'Queue this for my active Antigravity conversation',
        projectId: project.id,
        agentId,
        dispatchMode: 'current_session_inbox',
      },
    });
    assert.equal(createRes.statusCode, 201);
    const created = (createRes.json() as { task: { id: string; status: string; dispatchMode: string } }).task;
    assert.equal(created.status, 'pending');
    assert.equal(created.dispatchMode, 'current_session_inbox');

    // 2. GET /api/inbox returns the queued task
    const inboxRes = await app.inject({ method: 'GET', url: '/api/inbox' });
    assert.equal(inboxRes.statusCode, 200);
    const inboxBody = inboxRes.json() as { tasks: Array<{ id: string; status: string }> };
    assert.equal(inboxBody.tasks.length, 1);
    assert.equal(inboxBody.tasks[0].id, created.id);

    // 3. POST /api/inbox/:taskId/claim transitions task -> in_progress & agent -> working
    const claimRes = await app.inject({
      method: 'POST',
      url: `/api/inbox/${created.id}/claim`,
    });
    assert.equal(claimRes.statusCode, 200);
    const claimed = claimRes.json() as {
      task: { status: string; startedAt: string | null };
      agent: { status: string; currentTaskId: string | null };
    };
    assert.equal(claimed.task.status, 'in_progress');
    assert.ok(claimed.task.startedAt);
    assert.equal(claimed.agent.status, 'working');
    assert.equal(claimed.agent.currentTaskId, created.id);

    // 4. POST /api/inbox/:taskId/log appends live log
    const logRes = await app.inject({
      method: 'POST',
      url: `/api/inbox/${created.id}/log`,
      payload: { level: 'info', message: 'Reviewed routes and verified schemas.' },
    });
    assert.equal(logRes.statusCode, 201);
    const logs = office.db.listAgentLogs(agentId, 50, created.id);
    assert.ok(logs.some((l) => l.message.includes('Reviewed routes and verified schemas.')));

    // 5. POST /api/inbox/:taskId/complete marks completed, updates progress to 100%, clears inbox
    const completeRes = await app.inject({
      method: 'POST',
      url: `/api/inbox/${created.id}/complete`,
      payload: { success: true, summary: 'Finished review cleanly in active chat.' },
    });
    assert.equal(completeRes.statusCode, 200);
    const completed = completeRes.json() as {
      task: { status: string; resultSummary: string | null };
      agent: { status: string; currentTaskId: string | null };
      project: { progressPercent: number | null; progressStatus: string };
    };
    assert.equal(completed.task.status, 'completed');
    assert.equal(completed.task.resultSummary, 'Finished review cleanly in active chat.');
    assert.equal(completed.agent.status, 'completed');
    assert.equal(completed.agent.currentTaskId, null);
    assert.equal(completed.project.progressPercent, 100);
    assert.equal(completed.project.progressStatus, 'known');

    const inboxAfter = (await app.inject({ method: 'GET', url: '/api/inbox' })).json() as {
      tasks: unknown[];
    };
    assert.equal(inboxAfter.tasks.length, 0);
  } finally {
    await app.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('Model selection, task_messages persistence, bidirectional follow-up chat, /api/inbox/:id/reply, and WS chat:message broadcast', async () => {
  const prevAddr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const prevToken = process.env.ANTIGRAVITY_CSRF_TOKEN;
  const prevPoll = process.env.ANTIGRAVITY_POLL_INTERVAL_MS;
  const prevIdleConfirm = process.env.ANTIGRAVITY_IDLE_CONFIRM_MS;

  const workDir = createTempDir('office-chat-test-');
  let capturedCreateModel: string | null = null;
  let pollCalls = 0;

  const mockServer = createServer((req, res) => {
    let bodyText = '';
    req.on('data', (chunk) => {
      bodyText += chunk;
    });
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url?.endsWith('/CreateConversation')) {
        try {
          const parsed = JSON.parse(bodyText) as { model?: string };
          capturedCreateModel = parsed.model ?? null;
        } catch {
          capturedCreateModel = null;
        }
        res.end(
          JSON.stringify({
            conversation: {
              conversationId: 'conv-model-pro-1',
              state: { runState: 'RUN_STATE_RUNNING', summary: 'Starting with pro' },
            },
          })
        );
      } else if (req.url?.endsWith('/GetConversation')) {
        pollCalls++;
        res.end(
          JSON.stringify({
            conversationId: 'conv-model-pro-1',
            state: {
              runState: pollCalls >= 2 ? 'RUN_STATE_IDLE' : 'RUN_STATE_RUNNING',
              summary: 'Pro model analysis complete.',
              updateTime: '2026-12-31T14:40:00Z',
            },
          })
        );
      } else {
        res.end(JSON.stringify({ conversations: [] }));
      }
    });
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = mockServer.address();
  assert.ok(addr && typeof addr === 'object');

  process.env.ANTIGRAVITY_LS_ADDRESS = `127.0.0.1:${addr.port}`;
  process.env.ANTIGRAVITY_CSRF_TOKEN = 'chat-test-token';
  process.env.ANTIGRAVITY_POLL_INTERVAL_MS = '50';
  process.env.ANTIGRAVITY_IDLE_CONFIRM_MS = '200';

  const { app, office } = await createApp({
    dbPath: ':memory:',
    skipInitialScan: true,
    disablePolling: true,
  });

  const listenAddr = await app.listen({ port: 0, host: '127.0.0.1' });
  const wsUrl = listenAddr.replace(/^http/, 'ws') + '/ws';
  const events: WsEvent[] = [];
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', (err) => reject(err), { once: true });
  });
  ws.addEventListener('message', (ev) => {
    try {
      events.push(JSON.parse(String(ev.data)) as WsEvent);
    } catch {
      // ignore
    }
  });

  try {
    const projRes = await app.inject({
      method: 'POST',
      url: '/api/projects',
      payload: { name: 'Chat Studio', path: workDir },
    });
    const project = projRes.json() as { id: string; agentIds: string[] };

    const agAgent = office.db.createAgent({
      name: 'AGY Chat Lead',
      role: 'Antigravity Agent',
      projectId: project.id,
      adapterType: 'antigravity',
      connectionMode: 'connected_real',
      sessionId: 'conv-ag-chat-lead',
      workDir,
    });

    // 1. Dispatch Antigravity task with model: 'pro' -> verify forwarded to CreateConversation + messages persisted
    const agTaskRes = await app.inject({
      method: 'POST',
      url: '/api/tasks',
      payload: {
        title: 'Design API rate limiter',
        description: 'Recommend sliding window vs token bucket',
        projectId: project.id,
        agentId: agAgent.id,
        dispatchMode: 'antigravity_session',
        model: 'pro',
      },
    });
    assert.equal(agTaskRes.statusCode, 201);
    const agTask = (agTaskRes.json() as { task: { id: string; model: string | null } }).task;
    assert.equal(agTask.model, 'pro');

    await office.tasks.waitForTask(agTask.id);
    assert.equal(capturedCreateModel, 'pro');

    const msgsRes = await app.inject({ method: 'GET', url: `/api/tasks/${agTask.id}/messages` });
    assert.equal(msgsRes.statusCode, 200);
    const msgsBody = msgsRes.json() as {
      messages: Array<{ role: string; content: string; model: string | null }>;
    };
    assert.equal(msgsBody.messages.length, 2);
    assert.equal(msgsBody.messages[0].role, 'user');
    assert.ok(msgsBody.messages[0].content.includes('Design API rate limiter'));
    assert.equal(msgsBody.messages[1].role, 'assistant');
    assert.ok(msgsBody.messages[1].content.includes('Pro model analysis complete.'));

    // 2. Post contextual follow-up message -> re-queues into current_session_inbox + broadcasts chat:message
    const followUpRes = await app.inject({
      method: 'POST',
      url: `/api/tasks/${agTask.id}/messages`,
      payload: {
        content: 'Can you also include Redis Lua script pseudocode?',
        model: 'flash',
      },
    });
    assert.equal(followUpRes.statusCode, 201);
    const followUp = followUpRes.json() as {
      message: { id: string; role: string; content: string; model: string | null };
      task: { status: string; dispatchMode: string; model: string | null };
    };
    assert.equal(followUp.message.role, 'user');
    assert.equal(followUp.message.model, 'flash');
    assert.equal(followUp.task.status, 'pending');
    assert.equal(followUp.task.dispatchMode, 'current_session_inbox');
    assert.equal(followUp.task.model, 'flash');

    // Should appear in GET /api/inbox immediately
    const inboxRes = (await app.inject({ method: 'GET', url: '/api/inbox' })).json() as {
      tasks: Array<{ id: string }>;
    };
    assert.ok(inboxRes.tasks.some((t) => t.id === agTask.id));

    // 3. Reply via POST /api/inbox/:taskId/reply (markComplete: true) -> appends assistant message + completes
    const replyRes = await app.inject({
      method: 'POST',
      url: `/api/inbox/${agTask.id}/reply`,
      payload: {
        content: 'Here is the atomic Redis Lua sliding window implementation.',
        markComplete: true,
        model: 'flash',
      },
    });
    assert.equal(replyRes.statusCode, 201);
    const replied = replyRes.json() as {
      message: { role: string; content: string };
      task: { status: string; resultSummary: string | null };
      agent: { status: string };
    };
    assert.equal(replied.message.role, 'assistant');
    assert.equal(replied.task.status, 'completed');
    assert.equal(replied.agent.status, 'completed');

    const finalMsgs = (
      await app.inject({ method: 'GET', url: `/api/tasks/${agTask.id}/messages` })
    ).json() as { messages: Array<{ role: string; content: string }> };
    assert.equal(finalMsgs.messages.length, 4);
    assert.equal(finalMsgs.messages[2].role, 'user');
    assert.equal(finalMsgs.messages[3].role, 'assistant');

    // Verify WS broadcast chat:message events for both user follow-up and assistant reply
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(
      events.some(
        (e) =>
          e.type === 'chat:message' &&
          e.payload.role === 'user' &&
          e.payload.content.includes('Redis Lua script')
      )
    );
    assert.ok(
      events.some(
        (e) =>
          e.type === 'chat:message' &&
          e.payload.role === 'assistant' &&
          e.payload.content.includes('atomic Redis Lua')
      )
    );

    // 4. Verify GET /api/models returns honest local Antigravity models + logLocations
    const modelsRes = await app.inject({ method: 'GET', url: '/api/models' });
    assert.equal(modelsRes.statusCode, 200);
    const modelsBody = modelsRes.json() as {
      antigravityAvailable: boolean;
      models: Array<{ id: string; tier: string; provider: string; available: boolean }>;
      logLocations: { dbPath: string; devLogPath: string };
    };
    assert.equal(modelsBody.antigravityAvailable, true);
    assert.deepEqual(
      modelsBody.models.map((m) => m.id),
      ['auto', 'pro', 'flash', 'flash_lite']
    );
    assert.ok(modelsBody.logLocations.dbPath);

    // 5. Follow-up with mode: 'antigravity_session' + model: 'auto' omits model in CreateConversation & includes context
    capturedCreateModel = 'SENTINEL';
    pollCalls = 0;
    const agFollowUpRes = await app.inject({
      method: 'POST',
      url: `/api/tasks/${agTask.id}/messages`,
      payload: {
        content: 'Continue autonomously in Antigravity with default model',
        model: 'auto',
        mode: 'antigravity_session',
      },
    });
    assert.equal(agFollowUpRes.statusCode, 201);
    const agFollowUpBody = agFollowUpRes.json() as { task: { description: string; dispatchMode: string } };
    assert.equal(agFollowUpBody.task.dispatchMode, 'antigravity_session');
    assert.ok(agFollowUpBody.task.description.includes('Previous conversation context'));
    assert.ok(agFollowUpBody.task.description.includes('Continue autonomously in Antigravity'));
    await office.tasks.waitForTask(agTask.id);
    assert.equal(capturedCreateModel, null, 'model: "auto" should omit model field in CreateConversation');
  } finally {
    ws.close();
    await app.close();
    await new Promise<void>((resolve) => mockServer.close(() => resolve()));
    rmSync(workDir, { recursive: true, force: true });
    if (prevAddr !== undefined) process.env.ANTIGRAVITY_LS_ADDRESS = prevAddr;
    else delete process.env.ANTIGRAVITY_LS_ADDRESS;
    if (prevToken !== undefined) process.env.ANTIGRAVITY_CSRF_TOKEN = prevToken;
    else delete process.env.ANTIGRAVITY_CSRF_TOKEN;
    if (prevPoll !== undefined) process.env.ANTIGRAVITY_POLL_INTERVAL_MS = prevPoll;
    else delete process.env.ANTIGRAVITY_POLL_INTERVAL_MS;
    if (prevIdleConfirm !== undefined) process.env.ANTIGRAVITY_IDLE_CONFIRM_MS = prevIdleConfirm;
    else delete process.env.ANTIGRAVITY_IDLE_CONFIRM_MS;
  }
});

