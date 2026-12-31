# AI Developer Virtual Office

A playable 3D AI Developer Virtual Office built with **Vue 3 + Three.js + Pinia + Tailwind CSS** on the frontend and **Fastify + WebSocket + SQLite (`node:sqlite`)** on the backend.

## Architecture

- **`shared/`**: Canonical TypeScript types shared between backend and frontend (`Project`, `Agent`, `Task`, `AgentLog`, `MeetingSession`, `WsEvent`, REST DTOs).
- **`server/`**: Fastify 5 API + WebSocket hub (`port 3001`) + SQLite persistence (`server/data/office.db`), local project auto-discovery & Git inspector, task lifecycle & multi-agent meeting orchestration, and pluggable Agent Adapters:
  - **`AntigravityAdapter`** (`connectionMode: 'connected_real'`): Connects to the documented local Antigravity `product.v1.ConversationService` Connect HTTP+JSON API when `ANTIGRAVITY_LS_ADDRESS` and `ANTIGRAVITY_CSRF_TOKEN` are available. Reports unavailable honestly when absent.
  - **`CliAdapter`** (`connectionMode: 'spawned_real'`): Spawns real local child processes in the project's `workDir` with streaming stdout/stderr, timeout protection, stop/cancel, and retry.
  - **`SimulatedAdapter`** (`connectionMode: 'simulated'`): Explicitly badged sandbox simulation adapter (never impersonates a real Antigravity session).
- **`client/`**: Playable low-poly 3D virtual office (Main Office dynamic project pods, Agent characters & status badges, Project Manager Office, Meeting Room, and 3D Kanban Task Board) with WASD/Shift/Space third-person movement, camera orbit, click-to-inspect, and floating HUD panels.
- **`docs/`**: Research and architecture documentation (`RESEARCH.md`, `ARCHITECTURE.md`).

## Requirements

- **Node.js >= 22.5** (built with Node 26 using built-in `node:sqlite`)
- **npm**

## Quick Start

```bash
# Install dependencies (root, server, client)
npm install
npm run install:all

# Run both backend (port 3001) and frontend (port 5173)
npm run dev
```

Open **http://localhost:5173** in your browser.

### Scripts

- `npm run dev` — Start Fastify backend (`:3001`) and Vite frontend (`:5173`) concurrently
- `npm run dev:server` — Start backend only
- `npm run dev:client` — Start frontend only
- `npm run build` — Build server and client for production
- `npm test` — Run automated backend test suite (`node:test`)

## Honest Progress & Connection Semantics

- **Progress**: Project progress is computed strictly from real tracked tasks and parsed Markdown checklists (`TODO.md`, `docs/STORIES.md`, `TASKS.md`). Projects with neither display **`Unknown`** (`progressPercent: null`, `progressStatus: 'unknown'`) — never fabricated numbers.
- **Connection Mode**: Every agent is explicitly labeled as `connected_real` (Antigravity `ConversationService`), `spawned_real` (local CLI child process), or `simulated`.

## Remote / Tailscale Access

CORS is pre-configured for `localhost`, `127.0.0.1`, `.local`, `.ts.net`, and private LAN/Tailscale IP ranges (`100.x.x.x`, `192.168.x.x`, `10.x.x.x`).
