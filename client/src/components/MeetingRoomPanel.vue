<script setup lang="ts">
import { Users, CheckCircle2, PlusCircle } from 'lucide-vue-next'
import DraggablePanel from './DraggablePanel.vue'
import { useOfficeStore } from '@/stores/officeStore'
import { formatRelativeTime } from '@/utils/format'

defineProps<{
  panelId: string
  zIndex: number
}>()

const store = useOfficeStore()
</script>

<template>
  <DraggablePanel
    title="Meeting Room — Multi-Agent Sync"
    subtitle="Live lead -> sub-agent collaboration sessions"
    :width="500"
    :initial-x="200"
    :initial-y="90"
    :z-index="zIndex"
    @close="store.closePanel(panelId)"
    @focus="store.focusPanel(panelId)"
  >
    <template #icon>
      <Users class="h-4 w-4 text-sky-600" />
    </template>

    <div class="space-y-3 text-xs">
      <div v-if="store.meetings.length === 0" class="rounded-xl border border-dashed border-slate-300 p-6 text-center">
        <p class="font-semibold text-slate-700">No active collaboration meetings</p>
        <p class="mt-1 text-[11px] text-slate-500">
          Dispatch a task with one or more sub-tasks to automatically gather lead and sub-agents around the 3D conference table.
        </p>
        <button
          type="button"
          class="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
          @click="store.openPanel('taskDispatch')"
        >
          <PlusCircle class="h-3.5 w-3.5" />
          <span>Start Collaborative Task</span>
        </button>
      </div>

      <div
        v-for="m in store.meetings"
        :key="m.id"
        class="rounded-xl border bg-white/85 p-3"
        :class="m.active ? 'border-sky-300 ring-1 ring-sky-200' : 'border-slate-200/70 opacity-75'"
      >
        <div class="flex items-start justify-between gap-2">
          <div>
            <div class="flex items-center gap-2">
              <span class="font-bold text-slate-900">{{ m.title }}</span>
              <span
                class="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase"
                :class="m.active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'"
              >
                {{ m.active ? m.stage : 'Ended' }}
              </span>
            </div>
            <div class="mt-1 text-[11px] text-slate-500">
              Updated {{ formatRelativeTime(m.updatedAt, store.nowMs) }}
            </div>
          </div>

          <button
            v-if="m.active"
            type="button"
            class="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
            @click="store.endMeeting(m.id)"
          >
            <CheckCircle2 class="h-3 w-3" />
            <span>End</span>
          </button>
        </div>

        <div class="mt-2.5 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            class="rounded-lg bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-200"
            @click="store.openPanel('agent', { targetId: m.leadAgentId })"
          >
            Lead: {{ store.agentById(m.leadAgentId)?.name ?? m.leadAgentId }}
          </button>
          <span class="text-slate-400">→</span>
          <button
            v-for="subId in m.subAgentIds"
            :key="subId"
            type="button"
            class="rounded-lg bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-200"
            @click="store.openPanel('agent', { targetId: subId })"
          >
            {{ store.agentById(subId)?.name ?? subId }}
          </button>
        </div>
      </div>
    </div>
  </DraggablePanel>
</template>
