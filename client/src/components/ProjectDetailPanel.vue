<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  FileDiff,
  RefreshCw,
  Bot,
  Clock,
  MapPin,
  Send,
  Kanban,
  ChevronDown,
  ChevronRight,
  Sparkles,
  Inbox,
  MessageSquare,
} from 'lucide-vue-next'
import type { DispatchMode } from '@shared/types'
import DraggablePanel from './DraggablePanel.vue'
import { useOfficeStore } from '@/stores/officeStore'
import {
  AGENT_STATUS_META,
  CONNECTION_MODE_META,
  TASK_STATUS_META,
  formatProgress,
  formatRelativeTime,
  getAgentStatusLabel,
  getConnectionModeShort,
  getModelLabel,
  getModelOptions,
  getTaskStatusLabel,
  type ModelOptionValue,
} from '@/utils/format'
import { useI18n } from '@/i18n'

const props = defineProps<{
  panelId: string
  projectId: string
  zIndex: number
}>()

const emit = defineEmits<{
  (e: 'teleport-project', projectId: string): void
}>()

const store = useOfficeStore()
const { t } = useI18n()
const refreshing = ref(false)
const activeTab = ref<'overview' | 'tasks' | 'git' | 'activity'>('overview')

const project = computed(() => store.projectById(props.projectId))
// STRICTLY project-scoped agents only!
const projectAgents = computed(() =>
  store.agents.filter((a) => a.projectId === props.projectId)
)
const projectTasks = computed(() =>
  store.tasks
    .filter((tItem) => tItem.projectId === props.projectId)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
)
const projectActivities = computed(() =>
  store.activities.filter((ev) => ev.projectId === props.projectId).slice(0, 20)
)

const draftStorageKey = computed(() => `office_task_draft:${props.projectId}`)
const draftTitle = ref('')
const draftPrompt = ref('')
const selectedAgentId = ref('')
const executionMode = ref<'antigravity_session' | 'current_session_inbox'>('current_session_inbox')
const userPickedMode = ref(false)
const modelOptions = computed(() => getModelOptions(store.availableModels))
const selectedModel = ref<ModelOptionValue>(
  (() => {
    try {
      const saved = localStorage.getItem('office_selected_model')
      if (saved === 'auto' || saved === 'pro' || saved === 'flash' || saved === 'flash_lite') {
        return saved
      }
    } catch {
      // ignore
    }
    return 'auto'
  })()
)
watch(selectedModel, (val) => {
  try {
    localStorage.setItem('office_selected_model', val)
  } catch {
    // ignore
  }
})
const showComposerOptions = ref(false)
const draftCommand = ref('')
const dispatching = ref(false)
const spawningAgent = ref(false)

const selectedAgent = computed(() =>
  projectAgents.value.find((a) => a.id === selectedAgentId.value) ?? null
)

const hasConnectedAntigravityAgent = computed(() =>
  projectAgents.value.some((a) => a.connectionMode === 'connected_real')
)

const isCliWithoutCommand = computed(
  () =>
    selectedAgent.value?.adapterType === 'cli' &&
    !draftCommand.value.trim() &&
    !selectedAgent.value.commandTemplate
)

function syncDefaultMode() {
  if (userPickedMode.value) return
  executionMode.value =
    selectedAgent.value?.connectionMode === 'connected_real'
      ? 'antigravity_session'
      : 'current_session_inbox'
}

function selectMode(mode: 'antigravity_session' | 'current_session_inbox') {
  userPickedMode.value = true
  executionMode.value = mode
  if (mode === 'antigravity_session') {
    const agy = projectAgents.value.find((a) => a.connectionMode === 'connected_real')
    if (agy) selectedAgentId.value = agy.id
  }
}

function loadProjectDraft() {
  try {
    const raw = localStorage.getItem(draftStorageKey.value)
    if (raw) {
      const parsed = JSON.parse(raw) as { title?: string; description?: string }
      draftTitle.value = parsed.title ?? ''
      draftPrompt.value = parsed.description ?? ''
    } else {
      draftTitle.value = ''
      draftPrompt.value = ''
    }
  } catch {
    draftTitle.value = ''
    draftPrompt.value = ''
  }
}

