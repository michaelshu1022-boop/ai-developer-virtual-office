<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { useOfficeStore } from '@/stores/officeStore'
import { OfficeEngine } from '@/engine/officeEngine'
import type { InteractableInfo, InteractableKind, ZoneId } from '@/engine/types'
import { useI18n } from '@/i18n'

import TopHudBar from '@/components/TopHudBar.vue'
import BottomHudBar from '@/components/BottomHudBar.vue'
import ToastStack from '@/components/ToastStack.vue'
import ControlsHintOverlay from '@/components/ControlsHintOverlay.vue'
import ProjectDetailPanel from '@/components/ProjectDetailPanel.vue'
import AgentDetailPanel from '@/components/AgentDetailPanel.vue'
import TaskDispatchPanel from '@/components/TaskDispatchPanel.vue'
import PmOfficePanel from '@/components/PmOfficePanel.vue'
import TaskCenterPanel from '@/components/TaskCenterPanel.vue'
import MeetingRoomPanel from '@/components/MeetingRoomPanel.vue'
import AgentsListPanel from '@/components/AgentsListPanel.vue'
import SettingsPanel from '@/components/SettingsPanel.vue'
import AiChatModal from '@/components/AiChatModal.vue'

const store = useOfficeStore()
const { locale, t } = useI18n()
const viewportRef = ref<HTMLElement | null>(null)
const nearestInteractable = ref<InteractableInfo | null>(null)
const showControlsHint = ref(localStorage.getItem('office_controls_dismissed') !== '1')
const isPointerLocked = ref(false)

let engine: OfficeEngine | null = null

function handleInspect(kind: InteractableKind, id: string) {
  switch (kind) {
    case 'project':
      store.openPanel('project', { targetId: id })
      break
    case 'agent':
      store.openPanel('agent', { targetId: id })
      break
    case 'pm_office':
      store.openPanel('pmOffice')
      break
    case 'meeting_room':
      store.openPanel('meetingRoom')
      break
    case 'task_board':
      store.openPanel('taskCenter')
      break
    case 'starter_pod':
      store.openPanel('pmOffice')
      break
  }
}

function dismissControls() {
  showControlsHint.value = false
  localStorage.setItem('office_controls_dismissed', '1')
}

function onTeleportZone(zone: ZoneId) {
  engine?.teleportToZone(zone)
}

function onTeleportProject(projectId: string) {
  engine?.teleportToProject(projectId)
}

function onTeleportAgent(agentId: string) {
  engine?.teleportToAgent(agentId)
}

function onTogglePointerLock() {
  engine?.togglePointerLock()
}

function onGlobalKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (document.pointerLockElement) {
      document.exitPointerLock()
      return
    }
    store.closeTopPanel()
  }
}

function syncEngineState() {
  if (!engine) return
  engine.syncState({
    projects: store.projects,
    agents: store.agents,
    tasks: store.tasks,
    meetings: store.meetings,
    overview: store.overview,
  })
}

watch(
  () => [store.projects, store.agents, store.tasks, store.meetings, store.overview],
  () => {
    syncEngineState()
  },
  { deep: true }
)

watch(locale, () => {
  document.title = t('pageTitle')
  engine?.refreshLocale({
    projects: store.projects,
    agents: store.agents,
    tasks: store.tasks,
    meetings: store.meetings,
    overview: store.overview,
  })
})

watch(
  () => store.perfMode,
  (mode) => {
    engine?.setPerfMode(mode)
  }
)

onMounted(async () => {
  document.title = t('pageTitle')
  window.addEventListener('keydown', onGlobalKeyDown)

  if (viewportRef.value) {
    engine = new OfficeEngine(viewportRef.value, {
      onInspect: handleInspect,
      onNearestInteractableChange: (info) => {
        nearestInteractable.value = info
      },
      onPointerLockChange: (locked) => {
        isPointerLocked.value = locked
      },
    })
    engine.setPerfMode(store.perfMode)
  }

  await store.init()
  syncEngineState()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeyDown)
  engine?.dispose()
  engine = null
  store.cleanup()
})
</script>

