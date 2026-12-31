# Research Report: AI Developer Virtual Office

**Project Root:** `<workspace>`  
**Scope:** Three.js agent skill availability, local Antigravity integration on macOS, reference product analysis (My Virtual Office, Agent Office 3D, Tiny Office), and 3D asset sourcing strategy.

---

## 1. Official Three.js Skill Discovery & Installation

### 1.1 Investigation Results
- **`mrdoob/three.js` (Official GitHub Repository):** Checked top-level repository tree and `threejs.org`. Three.js does **not** maintain an official `skills/` directory or `SKILL.md` file in `mrdoob/three.js`.
  - `mrdoob/three.js` contains `AGENTS.md` (contributor guidelines for editing the Three.js core library itself, not an application-building agent skill).
  - `https://threejs.org/SKILL.md` returns HTTP 404.
  - `https://threejs.org/llms.txt` returns HTTP 200 and points to official LLM documentation indices (`https://threejs.org/docs/llms.txt` and `https://threejs.org/docs/llms-full.txt`).
- **Authoritative Community Skill Suite (`CloudAI-X/threejs-skills`):** The de facto open-source Three.js agent skill standard covering modern Three.js APIs (WebGL/WebGPU, PBR materials, lighting, shadows, skeletal/procedural animation, raycasting/controls, CSS2D/canvas labels, GLTF loaders, instancing/performance, postprocessing, shaders, textures).

### 1.2 Installation Setup
All **18 skills** from `CloudAI-X/threejs-skills` can be installed into global and workspace-local agent skill directories (note: `.agents/` is excluded from git via `.gitignore` so third-party skill files are not committed to the app repo):

- **Global:** `~/.gemini/config/skills/threejs-*/SKILL.md`
- **Workspace (local only, gitignored):** `<workspace>/.agents/skills/threejs-*/SKILL.md`

Installed skill modules:
1. `threejs-fundamentals`
2. `threejs-geometry`
3. `threejs-materials`
4. `threejs-lighting`
5. `threejs-animation`
6. `threejs-interaction`
7. `threejs-labels`
8. `threejs-loaders`
9. `threejs-textures`
10. `threejs-performance`
11. `threejs-postprocessing`
12. `threejs-shaders`
13. `threejs-asset-pipeline`
14. `threejs-audio`
15. `threejs-exporters`
16. `threejs-physics`
17. `threejs-react-three-fiber`
18. `threejs-webxr`

---

## 2. Antigravity Local Integration Research (macOS)

All checks strictly used documented Antigravity skills, environment variables, and standard PATH locations without probing undocumented local ports or bypassing access controls.

### 2.1 Documented Real Antigravity API: `ConversationService` (Connect HTTP+JSON)
Documented in `~/.gemini/antigravity/builtin/skills/conversations/SKILL.md`.

When the backend server runs inside an Antigravity-spawned environment (or is configured with the documented environment variables), the local Antigravity Language Server exposes `product.v1.ConversationService` over Connect HTTP+JSON:

- **Required Environment Variables:**
  - `ANTIGRAVITY_LS_ADDRESS` (`host:port`, no scheme)
  - `ANTIGRAVITY_CSRF_TOKEN` (runtime session token injected by Antigravity; never committed or persisted)
  - Optional context variables: `ANTIGRAVITY_PROJECT_ID`, `ANTIGRAVITY_CONVERSATION_ID`
- **Endpoint Pattern:**
  ```text
  POST http://${ANTIGRAVITY_LS_ADDRESS}/product.v1.ConversationService/<Method>
  ```
- **Required HTTP Headers:**
  - `Content-Type: application/json`
  - `Connect-Protocol-Version: 1`
  - `x-antigravity-csrf-token: ${ANTIGRAVITY_CSRF_TOKEN}`
- **Verification Behavior:** Calling `ListConversations` (`{"pageSize": 3, "includeArchived": false}`) returns HTTP 200 with local conversation metadata (`id`, `metadata`, `annotations`, `state.summary`, `state.runState`, `state.updateTime`) when connected.

