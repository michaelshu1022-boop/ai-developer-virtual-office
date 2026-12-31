# System Architecture: AI Developer Virtual Office

**Project Root:** `<workspace>`  
**Stack:** Vue 3 + TypeScript + Vite + Three.js + Pinia + Tailwind CSS (`client/`) · Fastify + WebSocket + SQLite (`server/`) · Canonical Shared Types (`shared/`)

---

## 1. High-Level System Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser Client (Vite :5173 -> Proxy :3001)"]
        THREE["Three.js 3D Office Engine\n(5 Zones, Avatar, Physics, Raycaster)"]
        HUD["Vue 3 Game HUD & Floating Panels\n(Tailwind CSS, Draggable Inspectors)"]
        STORE["Pinia Office Store\n(REST Client + Auto-Reconnect WS)"]
        STORE <--> HUD
        STORE -->|"Controller Commands / State Diffs"| THREE
        THREE -->|"Select Entity / Interact [E] / Teleport"| HUD
    end

    subgraph Backend["Local Backend Server (Fastify :3001)"]
        API["REST API (/api/*)"]
        WSHUB["WebSocket Hub (/ws)"]
        SCAN["Project Scanner & Git Service\n(Auto-Discovery + Honest Progress)"]
        TASKSVC["Task Dispatch & Lifecycle Service\n(Queue, Retry, Timeout, Sub-Tasks)"]
        DB[("SQLite\nserver/data/office.db")]

        subgraph Adapters["Agent Adapter Layer"]
            AGY["AntigravityAdapter\n(connected_real)"]
            CLI["CliAdapter\n(spawned_real)"]
            SIM["SimulatedAdapter\n(simulated)"]
        end

        API --> SCAN
        API --> TASKSVC
        API --> Adapters
        SCAN --> DB
        TASKSVC --> DB
        TASKSVC --> Adapters
        TASKSVC --> WSHUB
        Adapters --> WSHUB
        SCAN --> WSHUB
    end

    subgraph Host["Local macOS Host"]
        FS["Local Project Directories\n(.git, package.json, TODO.md)"]
        AGYLS["Antigravity Language Server\n(Connect HTTP+JSON ConversationService)"]
        PROC["Spawned OS Child Processes\n(opencode / cli / node / scripts)"]
    end

    STORE <-->|"HTTP /api/*"| API
    STORE <-->|"WebSocket /ws"| WSHUB
    SCAN <--> FS
    AGY <-->|"POST /product.v1.ConversationService/*"| AGYLS
    CLI <-->|"child_process stdout/stderr"| PROC
