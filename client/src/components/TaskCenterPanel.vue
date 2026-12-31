<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Kanban, PlusCircle, Play, Square, RotateCcw, Trash2, Copy, CheckCircle2, MessageSquare } from 'lucide-vue-next'
import type { Task, TaskStatus } from '@shared/types'
import DraggablePanel from './DraggablePanel.vue'
import { useOfficeStore } from '@/stores/officeStore'
import { PRIORITY_META, getModelLabel, getPriorityLabel, getTaskStatusLabel } from '@/utils/format'
import { useI18n } from '@/i18n'

defineProps<{
  panelId: string
  zIndex: number
}>()

const store = useOfficeStore()
const { t } = useI18n()
const filterProjectId = ref('')
const filterAgentId = ref('')

const columns: TaskStatus[] = ['pending', 'in_progress', 'review', 'completed', 'failed']

const filteredTasks = computed(() =>
  store.tasks
    .filter((taskItem) => {
      if (filterProjectId.value && taskItem.projectId !== filterProjectId.value) return false
      if (filterAgentId.value && taskItem.agentId !== filterAgentId.value) return false
      return true
    })
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
)

function clearFilters() {
  filterProjectId.value = ''
  filterAgentId.value = ''
}

// Never let a stale filter hide a newly dispatched task
watch(
  () => store.tasks[0]?.id,
  (newestId, prevId) => {
    if (!newestId || newestId === prevId) return
    const newest = store.tasks[0]
    if (!newest) return
    if (filterProjectId.value && newest.projectId !== filterProjectId.value) {
      filterProjectId.value = ''
    }
    if (filterAgentId.value && newest.agentId !== filterAgentId.value) {
      filterAgentId.value = ''
    }
  }
)

function tasksForColumn(status: TaskStatus) {
  return filteredTasks.value.filter((taskItem) => taskItem.status === status)
}

async function copyInboxPrompt(task: Task) {
  const projectName = store.projectById(task.projectId)?.name ?? 'Project'
  const promptText = [
    `请执行当前会话队列任务（Task ID: ${task.id}）：`,
    `- 项目：${projectName}`,
    `- 标题：${task.title}`,
    task.description ? `- 任务内容：${task.description}` : '',
    task.requirements ? `- 要求：${task.requirements}` : '',
    `（完成后请调用 POST /api/inbox/${task.id}/complete 标记完成）`,
  ]
    .filter(Boolean)
    .join('\n')

  try {
    await navigator.clipboard.writeText(promptText)
    store.pushLocalToast(
      'success',
      t('copyPromptSuccessTitle'),
      t('copyPromptSuccessMsg', { title: task.title })
    )
  } catch {
    store.pushLocalToast('warning', t('copyPromptFailTitle'), t('copyPromptFailMsg'))
  }
}

async function markInboxComplete(task: Task) {
  try {
    await store.completeInboxTask(task.id, {
      success: true,
      summary: 'Marked completed from Task Board',
    })
    store.pushLocalToast('success', t('toastTaskCompletedTitle'), task.title)
  } catch (err) {
    store.pushLocalToast('error', t('btnMarkComplete'), err instanceof Error ? err.message : 'Error')
  }
}
</script>