#### Supported Documented RPCs
| Method | Purpose in Virtual Office | Key Request / Response Fields |
|---|---|---|
| `ListConversations` | `AntigravityAdapter.discover()` | Filters: `pageSize`, `projectId`, `parentConversationId`, `tags`, `includeArchived`. Returns `{ conversations, nextPageToken }`. |
| `GetConversation` | Poll real agent status & summary | `{ conversationId }` → `{ id, metadata, annotations, state: { summary, runState, updateTime } }`. |
| `CreateConversation` | Start session / dispatch real prompt | `{ projectId?, title?, tags?, model?: "flash_lite" \| "flash" \| "pro", prompt?: [{ text }] }` → `{ conversation }`. |
| `UpdateConversation` | Rename, tag, archive | `{ conversationId, annotations: { title?, archived?, pinned?, starred?, tags? } }`. |
| `DeleteConversation` | Permanent deletion (prefer archiving) | `{ conversationId }`. |

#### Honest Capability & State Mapping
- `RUN_STATE_RUNNING` → `status: 'working'`
- `RUN_STATE_CANCELLING` → `status: 'waiting'`
- `RUN_STATE_IDLE` → `status: 'waiting'` (or `'completed'` when transitioning from `RUN_STATE_RUNNING` → `RUN_STATE_IDLE` on a tracked task)
- **Documented Limitations (must be surfaced honestly):**
  - `ConversationService` does not provide a token-level streaming log endpoint or a dedicated `CancelConversation` / follow-up `SendMessage` RPC. Task execution updates are polled via `GetConversation` (`runState`, `summary`, `updateTime`) and logged cleanly as state transitions; cancellation marks the tracked task stopped locally and optionally tags/archives the conversation while noting the API limitation.
  - When the backend is launched outside Antigravity without `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN`, `AntigravityAdapter` must report `available: false` and explain how to connect, rather than probing undocumented ports or fabricating `'connected_real'`.

### 2.2 Supported Local CLI & SDK Runtimes
| Tool / Runtime | Detection Method | Role in Virtual Office |
|---|---|---|
| Antigravity Desktop App (`/Applications/Antigravity.app`) | `ANTIGRAVITY_LS_ADDRESS` + `ANTIGRAVITY_CSRF_TOKEN` env vars | Hosts local Antigravity Language Server (`ConversationService`) |
| `agy` (Antigravity CLI) | Auto-detected on `PATH` when installed | Optional CLI adapter execution |
| `google-antigravity` Python SDK | Optional Python package (`google.antigravity`) | Optional future programmatic SDK bridge |
| Coding Agent CLIs (`opencode`, `claude`, `codex`, `gemini`) | Auto-detected on `PATH` when installed | Real CLI coding agent execution via `CliAdapter` |
| Standard Dev Runtimes (`node`, `npm`, `git`, `python3`) | Standard system `PATH` | Workspace inspection, Git telemetry, and project command execution via `CliAdapter` |

### 2.3 Honesty Policy (`connectionMode`)
Every agent in the system MUST carry an explicit, non-forgeable `connectionMode`:
1. **`connected_real`**: Verified live connection to Antigravity `ConversationService` (`AntigravityAdapter`).
2. **`spawned_real`**: Real OS child process spawned by the backend inside `project.path` (`CliAdapter` running `opencode`, `agy`, `npm test`, custom scripts, etc.) with genuine `stdout`/`stderr` streaming, timeout, kill, and exit-code tracking.
3. **`simulated`**: Local deterministic simulation for offline/demo workflows (`SimulatedAdapter`), explicitly badged as `Simulated` in the 3D scene and HUD.

---

## 3. Reference Product Analysis

### 3.1 Product Comparison

| Reference | Core Concept & Visual Style | Spatial Layout & Camera | HUD & Interaction Patterns | Key Takeaways for Our Project |
|---|---|---|---|---|
| **My Virtual Office** (`eliautobot/my-virtual-office`) | Self-hosted 2D/3D office for multi-agent teams (OpenClaw, Hermes, Claude Code) | Customizable desk floor plan with full-office overview camera mode | **"Agent PC Architecture"**: floating resizable/zoomable live preview bubbles above desks; persistent state across page reloads | Make desk monitors and floating inspector panels reflect live real work; guarantee full persistence across reloads via SQLite. |
| **Agent Office 3D** (`ignitrondev/agent-office`) | 3D isometric live view turning local coding agent sessions into characters at desks | Room-and-desk mapping per session; clean spatial view usable on desktop & Tailscale mobile | Non-intrusive local adapter ingestion (`127.0.0.1`), animated monitor screens, speech/status bubbles, Web Audio cues, compact non-blocking overlay HUD | Decouple local runtime adapters from the 3D renderer via WebSocket; keep CORS open for localhost + Tailscale; never bury the 3D world under a heavy dashboard. |
| **Tiny Office / AI Office** (`Gaurav2693/ai-office`) | Stylized miniature 3D diorama in Three.js with 9 specialized AI agents | Individual desks, water cooler lounge, glass-walled conference room; agents walk and gather for meetings | Pure procedural Three.js geometry + CanvasTexture animated monitors (terminal code/charts) for reliable 60fps startup with zero external asset failures | Procedural stylized low-poly geometry + live `CanvasTexture` screens + state-machine animation achieves crisp visuals and rock-solid reliability. |
| **Hermes Virtual Office / CLAW3D** | 3D multi-agent fleet & PR review office | Division desks + central standup conference table + synced Kanban board | Meeting visualization driven by actual agent-to-agent delegation, linked directly to a Kanban task board | Drive our Meeting Room directly from real parent/sub-task (`MeetingSession`) relationships and mirror real task statuses onto the 3D Task Board wall. |

