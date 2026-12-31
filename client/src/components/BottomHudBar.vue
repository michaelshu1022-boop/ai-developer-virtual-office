<script setup lang="ts">
import { computed } from 'vue'
import {
  FolderSearch,
  PlusCircle,
  Kanban,
  Bot,
  Briefcase,
  Activity,
  Loader2,
} from 'lucide-vue-next'
import { useOfficeStore } from '@/stores/officeStore'
import { formatRelativeTime } from '@/utils/format'

const store = useOfficeStore()

const latestActivity = computed(() => store.activities[0] ?? null)

async function onQuickScan() {
  await store.scanProjects()
}
</script>

<template>
  <footer
    class="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-wrap items-end justify-between gap-3 px-4 py-3"
  >
    <!-- Compact Keybind Hints -->
    <div
      class="hud-glass-dark pointer-events-auto hidden items-center gap-2 rounded-2xl px-3.5 py-2 text-[11px] font-medium text-slate-200 lg:flex"
      @pointerdown.stop
    >
      <span class="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">WASD</span>
      <span>Move</span>
      <span class="text-white/30">·</span>
      <span class="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">Shift</span>
      <span>Run</span>
      <span class="text-white/30">·</span>
      <span class="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">Space</span>
      <span>Jump</span>
      <span class="text-white/30">·</span>
      <span class="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">Drag</span>
      <span>Look</span>
      <span class="text-white/30">·</span>
      <span class="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">E</span>
      <span>Interact</span>
    </div>

    <!-- Quick Action Buttons -->
    <div
      class="hud-glass pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-2xl px-2.5 py-1.5"
      @pointerdown.stop
    >
      <button
        type="button"
        class="flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-sky-700 disabled:opacity-60"
        :disabled="store.scanning"
        @click="onQuickScan"
      >
        <Loader2 v-if="store.scanning" class="h-3.5 w-3.5 animate-spin" />
        <FolderSearch v-else class="h-3.5 w-3.5" />
        <span>Scan Projects</span>
      </button>

      <button
        type="button"
        class="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700"
        @click="store.openPanel('taskDispatch')"
      >
        <PlusCircle class="h-3.5 w-3.5" />
        <span>New Task</span>
      </button>

      <button
        type="button"
        class="flex items-center gap-1.5 rounded-xl bg-white/80 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
        @click="store.openPanel('taskCenter')"
      >
        <Kanban class="h-3.5 w-3.5 text-sky-600" />
        <span>Task Board</span>
      </button>

      <button
        type="button"
        class="flex items-center gap-1.5 rounded-xl bg-white/80 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
        @click="store.openPanel('agentsList')"
      >
        <Bot class="h-3.5 w-3.5 text-emerald-600" />
        <span>Agents</span>
      </button>

      <button
        type="button"
        class="flex items-center gap-1.5 rounded-xl bg-white/80 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
        @click="store.openPanel('pmOffice')"
      >
        <Briefcase class="h-3.5 w-3.5 text-amber-600" />
        <span>PM Overview</span>
      </button>
    </div>

    <!-- Live Event Ticker -->
    <div
      class="hud-glass pointer-events-auto hidden max-w-xs items-center gap-2 rounded-2xl px-3 py-2 text-xs xl:flex"
      @pointerdown.stop
    >
      <Activity class="h-3.5 w-3.5 shrink-0 text-sky-600" />
      <div v-if="latestActivity" class="min-w-0 flex-1">
        <div class="truncate font-semibold text-slate-800">{{ latestActivity.title }}</div>
        <div class="truncate text-[10px] text-slate-500">
          {{ latestActivity.detail }} · {{ formatRelativeTime(latestActivity.timestamp, store.nowMs) }}
        </div>
      </div>
      <div v-else class="text-[11px] text-slate-500">Studio ready — awaiting activity</div>
    </div>
  </footer>
</template>
