<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import {
  Bot,
  Play,
  Square,
  Terminal,
  Send,
  FolderOpen,
  Clock,
  Cpu,
  MapPin,
  ChevronDown,
  ChevronRight,
  Kanban,
  Sparkles,
  Inbox,
} from 'lucide-vue-next'
import type { DispatchMode } from '@shared/types'
import DraggablePanel from './DraggablePanel.vue'
import { useOfficeStore } from '@/stores/officeStore'
import {
  AGENT_STATUS_META,
  CONNECTION_MODE_META,
  TASK_STATUS_META,
  formatElapsed,
} from '@/utils/format'

const props = defineProps<{
  panelId: string
  agentId: string
  zIndex: number
}>()

const emit = defineEmits<{
  (e: 'teleport-agent', agentId: string): void
}>()

const store = useOfficeStore()
const logContainer = ref<HTMLElement | null>(null)
const quickTitle = ref('')
const quickPrompt = ref('')
const quickCommand = ref('')
const quickRequirements = ref('')
const executionMode = ref<'antigravity_session' | 'current_session_inbox'>('current_session_inbox')
const userPickedMode = ref(false)
const showQuickOptions = ref(false)
const dispatching = ref(false)
const toggling = ref(false)

const agentDraftKey = computed(() => `office_agent_task_draft:${props.agentId}`)

function loadAgentDraft() {
  try {
    const raw = localStorage.getItem(agentDraftKey.value)
    if (raw) {
      const parsed = JSON.parse(raw) as { title?: string; prompt?: string }
      quickTitle.value = parsed.title ?? ''
      quickPrompt.value = parsed.prompt ?? ''
    } else {
      quickTitle.value = ''
      quickPrompt.value = ''
    }
  } catch {
    quickTitle.value = ''
    quickPrompt.value = ''
  }
}

watch(() => props.agentId, () => loadAgentDraft(), { immediate: true })

watch([quickTitle, quickPrompt], () => {
  try {
    if (!quickTitle.value && !quickPrompt.value) {
      localStorage.removeItem(agentDraftKey.value)
    } else {
      localStorage.setItem(
        agentDraftKey.value,
        JSON.stringify({ title: quickTitle.value, prompt: quickPrompt.value })
      )
    }
  } catch {
    // ignore storage errors
  }
})

const agent = computed(() => store.agentById(props.agentId))
const project = computed(() => store.projectById(agent.value?.projectId))
const logs = computed(() => store.logsByAgentId[props.agentId] ?? [])
const isConnectedAntigravity = computed(() => agent.value?.connectionMode === 'connected_real')
const isCliWithoutCommand = computed(
  () =>
    agent.value?.adapterType === 'cli' &&
    !quickCommand.value.trim() &&
    !agent.value.commandTemplate
)

watch(
  agent,
  (ag) => {
    if (userPickedMode.value || !ag) return
    executionMode.value =
      ag.connectionMode === 'connected_real' ? 'antigravity_session' : 'current_session_inbox'
  },
  { immediate: true }
)

watch(
  () => props.agentId,
  () => {
    userPickedMode.value = false
  }
)

function selectMode(mode: 'antigravity_session' | 'current_session_inbox') {
  userPickedMode.value = true
  executionMode.value = mode
}

const agentTasks = computed(() =>
  store.tasks.filter((t) => t.agentId === props.agentId).slice(0, 12)
)

const elapsedText = computed(() => {
  if (!agent.value?.taskStartedAt) return ''
  if (agent.value.status !== 'working' && agent.value.status !== 'thinking') return ''
  return formatElapsed(agent.value.taskStartedAt, store.nowMs.valueOf())
})

watch(
  () => logs.value.length,
  async () => {
    await nextTick()
    if (logContainer.value) {
      logContainer.value.scrollTop = logContainer.value.scrollHeight
    }
  }
)

async function onStartAgent() {
  if (!agent.value) return
  toggling.value = true
  try {
    await store.startAgent(agent.value.id)
  } catch (err) {
    store.pushLocalToast('error', 'Start Failed', err instanceof Error ? err.message : 'Error')
  } finally {
    toggling.value = false
  }
}

async function onStopAgent() {
  if (!agent.value) return
  toggling.value = true
  try {
    await store.stopAgent(agent.value.id)
  } catch (err) {
    store.pushLocalToast('error', 'Stop Failed', err instanceof Error ? err.message : 'Error')
  } finally {
    toggling.value = false
  }
}

function onQuickPromptKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault()
    void onQuickDispatch()
  }
}

async function onQuickDispatch() {
  if (!agent.value || !quickTitle.value.trim()) return
  const targetProjectId = agent.value.projectId
  if (!targetProjectId) {
    store.pushLocalToast(
      'warning',
      'Agent Has No Project',
      'Assign this agent to a project before dispatching project tasks.'
    )
    return
  }

  let effectiveMode: DispatchMode = executionMode.value
  if (quickCommand.value.trim() && agent.value.adapterType === 'cli' && executionMode.value !== 'current_session_inbox') {
    effectiveMode = 'cli'
  } else if (executionMode.value === 'antigravity_session' && agent.value.connectionMode !== 'connected_real') {
    effectiveMode = quickCommand.value.trim() ? 'cli' : 'current_session_inbox'
  }

  dispatching.value = true
  try {
    const savedTitle = quickTitle.value.trim()
    const created = await store.createTask({
      title: savedTitle,
      description: quickPrompt.value.trim() || `Direct task dispatched to ${agent.value.name}`,
      projectId: targetProjectId,
      agentId: agent.value.id,
      priority: 'medium',
      requirements: quickRequirements.value.trim(),
      command: quickCommand.value.trim() || null,
      dispatchMode: effectiveMode,
      allowModifyOtherFiles: false,
      dispatchImmediately: effectiveMode !== 'current_session_inbox',
    })
    quickTitle.value = ''
    quickPrompt.value = ''
    quickCommand.value = ''
    quickRequirements.value = ''
    localStorage.removeItem(agentDraftKey.value)

    if (effectiveMode === 'current_session_inbox') {
      store.pushLocalToast('info', 'Queued for Current Session', created.title || savedTitle, {
        actionLabel: 'Open Task Board',
        actionPanel: 'taskCenter',
      })
    } else if (effectiveMode === 'antigravity_session') {
      store.pushLocalToast('success', 'Antigravity Session Launched', created.title || savedTitle, {
        actionLabel: 'Open Task Board',
        actionPanel: 'taskCenter',
      })
    } else {
      store.pushLocalToast('success', 'Task Dispatched', created.title || savedTitle, {
        actionLabel: 'Open Task Board',
        actionPanel: 'taskCenter',
      })
    }
  } catch (err) {
    store.pushLocalToast('error', 'Dispatch Failed', err instanceof Error ? err.message : 'Error')
  } finally {
    dispatching.value = false
  }
}

function logLevelClass(level: string): string {
  switch (level) {
    case 'error':
    case 'stderr':
      return 'text-rose-400'
    case 'warn':
      return 'text-amber-300'
    case 'system':
      return 'text-sky-300'
    case 'stdout':
      return 'text-emerald-300'
    default:
      return 'text-slate-200'
  }
}
</script>