```

### Key Architectural Principles
1. **Strict Separation of 3D Engine and UI State:** Three.js (`client/src/engine/officeEngine.ts`, `officeBuilder.ts`, `characterBuilder.ts`, `officeLayout.ts`, `textures.ts`, `soundEngine.ts`) manages its own `requestAnimationFrame` loop, scene graph, hierarchical character rigs, collision solver, procedural Web Audio SFX, and GPU resources (`dispose()` on unmount). It never mutates Vue reactive proxies per frame; instead, Pinia (`client/src/stores/officeStore.ts`) pushes state snapshots/diffs into `OfficeEngine`, and the engine emits lightweight domain events (`entity:selected`, `proximity:changed`, `zone:entered`).
2. **Single Canonical Contract (`shared/types.ts`):** Both frontend and backend import identical TypeScript models (`Project`, `Agent`, `Task`, `AgentLog`, `MeetingSession`, `ActivityEvent`, `OfficeSettings`, `OfficeOverview`, `OfficeStateSnapshot`, `WsEvent`, and REST DTOs).
3. **Persistence by Default:** All scan roots, discovered/manual projects, agents, tasks, execution logs, meetings, and activity timelines persist in SQLite (`server/data/office.db`). Refreshing the browser restores complete state via `state:sync`.
4. **Honesty Over Decoration:**
   - Project progress is `number | null` with `progressStatus: 'known' | 'unknown'`. When 0 tracked tasks and 0 parseable checklist items exist, UI displays `Unknown`—never a fabricated percentage.
   - Every agent explicitly displays its real `connectionMode` (`connected_real` | `spawned_real` | `simulated`).

---

## 2. 5-Zone 3D Office Spatial Layout & Coordinates

The virtual office uses Three.js's standard right-handed **Y-up** coordinate system (`1 unit = 1 meter`), defined canonically in `client/src/engine/officeLayout.ts`.

- **Office Footprint:** `40m × 32m` (`X ∈ [-20, 20]`, `Z ∈ [-16, 16]`, walkable bounds `X ∈ [-19.2, 19.2]`, `Z ∈ [-15.2, 15.2]`, floor at `Y = 0`, wall height `4.8m`).
- **Lighting & Atmosphere:** Bright natural daylight (`HemisphereLight` warm sky/ground fill + shadow-casting `DirectionalLight` sun with 2048×2048 shadow map + subtle interior ceiling light strips). Panoramic glass curtain walls look out onto a stylized daytime sky and distant city skyline.
- **Materials:** Warm oak planks in work zones, light architectural ceramic tile along central walkways, frosted glass partitions with brushed aluminum mullions, matte architectural white walls, and lush low-poly greenery.

### 2.1 Top-Down Floor Plan

```text
                    NORTH (Panoramic Windows & 3D Task Board, Z = -16)
   X = -20                                    X = 6           X = 8                  X = 20
   +--------------------------------------------+--------------+----------------------+
   |                 [ZONE 5: 3D TASK BOARD]    |              |                      |
   |                 North Wall (Z ≈ -15, X ≈ 1.5)             |  [ZONE 3: PM OFFICE] |
   |                                            |              |   Glass-Walled Exec  |
   |   [ZONE 1: MAIN OFFICE - 12 PROJECT PODS]  |   Central    |   Suite              |
   |    4 Columns × 3 Rows                      |   Walkway    |   Walnut L-Desk +    |
   |    X ∈ [-15.8, +2.2], Z ∈ [-7.6, +4.4]     |              |   KPI Wall Screen    |
   |    (2.25m aisles; overflow slots 12+ S-C)  |              +------[Glass]---------+
   |                                            |                                     |
   |                                            |   Cross Corridor                    |
   |                                            |                                     |
   |                                            |              +------[Glass]---------+
   |                                            |              |                      |
   |   [Coffee Bar & Lounge Sofas]              |   Lobby /    | [ZONE 4: MEETING RM] |
   |   Southwest (X ≈ -12.5, Z ≈ 9.2)           |   Spawn      |  Glass Conference    |
   |                                            |   (-2.0,7.4) |  Oval Table (13.5,7.8)
   |                                            |   faces N    |  8 Seats + Arcs      |
   +--------------------------------------------+--------------+----------------------+
                                       SOUTH (Z = +16)
