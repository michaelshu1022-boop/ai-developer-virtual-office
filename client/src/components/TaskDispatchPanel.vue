<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  Send,
  Plus,
  Trash2,
  Users,
  ChevronDown,
  ChevronRight,
  Bot,
  Kanban,
  Sparkles,
} from 'lucide-vue-next'
import type { TaskPriority } from '@shared/types'
import DraggablePanel from './DraggablePanel.vue'
import { useOfficeStore } from '@/stores/officeStore'
import { CONNECTION_MODE_META } from '@/utils/format'

const props = defineProps<{
  panelId: string
  presetProjectId?: string | null
  presetAgentId?: string | null
  zIndex: number
}>()

const store = useOfficeStore()

const projectId = ref(props.presetProjectId || store.projects[0]?.id || '')
const agentId = ref(props.presetAgentId || '')
const title = ref('')
const description = ref('')
const showOptions = ref(false)
const priority = ref<TaskPriority>('medium')
const requirements = ref('')
const command = ref('')
const allowModifyOtherFiles = ref(false)
const dispatchImmediately = ref(true)
const submitting = ref(false)
const spawningAgent = ref(false)
const subTasks = ref<{ title: string; agentId: string; command: string }[]>([])

const selectedProject = computed(() => store.projectById(projectId.value))

// STRICTLY project-scoped: only agents belonging to selectedProject are allowed!
const projectAgents = computed(() =>
  projectId.value ? store.agents.filter((a) => a.projectId === projectId.value) : []
)

function pickPreferredAgentId(list: typeof projectAgents.value, presetId?: string | null): string {
  if (presetId && list.some((a) => a.id === presetId)) return presetId
  const realConnected = list.find((a) => a.connectionMode === 'connected_real')
  if (realConnected) return realConnected.id
  return list[0]?.id ?? ''
}

function draftKey(pid: string) {
  return `office_task_draft:${pid || 'global'}`
}

function loadDraft(pid: string) {
  try {
    const raw = localStorage.getItem(draftKey(pid))
    if (raw) {
      const parsed = JSON.parse(raw) as { title?: string; description?: string }
      title.value = parsed.title ?? ''
      description.value = parsed.description ?? ''
    } else {
      title.value = ''
      description.value = ''
    }
  } catch {
    title.value = ''
    description.value = ''
  }
}

function saveDraft() {
  try {
    const key = draftKey(projectId.value)
    if (!title.value && !description.value) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, JSON.stringify({ title: title.value, description: description.value }))
    }
  } catch {
    // ignore storage errors
  }
}

watch([title, description], () => {
  saveDraft()
})

watch(
  () => [props.presetProjectId, props.presetAgentId],
  ([pId, aId]) => {
    if (pId) projectId.value = pId
    agentId.value = pickPreferredAgentId(projectAgents.value, aId)
  }
)

watch(
  () => store.projects,
  (list) => {
    if (!projectId.value && list.length > 0) {
      projectId.value = list[0].id
    }
  },
  { immediate: true }
)

watch(
  projectId,
  (nextPid) => {
    loadDraft(nextPid)
    agentId.value = pickPreferredAgentId(projectAgents.value, props.presetAgentId)
    // Clear any sub-tasks whose agent no longer belongs to this project
    subTasks.value = subTasks.value.filter((st) =>
      projectAgents.value.some((a) => a.id === st.agentId)
    )
  },
  { immediate: true }
)

watch(
  projectAgents,
  (list) => {
    if (!list.some((a) => a.id === agentId.value)) {
      agentId.value = pickPreferredAgentId(list, props.presetAgentId)
    }
  },
  { immediate: true }
)

function addSubTask() {
  const fallbackAgent =
    projectAgents.value.find((a) => a.id !== agentId.value)?.id ?? projectAgents.value[0]?.id ?? ''
  if (!fallbackAgent) return
  subTasks.value.push({ title: '', agentId: fallbackAgent, command: '' })
}

function removeSubTask(idx: number) {
  subTasks.value.splice(idx, 1)
}

async function onSpawnProjectAgent() {
  if (!selectedProject.value) return
  spawningAgent.value = true
  try {
    const created = await store.createAgent({
      name: `${selectedProject.value.name} Engineer`,
      role: 'Project Engineer',
      projectId: selectedProject.value.id,
      adapterType: 'cli',
      workDir: selectedProject.value.path.startsWith('antigravity://')
        ? null
        : selectedProject.value.path,
    })
    agentId.value = created.id
  } catch (err) {
    store.pushLocalToast('error', 'Spawn Agent Failed', err instanceof Error ? err.message : 'Error')
  } finally {
    spawningAgent.value = false
  }
}

function onPromptKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault()
    void onSubmit()
  }
}

async function onSubmit() {
  if (!title.value.trim() || !projectId.value || !agentId.value) return
  // Enforce project-scoped agent check on client too
  if (!projectAgents.value.some((a) => a.id === agentId.value)) {
    store.pushLocalToast('error', 'Invalid Agent', 'Selected agent does not belong to this project.')
    return
  }

  submitting.value = true
  try {
    const validSubs = subTasks.value
      .filter((s) => s.title.trim() && projectAgents.value.some((a) => a.id === s.agentId))
      .map((s) => ({
        title: s.title.trim(),
        agentId: s.agentId,
        command: s.command.trim() || null,
      }))

    const savedTitle = title.value.trim()
    const created = await store.createTask({
      title: savedTitle,
      description: description.value.trim(),
      projectId: projectId.value,
      agentId: agentId.value,
      priority: priority.value,
      requirements: requirements.value.trim(),
      allowModifyOtherFiles: allowModifyOtherFiles.value,
      command: command.value.trim() || null,
      dispatchImmediately: dispatchImmediately.value,
      subTasks: validSubs.length > 0 ? validSubs : undefined,
    })

    // Clear saved draft after successful dispatch
    title.value = ''
    description.value = ''
    localStorage.removeItem(draftKey(projectId.value))

    store.pushLocalToast(
      'success',
      dispatchImmediately.value ? 'Task Dispatched' : 'Task Created',
      created.title || savedTitle,
      { actionLabel: 'Open Task Board', actionPanel: 'taskCenter' }
    )
    if (created.agentId) {
      store.openPanel('agent', { targetId: created.agentId })
    }
    store.closePanel(props.panelId)
  } catch (err) {
    store.pushLocalToast('error', 'Task Dispatch Failed', err instanceof Error ? err.message : 'Error')
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <DraggablePanel
    title="Dispatch Task"
    :subtitle="selectedProject ? `Scoped to ${selectedProject.name}` : 'Select a project to assign its agent'"
    :width="500"
    :initial-x="220"
    :initial-y="82"
    :z-index="zIndex"
    @close="store.closePanel(panelId)"
    @focus="store.focusPanel(panelId)"
  >
    <template #icon>
      <Sparkles class="h-4 w-4 text-emerald-600" />
    </template>

    <template #header-actions>
      <button
        type="button"
        class="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
        @click="store.openPanel('taskCenter')"
      >
        <Kanban class="h-3 w-3 text-sky-600" />
        <span>Task Board</span>
      </button>
    </template>

    <form class="space-y-3 text-xs" @submit.prevent="onSubmit">
      <!-- Project selector pill -->
      <div class="flex items-center gap-2">
        <label class="shrink-0 font-semibold text-slate-600">Project</label>
        <select
          v-model="projectId"
          required
          class="flex-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-sky-400"
        >
          <option value="" disabled>Select project…</option>
          <option v-for="p in store.projects" :key="p.id" :value="p.id">
            {{ p.name }}
          </option>
        </select>
      </div>

      <!-- Clean Chat-Box Style Composer -->
      <div class="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs focus-within:border-sky-400 focus-within:ring-2 focus-within:ring-sky-100">
        <!-- Required Saved Task Title -->
        <div class="border-b border-slate-100 px-3 pt-2.5 pb-2">
          <input
            v-model="title"
            type="text"
            required
            placeholder="Task Title (saved on Task Board)…"
            class="w-full bg-transparent text-xs font-semibold text-slate-900 placeholder:font-normal placeholder:text-slate-400 outline-none"
          />
        </div>

        <!-- Streamlined Task Prompt -->
        <div class="px-3 py-2">
          <textarea
            v-model="description"
            rows="3"
            placeholder="Describe what you want this project's agent to do… (⌘/Ctrl + Enter to dispatch)"
            class="w-full resize-none bg-transparent text-xs leading-relaxed text-slate-700 placeholder:text-slate-400 outline-none"
            @keydown="onPromptKeydown"
          />
        </div>

        <!-- Inline Composer Footer: Project-Scoped Agent Chip + Dispatch -->
        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/80 px-2.5 py-2">
          <div v-if="projectAgents.length > 0" class="flex min-w-0 flex-1 items-center gap-1.5">
            <Bot class="h-3.5 w-3.5 shrink-0 text-emerald-600" />
            <select
              v-model="agentId"
              class="min-w-0 flex-1 truncate rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 outline-none focus:border-sky-400"
              title="Only agents assigned to this project are selectable"
            >
              <option v-for="a in projectAgents" :key="a.id" :value="a.id">
                {{ a.name }} · {{ CONNECTION_MODE_META[a.connectionMode].shortLabel }}
              </option>
            </select>
          </div>

          <!-- Inline empty state when project has 0 agents (NEVER lists other projects' agents!) -->
          <div v-else class="flex flex-1 items-center justify-between gap-2 rounded-lg bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
            <span>No agent in this project yet.</span>
            <button
              type="button"
              class="shrink-0 rounded-md bg-amber-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              :disabled="spawningAgent"
              @click="onSpawnProjectAgent"
            >
              {{ spawningAgent ? 'Adding…' : '+ Add Agent' }}
            </button>
          </div>

          <button
            type="submit"
            class="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
            :disabled="submitting || !title.trim() || !projectId || !agentId"
          >
            <Send class="h-3.5 w-3.5" />
            <span>{{ submitting ? 'Sending…' : 'Dispatch' }}</span>
          </button>
        </div>
      </div>

      <!-- Collapsible Secondary Options (closed by default) -->
      <div>
        <button
          type="button"
          class="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-semibold text-slate-500 transition hover:bg-slate-200/60 hover:text-slate-800"
          @click="showOptions = !showOptions"
        >
          <ChevronDown v-if="showOptions" class="h-3.5 w-3.5" />
          <ChevronRight v-else class="h-3.5 w-3.5" />
          <span>Options</span>
        </button>

        <div
          v-if="showOptions"
          class="mt-2 space-y-2.5 rounded-xl border border-slate-200/80 bg-white/80 p-3"
        >
          <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label class="mb-1 block text-[11px] font-semibold text-slate-700">Priority</label>
              <select
                v-model="priority"
                class="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs outline-none focus:border-sky-400"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>

            <div>
              <label class="mb-1 block text-[11px] font-semibold text-slate-700">CLI Command (optional)</label>
              <input
                v-model="command"
                type="text"
                placeholder="e.g., git status -s"
                class="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-sky-400"
              />
            </div>
          </div>

          <div>
            <label class="mb-1 block text-[11px] font-semibold text-slate-700">Requirements & Guardrails</label>
            <textarea
              v-model="requirements"
              rows="2"
              placeholder="Acceptance criteria, file boundaries, test commands…"
              class="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-sky-400"
            />
          </div>

          <div class="flex flex-wrap items-center gap-4">
            <label class="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-700">
              <input v-model="allowModifyOtherFiles" type="checkbox" class="rounded border-slate-300 text-sky-600" />
              <span>Allow modifying other files</span>
            </label>

            <label class="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-700">
              <input v-model="dispatchImmediately" type="checkbox" class="rounded border-slate-300 text-emerald-600" />
              <span>Dispatch immediately</span>
            </label>
          </div>

          <!-- Project-Scoped Multi-Agent Sub-Tasks -->
          <div class="border-t border-slate-100 pt-2.5">
            <div class="flex items-center justify-between">
              <div class="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                <Users class="h-3.5 w-3.5 text-sky-600" />
                <span>Sub-Agent Collaboration (Project Agents Only)</span>
              </div>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 hover:bg-sky-100 disabled:opacity-40"
                :disabled="projectAgents.length === 0"
                @click="addSubTask"
              >
                <Plus class="h-3 w-3" />
                <span>Add</span>
              </button>
            </div>

            <div v-if="subTasks.length > 0" class="mt-2 space-y-1.5">
              <div v-for="(st, i) in subTasks" :key="i" class="flex items-center gap-1.5">
                <input
                  v-model="st.title"
                  type="text"
                  placeholder="Sub-task title"
                  class="flex-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px]"
                />
                <select
                  v-model="st.agentId"
                  class="w-36 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px]"
                >
                  <option v-for="a in projectAgents" :key="a.id" :value="a.id">{{ a.name }}</option>
                </select>
                <button
                  type="button"
                  class="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  @click="removeSubTask(i)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </form>
  </DraggablePanel>
</template>