<template>
  <DraggablePanel
    :title="t('taskCenterTitle')"
    :width="920"
    :initial-x="64"
    :initial-y="72"
    :z-index="zIndex"
    @close="store.closePanel(panelId)"
    @focus="store.focusPanel(panelId)"
  >
    <template #icon>
      <Kanban class="h-4 w-4 text-sky-600" />
    </template>

    <template #header-actions>
      <button
        type="button"
        class="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
        @click="store.openPanel('taskDispatch')"
      >
        <PlusCircle class="h-3.5 w-3.5" />
        <span>{{ t('btnNewTask') }}</span>
      </button>
    </template>

    <div class="space-y-3 text-xs">
      <!-- Filters -->
      <div class="flex flex-wrap items-center gap-2">
        <select
          v-model="filterProjectId"
          class="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-sky-400"
        >
          <option value="">{{ t('allProjects', { count: store.projects.length }) }}</option>
          <option v-for="p in store.projects" :key="p.id" :value="p.id">{{ p.name }}</option>
        </select>

        <select
          v-model="filterAgentId"
          class="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-sky-400"
        >
          <option value="">{{ t('allAgents', { count: store.agents.length }) }}</option>
          <option v-for="a in store.agents" :key="a.id" :value="a.id">{{ a.name }}</option>
        </select>

        <button
          v-if="filterProjectId || filterAgentId"
          type="button"
          class="rounded-xl bg-slate-100 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-200"
          @click="clearFilters"
        >
          {{ t('showAll') }}
        </button>

        <span class="ml-auto text-[11px] text-slate-500">
          {{ t('showingTasks', { shown: filteredTasks.length, total: store.tasks.length }) }}
        </span>
      </div>

      <!-- 5 Kanban Columns -->
      <div class="grid grid-cols-1 gap-2.5 md:grid-cols-5">
        <div
          v-for="col in columns"
          :key="col"
          class="flex min-h-64 flex-col rounded-xl border border-slate-200/80 bg-slate-50/80 p-2"
        >
          <div class="mb-2 flex items-center justify-between px-1">
            <span class="text-[11px] font-bold tracking-wide text-slate-700 uppercase">
              {{ getTaskStatusLabel(col) }}
            </span>
            <span class="rounded-full bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-600 shadow-xs">
              {{ tasksForColumn(col).length }}
            </span>
          </div>

          <div class="panel-scroll flex-1 space-y-2 overflow-y-auto">
            <div
              v-for="task in tasksForColumn(col)"
              :key="task.id"
              class="rounded-xl border border-slate-200/80 bg-white p-2.5 shadow-xs"
            >
              <div class="flex items-start justify-between gap-1">
                <div class="font-semibold leading-snug text-slate-900">{{ task.title }}</div>
                <span
                  class="shrink-0 rounded border px-1.5 py-0.2 text-[9px]"
                  :class="PRIORITY_META[task.priority].badgeClass"
                >
                  {{ getPriorityLabel(task.priority) }}
                </span>
              </div>

              <div class="mt-1 text-[10px] text-slate-500">
                {{ store.projectById(task.projectId)?.name ?? 'Studio' }}
                <template v-if="task.agentId">
                  ·
                  <button
                    type="button"
                    class="font-semibold text-sky-600 hover:underline"
                    @click="store.openPanel('agent', { targetId: task.agentId })"
                  >
                    {{ store.agentById(task.agentId)?.name ?? 'Agent' }}
                  </button>
                </template>
              </div>

              <!-- Execution Mode / Model / Real Antigravity Session Badges -->
              <div
                v-if="
                  (task.dispatchMode === 'current_session_inbox' &&
                    (task.status === 'pending' || task.status === 'in_progress')) ||
                  task.externalSessionId ||
                  (task.model && task.model !== 'auto')
                "
                class="mt-1.5 flex flex-wrap items-center gap-1"
              >
                <span
                  v-if="
                    task.dispatchMode === 'current_session_inbox' &&
                    (task.status === 'pending' || task.status === 'in_progress')
                  "
                  class="rounded-md border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[9px] font-bold text-indigo-700"
                >
                  {{ t('badgeInboxQueue') }}
                </span>
                <span
                  v-if="task.model && task.model !== 'auto'"
                  class="rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold text-slate-700"
                >
                  {{ getModelLabel(task.model) }}
                </span>
                <span
                  v-if="task.externalSessionId"
                  class="rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[9px] font-bold text-emerald-700"
                  :title="`[Office] ${task.title}`"
                >
                  {{ t('badgeAgySession', { id: task.externalSessionId.slice(0, 8) }) }}
                </span>
              </div>

              <p v-if="task.errorMessage" class="mt-1.5 rounded bg-rose-50 px-1.5 py-1 text-[10px] text-rose-700">
                {{ task.errorMessage }}
              </p>
              <p v-else-if="task.resultSummary" class="mt-1.5 line-clamp-2 text-[10px] text-emerald-700">
                {{ task.resultSummary }}
              </p>

              <div class="mt-2 flex flex-wrap items-center justify-end gap-1 border-t border-slate-100 pt-1.5">
                <button
                  type="button"
                  class="inline-flex items-center gap-0.5 rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-semibold text-white transition hover:bg-indigo-700"
                  @click="store.openPanel('aiChat', { targetId: task.id })"
                >
                  <MessageSquare class="h-2.5 w-2.5" />
                  <span>{{ t('aiChatViewReply') }}</span>
                </button>
                <template
                  v-if="
                    task.dispatchMode === 'current_session_inbox' &&
                    (task.status === 'pending' || task.status === 'in_progress')
                  "
                >
                  <button
                    type="button"
                    class="inline-flex items-center gap-0.5 rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-100"
                    @click="copyInboxPrompt(task)"
                  >
                    <Copy class="h-2.5 w-2.5" />
                    <span>{{ t('btnCopyPrompt') }}</span>
                  </button>
                  <button
                    type="button"
                    class="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100"
                    @click="markInboxComplete(task)"
                  >
                    <CheckCircle2 class="h-2.5 w-2.5" />
                    <span>{{ t('btnMarkComplete') }}</span>
                  </button>
                </template>

                <button
                  v-if="task.status === 'pending' && task.dispatchMode !== 'current_session_inbox'"
                  type="button"
                  class="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 hover:bg-sky-100"
                  @click="store.dispatchTask(task.id)"
                >
                  <Play class="h-2.5 w-2.5" />
                  <span>{{ t('run') }}</span>
                </button>

                <button
                  v-if="task.status === 'in_progress' || task.status === 'review'"
                  type="button"
                  class="inline-flex items-center gap-0.5 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 hover:bg-rose-100"
                  @click="store.stopTask(task.id)"
                >
                  <Square class="h-2.5 w-2.5" />
                  <span>{{ t('stop') }}</span>
                </button>

                <button
                  v-if="task.status === 'failed' || task.status === 'completed'"
                  type="button"
                  class="inline-flex items-center gap-0.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 hover:bg-amber-100"
                  @click="store.retryTask(task.id)"
                >
                  <RotateCcw class="h-2.5 w-2.5" />
                  <span>{{ t('retry') }}</span>
                </button>

                <button
                  type="button"
                  class="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-rose-600"
                  :title="t('delete')"
                  @click="store.deleteTask(task.id)"
                >
                  <Trash2 class="h-3 w-3" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </DraggablePanel>
</template>
