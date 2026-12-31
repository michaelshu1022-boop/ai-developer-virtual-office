<script setup lang="ts">
import { Compass, MousePointerClick, Keyboard, X } from 'lucide-vue-next'
import { useI18n } from '@/i18n'

const { t } = useI18n()

defineEmits<{
  (e: 'dismiss'): void
}>()
</script>

<template>
  <div
    class="hud-glass pointer-events-auto fixed right-5 bottom-16 z-30 w-80 rounded-2xl p-4 text-slate-800"
    @pointerdown.stop
  >
    <div class="mb-2.5 flex items-center justify-between">
      <div class="flex items-center gap-2">
        <div class="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/15 text-sky-600">
          <Compass class="h-4 w-4" />
        </div>
        <div>
          <h3 class="text-xs font-bold tracking-wide text-slate-900 uppercase">{{ t('controlsTitle') }}</h3>
          <p class="text-[11px] text-slate-500">{{ t('controlsSubtitle') }}</p>
        </div>
      </div>
      <button
        type="button"
        class="rounded-lg p-1 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700"
        :title="t('close')"
        @click="$emit('dismiss')"
      >
        <X class="h-4 w-4" />
      </button>
    </div>

    <div class="space-y-2 text-xs">
      <div class="flex items-start gap-2 rounded-xl bg-white/60 px-2.5 py-2">
        <Keyboard class="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-600" />
        <div class="space-y-0.5">
          <div><kbd class="rounded bg-slate-200/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold">W A S D</kbd> {{ t('controlsWalk') }}</div>
          <div><kbd class="rounded bg-slate-200/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold">Shift</kbd> {{ t('controlsSprint') }} · <kbd class="rounded bg-slate-200/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold">Space</kbd> {{ t('controlsJump') }}</div>
          <div><kbd class="rounded bg-slate-200/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold">E</kbd> {{ t('controlsInteract') }} · <kbd class="rounded bg-slate-200/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold">M</kbd> {{ t('controlsMouseLook') }} (<kbd class="rounded bg-slate-200/90 px-1 py-0.5 font-mono text-[10px]">Esc</kbd> {{ t('controlsEscRelease') }})</div>
        </div>
      </div>

      <div class="flex items-start gap-2 rounded-xl bg-white/60 px-2.5 py-2">
        <MousePointerClick class="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
        <div class="space-y-0.5">
          <div>{{ t('controlsDragOrbit') }}</div>
          <div>{{ t('controlsClickInspect') }}</div>
          <div>{{ t('controlsDoubleClickMove') }}</div>
        </div>
      </div>
    </div>

    <button
      type="button"
      class="mt-3 w-full rounded-xl bg-slate-900 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-800"
      @click="$emit('dismiss')"
    >
      {{ t('controlsGotIt') }}
    </button>
  </div>
</template>