### 3.2 Design Synthesis for "AI Developer Virtual Office"
1. **3D World First, Not a Dashboard:** The open-plan 3D office IS the primary workspace. UI chrome consists strictly of a slim translucent top/bottom game HUD and draggable/closable floating inspector windows.
2. **Bright, Warm Tech-Company Aesthetic:** Sunlit daylight sky, warm oak/birch flooring paired with light architectural tile corridors, frosted glass room partitions, lush potted plants, lounge sofas, coffee bar, and soft directional sun shadows + hemisphere fill. Explicitly avoid dark neon/cyberpunk aesthetics.
3. **Genuine Third-Person Playable Feel:** Unlike passive isometric viewers, users control a cute stylized Manager avatar (`WASD` relative to camera yaw, `Shift` sprint, `Space` jump, mouse look with Pointer Lock + drag fallback, `E` proximity interact, click-to-move floor indicator, and solid AABB wall/furniture collision with smooth sliding) alongside 1-click Zone Teleporting for fast daily productivity.
4. **Spatial Clarity for Real Engineering State:** Every project automatically spawns its own workstation pod with an overhead nameplate, live monitor screens, progress pylon (`Unknown` when no tracked tasks/checklists exist), and assigned Project Agent whose posture and floating badge communicate real status at a glance.

---

## 4. 3D Asset & Rendering Strategy

### 4.1 Evaluation of Open-Source CC0/MIT Low-Poly Packs
Several high-quality CC0 (Public Domain) packs exist for Three.js:
- **Kenney (*Furniture Kit*, *Mini Characters*):** CC0, `.glb`/`.fbx`, desks, chairs, monitors, modular walls.
- **Quaternius (*Ultimate Modular Office / Characters*):** CC0, rigged low-poly animated humanoids (`AnimationMixer` compatible).
- **KayKit (*Furniture Bits*, *Character Packs*):** CC0, single color-palette texture atlas (minimal draw calls).
- **Poly Pizza:** Aggregator indexing CC0 GLB conversions of Kenney/Quaternius assets.

### 4.2 Decision: High-Craft Procedural Stylized Three.js Core + Optional Local GLB Override
For Phases 1–4, we adopt **procedural stylized Three.js geometry with shared materials, `InstancedMesh` batching, hierarchical character rigs, and dynamic `CanvasTexture` surfaces** rather than fetching remote `.glb` assets at runtime:

| Criterion | Remote CDN GLBs | Procedural Stylized Three.js Core (Chosen) |
|---|---|---|
| **Offline / Local Reliability** | Risk of 404s, CORS failures, slow cold load | **100% self-contained**, instant startup, zero external network dependencies |
| **Visual Cohesion** | Mixing packs creates mismatched scales/palettes | Unified stylized low-poly proportions, bevels, and sunlit color palette |
| **Dynamic Data Binding** | Static baked textures | Native live `CanvasTexture` for project signs, coding screens, PM KPI walls, and 5-column 3D Kanban board |
| **Collision & Layout Accuracy** | Requires manual bounding-box calibration per mesh | Exact deterministic AABB colliders derived directly from parametric layout coordinates |
| **Performance** | High vertex/material count if unoptimized | Shared geometries/materials + `InstancedMesh` for tiles, plants, chairs, ceiling lights; steady 60fps |

**Extensibility (Phase 5):** The 3D asset factory is structured behind a clean builder/loader boundary so curated, locally bundled CC0 `.glb` assets (from Kenney/KayKit/Quaternius placed in `client/public/models/` with `GLTFLoader` + `AnimationMixer`) can be swapped in seamlessly without touching scene logic or introducing external URLs.