watch(
  () => props.projectId,
  () => {
    userPickedMode.value = false
    loadProjectDraft()
    const preferred =
      projectAgents.value.find((a) => a.connectionMode === 'connected_real') ?? projectAgents.value[0]
    selectedAgentId.value = preferred?.id ?? ''
    syncDefaultMode()
  },
  { immediate: true }
)

watch([draftTitle, draftPrompt], () => {
  try {
    if (!draftTitle.value && !draftPrompt.value) {
      localStorage.removeItem(draftStorageKey.value)
    } else {
      localStorage.setItem(
        draftStorageKey.value,
        JSON.stringify({ title: draftTitle.value, description: draftPrompt.value })
      )
    }
  } catch {
    // ignore storage errors
  }
})

watch(
  projectAgents,
  (list) => {
    const current = list.find((a) => a.id === selectedAgentId.value)
    const agy = list.find((a) => a.connectionMode === 'connected_real')
    if (!current || (!userPickedMode.value && agy && current.connectionMode !== 'connected_real')) {
      selectedAgentId.value = (agy ?? list[0])?.id ?? ''
    }
    syncDefaultMode()
  },
  { immediate: true }
)

watch(selectedAgent, () => {
  syncDefaultMode()
})

async function onSpawnAgentForProject() {
  if (!project.value) return
  spawningAgent.value = true
  try {
    const created = await store.createAgent({
      name: `${project.value.name} Engineer`,
      role: 'Project Engineer',
      projectId: project.value.id,
      adapterType: 'cli',
      workDir: project.value.path.startsWith('antigravity://') ? null : project.value.path,
    })
    selectedAgentId.value = created.id
  } catch (err) {
    store.pushLocalToast('error', t('addAgent'), err instanceof Error ? err.message : 'Error')
  } finally {
    spawningAgent.value = false
  }
}

function onComposerKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault()
    void onInlineDispatch()
  }
}

async function onInlineDispatch() {
  if (!project.value || !draftTitle.value.trim() || !selectedAgentId.value) return
  if (!projectAgents.value.some((a) => a.id === selectedAgentId.value)) return

  let effectiveMode: DispatchMode = executionMode.value
  if (draftCommand.value.trim() && selectedAgent.value?.adapterType === 'cli' && executionMode.value !== 'current_session_inbox') {
    effectiveMode = 'cli'
  } else if (executionMode.value === 'antigravity_session' && selectedAgent.value?.connectionMode !== 'connected_real') {
    effectiveMode = draftCommand.value.trim() ? 'cli' : 'current_session_inbox'
  }

  dispatching.value = true
  try {
    const savedTitle = draftTitle.value.trim()
    const created = await store.createTask({
      title: savedTitle,
      description: draftPrompt.value.trim(),
      projectId: project.value.id,
      agentId: selectedAgentId.value,
      priority: 'medium',
      command: draftCommand.value.trim() || null,
      model: selectedModel.value,
      dispatchMode: effectiveMode,
      allowModifyOtherFiles: false,
      dispatchImmediately: effectiveMode !== 'current_session_inbox',
    })
    draftTitle.value = ''
    draftPrompt.value = ''
    draftCommand.value = ''
    localStorage.removeItem(draftStorageKey.value)

    if (effectiveMode === 'current_session_inbox') {
      store.pushLocalToast('info', t('toastQueuedTitle'), created.title || savedTitle, {
        actionLabel: t('aiChatOpenBtn'),
        actionPanel: 'aiChat',
        actionTargetId: created.id,
      })
      if (created.id) store.openPanel('aiChat', { targetId: created.id })
    } else if (effectiveMode === 'antigravity_session') {
      store.pushLocalToast('success', t('toastAgyLaunchedTitle'), created.title || savedTitle, {
        actionLabel: t('aiChatOpenBtn'),
        actionPanel: 'aiChat',
        actionTargetId: created.id,
      })
      if (created.id) store.openPanel('aiChat', { targetId: created.id })
    } else {
      store.pushLocalToast('success', t('toastDispatchedTitle'), created.title || savedTitle, {
        actionLabel: t('aiChatOpenBtn'),
        actionPanel: 'aiChat',
        actionTargetId: created.id,
      })
    }
    activeTab.value = 'tasks'
  } catch (err) {
    store.pushLocalToast('error', t('btnDispatch'), err instanceof Error ? err.message : 'Error')
  } finally {
    dispatching.value = false
  }
}

