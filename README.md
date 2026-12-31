# AI Developer Virtual Office（AI 开发者虚拟办公室 3D）

> **A playable Low-Poly 3D Virtual Office for managing real local projects, Antigravity AI Agents, and live tasks.**
> 将真实的本地代码仓库、Antigravity AI Agent 与研发任务，转化为一座可自由漫游、可交互的 Low-Poly 3D 虚拟办公室——而非传统的后台表格管理系统。

---

## 项目简介（这是什么）

**AI Developer Virtual Office** 是一个本地优先（Local-First）的 3D 可视化多项目研发工作台。在明亮自然的现代科技工作室场景中，你可以控制第三人称 3D 角色在办公室里自由走动、查看每个项目的专属工位、走近 AI Agent 查看实时状态与执行日志、在看板墙追踪任务进度，并直接通过内嵌的 AI 对话窗完成任务派发与多轮上下文追问。

所有项目数据、Git 信息、Agent 状态、任务记录与对话历史均由本地后端真实驱动并持久化至 SQLite，坚持**诚实展示原则**：
- **不虚构进度**：仅基于真实任务完成度或项目内 Markdown 任务清单（`TODO.md` / `docs/STORIES.md` / `TASKS.md`）计算进度；缺乏可靠依据时明确显示 **未知 (`Unknown`)**。
- **不伪造连接**：明确区分 **真实已连接 (`connected_real`)**、**本地进程 (`spawned_real`)** 与 **模拟演示 (`simulated`)**。

---

## 核心功能（已实现）

### 1. 五大功能区 3D 虚拟办公世界
- **主办公区（Main Office）**：根据已发现的本地仓库与 Antigravity 项目动态生成 4×3 布局（支持扩展）的项目工位 Pod，包含项目铭牌、双联代码显示器、进度柱（Progress Pylon）与状态光环。
- **AI Agent 角色与状态动画**：每个项目自动绑定专属 Agent 3D 角色，按实时状态呈现不同动画（`working` 敲击编码、`thinking` 思考、`waiting` 待机、`completed` 庆祝、`error` 红色告警、`offline` 离线），并配有极简悬浮视觉状态胶囊。
- **项目经理室（PM Office）**：玻璃隔断角隅办公室，内置实时总览大屏，点击办公桌打开全局项目管理、扫描目录与适配器监控面板。
- **会议室（Meeting Room）**：配备椭圆形会议桌、人体工学椅与白板；当任务包含主/子 Agent 协作时，参与 Agent 自动围坐桌旁并显示发光协作连线。
- **3D 任务看板（Task Board）**：大厅北墙实时渲染 5 列 Kanban 看板（待处理 / 进行中 / 待审核 / 已完成 / 已失败），支持 CJK 字体自适应截断，点击打开完整任务中心。
- **咖啡休息区（Coffee Lounge）**：沙发、吧台、书架、绿植与装饰画，营造舒适明快的办公氛围。

### 2. 第三人称游戏化操作与极简 HUD
- **自由探索控制**：`WASD` 相对视角移动、`Shift` 奔跑、`Space` 跳跃、鼠标拖拽旋转视角 / 滚轮缩放、`M` 切换鼠标锁定（Pointer Lock，按 `Esc` 释放）、`E` 与附近高亮目标交互、双击地面移动、单点击中任意工位 / Agent / 设施打开详情面板。
- **快捷传送 & 合成音效**：顶部栏一键传送到 5 大区域或任意项目工位；内置零依赖 Web Audio 合成音效（脚步、跳跃、交互、任务完成/失败提示音，支持静音开关）。
- **视觉优先的极简界面**：顶部轻量化状态芯片 + 底部居中浮动功能坞 + 可拖拽浮动面板，最大化保留 3D 场景视野。

