<script setup lang="ts">
import { ref, watch } from 'vue'
import { Settings, Plus, Trash2, Save, FolderSearch, Leaf, Gauge } from 'lucide-vue-next'
import DraggablePanel from './DraggablePanel.vue'
import { useOfficeStore } from '@/stores/officeStore'
import { useI18n } from '@/i18n'

defineProps<{
  panelId: string
  zIndex: number
}>()

const store = useOfficeStore()
const { t } = useI18n()

const newRoot = ref('')
const timeoutSec = ref(store.settings.defaultTaskTimeoutSeconds)
const autoScan = ref(store.settings.autoScanOnStartup)
const apiUrl = ref(store.settings.antigravityApiUrl ?? '')
const saving = ref(false)

watch(
  () => store.settings,
  (s) => {
    timeoutSec.value = s.defaultTaskTimeoutSeconds
    autoScan.value = s.autoScanOnStartup
    apiUrl.value = s.antigravityApiUrl ?? ''
  },
  { deep: true }
)

async function onAddRoot() {
  if (!newRoot.value.trim()) return
  await store.addScanRoot(newRoot.value.trim())
  newRoot.value = ''
}

async function onSaveSettings() {
  saving.value = true
  try {
    await store.updateSettings({
      defaultTaskTimeoutSeconds: Number(timeoutSec.value) || 180,
      autoScanOnStartup: autoScan.value,
      antigravityApiUrl: apiUrl.value.trim() || null,
    })
  } catch (err) {
    store.pushLocalToast('error', t('save'), err instanceof Error ? err.message : 'Error')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <DraggablePanel
    :title="t('settingsTitle')"
    :width="500"
    :initial-x="240"
    :initial-y="86"
    :z-index="zIndex"
    @close="store.closePanel(panelId)"
    @focus="store.focusPanel(panelId)"
  >
    <template #icon>
      <Settings class="h-4 w-4 text-slate-700" />
    </template>

    <div class="space-y-4 text-xs">
      <!-- 3D Render & Power Mode Selector -->
      <div class="space-y-2 rounded-xl border border-slate-200/80 bg-white/80 p-3">
        <div class="font-semibold text-slate-900">{{ t('perfModeTitle') }}</div>
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            class="flex flex-col items-start rounded-xl border p-2.5 text-left transition"
            :class="
              store.perfMode === 'balanced'
                ? 'border-sky-400 bg-sky-50/70 ring-1 ring-sky-200'
                : 'border-slate-200 bg-white hover:bg-slate-50'
            "
            @click="store.setPerfMode('balanced')"
          >
            <div class="flex items-center gap-1.5 font-semibold text-slate-900">
              <Gauge class="h-3.5 w-3.5 text-sky-600" />
              <span>{{ t('perfBalancedLabel') }}</span>
            </div>
            <p class="mt-1 text-[10px] leading-snug text-slate-500">{{ t('perfBalancedDesc') }}</p>
          </button>

          <button
            type="button"
            class="flex flex-col items-start rounded-xl border p-2.5 text-left transition"
            :class="
              store.perfMode === 'eco'
                ? 'border-emerald-400 bg-emerald-50/70 ring-1 ring-emerald-200'
                : 'border-slate-200 bg-white hover:bg-slate-50'
            "
            @click="store.setPerfMode('eco')"
          >
            <div class="flex items-center gap-1.5 font-semibold text-slate-900">
              <Leaf class="h-3.5 w-3.5 text-emerald-600" />
              <span>{{ t('perfEcoLabel') }}</span>
            </div>
            <p class="mt-1 text-[10px] leading-snug text-slate-500">{{ t('perfEcoDesc') }}</p>
          </button>
        </div>
      </div>

      <!-- Scan Roots -->
      <div class="space-y-2 rounded-xl border border-slate-200/80 bg-white/80 p-3">
        <div class="font-semibold text-slate-900">{{ t('scanDirsLabel') }}</div>
        <form class="flex gap-2" @submit.prevent="onAddRoot">
          <input
            v-model="newRoot"
            type="text"
            :placeholder="t('scanRootPlaceholder')"
            class="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px]"
          />
          <button
            type="submit"
            class="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
          >
            <Plus class="h-3.5 w-3.5" />
            <span>{{ t('add') }}</span>
          </button>
        </form>

        <div class="space-y-1">
          <div
            v-for="r in store.settings.scanRoots"
            :key="r"
            class="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-[11px]"
          >
            <span class="truncate">{{ r }}</span>
            <button
              type="button"
              class="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              @click="store.removeScanRoot(r)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
          @click="store.scanProjects()"
        >
          <FolderSearch class="h-3.5 w-3.5" />
          <span>{{ t('btnScanNow') }}</span>
        </button>
      </div>

      <!-- Execution Defaults -->
      <form class="space-y-3 rounded-xl border border-slate-200/80 bg-white/80 p-3" @submit.prevent="onSaveSettings">
        <div>
          <label class="mb-1 block font-semibold text-slate-700">{{ t('defaultTimeoutLabel') }}</label>
          <input
            v-model.number="timeoutSec"
            type="number"
            min="10"
            max="3600"
            class="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
          />
        </div>

        <div>
          <label class="mb-1 block font-semibold text-slate-700">{{ t('agyApiUrlLabel') }}</label>
          <input
            v-model="apiUrl"
            type="text"
            :placeholder="t('agyApiUrlPlaceholder')"
            class="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px]"
          />
        </div>

        <label class="flex cursor-pointer items-center gap-2 font-medium text-slate-700">
          <input v-model="autoScan" type="checkbox" class="rounded border-slate-300 text-sky-600" />
          <span>{{ t('autoScanStartup') }}</span>
        </label>

        <div class="flex justify-end">
          <button
            type="submit"
            class="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            :disabled="saving"
          >
            <Save class="h-3.5 w-3.5" />
            <span>{{ t('btnSaveSettings') }}</span>
          </button>
        </div>
      </form>
    </div>
  </DraggablePanel>
</template>
