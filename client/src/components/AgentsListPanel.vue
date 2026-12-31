<script setup lang="ts">
import { ref } from 'vue'
import { Bot, Plus, Radar, MapPin } from 'lucide-vue-next'
import type { AdapterType } from '@shared/types'
import DraggablePanel from './DraggablePanel.vue'
import { useOfficeStore } from '@/stores/officeStore'
import {
  AGENT_STATUS_META,
  CONNECTION_MODE_META,
  getAgentStatusLabel,
  getConnectionModeShort,
} from '@/utils/format'
import { useI18n } from '@/i18n'

defineProps<{
  panelId: string
  zIndex: number
}>()

const emit = defineEmits<{
  (e: 'teleport-agent', agentId: string): void
}>()

const store = useOfficeStore()
const { t } = useI18n()
const discovering = ref(false)
const showCreate = ref(false)

const newName = ref('')
const newRole = ref('全栈工程师')
const newProjectId = ref('')
const newAdapter = ref<AdapterType>('cli')
const newColor = ref('#3b82f6')

async function onDiscover() {
  discovering.value = true
  try {
    await store.discoverAgents()
  } catch (err) {
    store.pushLocalToast('error', t('btnDiscover'), err instanceof Error ? err.message : 'Error')
  } finally {
    discovering.value = false
  }
}

async function onCreateAgent() {
  if (!newName.value.trim()) return
  try {
    await store.createAgent({
      name: newName.value.trim(),
      role: newRole.value.trim() || 'Developer',
      projectId: newProjectId.value || null,
      adapterType: newAdapter.value,
      avatarColor: newColor.value,
    })
    newName.value = ''
    showCreate.value = false
  } catch (err) {
    store.pushLocalToast('error', t('btnSpawnAgent'), err instanceof Error ? err.message : 'Error')
  }
}
</script>

<template>
  <DraggablePanel
    :title="t('agentsListTitle')"
    :width="560"
    :initial-x="160"
    :initial-y="80"
    :z-index="zIndex"
    @close="store.closePanel(panelId)"
    @focus="store.focusPanel(panelId)"
  >
    <template #icon>
      <Bot class="h-4 w-4 text-emerald-600" />
    </template>

    <template #header-actions>
      <button
        type="button"
        class="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-50"
        :disabled="discovering"
        @click="onDiscover"
      >
        <Radar class="h-3.5 w-3.5 text-sky-600" :class="discovering ? 'animate-spin' : ''" />
        <span>{{ t('btnDiscover') }}</span>
      </button>
      <button
        type="button"
        class="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
        @click="showCreate = !showCreate"
      >
        <Plus class="h-3.5 w-3.5" />
        <span>{{ t('btnSpawnAgent') }}</span>
      </button>
    </template>

    <div class="space-y-3 text-xs">
      <form
        v-if="showCreate"
        class="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3"
        @submit.prevent="onCreateAgent"
      >
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <input
            v-model="newName"
            type="text"
            required
            :placeholder="t('agentNamePlaceholder')"
            class="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
          />
          <input
            v-model="newRole"
            type="text"
            :placeholder="t('agentRolePlaceholder')"
            class="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
          />
        </div>

        <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <select v-model="newProjectId" class="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs">
            <option value="">{{ t('unassignedStudio') }}</option>
            <option v-for="p in store.projects" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>

          <select v-model="newAdapter" class="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs">
            <option value="cli">{{ t('adapterCliOption') }}</option>
            <option value="antigravity">{{ t('adapterAgyOption') }}</option>
            <option value="simulated">{{ t('adapterSimOption') }}</option>
          </select>

          <div class="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2 py-1">
            <span class="text-[11px] text-slate-500">{{ t('hoodieColor') }}</span>
            <input v-model="newColor" type="color" class="h-5 w-8 cursor-pointer border-0 bg-transparent" />
          </div>
        </div>

        <div class="flex justify-end gap-1.5">
          <button type="button" class="rounded-lg px-2.5 py-1 text-[11px] text-slate-600" @click="showCreate = false">
            {{ t('cancel') }}
          </button>
          <button type="submit" class="rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white">
            {{ t('btnConfirmSpawn') }}
          </button>
        </div>
      </form>

      <div v-if="store.agents.length === 0" class="py-8 text-center text-slate-500">
        {{ t('noAgentsYet') }}
      </div>

      <div
        v-for="ag in store.agents"
        :key="ag.id"
        class="flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white/85 p-2.5 transition hover:border-sky-300"
      >
        <div
          class="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5"
          @click="store.openPanel('agent', { targetId: ag.id })"
        >
          <div
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-xs"
            :style="{ backgroundColor: ag.avatarColor || '#0284c7' }"
          >
            <Bot class="h-4 w-4" />
          </div>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="truncate font-semibold text-slate-900">{{ ag.name }}</span>
              <span
                class="rounded px-1.5 py-0.2 text-[9px] font-bold"
                :class="CONNECTION_MODE_META[ag.connectionMode].badgeClass"
              >
                {{ getConnectionModeShort(ag.connectionMode) }}
              </span>
            </div>
            <div class="truncate text-[11px] text-slate-500">
              {{ ag.currentTaskTitle || ag.role }}
              <template v-if="ag.projectId"> · {{ store.projectById(ag.projectId)?.name }}</template>
            </div>
          </div>
        </div>

        <div class="flex shrink-0 items-center gap-1.5">
          <span
            class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold"
            :class="[AGENT_STATUS_META[ag.status].bg, AGENT_STATUS_META[ag.status].color]"
          >
            <span class="h-1.5 w-1.5 rounded-full" :class="AGENT_STATUS_META[ag.status].dot" />
            {{ getAgentStatusLabel(ag.status) }}
          </span>
          <button
            type="button"
            class="rounded-lg bg-slate-100 p-1.5 text-slate-600 hover:bg-sky-100 hover:text-sky-700"
            :title="t('locate')"
            @click="emit('teleport-agent', ag.id)"
          >
            <MapPin class="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  </DraggablePanel>
</template>