async function onRefreshGit() {
  if (!project.value) return
  refreshing.value = true
  try {
    await store.refreshProject(project.value.id)
    store.pushLocalToast(
      'success',
      t('toastRefreshedTitle'),
      t('toastRefreshedMsg', { name: project.value.name })
    )
  } catch (err) {
    store.pushLocalToast('error', t('refresh'), err instanceof Error ? err.message : 'Error')
  } finally {
    refreshing.value = false
  }
}
</script>

<template>
  <DraggablePanel
    :title="project?.name ?? t('projectWorkstation')"
    :subtitle="project?.path ?? ''"
    :width="560"
    :initial-x="72"
    :initial-y="78"
    :z-index="zIndex"
    @close="store.closePanel(panelId)"
    @focus="store.focusPanel(panelId)"
  >
    <template #icon>
      <FolderGit2 class="h-4 w-4 text-sky-600" />
    </template>

    <template #header-actions>
      <button
        v-if="project"
        type="button"
        class="flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-200"
        @click="emit('teleport-project', project.id)"
      >
        <MapPin class="h-3 w-3 text-sky-600" />
        <span>{{ t('focus') }}</span>
      </button>
      <button
        v-if="project"
        type="button"
        class="flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700 transition hover:bg-slate-200 disabled:opacity-50"
        :disabled="refreshing"
        @click="onRefreshGit"
      >
        <RefreshCw class="h-3 w-3" :class="refreshing ? 'animate-spin' : ''" />
        <span>{{ t('refresh') }}</span>
      </button>
    </template>

    <div v-if="!project" class="py-8 text-center text-xs text-slate-500">
      {{ t('projectNotFound') }}
    </div>

    <div v-else class="space-y-3.5 text-xs">
      <!-- Top Summary & Honest Progress Card -->
      <div class="rounded-xl border border-slate-200/80 bg-white/75 p-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5">
            <span
              v-if="project.source === 'antigravity' || project.antigravityProjectId"
              class="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700"
            >
              Antigravity
            </span>
            <span
              v-for="tech in project.techStack"
              :key="tech"
              class="rounded-md bg-sky-100/90 px-2 py-0.5 text-[11px] font-semibold text-sky-800"
            >
              {{ tech }}
            </span>
          </div>

          <div class="flex items-center gap-2">
            <span
              v-if="project.gitBranch"
              class="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700"
            >
              <GitBranch class="h-3 w-3 text-slate-500" />
              {{ project.gitBranch }}
            </span>
            <span
              class="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold"
              :class="project.progressStatus === 'unknown' ? 'text-slate-500' : 'text-emerald-700'"
              :title="project.progressStatus === 'unknown' ? t('progressUnknownDesc') : t('trackedProgress')"
            >
              {{ formatProgress(project.progressPercent, project.progressStatus) }}
            </span>
          </div>
        </div>

        <p v-if="project.description || project.readmeSummary" class="mt-2 line-clamp-2 leading-relaxed text-slate-600">
          {{ project.description || project.readmeSummary }}
        </p>

        <div
          v-if="project.progressStatus === 'known' && project.progressPercent !== null"
          class="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200"
        >
          <div
            class="h-full rounded-full bg-emerald-500 transition-all"
            :style="{ width: `${Math.min(100, Math.max(0, project.progressPercent))}%` }"
          />
        </div>
      </div>

      <!-- Inline Project-Scoped Chat-Box Task Dispatcher -->
      <div class="space-y-1.5">
        <div class="flex items-center gap-1 rounded-xl bg-slate-200/65 p-1">
          <button
            type="button"
            class="flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition"
            :class="
              executionMode === 'antigravity_session'
                ? 'bg-white text-emerald-700 shadow-xs'
                : hasConnectedAntigravityAgent
                  ? 'text-slate-600 hover:text-slate-900'
                  : 'text-slate-400'
            "
            :disabled="!hasConnectedAntigravityAgent"
            :title="hasConnectedAntigravityAgent ? t('modeAgyTooltip') : t('modeAgyDisabledTip')"
            @click="selectMode('antigravity_session')"
          >
            <Sparkles class="h-3 w-3" />
            <span>{{ t('modeAgyNewSession') }}</span>
          </button>
          <button
            type="button"
            class="flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition"
            :class="
              executionMode === 'current_session_inbox'
                ? 'bg-white text-indigo-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            "
            :title="t('modeCurrentInboxTip')"
            @click="selectMode('current_session_inbox')"
          >
            <Inbox class="h-3 w-3" />
            <span>{{ t('modeCurrentInbox') }}</span>
          </button>
        </div>

        <form
          class="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs focus-within:border-sky-400"
          @submit.prevent="onInlineDispatch"
        >
          <div class="border-b border-slate-100 px-3 pt-2 pb-1.5">
            <input
              v-model="draftTitle"
              type="text"
              required
              :placeholder="t('projectTitlePlaceholder')"
              class="w-full bg-transparent text-xs font-semibold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none"
            />
          </div>

          <div class="px-3 py-1.5">
            <textarea
              v-model="draftPrompt"
              rows="2"
              :placeholder="t('projectPromptPlaceholder')"
              class="w-full resize-none bg-transparent text-xs text-slate-700 placeholder:text-slate-400 outline-none"
              @keydown="onComposerKeydown"
            />
          </div>

          <div v-if="showComposerOptions" class="border-t border-slate-100 bg-slate-50/60 px-3 py-2">
            <input
              v-model="draftCommand"
              type="text"
              :placeholder="t('optionalCliCmdPlaceholder')"
              class="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-[11px] outline-none focus:border-sky-400"
            />
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/80 px-2.5 py-1.5">
            <div v-if="projectAgents.length > 0" class="flex min-w-0 flex-1 items-center gap-1.5">
              <Bot class="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <select
                v-model="selectedAgentId"
                class="min-w-0 flex-1 truncate rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 outline-none focus:border-sky-400"
              >
                <option v-for="a in projectAgents" :key="a.id" :value="a.id">
                  {{ a.name }} · {{ getConnectionModeShort(a.connectionMode) }}
                </option>
              </select>
              <select
                v-model="selectedModel"
                class="shrink-0 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-[10px] font-medium text-slate-700 outline-none focus:border-sky-400"
                :title="t('modelSelectTip')"
              >
                <option v-for="opt in modelOptions" :key="opt.value" :value="opt.value">
                  {{ opt.label }}
                </option>
              </select>
            </div>

            <div v-else class="flex flex-1 items-center justify-between gap-2 rounded-lg bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
              <span>{{ t('noAgentInProject') }}</span>
              <button
                type="button"
                class="shrink-0 rounded-md bg-amber-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-amber-700"
                :disabled="spawningAgent"
                @click="onSpawnAgentForProject"
              >
                {{ spawningAgent ? t('adding') : t('addAgent') }}
              </button>
            </div>

            <div class="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                class="inline-flex items-center gap-0.5 rounded-lg px-1.5 py-1 text-[10px] font-semibold text-slate-500 hover:bg-slate-200/60"
                @click="showComposerOptions = !showComposerOptions"
              >
                <ChevronDown v-if="showComposerOptions" class="h-3 w-3" />
                <ChevronRight v-else class="h-3 w-3" />
                <span>{{ t('options') }}</span>
              </button>

              <button
                type="submit"
                class="inline-flex items-center gap-1 rounded-xl px-3 py-1 text-[11px] font-semibold text-white disabled:opacity-50"
                :class="
                  executionMode === 'current_session_inbox'
                    ? 'bg-indigo-600 hover:bg-indigo-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                "
                :disabled="dispatching || !draftTitle.trim() || !selectedAgentId"
              >
                <Inbox v-if="executionMode === 'current_session_inbox'" class="h-3 w-3" />
                <Send v-else class="h-3 w-3" />
                <span>
                  {{
                    dispatching
                      ? t('btnSending')
                      : executionMode === 'current_session_inbox'
                        ? t('btnQueue')
                        : t('btnDispatch')
                  }}
                </span>
              </button>
            </div>
          </div>
        </form>

        <p v-if="isCliWithoutCommand" class="px-1 text-[10px] text-slate-500">
          {{ t('cliHint') }}
        </p>
      </div>

      <!-- Sub-tabs -->
      <div class="flex items-center gap-1 rounded-xl bg-slate-200/60 p-1">
        <button
          v-for="tab in [
            { id: 'overview', label: t('tabAgents', { count: projectAgents.length }) },
            { id: 'tasks', label: t('tabTasks', { count: projectTasks.length }) },
            { id: 'git', label: t('tabGit', { count: project.recentCommits.length }) },
            { id: 'activity', label: t('tabTimeline') },
          ] as const"
          :key="tab.id"
          type="button"
          class="flex-1 rounded-lg py-1.5 text-[11px] font-semibold transition"
          :class="activeTab === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'"
          @click="activeTab = tab.id"
        >
          {{ tab.label }}
        </button>
      </div>

      <!-- TAB: Agents -->
      <div v-if="activeTab === 'overview'" class="space-y-2">
        <div v-if="projectAgents.length === 0" class="rounded-xl border border-dashed border-slate-300 p-4 text-center text-slate-500">
          {{ t('noAssignedAgents') }}
        </div>

        <div
          v-for="ag in projectAgents"
          :key="ag.id"
          class="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white/80 p-2.5 transition hover:border-sky-300 hover:bg-sky-50/40"
          @click="store.openPanel('agent', { targetId: ag.id })"
        >
          <div class="flex min-w-0 items-center gap-2.5">
            <div
              class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-white"
              :style="{ backgroundColor: ag.avatarColor || '#0284c7' }"
            >
              <Bot class="h-4 w-4" />
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-1.5">
                <span class="truncate font-semibold text-slate-900">{{ ag.name }}</span>
                <span
                  class="rounded px-1.5 py-0.5 text-[9px] font-semibold"
                  :class="CONNECTION_MODE_META[ag.connectionMode].badgeClass"
                >
                  {{ getConnectionModeShort(ag.connectionMode) }}
                </span>
              </div>
              <div class="truncate text-[11px] text-slate-500">
                {{ ag.currentTaskTitle || ag.role }}
              </div>
            </div>
          </div>

          <span
            class="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold"
            :class="[AGENT_STATUS_META[ag.status].bg, AGENT_STATUS_META[ag.status].color]"
          >
            <span class="h-1.5 w-1.5 rounded-full" :class="AGENT_STATUS_META[ag.status].dot" />
            {{ getAgentStatusLabel(ag.status) }}
          </span>
        </div>
      </div>

      <!-- TAB: Tasks -->
      <div v-else-if="activeTab === 'tasks'" class="space-y-2">
        <div v-if="projectTasks.length === 0" class="rounded-xl border border-dashed border-slate-300 p-4 text-center text-slate-500">
          {{ t('noProjectTasks') }}
        </div>

        <div
          v-for="taskItem in projectTasks"
          :key="taskItem.id"
          class="rounded-xl border border-slate-200/80 bg-white/80 p-2.5"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="font-semibold text-slate-900">{{ taskItem.title }}</span>
                <span
                  v-if="taskItem.model && taskItem.model !== 'auto'"
                  class="rounded bg-slate-100 px-1.5 py-0.2 text-[9px] font-semibold text-slate-600"
                >
                  {{ getModelLabel(taskItem.model) }}
                </span>
              </div>
              <div v-if="taskItem.description" class="mt-0.5 line-clamp-2 text-[11px] text-slate-500">
                {{ taskItem.description }}
              </div>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-lg bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-100"
                @click="store.openPanel('aiChat', { targetId: taskItem.id })"
              >
                <MessageSquare class="h-3 w-3" />
                <span>{{ t('aiChatViewReply') }}</span>
              </button>
              <span
                class="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                :class="TASK_STATUS_META[taskItem.status].badgeClass"
              >
                {{ getTaskStatusLabel(taskItem.status) }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- TAB: Git -->
      <div v-else-if="activeTab === 'git'" class="space-y-3">
        <div>
          <div class="mb-1.5 flex items-center gap-1.5 font-semibold text-slate-700">
            <FileDiff class="h-3.5 w-3.5 text-amber-600" />
            <span>{{ t('workingTreeChanges', { count: project.fileChanges.length }) }}</span>
          </div>
          <div v-if="project.fileChanges.length === 0" class="rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-500">
            {{ t('workingTreeClean') }}
          </div>
          <div v-else class="max-h-32 space-y-1 overflow-y-auto rounded-lg bg-slate-900 p-2 font-mono text-[11px] text-slate-200">
            <div v-for="(fc, i) in project.fileChanges" :key="i" class="flex items-center gap-2">
              <span class="w-5 text-amber-400">{{ fc.status }}</span>
              <span class="truncate">{{ fc.path }}</span>
            </div>
          </div>
        </div>

        <div>
          <div class="mb-1.5 flex items-center gap-1.5 font-semibold text-slate-700">
            <GitCommitHorizontal class="h-3.5 w-3.5 text-sky-600" />
            <span>{{ t('recentCommits', { count: project.recentCommits.length }) }}</span>
          </div>
          <div v-if="project.recentCommits.length === 0" class="rounded-lg bg-slate-50 p-2.5 text-[11px] text-slate-500">
            {{ t('noCommits') }}
          </div>
          <div v-else class="space-y-1.5">
            <div
              v-for="c in project.recentCommits"
              :key="c.hash"
              class="flex items-start justify-between gap-2 rounded-lg border border-slate-200/70 bg-white/80 px-2.5 py-2"
            >
              <div class="min-w-0">
                <div class="truncate font-medium text-slate-800">{{ c.message }}</div>
                <div class="text-[10px] text-slate-500">{{ c.author }} · {{ formatRelativeTime(c.date, store.nowMs) }}</div>
              </div>
              <span class="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                {{ c.shortHash }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- TAB: Activity Timeline -->
      <div v-else class="space-y-1.5">
        <div v-if="projectActivities.length === 0" class="rounded-xl border border-dashed border-slate-300 p-4 text-center text-slate-500">
          {{ t('noActivity') }}
        </div>
        <div
          v-for="ev in projectActivities"
          :key="ev.id"
          class="flex items-start justify-between gap-2 rounded-lg border border-slate-200/70 bg-white/80 px-2.5 py-2"
        >
          <div>
            <div class="font-semibold text-slate-800">{{ ev.title }}</div>
            <div class="text-[11px] text-slate-500">{{ ev.detail }}</div>
          </div>
          <span class="inline-flex shrink-0 items-center gap-1 text-[10px] text-slate-400">
            <Clock class="h-3 w-3" />
            {{ formatRelativeTime(ev.timestamp, store.nowMs) }}
          </span>
        </div>
      </div>
    </div>

    <template v-if="project" #footer>
      <div class="flex items-center justify-between text-xs">
        <span class="text-[11px] text-slate-500">
          {{ t('podUpdated', { n: project.workstationSlot + 1, time: formatRelativeTime(project.updatedAt, store.nowMs) }) }}
        </span>
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-xl bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200"
            @click="store.openPanel('taskCenter')"
          >
            <Kanban class="h-3.5 w-3.5 text-sky-600" />
            <span>{{ t('btnTaskBoard') }}</span>
          </button>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-700"
            @click="store.openPanel('taskDispatch', { presetProjectId: project.id })"
          >
            <Send class="h-3.5 w-3.5" />
            <span>{{ t('fullComposer') }}</span>
          </button>
        </div>
      </div>
    </template>
  </DraggablePanel>
</template>
