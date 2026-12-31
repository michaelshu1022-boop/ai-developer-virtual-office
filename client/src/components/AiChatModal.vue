<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import {
  MessageSquare,
  Send,
  RefreshCw,
  Sparkles,
  Bot,
  Cpu,
  Loader2,
  Inbox,
} from 'lucide-vue-next'
import DraggablePanel from './DraggablePanel.vue'
import { useOfficeStore } from '@/stores/officeStore'
import {
  TASK_STATUS_META,
  formatRelativeTime,
  getModelLabel,
  getModelOptions,
  getTaskStatusLabel,
} from '@/utils/format'
import { formatChatMessageHtml } from '@/utils/chatFormat'
import { useI18n } from '@/i18n'

const props = defineProps<{
  panelId: string
  taskId: string
  zIndex: number
}>()

const store = useOfficeStore()
const { t } = useI18n()

const scrollBox = ref<HTMLElement | null>(null)
const replyText = ref('')
const sending = ref(false)
const reloading = ref(false)

const task = computed(() => store.tasks.find((item) => item.id === props.taskId) ?? null)
const project = computed(() => store.projectById(task.value?.projectId))
const agent = computed(() => store.agentById(task.value?.agentId))
const messages = computed(() => store.messagesByTaskId[props.taskId] ?? [])
const modelOptions = computed(() => getModelOptions(store.availableModels))

const projectHasAntigravityAgent = computed(() =>
  Boolean(
    task.value?.projectId &&
      store.agents.some(
        (a) => a.projectId === task.value?.projectId && a.connectionMode === 'connected_real'
      )
  )
)

const canRunInProject = computed(
  () => Boolean(task.value?.externalSessionId) || projectHasAntigravityAgent.value
)

const replyMode = ref<'antigravity_session' | 'current_session_inbox'>('current_session_inbox')
const userPickedReplyMode = ref(false)

watch(
  [task, canRunInProject],
  ([currentTask, canRun]) => {
    if (userPickedReplyMode.value) return
    if (canRun && currentTask?.dispatchMode !== 'current_session_inbox') {
      replyMode.value = 'antigravity_session'
    } else {
      replyMode.value = 'current_session_inbox'
    }
  },
  { immediate: true }
)

function selectReplyMode(mode: 'antigravity_session' | 'current_session_inbox') {
  userPickedReplyMode.value = true
  replyMode.value = mode
}