```

### 2.2 Zone Specifications & Teleport Anchors (`ZONE_TELEPORTS`)

| Zone | Area & Layout Role | Key 3D Props & Interactive Elements | Teleport Position `(x, z)` | Camera `yaw` (rad) |
|---|---|---|---|---|
| **1. Main Office (Spawn)** | West-Center (`X ∈ [-17.5, 4.2]`, `Z ∈ [-8.6, 5.4]`) | Dynamic project workstation pods (12 primary slots in 4×3 grid + overflow slots; starter prompt pod if 0 projects). Each pod has: overhead project nameplate (`CanvasTexture`), desk, dual/triple animated code monitors, ergonomic chair, lamp, plant, progress pylon (`Unknown` or `%`), and click hitbox. | `(-2.0, 7.4)` | `π` (facing North) |
| **2. Agent Workspace** | Distributed across pods + meeting seats | Stylized low-poly 3D characters (`characterBuilder.ts`) with procedural hierarchical animations mapped to `Agent.status` (`working`, `thinking`, `waiting`, `completed`, `error`, `offline`) + crisp overhead status badge (name, task, status, elapsed timer, `connectionMode`). | Dynamic per pod | Faces pod desk |
| **3. PM Office** | Northeast (`X > 8`, `Z < 0`) | Glass-partitioned executive suite, walnut L-desk, wall-mounted Overview KPI Screen (`CanvasTexture` showing projects, active tasks, adapter status, alerts), clickable console opening Global Project Manager panel. | `(12.2, -8.6)` | `2.28` (NE toward L-desk & KPI wall) |
| **4. Meeting Room** | Southeast (`X > 8`, `Z > 0`) | Glass-enclosed conference suite, oval conference table centered at `(13.5, 7.8)` with 8 seat slots (`rx = 2.65`, `rz = 3.55`), live presentation whiteboard. Active `MeetingSession` gathers participating agents around the table with glowing spline arcs from `leadAgentId` → `subAgentIds`. | `(10.2, 7.8)` | `π / 2` (facing East) |
| **5. 3D Task Board** | North Gallery Wall (`X ≈ 1.5`, `Z ≈ -15`) | Large architectural Kanban wall board rendered via live `CanvasTexture` displaying all 5 columns (`Pending`, `In Progress`, `Review`, `Completed`, `Failed`) with task cards and priority pills. Clicking or pressing `[E]` opens Task Center panel. | `(1.5, -10.5)` | `π` (facing North) |
| **Coffee Lounge** | Southwest (`X < -10`, `Z > 7`) | Coffee bar, lounge sofas, greenery, casual relaxation corner | `(-12.5, 9.2)` | `0.4` |

### 2.3 Dynamic Project Pod Slot Grid (`getProjectPodCoord`)
To keep pods evenly spaced with guaranteed walkable corridors (`>= 2.25m`), each project receives an integer `workstationSlot` (`0, 1, 2, ...`):
- **Primary Grid (Slots 0–11, 4 columns × 3 rows):**
  - `col = slot % 4` → `X = -15.8 + col * 6.0` (`-15.8`, `-9.8`, `-3.8`, `+2.2`)
  - `row = Math.floor(slot / 4)` → `Z = -7.6 + row * 6.0` (`-7.6`, `-1.6`, `+4.4`)
- **Overflow Slots (Slots 12+):** Placed cleanly in the South-Central open area (`X = -7.6 + (extra % 3) * 5.6`, `Z = 9.8 + Math.floor(extra / 3) * 3.8`), remaining clear of the Southwest Coffee Lounge (`X < -10`) and Southeast Meeting Room (`X >= 8`).

---

## 3. Player Controls, Camera & Collision Architecture

- **Third-Person Playable Avatar:** Stylized Manager character with procedural idle breathing, directional walk/sprint leg-arm swing, and jump arc (`gravity = -18 m/s²`, `jumpVelocity = 6.5 m/s`, walk `4.5 m/s`, sprint `7.8 m/s`).
- **Camera System:** Smooth spring-damped third-person follow camera orbiting around avatar shoulder pivot (`distance ∈ [4.5, 16.0]` via scroll wheel, clamped pitch `[-0.15, 1.15]` rad). Supports:
  - Pointer Lock look on canvas click/drag toggle
  - Right-click or left-drag orbit fallback (ensures effortless operation in trackpad, remote desktop, and automated browser environments)
- **Movement & Interaction:**
  - `W/A/S/D`: Move relative to camera yaw
  - `Shift`: Sprint
  - `Space`: Jump
  - `E`: Interact with nearest interactable object within `3.2m` (floating prompt `[E] Inspect <Name>`)
  - `Esc`: Release Pointer Lock or close active floating inspector panel
  - **Single-Click Raycasting:** Click any Agent, Project Pod, PM Console, Meeting Table, or 3D Task Board to open its floating panel.
  - **Click-to-Move:** Double-click (or Shift+click) walkable floor to spawn an animated destination ring and steer the avatar smoothly around obstacles.
  - **Teleport Menu:** Top HUD dropdown smoothly transitions avatar + camera to any Zone or Project Pod.
- **Collision Solver:** Axis-aligned bounding boxes (AABB) registered for perimeter walls, glass partitions (leaving doorways open), desks, conference table, sofas, and coffee bar. Resolves X and Z axes independently so the player slides smoothly along walls and furniture without snagging.

---

## 4. Backend & Data Persistence Design

### 4.1 SQLite Schema (`server/data/office.db`)
Using Node 26 built-in `node:sqlite` (`DatabaseSync`) with WAL mode enabled for zero native compilation friction and fast local reads/writes:

- `settings` (`key TEXT PRIMARY KEY, value TEXT`) — stores `OfficeSettings` (`scanRoots`, `antigravityApiUrl`, `defaultTaskTimeoutSeconds`, `autoScanOnStartup`).
- `projects` — stores project metadata, `techStack` JSON, Git snapshot (`gitBranch`, `gitRemote`, `recentCommits`, `fileChanges`), `readmeSummary`, `checklistStats`, `taskStats`, `progressPercent` (nullable), `progressStatus` (`known` | `unknown`), `stage`, `workstationSlot`, timestamps.
- `agents` — stores `id`, `name`, `role`, `projectId`, `status`, `connectionMode`, `adapterType`, `adapterInfo`, `sessionId`, `workDir`, `currentTaskId`, `currentTaskTitle`, `avatarColor`, `parentAgentId`, `commandTemplate`, timestamps.
- `tasks` — stores task lifecycle fields (`status`, `priority`, `parentTaskId`, `requirements`, `allowModifyOtherFiles`, `command`, `resultSummary`, `errorMessage`, `retryCount`, `timeoutSeconds`, `createdAt`, `startedAt`, `completedAt`).
- `agent_logs` — append-only execution logs indexed by `(agentId, timestamp)` and `(taskId, timestamp)`.
- `meetings` — active and historical `MeetingSession` records linking `taskId`, `leadAgentId`, `subAgentIds` JSON, `stage`, `active`.
- `activities` — chronological global office timeline (`project` | `agent` | `task` | `meeting` | `system`).

### 4.2 Project Auto-Discovery & Honest Progress Calculation
- **Discovery:** Scans configured `scanRoots` (depth 1–2, ignoring `node_modules`, `.git`, `dist`, `build`, `.next`, hidden system dirs) for project markers: `.git`, `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `Package.swift`, `pom.xml`, `Makefile`.
- **Git Telemetry:** Runs bounded local `git` commands (`rev-parse --abbrev-ref HEAD`, `remote get-url origin`, `log -n 10`, `status --porcelain`) with timeouts and graceful fallback for non-Git directories.
- **Checklist Parsing:** Inspects `TODO.md`, `docs/STORIES.md`, `TASKS.md`, or `README.md` for Markdown checkboxes (`- [x]` vs `- [ ]`).
- **Honest Progress Rule:**
  1. Combine tracked tasks in SQLite (`tasks` for `projectId`) + parsed checklist items (if present).
  2. If `totalItems > 0`: `progressPercent = Math.round((completedItems / totalItems) * 100)`, `progressStatus = 'known'`.
  3. If `totalItems === 0`: `progressPercent = null`, `progressStatus = 'unknown'` (displayed as `Unknown` in 3D pylons and UI panels).

