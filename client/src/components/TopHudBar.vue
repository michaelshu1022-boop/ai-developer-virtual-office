<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import {
  Building2,
  Users,
  Activity,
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
  Leaf,
} from 'lucide-vue-next'
import { useOfficeStore } from '@/stores/officeStore'
import type { ZoneId } from '@/engine/types'
import { soundEngine } from '@/engine/soundEngine'
import { formatRelativeTime } from '@/utils/format'
import { useI18n } from '@/i18n'

const store = useOfficeStore()
const { locale, t, toggleLocale } = useI18n()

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

const wsStatusLabel = computed(() => {
  if (store.wsStatus === 'connected') return t('wsConnected')
  if (store.wsStatus === 'connecting') return t('wsConnecting')
  return t('wsDisconnected')
})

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

const zones = computed<{ id: ZoneId; label: string }[]>(() => [
  { id: 'main_office', label: t('zoneMainOffice') },
  { id: 'task_board', label: t('zoneTaskBoard') },
  { id: 'pm_office', label: t('zonePmOffice') },
  { id: 'meeting_room', label: t('zoneMeetingRoom') },
  { id: 'lounge', label: t('zoneLounge') },
])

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
    class="pointer-events-none fixed inset-x-0 top-0 z-30 flex items-center justify-between gap-3 px-4 py-2.5"
  >
    <!-- Left Visual-First Brand & Compact Metric Chips -->
    <div
      class="hud-glass pointer-events-auto flex items-center gap-2 rounded-2xl px-2.5 py-1.5"
      @pointerdown.stop
    >
      <div class="flex items-center gap-2 pr-1">
        <div class="flex h-7 w-7 items-center justify-center rounded-xl bg-sky-600 text-white shadow-xs">
          <Building2 class="h-3.5 w-3.5" />
        </div>
        <span class="text-xs font-bold tracking-tight text-slate-900">{{ t('appTitle') }}</span>
      </div>

      <!-- Glowing WebSocket Status Dot -->
      <span
        class="h-2.5 w-2.5 rounded-full ring-2 ring-white"
        :class="
          store.wsStatus === 'connected'
            ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]'
            : store.wsStatus === 'connecting'
              ? 'animate-pulse bg-amber-400'
              : 'bg-rose-500'
        "
        :title="`WebSocket: ${wsStatusLabel}`"
      />

      <div class="h-4 w-px bg-slate-200/90" />

      <button
        type="button"
        class="flex items-center gap-1 rounded-xl bg-emerald-50/90 px-2 py-1 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100"
        :title="`${t('agentsUnit')}: ${store.onlineAgentCount}/${store.agents.length}`"
        @click="store.openPanel('agentsList')"
      >
        <Users class="h-3.5 w-3.5" />
        <span>{{ store.onlineAgentCount }}</span>
      </button>

      <button
        type="button"
        class="flex items-center gap-1 rounded-xl bg-sky-50/90 px-2 py-1 text-xs font-bold text-sky-700 transition hover:bg-sky-100"
        :title="`${t('activeTasksUnit')}: ${store.activeTaskCount}`"
        @click="store.openPanel('taskCenter')"
      >
        <Activity class="h-3.5 w-3.5" />
        <span>{{ store.activeTaskCount }}</span>
      </button>
    </div>

    <!-- Right Teleport, Language & Icon Controls -->
    <div
      class="hud-glass pointer-events-auto flex items-center gap-1 rounded-2xl px-2 py-1.5"
      @pointerdown.stop
    >
      <!-- Quick Teleport Dropdown -->
      <div class="relative">
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-xl bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
          @click.stop="showTeleportMenu = !showTeleportMenu; showNotifMenu = false"
        >
          <MapPin class="h-3.5 w-3.5 text-sky-400" />
          <span>{{ t('teleport') }}</span>
          <ChevronDown class="h-3 w-3 opacity-75" />
        </button>

        <div
          v-if="showTeleportMenu"
          class="hud-glass absolute right-0 mt-2 w-60 rounded-2xl p-2 shadow-xl"
          @pointerdown.stop
        >
          <div class="px-2 py-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
            {{ t('officeZones') }}
          </div>
          <button
            v-for="z in zones"
            :key="z.id"
            type="button"
            class="flex w-full items-center rounded-xl px-2.5 py-1.5 text-left text-xs font-semibold text-slate-800 transition hover:bg-sky-50"
            @click="emit('teleport-zone', z.id); showTeleportMenu = false"
          >
            {{ z.label }}
          </button>

          <template v-if="store.projects.length > 0">
            <div class="mt-2 border-t border-slate-200/80 px-2 pt-2 pb-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase">
              {{ t('projectPods', { count: store.projects.length }) }}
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
                <span
                  v-if="p.source === 'antigravity' || p.antigravityProjectId"
                  class="ml-2 shrink-0 rounded bg-indigo-50 px-1 py-0.5 text-[9px] font-bold text-indigo-700"
                >
                  AGY
                </span>
              </button>
            </div>
          </template>
        </div>
      </div>

      <!-- 中 / EN Switcher -->
      <button
        type="button"
        class="flex h-7 items-center rounded-xl border border-slate-200/80 bg-white/80 px-2 text-[11px] font-bold text-slate-700 transition hover:bg-sky-50 hover:text-sky-700"
        title="切换语言 / Switch Language"
        data-testid="locale-toggle"
        @click="toggleLocale"
      >
        <span :class="locale === 'zh' ? 'text-sky-700' : 'text-slate-400'">中</span>
        <span class="mx-0.5 text-slate-300">/</span>
        <span :class="locale === 'en' ? 'text-sky-700' : 'text-slate-400'">EN</span>
      </button>

      <!-- Notifications Bell -->
      <div class="relative">
        <button
          type="button"
          class="relative flex h-7 w-7 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900"
          :title="t('notifications')"
          @click.stop="onOpenNotifs"
        >
          <Bell class="h-3.5 w-3.5" />
          <span
            v-if="store.unreadNotificationsCount > 0"
            class="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white"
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
            <span class="text-xs font-bold text-slate-900">{{ t('officeNotifications') }}</span>
            <span class="text-[10px] text-slate-400">{{ store.notifications.length }}</span>
          </div>
          <div v-if="store.notifications.length === 0" class="py-6 text-center text-xs text-slate-400">
            {{ t('noNotifications') }}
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

      <!-- Mouse-Look Toggle -->
      <button
        type="button"
        class="flex h-7 w-7 items-center justify-center rounded-xl transition"
        :class="
          props.pointerLocked
            ? 'bg-sky-600 text-white shadow-xs'
            : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
        "
        :title="props.pointerLocked ? t('mouseLookActive') : t('toggleMouseLook')"
        @click="emit('toggle-pointer-lock')"
      >
        <Crosshair class="h-3.5 w-3.5" />
      </button>

      <!-- Eco / Balanced Toggle -->
      <button
        type="button"
        class="flex h-7 w-7 items-center justify-center rounded-xl transition"
        :class="
          store.perfMode === 'eco'
            ? 'bg-emerald-600 text-white shadow-xs'
            : 'text-slate-600 hover:bg-slate-200/70 hover:text-slate-900'
        "
        :title="store.perfMode === 'eco' ? t('perfToggleEcoTip') : t('perfToggleBalancedTip')"
        data-testid="perf-mode-toggle"
        @click="store.togglePerfMode()"
      >
        <Leaf class="h-3.5 w-3.5" />
      </button>

      <!-- Sound Toggle -->
      <button
        type="button"
        class="flex h-7 w-7 items-center justify-center rounded-xl transition"
        :class="
          sfxEnabled
            ? 'text-slate-700 hover:bg-slate-200/70 hover:text-slate-900'
            : 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-700'
        "
        :title="sfxEnabled ? t('sfxOn') : t('sfxOff')"
        @click="toggleSfx"
      >
        <Volume2 v-if="sfxEnabled" class="h-3.5 w-3.5" />
        <VolumeX v-else class="h-3.5 w-3.5" />
      </button>

      <!-- Controls Help -->
      <button
        type="button"
        class="flex h-7 w-7 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900"
        :title="t('controlsGuide')"
        @click="emit('show-controls')"
      >
        <HelpCircle class="h-3.5 w-3.5" />
      </button>

      <!-- Settings -->
      <button
        type="button"
        class="flex h-7 w-7 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900"
        :title="t('settingsScanRoots')"
        @click="store.openPanel('settings')"
      >
        <Settings class="h-3.5 w-3.5" />
      </button>

      <!-- Fullscreen -->
      <button
        type="button"
        class="flex h-7 w-7 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-200/70 hover:text-slate-900"
        :title="isFullscreen ? t('exitFullscreen') : t('fullscreen')"
        @click="toggleFullscreen"
      >
        <Minimize2 v-if="isFullscreen" class="h-3.5 w-3.5" />
        <Maximize2 v-else class="h-3.5 w-3.5" />
      </button>
    </div>
  </header>
</template>
