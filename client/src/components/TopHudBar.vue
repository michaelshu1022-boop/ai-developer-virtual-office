<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import {
  Building2,
  Users,
  ListChecks,
  Wifi,
  WifiOff,
  Bell,
  MapPin,
  Settings,
  Maximize2,
  Minimize2,
  ChevronDown,
  HelpCircle,
  Volume2,
  VolumeX,
  Crosshair,
} from 'lucide-vue-next'
import { useOfficeStore } from '@/stores/officeStore'
import type { ZoneId } from '@/engine/types'
import { soundEngine } from '@/engine/soundEngine'
import { formatRelativeTime } from '@/utils/format'

const store = useOfficeStore()

const props = defineProps<{
  pointerLocked?: boolean
}>()

const emit = defineEmits<{
  (e: 'teleport-zone', zone: ZoneId): void
  (e: 'teleport-project', projectId: string): void
  (e: 'show-controls'): void
  (e: 'toggle-pointer-lock'): void
}>()

const sfxEnabled = ref(soundEngine.isEnabled())
function toggleSfx() {
  sfxEnabled.value = !sfxEnabled.value
  soundEngine.setEnabled(sfxEnabled.value)
}

const showTeleportMenu = ref(false)
const showNotifMenu = ref(false)
const isFullscreen = ref(false)

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.()
  } else {
    document.exitFullscreen?.()
  }
}

function onFullscreenChange() {
  isFullscreen.value = Boolean(document.fullscreenElement)
}

function closeDropdowns() {
  showTeleportMenu.value = false
  showNotifMenu.value = false
}

onMounted(() => {
  document.addEventListener('fullscreenchange', onFullscreenChange)
  window.addEventListener('pointerdown', closeDropdowns)
})

onBeforeUnmount(() => {
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  window.removeEventListener('pointerdown', closeDropdowns)
})

const zones: { id: ZoneId; label: string; desc: string }[] = [
  { id: 'main_office', label: 'Main Office', desc: 'Project workstations' },
  { id: 'task_board', label: 'Task Board', desc: 'Central 3D Kanban wall' },
  { id: 'pm_office', label: 'PM Office', desc: 'Executive overview & scan roots' },
  { id: 'meeting_room', label: 'Meeting Room', desc: 'Multi-agent collaboration' },
  { id: 'lounge', label: 'Coffee Lounge', desc: 'Breakout & espresso bar' },
]

function onOpenNotifs() {
  showTeleportMenu.value = false
  showNotifMenu.value = !showNotifMenu.value
  if (showNotifMenu.value) {
    store.markAllNotificationsRead()
  }
}
</script>