### 4.3 Agent Adapter Layer (`server/src/adapters/`)

```ts
export interface AgentAdapter {
  readonly adapterType: AdapterType;
  readonly connectionMode: ConnectionMode;
  discover(): Promise<AdapterDiscoveryResult>;
  startAgent(agent: Agent): Promise<Partial<Agent>>;
  dispatchTask(agent: Agent, task: Task, hooks: AdapterExecutionHooks): Promise<void>;
  pauseOrStopTask(agent: Agent, taskId?: string): Promise<void>;
  getStatus(agent: Agent): Promise<AgentStatus>;
}
```

1. **`AntigravityAdapter` (`adapterType: 'antigravity'`, `connectionMode: 'connected_real'`):**
   - Uses documented Connect HTTP+JSON `product.v1.ConversationService` via `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` (or configured `antigravityApiUrl`).
   - `discover()` calls `ListConversations` and surfaces real sessions.
   - `dispatchTask()` calls `CreateConversation` with `{ projectId, title, tags, prompt: [{ text }] }`, then polls `GetConversation` to emit real status transitions (`RUN_STATE_RUNNING` → `'working'`, `RUN_STATE_IDLE` → `'completed'`) and summary updates.
   - If credentials/address are absent or unreachable, cleanly returns `{ available: false }` with actionable setup instructions—never spoofs `'connected_real'`.
2. **`CliAdapter` (`adapterType: 'cli'`, `connectionMode: 'spawned_real'`):**
   - Spawns real OS processes (`child_process.spawn`) with `cwd: taskWorkDir` (`project.path`).
   - Supports installed agent CLIs (`opencode`, `agy` if installed) or explicit task/project commands (`npm test`, build checks, scripts).
   - Streams live `stdout`/`stderr` chunks to SQLite (`agent_logs`) and WebSocket (`log:append`), enforces `timeoutSeconds` via `AbortController` + `SIGTERM`/`SIGKILL`, and maps exit code `0` → `'completed'` / non-zero → `'failed'`.
