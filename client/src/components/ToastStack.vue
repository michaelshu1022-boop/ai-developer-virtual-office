<script setup lang="ts">
import { X, CheckCircle2, AlertTriangle, Info, XCircle, ArrowRight } from 'lucide-vue-next'
import { useOfficeStore, type ToastItem } from '@/stores/officeStore'

const store = useOfficeStore()

function onToastAction(toast: ToastItem) {
  if (toast.actionPanel) {
    store.openPanel(toast.actionPanel, toast.actionTargetId ? { targetId: toast.actionTargetId } : undefined)
  }
  store.dismissToast(toast.id)
}
</script>

<template>
  <div class="pointer-events-none fixed top-18 right-4 z-50 flex w-84 flex-col gap-2">
    <div
      v-for="toast in store.activeToasts"
      :key="toast.id"
      class="hud-glass pointer-events-auto flex items-start gap-2.5 rounded-2xl p-3 text-xs shadow-lg"
      @pointerdown.stop
    >
      <CheckCircle2 v-if="toast.severity === 'success'" class="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
      <AlertTriangle v-else-if="toast.severity === 'warning'" class="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      <XCircle v-else-if="toast.severity === 'error'" class="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
      <Info v-else class="mt-0.5 h-4 w-4 shrink-0 text-sky-600" />

      <div class="min-w-0 flex-1">
        <div class="font-semibold text-slate-900">{{ toast.title }}</div>
        <div class="mt-0.5 text-[11px] text-slate-600">{{ toast.message }}</div>
        <button
          v-if="toast.actionLabel && toast.actionPanel"
          type="button"
          class="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700 transition hover:bg-sky-100"
          @click="onToastAction(toast)"
        >
          <span>{{ toast.actionLabel }}</span>
          <ArrowRight class="h-3 w-3" />
        </button>
      </div>

      <button
        type="button"
        class="rounded-lg p-0.5 text-slate-400 transition hover:bg-slate-200/70 hover:text-slate-700"
        @click="store.dismissToast(toast.id)"
      >
        <X class="h-3.5 w-3.5" />
      </button>
    </div>
  </div>
</template>
