<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, computed } from 'vue'
import { X, GripHorizontal } from 'lucide-vue-next'
import { useI18n } from '@/i18n'

const { t } = useI18n()

const props = withDefaults(
  defineProps<{
    title: string
    subtitle?: string
    width?: number
    maxHeight?: string
    initialX?: number
    initialY?: number
    zIndex?: number
  }>(),
  {
    subtitle: '',
    width: 520,
    maxHeight: '78vh',
    zIndex: 40,
  }
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'focus'): void
}>()

const posX = ref(props.initialX ?? Math.max(24, Math.round((window.innerWidth - props.width) / 2)))
const posY = ref(props.initialY ?? 76)
const dragging = ref(false)
let dragOffsetX = 0
let dragOffsetY = 0

function clampPosition() {
  const maxX = Math.max(16, window.innerWidth - Math.min(props.width, window.innerWidth - 32) - 16)
  const maxY = Math.max(64, window.innerHeight - 120)
  posX.value = Math.min(Math.max(16, posX.value), maxX)
  posY.value = Math.min(Math.max(60, posY.value), maxY)
}

function onPointerDownHeader(e: PointerEvent) {
  if ((e.target as HTMLElement).closest('button')) return
  emit('focus')
  dragging.value = true
  dragOffsetX = e.clientX - posX.value
  dragOffsetY = e.clientY - posY.value
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onPointerUp)
}

function onPointerMove(e: PointerEvent) {
  if (!dragging.value) return
  posX.value = e.clientX - dragOffsetX
  posY.value = e.clientY - dragOffsetY
  clampPosition()
}

function onPointerUp() {
  dragging.value = false
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
}

function onResize() {
  clampPosition()
}

onMounted(() => {
  clampPosition()
  window.addEventListener('resize', onResize)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
})

const panelStyle = computed(() => ({
  left: `${posX.value}px`,
  top: `${posY.value}px`,
  width: `min(${props.width}px, calc(100vw - 32px))`,
  maxHeight: props.maxHeight,
  zIndex: props.zIndex,
}))
</script>

<template>
  <section
    class="hud-glass fixed flex flex-col overflow-hidden rounded-2xl text-slate-800 transition-shadow"
    :class="dragging ? 'shadow-2xl ring-2 ring-sky-400/50' : ''"
    :style="panelStyle"
    @mousedown="emit('focus')"
    @pointerdown.stop
    @wheel.stop
  >
    <header
      class="flex cursor-grab items-center justify-between gap-3 border-b border-slate-200/80 bg-white/75 px-4 py-3 select-none active:cursor-grabbing"
      @pointerdown="onPointerDownHeader"
    >
      <div class="flex min-w-0 items-center gap-2.5">
        <GripHorizontal class="h-4 w-4 shrink-0 text-slate-400" />
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <slot name="icon" />
            <h2 class="truncate text-sm font-semibold tracking-tight text-slate-900">{{ title }}</h2>
          </div>
          <p v-if="subtitle" class="truncate text-xs text-slate-500">{{ subtitle }}</p>
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-1.5">
        <slot name="header-actions" />
        <button
          type="button"
          class="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900"
          :title="`${t('close')} (Esc)`"
          @click="emit('close')"
        >
          <X class="h-4 w-4" />
        </button>
      </div>
    </header>

    <div class="panel-scroll flex-1 overflow-y-auto p-4">
      <slot />
    </div>

    <footer
      v-if="$slots.footer"
      class="border-t border-slate-200/80 bg-white/70 px-4 py-2.5"
    >
      <slot name="footer" />
    </footer>
  </section>
</template>