<template>
  <DraggablePanel
    :title="agent?.name ?? 'AI Agent'"
    :subtitle="agent?.role ?? ''"
    :width="560"
    :initial-x="120"
    :initial-y="86"
    :z-index="zIndex"
    @close="store.closePanel(panelId)"
    @focus="store.focusPanel(panelId)"
  >
    <template #icon>
      <Bot class="h-4 w-4 text-emerald-600" />
    </template>

    <template #header-actions>
      <button
        v-if="agent"
        type="button"
        class="flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-200"
        @click="emit('teleport-agent', agent.id)"
      >
        <MapPin class="h-3 w-3 text-sky-600" />
        <span>Locate</span>
      </button>
    </template>

    <div v-if="!agent" class="py-8 text-center text-xs text-slate-500">
      Agent not found.
    </div>

    <div v-else class="space-y-4 text-xs">
      <!-- Status & Honest Connection Mode Card -->
      <div class="rounded-xl border border-slate-200/80 bg-white/80 p-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
              :class="[AGENT_STATUS_META[agent.status].bg, AGENT_STATUS_META[agent.status].color]"
            >
              <span class="h-2 w-2 rounded-full" :class="AGENT_STATUS_META[agent.status].dot" />
              {{ AGENT_STATUS_META[agent.status].label }}
            </span>

            <span
              class="rounded-md border px-2 py-0.5 text-[10px] font-bold"
              :class="CONNECTION_MODE_META[agent.connectionMode].badgeClass"
              :title="CONNECTION_MODE_META[agent.connectionMode].tooltip"
            >
              {{ CONNECTION_MODE_META[agent.connectionMode].label }}
            </span>

            <span class="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[10px] text-slate-600">
              <Cpu class="h-3 w-3" />
              {{ agent.adapterType }}
            </span>
          </div>

          <div class="flex items-center gap-1.5">
            <button
              v-if="agent.status === 'offline' || agent.status === 'error'"
              type="button"
              class="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              :disabled="toggling"
              @click="onStartAgent"
            >
              <Play class="h-3 w-3" />
              <span>Start</span>
            </button>
            <button
              v-else
              type="button"
              class="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              :disabled="toggling"
              @click="onStopAgent"
            >
              <Square class="h-3 w-3" />
              <span>Stop</span>
            </button>
          </div>
        </div>

        <div class="mt-2.5 grid grid-cols-1 gap-1.5 text-[11px] text-slate-600 sm:grid-cols-2">
          <div class="flex items-center gap-1.5 truncate">
            <FolderOpen class="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span class="truncate" :title="agent.workDir ?? project?.path ?? 'None'">
              {{ agent.workDir || project?.path || 'No workDir assigned' }}
            </span>
          </div>
          <div class="flex items-center gap-1.5 truncate">
            <Clock class="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span>
              {{ agent.currentTaskTitle ? `Task: ${agent.currentTaskTitle}` : 'Idle — ready for task' }}
              <strong v-if="elapsedText" class="ml-1 font-mono text-emerald-700">({{ elapsedText }})</strong>
            </span>
          </div>
        </div>

        <div v-if="agent.sessionId || agent.adapterInfo" class="mt-2 rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-[10px] text-slate-500">
          <div v-if="agent.sessionId">Session ID: {{ agent.sessionId }}</div>
          <div v-if="agent.adapterInfo">{{ agent.adapterInfo }}</div>
        </div>
      </div>

      <!-- Streamlined Chat-Box Style Quick Dispatch -->
      <div class="space-y-1.5">
        <div class="flex items-center gap-1 rounded-xl bg-slate-200/65 p-1">
          <button
            type="button"
            class="flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition"
            :class="
              executionMode === 'antigravity_session'
                ? 'bg-white text-emerald-700 shadow-xs'
                : isConnectedAntigravity
                  ? 'text-slate-600 hover:text-slate-900'
                  : 'text-slate-400'
            "
            :disabled="!isConnectedAntigravity"
            @click="selectMode('antigravity_session')"
          >
            <Sparkles class="h-3 w-3" />
            <span>Antigravity 新会话</span>
          </button>
          <button
            type="button"
            class="flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition"
            :class="
              executionMode === 'current_session_inbox'
                ? 'bg-white text-indigo-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            "
            @click="selectMode('current_session_inbox')"
          >
            <Inbox class="h-3 w-3" />
            <span>当前会话队列</span>
          </button>
        </div>

        <form
          class="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs focus-within:border-sky-400"
          @submit.prevent="onQuickDispatch"
        >
          <div class="border-b border-slate-100 px-3 pt-2.5 pb-1.5">
            <input
              v-model="quickTitle"
              type="text"
              required
              placeholder="Task Title (saved on Task Board)…"
              class="w-full bg-transparent text-xs font-semibold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none"
            />
          </div>

          <div class="px-3 py-1.5">
            <textarea
              v-model="quickPrompt"
              rows="2"
              :placeholder="`Message ${agent.name}… (⌘/Ctrl + Enter to submit)`"
              class="w-full resize-none bg-transparent text-xs text-slate-700 placeholder:text-slate-400 outline-none"
              @keydown="onQuickPromptKeydown"
            />
          </div>

          <div v-if="showQuickOptions" class="grid grid-cols-1 gap-2 border-t border-slate-100 bg-slate-50/60 px-3 py-2 sm:grid-cols-2">
            <input
              v-model="quickCommand"
              type="text"
              placeholder="Optional CLI cmd (e.g., npm test)"
              class="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] outline-none focus:border-sky-400"
            />
            <input
              v-model="quickRequirements"
              type="text"
              placeholder="Requirements / constraints"
              class="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs outline-none focus:border-sky-400"
            />
          </div>

          <div class="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/80 px-2.5 py-1.5">
            <div class="flex items-center gap-2">
              <button
                type="button"
                class="inline-flex items-center gap-0.5 rounded-lg px-1.5 py-1 text-[10px] font-semibold text-slate-500 hover:bg-slate-200/60"
                @click="showQuickOptions = !showQuickOptions"
              >
                <ChevronDown v-if="showQuickOptions" class="h-3 w-3" />
                <ChevronRight v-else class="h-3 w-3" />
                <span>Options</span>
              </button>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[10px] font-semibold text-sky-600 hover:bg-sky-50"
                @click="store.openPanel('taskCenter')"
              >
                <Kanban class="h-3 w-3" />
                <span>Task Board</span>
              </button>
            </div>

            <button
              type="submit"
              class="inline-flex items-center gap-1.5 rounded-xl px-3 py-1 text-[11px] font-semibold text-white transition disabled:opacity-50"
              :class="
                executionMode === 'current_session_inbox'
                  ? 'bg-indigo-600 hover:bg-indigo-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              "
              :disabled="dispatching || !quickTitle.trim() || !agent.projectId"
            >
              <Inbox v-if="executionMode === 'current_session_inbox'" class="h-3 w-3" />
              <Send v-else class="h-3 w-3" />
              <span>
                {{
                  dispatching
                    ? 'Sending…'
                    : executionMode === 'current_session_inbox'
                      ? 'Queue'
                      : 'Dispatch'
                }}
              </span>
            </button>
          </div>
        </form>

        <p v-if="isCliWithoutCommand" class="px-1 text-[10px] text-slate-500">
          CLI Agent 需在 Options 填写命令；或切换 Antigravity 新会话 / 当前会话队列
        </p>
      </div>

      <!-- Live Streaming Execution Logs -->
      <div>
        <div class="mb-1.5 flex items-center justify-between">
          <div class="flex items-center gap-1.5 font-semibold text-slate-800">
            <Terminal class="h-3.5 w-3.5 text-slate-600" />
            <span>Live Execution Logs ({{ logs.length }})</span>
          </div>
          <button
            type="button"
            class="text-[11px] text-sky-600 hover:underline"
            @click="store.fetchAgentLogs(agent.id)"
          >
            Reload logs
          </button>
        </div>

        <div
          ref="logContainer"
          class="panel-scroll h-48 overflow-y-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-200"
        >
          <div v-if="logs.length === 0" class="text-slate-500">
            Waiting for agent execution output…
          </div>
          <div v-for="log in logs" :key="log.id" class="flex gap-2 break-all">
            <span class="shrink-0 text-slate-500">{{ log.timestamp.slice(11, 19) }}</span>
            <span class="shrink-0 uppercase text-[10px]" :class="logLevelClass(log.level)">[{{ log.level }}]</span>
            <span :class="logLevelClass(log.level)">{{ log.message }}</span>
          </div>
        </div>
      </div>

      <!-- Recent Task History -->
      <div v-if="agentTasks.length > 0">
        <div class="mb-1.5 font-semibold text-slate-800">Task History</div>
        <div class="space-y-1.5">
          <div
            v-for="t in agentTasks"
            :key="t.id"
            class="flex items-center justify-between gap-2 rounded-lg border border-slate-200/70 bg-white/80 px-2.5 py-1.5"
          >
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="truncate font-medium text-slate-800">{{ t.title }}</span>
                <span
                  v-if="t.dispatchMode === 'current_session_inbox'"
                  class="rounded bg-indigo-50 px-1.5 py-0.2 text-[9px] font-bold text-indigo-700"
                >
                  📥 队列
                </span>
                <span
                  v-else-if="t.externalSessionId"
                  class="rounded bg-emerald-50 px-1.5 py-0.2 font-mono text-[9px] font-bold text-emerald-700"
                  :title="`[Office] ${t.title} — open in Antigravity sidebar`"
                >
                  AGY: {{ t.externalSessionId.slice(0, 8) }}
                </span>
              </div>
              <div v-if="t.resultSummary || t.errorMessage" class="truncate text-[10px] text-slate-500">
                {{ t.errorMessage || t.resultSummary }}
              </div>
            </div>
            <span
              class="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold"
              :class="TASK_STATUS_META[t.status].badgeClass"
            >
              {{ TASK_STATUS_META[t.status].label }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </DraggablePanel>
</template>