<template>
  <div class="relative h-screen w-screen overflow-hidden bg-[#cde5fa]">
    <!-- Full-screen 3D Virtual Office Viewport -->
    <div
      ref="viewportRef"
      class="absolute inset-0 h-full w-full cursor-grab active:cursor-grabbing"
      data-testid="office-3d-viewport"
    />

    <!-- Top Game HUD -->
    <TopHudBar
      :pointer-locked="isPointerLocked"
      @teleport-zone="onTeleportZone"
      @teleport-project="onTeleportProject"
      @show-controls="showControlsHint = true"
      @toggle-pointer-lock="onTogglePointerLock"
    />

    <!-- Subtle Pointer Lock Crosshair & Esc Hint -->
    <div
      v-if="isPointerLocked"
      class="pointer-events-none fixed inset-0 z-20 flex items-center justify-center"
    >
      <div class="h-2 w-2 rounded-full border border-white/90 bg-sky-500/80 shadow" />
      <div class="hud-glass-dark fixed top-16 left-1/2 -translate-x-1/2 rounded-xl px-3 py-1 text-[11px] font-medium text-white">
        {{ t('mouseLookBanner') }} <kbd class="mx-0.5 rounded bg-white/20 px-1.5 py-0.5 font-mono text-[10px]">Esc</kbd> {{ t('mouseLookRelease') }}
      </div>
    </div>

    <!-- Center-Bottom Proximity Interact Prompt ([E] Inspect ...) -->
    <Transition
      enter-active-class="transition duration-150 ease-out"
      enter-from-class="opacity-0 translate-y-2 scale-95"
      enter-to-class="opacity-100 translate-y-0 scale-100"
      leave-active-class="transition duration-100 ease-in"
      leave-from-class="opacity-100 translate-y-0"
      leave-to-class="opacity-0 translate-y-1"
    >
      <button
        v-if="nearestInteractable"
        type="button"
        class="hud-glass-dark pointer-events-auto fixed bottom-20 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2.5 rounded-2xl px-4 py-2 text-xs font-semibold text-white shadow-xl transition hover:scale-105"
        @pointerdown.stop
        @click="handleInspect(nearestInteractable.kind, nearestInteractable.id)"
      >
        <kbd class="flex h-6 w-6 items-center justify-center rounded-lg bg-sky-500 font-mono text-xs font-bold text-white shadow-xs">
          E
        </kbd>
        <span>{{ nearestInteractable.label }}</span>
      </button>
    </Transition>

    <!-- Bottom Game HUD -->
    <BottomHudBar />

    <!-- Dismissible Beginner Controls Overlay -->
    <ControlsHintOverlay v-if="showControlsHint" @dismiss="dismissControls" />

    <!-- Live Notification Toasts -->
    <ToastStack />

    <!-- Draggable & Closable Floating Inspector Panels -->
    <template v-for="panel in store.openPanels" :key="panel.id">
      <ProjectDetailPanel
        v-if="panel.kind === 'project' && panel.targetId"
        :panel-id="panel.id"
        :project-id="panel.targetId"
        :z-index="panel.zIndex"
        @teleport-project="onTeleportProject"
      />

      <AgentDetailPanel
        v-else-if="panel.kind === 'agent' && panel.targetId"
        :panel-id="panel.id"
        :agent-id="panel.targetId"
        :z-index="panel.zIndex"
        @teleport-agent="onTeleportAgent"
      />

      <TaskDispatchPanel
        v-else-if="panel.kind === 'taskDispatch'"
        :panel-id="panel.id"
        :preset-project-id="panel.presetProjectId"
        :preset-agent-id="panel.presetAgentId"
        :z-index="panel.zIndex"
      />

      <PmOfficePanel
        v-else-if="panel.kind === 'pmOffice'"
        :panel-id="panel.id"
        :z-index="panel.zIndex"
      />

      <TaskCenterPanel
        v-else-if="panel.kind === 'taskCenter'"
        :panel-id="panel.id"
        :z-index="panel.zIndex"
      />

      <MeetingRoomPanel
        v-else-if="panel.kind === 'meetingRoom'"
        :panel-id="panel.id"
        :z-index="panel.zIndex"
      />

      <AgentsListPanel
        v-else-if="panel.kind === 'agentsList'"
        :panel-id="panel.id"
        :z-index="panel.zIndex"
        @teleport-agent="onTeleportAgent"
      />

      <SettingsPanel
        v-else-if="panel.kind === 'settings'"
        :panel-id="panel.id"
        :z-index="panel.zIndex"
      />

      <AiChatModal
        v-else-if="panel.kind === 'aiChat' && panel.targetId"
        :panel-id="panel.id"
        :task-id="panel.targetId"
        :z-index="panel.zIndex"
      />
    </template>
  </div>
</template>