<template>
  <header
    class="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-3 px-4 py-3"
  >
    <!-- Left Brand & Live Counters -->
    <div
      class="hud-glass pointer-events-auto flex items-center gap-3 rounded-2xl px-3.5 py-2"
      @pointerdown.stop
    >
      <div class="flex items-center gap-2">
        <div class="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-600 text-white shadow-sm">
          <Building2 class="h-4 w-4" />
        </div>
        <div class="leading-tight">
          <div class="text-xs font-bold tracking-tight text-slate-900">AI Dev Virtual Office</div>
          <div class="text-[10px] font-medium text-slate-500">3D Studio Workspace</div>
        </div>
      </div>

      <div class="h-6 w-px bg-slate-200/90" />

      <button
        type="button"
        class="flex items-center gap-1.5 rounded-xl bg-emerald-50/90 px-2.5 py-1 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100"
        title="View all agents"
        @click="store.openPanel('agentsList')"
      >
        <Users class="h-3.5 w-3.5" />
        <span>{{ store.onlineAgentCount }}/{{ store.agents.length }}</span>
        <span class="hidden text-[11px] font-medium text-emerald-600 sm:inline">Agents</span>
      </button>

      <button
        type="button"
        class="flex items-center gap-1.5 rounded-xl bg-sky-50/90 px-2.5 py-1 text-xs font-semibold text-sky-700 transition hover:bg-sky-100"
        title="Open Task Center"
        @click="store.openPanel('taskCenter')"
      >
        <ListChecks class="h-3.5 w-3.5" />
        <span>{{ store.activeTaskCount }}</span>
        <span class="hidden text-[11px] font-medium text-sky-600 sm:inline">Active Tasks</span>
      </button>

      <!-- WebSocket Live Indicator -->
      <div
        class="flex items-center gap-1.5 rounded-xl px-2 py-1 text-[11px] font-medium"
        :class="
          store.wsStatus === 'connected'
            ? 'bg-emerald-500/10 text-emerald-700'
            : store.wsStatus === 'connecting'
              ? 'bg-amber-500/10 text-amber-700'
              : 'bg-rose-500/10 text-rose-700'
        "
        :title="`WebSocket: ${store.wsStatus}`"
      >
        <Wifi v-if="store.wsStatus === 'connected'" class="h-3.5 w-3.5" />
        <WifiOff v-else class="h-3.5 w-3.5" />
        <span class="hidden md:inline capitalize">{{ store.wsStatus }}</span>
      </div>
    </div>

    <!-- Right Teleport, Notifications, Settings & Fullscreen -->
    <div
      class="hud-glass pointer-events-auto flex items-center gap-1.5 rounded-2xl px-2.5 py-1.5"
      @pointerdown.stop
    >
      <!-- Quick Teleport Dropdown -->
      <div class="relative">
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
          @click.stop="showTeleportMenu = !showTeleportMenu; showNotifMenu = false"
        >
          <MapPin class="h-3.5 w-3.5 text-sky-400" />
          <span>Teleport</span>
          <ChevronDown class="h-3.5 w-3.5 opacity-75" />
        </button>

        <div
          v-if="showTeleportMenu"
          class="hud-glass absolute right-0 mt-2 w-64 rounded-2xl p-2 shadow-xl"
          @pointerdown.stop
        >
          <div class="px-2 py-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
            Office Zones
          </div>
          <button
            v-for="z in zones"
            :key="z.id"
            type="button"
            class="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs transition hover:bg-sky-50"
            @click="emit('teleport-zone', z.id); showTeleportMenu = false"
          >
            <span class="font-semibold text-slate-800">{{ z.label }}</span>
            <span class="text-[10px] text-slate-400">{{ z.desc }}</span>
          </button>

          <template v-if="store.projects.length > 0">
            <div class="mt-2 border-t border-slate-200/80 px-2 pt-2 pb-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
              Project Pods ({{ store.projects.length }})
            </div>
            <div class="panel-scroll max-h-44 overflow-y-auto">
              <button
                v-for="p in store.projects"
                :key="p.id"
                type="button"
                class="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-xs transition hover:bg-sky-50"
                @click="emit('teleport-project', p.id); showTeleportMenu = false"
              >
                <span class="truncate font-medium text-slate-800">{{ p.name }}</span>
                <span class="ml-2 flex shrink-0 items-center gap-1">
                  <span
                    v-if="p.source === 'antigravity' || p.antigravityProjectId"
                    class="rounded bg-indigo-50 px-1 py-0.5 text-[9px] font-bold text-indigo-700"
                  >
                    AGY
                  </span>
                  <span class="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                    Pod #{{ p.workstationSlot + 1 }}
                  </span>
                </span>
              </button>
            </div>
          </template>
        </div>
      </div>

      <!-- Notifications Bell -->
      <div class="relative">
        <button
          type="button"
          class="relative flex h-8 w-8 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900"
          title="Notifications"
          @click.stop="onOpenNotifs"
        >
          <Bell class="h-4 w-4" />
          <span
            v-if="store.unreadNotificationsCount > 0"
            class="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white"
          >
            {{ store.unreadNotificationsCount }}
          </span>
        </button>

        <div
          v-if="showNotifMenu"
          class="hud-glass absolute right-0 mt-2 w-80 rounded-2xl p-3 shadow-xl"
          @pointerdown.stop
        >
          <div class="mb-2 flex items-center justify-between">
            <span class="text-xs font-bold text-slate-900">Office Notifications</span>
            <span class="text-[10px] text-slate-400">{{ store.notifications.length }} total</span>
          </div>
          <div v-if="store.notifications.length === 0" class="py-6 text-center text-xs text-slate-400">
            No notifications yet
          </div>
          <div v-else class="panel-scroll max-h-64 space-y-1.5 overflow-y-auto">
            <div
              v-for="n in store.notifications.slice(0, 15)"
              :key="n.id"
              class="rounded-xl border border-slate-200/70 bg-white/70 p-2 text-xs"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="font-semibold text-slate-800">{{ n.title }}</span>
                <span class="text-[10px] text-slate-400">{{ formatRelativeTime(n.timestamp, store.nowMs) }}</span>
              </div>
              <p class="mt-0.5 text-[11px] text-slate-600">{{ n.message }}</p>
            </div>
          </div>
        </div>
      </div>

      <!-- Mouse-Look (Pointer Lock) Toggle -->
      <button
        type="button"
        class="flex h-8 w-8 items-center justify-center rounded-xl transition"
        :class="
          props.pointerLocked
            ? 'bg-sky-600 text-white shadow-xs'
            : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
        "
        :title="props.pointerLocked ? 'Mouse Look Active (Press Esc to release)' : 'Toggle Mouse Look (M)'"
        @click="emit('toggle-pointer-lock')"
      >
        <Crosshair class="h-4 w-4" />
      </button>

      <!-- Sound SFX Toggle -->
      <button
        type="button"
        class="flex h-8 w-8 items-center justify-center rounded-xl transition"
        :class="
          sfxEnabled
            ? 'text-slate-700 hover:bg-slate-200/70 hover:text-slate-900'
            : 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-700'
        "
        :title="sfxEnabled ? 'Sound Effects: On (Click to mute)' : 'Sound Effects: Muted (Click to enable)'"
        @click="toggleSfx"
      >
        <Volume2 v-if="sfxEnabled" class="h-4 w-4" />
        <VolumeX v-else class="h-4 w-4" />
      </button>

      <!-- Controls Help -->
      <button
        type="button"
        class="flex h-8 w-8 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900"
        title="Controls Guide"
        @click="emit('show-controls')"
      >
        <HelpCircle class="h-4 w-4" />
      </button>

      <!-- Settings / Scan Roots -->
      <button
        type="button"
        class="flex h-8 w-8 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900"
        title="Settings & Scan Roots"
        @click="store.openPanel('settings')"
      >
        <Settings class="h-4 w-4" />
      </button>

      <!-- Fullscreen -->
      <button
        type="button"
        class="flex h-8 w-8 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900"
        :title="isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'"
        @click="toggleFullscreen"
      >
        <Minimize2 v-if="isFullscreen" class="h-4 w-4" />
        <Maximize2 v-else class="h-4 w-4" />
      </button>
    </div>
  </header>
</template>