const selectedModel = ref<string>(
  (() => {
    const taskModel = task.value?.model
    if (taskModel) return taskModel
    try {
      const saved = localStorage.getItem('office_selected_model')
      if (saved) return saved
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

const isWaitingForReply = computed(() => {
  if (!task.value) return false
  if (task.value.status === 'in_progress') return true
  if (task.value.status === 'pending' && task.value.dispatchMode === 'current_session_inbox') {
    return true
  }
  const last = messages.value[messages.value.length - 1]
  if (last && last.role === 'user' && task.value.status !== 'completed' && task.value.status !== 'failed') {
    return true
  }
  return false
})

async function scrollToBottom() {
  await nextTick()
  if (scrollBox.value) {
    scrollBox.value.scrollTop = scrollBox.value.scrollHeight
  }
}

watch(
  () => [messages.value.length, isWaitingForReply.value],
  () => {
    void scrollToBottom()
  }
)

onMounted(async () => {
  await store.fetchTaskMessages(props.taskId)
  void scrollToBottom()
})

async function onReload() {
  reloading.value = true
  try {
    await store.fetchTaskMessages(props.taskId)
    void scrollToBottom()
  } finally {
    reloading.value = false
  }
}

function onInputKeydown(e: KeyboardEvent) {
  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
    e.preventDefault()
    void onSendReply()
  }
}

/** Delegated 1-click Copy handler for rendered Markdown code blocks */
async function onMessagesClick(e: MouseEvent) {
  const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-copy-code]')
  if (!btn) return
  const encoded = btn.getAttribute('data-copy-code')
  if (!encoded) return
  try {
    await navigator.clipboard.writeText(decodeURIComponent(encoded))
    const prev = btn.textContent
    btn.textContent = 'Copied!'
    window.setTimeout(() => {
      btn.textContent = prev || 'Copy'
    }, 1400)
  } catch {
    // ignore clipboard block
  }
}

async function onSendReply() {
  const content = replyText.value.trim()
  if (!content || sending.value) return
  const effectiveMode =
    replyMode.value === 'antigravity_session' && canRunInProject.value
      ? 'antigravity_session'
      : 'current_session_inbox'
  sending.value = true
  try {
    await store.sendTaskMessage(props.taskId, content, selectedModel.value, effectiveMode)
    replyText.value = ''
    void scrollToBottom()
  } catch (err) {
    store.pushLocalToast('error', t('aiChatSend'), err instanceof Error ? err.message : 'Error')
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <DraggablePanel
    :title="task?.title || t('aiChatTitle')"
    :width="680"
    max-height="84vh"
    :initial-x="160"
    :initial-y="62"
    :z-index="zIndex"
    @close="store.closePanel(panelId)"
    @focus="store.focusPanel(panelId)"
  >
    <template #icon>
      <MessageSquare class="h-4 w-4 text-indigo-600" />
    </template>

    <template #header-actions>
      <span
        v-if="task"
        class="rounded-full border px-2 py-0.5 text-[10px] font-semibold"
        :class="TASK_STATUS_META[task.status].badgeClass"
      >
        {{ getTaskStatusLabel(task.status) }}
      </span>
      <button
        type="button"
        class="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-50"
        :disabled="reloading"
        :title="t('aiChatReload')"
        @click="onReload"
      >
        <RefreshCw class="h-3.5 w-3.5" :class="reloading ? 'animate-spin' : ''" />
      </button>
    </template>

    <div class="flex flex-col gap-3">
      <!-- Slim visual context strip -->
      <div v-if="task" class="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
        <span class="font-medium text-slate-700">{{ project?.name ?? 'Studio' }}</span>
        <span v-if="agent" class="text-slate-300">·</span>
        <span v-if="agent" class="inline-flex items-center gap-1 text-slate-600">
          <Bot class="h-3 w-3 text-emerald-600" />
          {{ agent.name }}
        </span>
        <span class="text-slate-300">·</span>
        <span class="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
          <Cpu class="h-3 w-3 text-sky-600" />
          {{ getModelLabel(task.model) }}
        </span>
        <span
          v-if="task.externalSessionId"
          class="rounded-md bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700"
          :title="`[Office] ${task.title}`"
        >
          AGY {{ task.externalSessionId.slice(0, 8) }}
        </span>
      </div>

      <!-- Spacious Antigravity-Style Reading Thread -->
      <div
        ref="scrollBox"
        class="panel-scroll flex h-[48vh] min-h-72 flex-col gap-5 overflow-y-auto rounded-2xl border border-slate-200/70 bg-white/95 px-5 py-4"
        @click="onMessagesClick"
      >
        <div
          v-if="messages.length === 0 && !isWaitingForReply"
          class="my-auto py-8 text-center text-xs text-slate-400"
        >
          {{ t('aiChatEmpty') }}
        </div>

        <template v-for="msg in messages" :key="msg.id">
          <!-- System Note -->
          <div v-if="msg.role === 'system'" class="flex justify-center">
            <div class="rounded-full bg-slate-100 px-3 py-0.5 text-[10px] text-slate-500">
              {{ msg.content }}
            </div>
          </div>

          <!-- Compact Right-Aligned User Bubble -->
          <div v-else-if="msg.role === 'user'" class="flex justify-end">
            <div class="max-w-[78%] space-y-1">
              <div class="whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm bg-indigo-600 px-3.5 py-2 text-[13px] leading-relaxed text-white shadow-xs">
                {{ msg.content }}
              </div>
              <div class="flex items-center justify-end gap-1.5 pr-1 text-[10px] text-slate-400">
                <span v-if="msg.model && msg.model !== 'auto'">{{ getModelLabel(msg.model) }}</span>
                <span>{{ formatRelativeTime(msg.timestamp, store.nowMs) }}</span>
              </div>
            </div>
          </div>

          <!-- Clean Full-Width Cardless Assistant Reading Column (Antigravity / ChatGPT style) -->
          <div v-else class="w-full space-y-1.5">
            <div class="flex items-center gap-2 text-[11px] text-slate-400">
              <span class="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/12 text-emerald-600">
                <Bot class="h-3 w-3" />
              </span>
              <span class="font-semibold text-slate-700">{{ agent?.name || t('aiChatRoleAssistant') }}</span>
              <span v-if="msg.model && msg.model !== 'auto'" class="rounded bg-slate-100 px-1.5 py-0.2 text-[10px] text-slate-500">
                {{ getModelLabel(msg.model) }}
              </span>
              <span>{{ formatRelativeTime(msg.timestamp, store.nowMs) }}</span>
            </div>
            <!-- Sanitized GFM Markdown with code blocks + 1-click Copy -->
            <div
              class="md-prose pl-7"
              v-html="formatChatMessageHtml(msg.content)"
            />
          </div>
        </template>

        <!-- Subtle Thinking / Waiting Indicator -->
        <div v-if="isWaitingForReply" class="flex items-center gap-2 pl-7 text-xs font-medium text-sky-700">
          <Loader2 class="h-3.5 w-3.5 animate-spin text-sky-600" />
          <span>
            {{
              task?.status === 'pending' && task?.dispatchMode === 'current_session_inbox'
                ? t('aiChatWaitingInbox')
                : t('aiChatThinking')
            }}
          </span>
        </div>
      </div>

      <!-- Direct Contextual Follow-Up Composer -->
      <form
        class="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-xs focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100"
        @submit.prevent="onSendReply"
      >
        <div class="px-3.5 pt-2.5 pb-1.5">
          <textarea
            v-model="replyText"
            rows="2"
            :placeholder="t('aiChatInputPlaceholder')"
            class="w-full resize-none bg-transparent text-[13px] leading-relaxed text-slate-800 placeholder:text-slate-400 outline-none"
            @keydown="onInputKeydown"
          />
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-3 py-1.5">
          <div class="flex flex-wrap items-center gap-2">
            <!-- Execution Target Mode Toggle -->
            <div class="inline-flex items-center gap-0.5 rounded-lg bg-slate-200/75 p-0.5">
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold transition"
                :class="
                  replyMode === 'antigravity_session'
                    ? 'bg-white text-emerald-700 shadow-2xs'
                    : canRunInProject
                      ? 'text-slate-600 hover:text-slate-900'
                      : 'text-slate-400'
                "
                :disabled="!canRunInProject"
                :title="canRunInProject ? t('modeAgyTooltip') : t('modeAgyDisabledTip')"
                @click="selectReplyMode('antigravity_session')"
              >
                <Sparkles class="h-3 w-3" />
                <span>{{ t('modeAgyNewSession') }}</span>
              </button>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold transition"
                :class="
                  replyMode === 'current_session_inbox'
                    ? 'bg-white text-indigo-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                "
                :title="t('modeCurrentInboxTip')"
                @click="selectReplyMode('current_session_inbox')"
              >
                <Inbox class="h-3 w-3" />
                <span>{{ t('modeCurrentInbox') }}</span>
              </button>
            </div>

            <select
              v-model="selectedModel"
              class="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 outline-none focus:border-indigo-400"
              :title="t('modelSelectTip')"
            >
              <option v-for="opt in modelOptions" :key="opt.value" :value="opt.value">
                {{ opt.label }}
              </option>
            </select>
          </div>

          <button
            type="submit"
            class="inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition disabled:opacity-50"
            :class="
              replyMode === 'antigravity_session'
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-indigo-600 hover:bg-indigo-700'
            "
            :disabled="sending || !replyText.trim()"
          >
            <Send class="h-3.5 w-3.5" />
            <span>{{ sending ? t('aiChatSending') : t('aiChatSend') }}</span>
          </button>
        </div>
      </form>
    </div>
  </DraggablePanel>
</template>