### 3. 真实项目发现、Antigravity 集成与双模式执行
- **本地仓库自动扫描 & Git 检查**：支持配置多个本地扫描根目录（持久化存储），自动识别 `.git` / `package.json` / `pyproject.toml` / `Cargo.toml` / `go.mod` / `Package.swift` 等项目，提取技术栈、当前分支、最近 10 条提交、未提交文件变更、README 摘要及清单进度。
- **Antigravity 真实集成 (`AntigravityAdapter`)**：基于官方本地 `product.v1.ConversationService`（Connect HTTP+JSON）自动同步当前 Antigravity 项目与活跃会话，并实时轮询运行状态。
- **清晰的双执行目标模式**：
  - **目标项目执行 (`antigravity_session`)**：默认模式（当目标项目已连接 Antigravity Agent 时），在目标项目自己的工作区启动真实 Antigravity 会话并持久化跟踪 `externalSessionId`（不再误判早期空闲为完成）。
  - **当前主控会话 (`current_session_inbox`)**：将任务诚实排队为 `Pending`，通过 `/api/inbox` 与事件驱动唤醒脚本由当前主控会话认领并回写结果。
  - **本地 CLI 执行 (`CliAdapter`)**：在项目 `workDir` 内运行显式配置的真实子进程，实时流式输出 stdout/stderr，支持超时、进程组安全终止与重试（未配置命令时诚实报错，绝不伪造成功）。

### 4. GFM Markdown AI 回复弹窗、本地模型选择与中英双语
- **AI 回复与上下文多轮对话窗 (`AiChatModal`)**：内置 `marked` GFM Markdown 渲染（严格 DOM 级 XSS 过滤），支持标题层次、列表、表格、引用块、带语言标签与一键复制的代码块；支持在底部输入框直接追问，自动携带上下文历史并实时流式显示回复（支持读取本地 Antigravity 会话记录完整回复）。
- **本地模型动态发现 (`GET /api/models`)**：根据本机 Antigravity 环境暴露真实可用模型选项（`默认模型 auto`、`Gemini Pro`、`Gemini Flash`、`Gemini Flash Lite`），选择默认模型时自动使用 Antigravity 本机默认配置。
- **简体中文 / English 实时切换**：默认简体中文，顶部 `中 / EN` 一键切换，覆盖全部 HUD、弹窗面板与 3D 场景 `CanvasTexture` / `[E]` 交互提示。

### 5. 极致低功耗 3D 渲染优化
- **真正 0fps 按需渲染**：无移动、无操作且无活跃工作动画时（或浏览器窗口失焦时），完全跳过 `renderer.render()`，空闲 GPU 占用降至 **0%**，交互或 WebSocket 事件到达时毫秒级恢复流畅帧率。
- **资源池化与实例化**：跨工位/角色复用共享几何体与静态材质，使用 `InstancedMesh` 合并高频静态物件，精简次要物件阴影投射与按需更新阴影贴图（`shadowMap.autoUpdate = false`）。
- **平衡 / 极速省电模式（Balanced / Eco）**：顶部栏与设置面板一键切换，Eco 模式关闭阴影、锁定 `DPR = 1.0` 与 `30fps` 活跃上限，大幅降低笔记本风扇与电量消耗。

---

## 技术栈（Tech Stack）

| 层级 | 核心技术 | 说明 |
| --- | --- | --- |
| **前端 & 3D 引擎** | Vue 3, TypeScript, Vite, Three.js, Pinia, Tailwind CSS, `marked`, Lucide Icons | 5 区域 Low-Poly 3D 场景、CSS2DRenderer 悬浮标签、Web Audio 音效、GFM Markdown 对话窗 |
| **后端 & 持久化** | Node.js (≥ 22.5, Built on Node 26), Fastify 5, `@fastify/websocket`, `@fastify/cors`, `node:sqlite`, Git CLI | 零原生编译依赖的内置 SQLite (`DatabaseSync` WAL 模式)、REST API、Git 仓库分析、多适配器调度 |
| **实时通信 & 自动化** | WebSocket (`/ws`), `scripts/wait-inbox.mjs` | 全量快照同步与增量事件广播 (`task:update`, `agent:update`, `log:append`, `chat:message` 等)；零轮询事件驱动收件箱唤醒器 |

---

## 项目结构（Project Structure）