3. **`SimulatedAdapter` (`adapterType: 'simulated'`, `connectionMode: 'simulated'`):**
   - Provides deterministic step-by-step execution for offline/sandbox demonstration while always keeping the `Simulated` badge visible in both 3D world and HUD.

### 4.4 REST API & WebSocket Contract (Port `3001`)
- **REST Endpoints:**
  - `GET /api/health`, `GET /api/overview`, `GET /api/state`
  - `GET/PUT /api/settings`, `POST/DELETE /api/settings/scan-roots`
  - `GET/POST /api/projects`, `GET/PATCH/DELETE /api/projects/:id`, `POST /api/projects/scan`, `POST /api/projects/:id/refresh`
  - `GET/POST /api/agents`, `GET/PATCH/DELETE /api/agents/:id`, `POST /api/agents/:id/start|stop`, `GET /api/agents/:id/logs`, `POST /api/agents/discover`
  - `GET/POST /api/tasks`, `GET/PATCH/DELETE /api/tasks/:id`, `POST /api/tasks/:id/dispatch|stop|retry`
  - `GET /api/meetings`, `POST /api/meetings/:id/end`, `GET /api/activities`
- **WebSocket (`ws://localhost:3001/ws`):**
  - Sends full `state:sync` (`OfficeStateSnapshot`) immediately on connection.
  - Streams incremental typed `WsEvent` payloads (`project:update|delete`, `agent:update|delete`, `task:update|delete`, `log:append`, `meeting:update`, `activity:append`, `overview:update`, `settings:update`, `notification`, `pong`).
  - CORS configured for `localhost`, `127.0.0.1`, and Tailscale (`100.x.y.z` / `*.ts.net`) origins for seamless remote viewing.

---

## 5. Phased Delivery Roadmap (Phase 1–5)

| Phase | Milestone Goal | Core Deliverables | Verification Gate |
|---|---|---|---|
| **Phase 1: Playable 3D World Foundation** | Establish the bright, interactive 5-zone virtual office | Three.js skills installed; 5-zone stylized office geometry & lighting; third-person playable Manager avatar (`WASD`, `Shift`, `Space`, mouse look, `E` interact, click-to-move, teleport, AABB collisions); slim game HUD + fullscreen + controls hint. | Smooth 60fps render, zero WebGL/JS console errors, walkable corridors with solid wall sliding, all 5 zones clearly visible and navigable. |
| **Phase 2: Real Local Project Discovery & SQLite Persistence** | Connect the 3D office to real local repositories | SQLite persistence (`server/data/office.db`); configurable local scan roots; Git & tech-stack extraction; honest `Unknown` progress; dynamic project workstation pods generated from backend state; Project Detail & PM Overview floating panels. | Adding/scanning a local directory creates persistent 3D project pods; page refresh preserves all projects, settings, and honest progress status. |
| **Phase 3: Real Agent Adapters & Live Task Execution** | Turn agents into real working developers | `AntigravityAdapter` (`ConversationService`, `connected_real`), `CliAdapter` (`spawned_real` with live stdout/stderr, timeout, stop, retry), `SimulatedAdapter` (`simulated`); Task Dispatch modal & 3D Kanban Task Board; live WebSocket status/log streaming driving 3D character animations & overhead badges. | Dispatching a real task updates agent animation (`working` → `completed`/`error`), streams real logs into Agent Inspector, updates 3D Kanban board, and handles stop/retry cleanly. |
| **Phase 4: Multi-Agent Meeting Collaboration & Polish** | Visualize team delegation and harden end-to-end UX | Parent/sub-task splitting creating live `MeetingSession` events; participating agents walking/gathering at Meeting Room oval table with glowing lead-to-sub-agent arcs; Global Notifications & Alerts; full automated backend tests + real-browser E2E & visual QA. | Sub-task delegation triggers live Meeting Room collaboration visualization; `npm test` + `npm run build` + browser verification pass with screenshots. |
| **Phase 5: Optional Asset & Ecosystem Enhancements** | Extensibility for power users | Optional local CC0 `.glb` asset overrides (Kenney/Quaternius/KayKit via `GLTFLoader` + `AnimationMixer`), expanded `agy` CLI / Python SDK auto-discovery when installed, Tailscale mobile-friendly HUD layout. | Opt-in local enhancements preserve zero-CDN reliability and 60fps performance budget. |
