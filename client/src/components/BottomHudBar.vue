<script setup lang="ts">
import {
  FolderSearch,
  PlusCircle,
  Kanban,
  Bot,
  Briefcase,
  Loader2,
} from 'lucide-vue-next'
import { useOfficeStore } from '@/stores/officeStore'
import { useI18n } from '@/i18n'

const store = useOfficeStore()
const { t } = useI18n()

async function onQuickScan() {
  await store.scanProjects()
}
</script>

<template>
  <footer
    class="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex items-end justify-center px-4 py-3"
  >
    <!-- Sleek Centered Floating Action Dock -->
    <div
      class="hud-glass pointer-events-auto flex items-center gap-1.5 rounded-2xl px-2.5 py-1.5"
      @pointerdown.stop
    >
      <button
        type="button"
        class="flex items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-sky-700 disabled:opacity-60"
        :disabled="store.scanning"
        @click="onQuickScan"
      >
        <Loader2 v-if="store.scanning" class="h-3.5 w-3.5 animate-spin" />
        <FolderSearch v-else class="h-3.5 w-3.5" />
        <span>{{ t('btnScanProjects') }}</span>
      </button>

      <button
        type="button"
        class="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
        @click="store.openPanel('taskDispatch')"
      >
        <PlusCircle class="h-3.5 w-3.5" />
        <span>{{ t('btnNewTask') }}</span>
      </button>

      <div class="mx-0.5 h-5 w-px bg-slate-200/90" />

      <button
        type="button"
        class="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100/90"
        @click="store.openPanel('taskCenter')"
      >
        <Kanban class="h-3.5 w-3.5 text-sky-600" />
        <span>{{ t('btnTaskBoard') }}</span>
      </button>

      <button
        type="button"
        class="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100/90"
        @click="store.openPanel('agentsList')"
      >
        <Bot class="h-3.5 w-3.5 text-emerald-600" />
        <span>{{ t('btnAgents') }}</span>
      </button>

      <button
        type="button"
        class="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100/90"
        @click="store.openPanel('pmOffice')"
      >
        <Briefcase class="h-3.5 w-3.5 text-amber-600" />
        <span>{{ t('btnPmOverview') }}</span>
      </button>

      <span class="ml-1 hidden rounded-lg bg-slate-900/6 px-2 py-1 font-mono text-[10px] font-semibold text-slate-400 md:inline">
        WASD · E
      </span>
    </div>
  </footer>
</template>