```text
.
├── client/                  # Vue 3 + Three.js 3D 前端应用 (Vite :5173)
│   └── src/
│       ├── api/             # REST API 封装
│       ├── components/      # HUD、可拖拽浮动面板、AiChatModal 等组件
│       ├── engine/          # Three.js 3D 引擎、建筑/角色池化构造、纹理与 Web Audio 音效
│       ├── i18n/            # 简体中文 / English 响应式国际化词典
│       ├── stores/          # Pinia 全局状态与 WebSocket 自动重连同步
│       └── utils/           # GFM Markdown 安全格式化与通用工具
├── server/                  # Fastify 5 + WebSocket + SQLite 后端 (:3001)
│   └── src/
│       ├── adapters/        # AntigravityAdapter / CliAdapter / SimulatedAdapter
│       ├── db/              # node:sqlite Schema、自动迁移与数据访问层
│       ├── services/        # 项目扫描、Git 检查、任务生命周期与双向对话服务
│       ├── ws/              # WebSocket 广播中心
│       └── __tests__/       # node:test 自动化集成测试套件
├── shared/                  # 前后端共享的 TypeScript 契约类型 (types.ts)
├── scripts/                 # 自动化辅助脚本 (wait-inbox.mjs 零轮询事件唤醒器)
├── docs/                    # 调研报告与系统架构设计文档 (RESEARCH.md, ARCHITECTURE.md)
└── package.json             # 根工作区统一脚本 (dev / build / test / typecheck)
```

---

## 快速开始与运行说明（Quick Start）

### 环境要求
- **Node.js ≥ 22.5**（推荐使用 Node 24/26，内置 `node:sqlite` 与全局 `WebSocket`）
- **npm** 与 **Git**

### 安装与启动

```bash
# 1. 安装根目录、后端与前端依赖
npm install
npm run install:all

# 2. 同时启动后端 (:3001) 与前端 (:5173)
npm run dev
```

启动后在浏览器访问：**http://localhost:5173**

### 常用命令

```bash
npm run dev          # 并发启动后端 (:3001) 与前端 (:5173)
npm run dev:server   # 仅启动 Fastify 后端
npm run dev:client   # 仅启动 Vite 前端
npm run build        # 生产构建 server 与 client
npm run typecheck    # 严格 TypeScript 类型检查 (server + client)
npm test             # 运行后端自动化测试套件 (node:test)
```

### Antigravity 自动连接说明
- 当在 **Antigravity 桌面端集成终端**中启动后端时，系统会自动读取环境变量 `ANTIGRAVITY_LS_ADDRESS` 与 `ANTIGRAVITY_CSRF_TOKEN`（及可选 `ANTIGRAVITY_PROJECT_ID`），通过本地 `product.v1.ConversationService` 自动发现并接入你的真实 Antigravity 项目与会话。
- 若在普通外部终端启动且未配置上述变量，系统会如实显示 Antigravity 适配器为不可用状态，同时仍可完整使用本地仓库扫描、CLI 任务执行与手动项目管理功能。

### 数据存储、日志与远程访问
- **本地 SQLite 数据库**：默认自动创建并持久化于 `server/data/office.db`（已被 `.gitignore` 忽略，不会误提交）；刷新浏览器或重启服务后完整恢复所有设置、项目、Agent、任务、日志与对话上下文。
- **开发日志**：启动脚本或守护进程建议将日志重定向至 `/tmp/office-server.log` 与 `/tmp/office-client.log`。
- **局域网 / Tailscale 远程访问**：后端 CORS 已默认放行 `localhost`、`127.0.0.1`、`*.local`、`*.ts.net` 及私有局域网 / Tailscale 网段（`100.x.x.x`、`192.168.x.x`、`10.x.x.x`）。

---

## 后续功能规划（Roadmap）

- **`agy` CLI 适配器**：支持通过 `agy --conversation <id> -p ...` 在单一会话内持续多轮续写上下文，并支持脱离桌面端独立运行。
- **多 CLI 与本地大模型适配器扩展**：原生接入 `opencode`、`claude`、`gemini` 及本地 `ollama` 等开发工具与模型运行环境。
- **3D 视觉与空间扩展**：引入精雕低模 GLTF/GLB 资产包、迷你小地图（Minimap）以及多楼层 / 大型团队分区扩容。
- **多 Agent 协作增强**：支持可视化任务依赖图（DAG）拆解、阶段审批与更丰富的会议室实时协作反馈。
- **安全与远程部署增强**：面向 Tailscale 远程访问的令牌认证与只读观察模式（Read-Only Viewer）。
- **工程化 CI**：新增 GitHub Actions 工作流，在每次 Pull Request 自动执行 `npm run typecheck`、`npm run build` 与 `npm test`。
