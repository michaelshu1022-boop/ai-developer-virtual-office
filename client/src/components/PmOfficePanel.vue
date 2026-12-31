<script setup lang="ts">
import { ref } from 'vue'
import {
  Briefcase,
  FolderSearch,
  Plus,
  Trash2,
  AlertTriangle,
  Pencil,
  Check,
  X,
  RefreshCw,
  FolderGit2,
  Cpu,
} from 'lucide-vue-next'
import DraggablePanel from './DraggablePanel.vue'
import { useOfficeStore } from '@/stores/officeStore'
import { CONNECTION_MODE_META, formatProgress } from '@/utils/format'

defineProps<{
  panelId: string
  zIndex: number
}>()

const store = useOfficeStore()

const newScanRoot = ref('')
const addingRoot = ref(false)

// Manual add project form
const showAddProject = ref(false)
const projName = ref('')
const projPath = ref('')
const projDesc = ref('')
const projTech = ref('')
const creatingProj = ref(false)

// Inline edit project
const editingProjectId = ref<string | null>(null)
const editName = ref('')
const editDesc = ref('')

async function onAddScanRoot() {
  if (!newScanRoot.value.trim()) return
  addingRoot.value = true
  try {
    await store.addScanRoot(newScanRoot.value.trim())
    newScanRoot.value = ''
  } catch (err) {
    store.pushLocalToast('error', 'Add Root Failed', err instanceof Error ? err.message : 'Error')
  } finally {
    addingRoot.value = false
  }
}

async function onRemoveScanRoot(path: string) {
  try {
    await store.removeScanRoot(path)
  } catch (err) {
    store.pushLocalToast('error', 'Remove Root Failed', err instanceof Error ? err.message : 'Error')
  }
}

async function onCreateProject() {
  if (!projName.value.trim() || !projPath.value.trim()) return
  creatingProj.value = true
  try {
    await store.createProject({
      name: projName.value.trim(),
      path: projPath.value.trim(),
      description: projDesc.value.trim(),
      techStack: projTech.value
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    })
    projName.value = ''
    projPath.value = ''
    projDesc.value = ''
    projTech.value = ''
    showAddProject.value = false
  } catch (err) {
    store.pushLocalToast('error', 'Create Project Failed', err instanceof Error ? err.message : 'Error')
  } finally {
    creatingProj.value = false
  }
}

function startEdit(p: { id: string; name: string; description: string }) {
  editingProjectId.value = p.id
  editName.value = p.name
  editDesc.value = p.description
}

async function saveEdit(id: string) {
  try {
    await store.updateProject(id, {
      name: editName.value.trim(),
      description: editDesc.value.trim(),
    })
    editingProjectId.value = null
  } catch (err) {
    store.pushLocalToast('error', 'Update Failed', err instanceof Error ? err.message : 'Error')
  }
}
</script>

<template>
  <DraggablePanel
    title="Project Manager Office"
    subtitle="Studio overview, local directory scanner & project administration"
    :width="660"
    :initial-x="140"
    :initial-y="74"
    :z-index="zIndex"
    @close="store.closePanel(panelId)"
    @focus="store.focusPanel(panelId)"
  >
    <template #icon>
      <Briefcase class="h-4 w-4 text-amber-600" />
    </template>

    <div class="space-y-4 text-xs">
      <!-- KPI Overview Row -->
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div class="rounded-xl border border-slate-200/80 bg-white/80 p-3">
          <div class="text-[10px] font-bold tracking-wider text-slate-400 uppercase">Projects</div>
          <div class="mt-1 text-xl font-bold text-slate-900">{{ store.overview.totalProjects }}</div>
        </div>
        <div class="rounded-xl border border-slate-200/80 bg-white/80 p-3">
          <div class="text-[10px] font-bold tracking-wider text-slate-400 uppercase">Agents Online</div>
          <div class="mt-1 text-xl font-bold text-emerald-700">
            {{ store.overview.onlineAgents }}/{{ store.overview.totalAgents }}
          </div>
        </div>
        <div class="rounded-xl border border-slate-200/80 bg-white/80 p-3">
          <div class="text-[10px] font-bold tracking-wider text-slate-400 uppercase">In Progress</div>
          <div class="mt-1 text-xl font-bold text-sky-700">
            {{ store.overview.tasksByStatus.in_progress ?? 0 }}
          </div>
        </div>
        <div class="rounded-xl border border-slate-200/80 bg-white/80 p-3">
          <div class="text-[10px] font-bold tracking-wider text-slate-400 uppercase">Alerts / Errors</div>
          <div class="mt-1 text-xl font-bold text-rose-600">
            {{ store.overview.alerts.length + store.overview.errorAgents }}
          </div>
        </div>
      </div>

      <!-- Alerts Banner -->
      <div
        v-if="store.overview.alerts.length > 0"
        class="space-y-1.5 rounded-xl border border-rose-200 bg-rose-50/90 p-3"
      >
        <div class="flex items-center gap-1.5 font-bold text-rose-800">
          <AlertTriangle class="h-3.5 w-3.5" />
          <span>Active Studio Alerts</span>
        </div>
        <div
          v-for="al in store.overview.alerts"
          :key="al.id"
          class="rounded-lg bg-white/80 px-2.5 py-1.5 text-[11px] text-rose-700"
        >
          <strong>{{ al.title }}:</strong> {{ al.message }}
        </div>
      </div>

      <!-- Scan Roots Manager -->
      <div class="rounded-xl border border-slate-200/80 bg-white/80 p-3 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <div>
            <div class="font-semibold text-slate-900">Project Scanner (Local Mac + Antigravity)</div>
            <div class="text-[11px] text-slate-500">Syncs live Antigravity projects & sessions alongside local Git/Node/Python/Swift/Rust repos</div>
          </div>
          <button
            type="button"
            class="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-60"
            :disabled="store.scanning"
            @click="store.scanProjects()"
          >
            <RefreshCw class="h-3.5 w-3.5" :class="store.scanning ? 'animate-spin' : ''" />
            <span>{{ store.scanning ? 'Scanning…' : 'Scan All' }}</span>
          </button>
        </div>

        <form class="flex gap-2" @submit.prevent="onAddScanRoot">
          <input
            v-model="newScanRoot"
            type="text"
            placeholder="/Users/yourname/Desktop or /Users/yourname/Projects"
            class="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-[11px] outline-none focus:border-sky-400"
          />
          <button
            type="submit"
            class="inline-flex items-center gap-1 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            :disabled="addingRoot || !newScanRoot.trim()"
          >
            <Plus class="h-3.5 w-3.5" />
            <span>Add Root</span>
          </button>
        </form>

        <div v-if="store.settings.scanRoots.length === 0" class="text-[11px] text-slate-500">
          No scan roots configured yet. Add a local folder path above and click Rescan All.
        </div>

        <div v-else class="space-y-1">
          <div
            v-for="root in store.settings.scanRoots"
            :key="root"
            class="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-700"
          >
            <span class="truncate">{{ root }}</span>
            <button
              type="button"
              class="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              title="Remove scan root"
              @click="onRemoveScanRoot(root)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      <!-- Projects Directory & Manual Add/Edit/Delete -->
      <div class="rounded-xl border border-slate-200/80 bg-white/80 p-3 space-y-2.5">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-1.5 font-semibold text-slate-900">
            <FolderGit2 class="h-4 w-4 text-sky-600" />
            <span>Registered Projects ({{ store.projects.length }})</span>
          </div>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-100"
            @click="showAddProject = !showAddProject"
          >
            <Plus class="h-3.5 w-3.5" />
            <span>Add Manual Project</span>
          </button>
        </div>

        <form
          v-if="showAddProject"
          class="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3"
          @submit.prevent="onCreateProject"
        >
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              v-model="projName"
              type="text"
              required
              placeholder="Project Name"
              class="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              v-model="projPath"
              type="text"
              required
              placeholder="/absolute/path/to/repo"
              class="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px]"
            />
          </div>
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              v-model="projDesc"
              type="text"
              placeholder="Short description"
              class="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              v-model="projTech"
              type="text"
              placeholder="Tech stack (comma-separated, e.g. Vue, Node)"
              class="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div class="flex justify-end gap-1.5">
            <button
              type="button"
              class="rounded-lg px-2.5 py-1 text-[11px] text-slate-600 hover:bg-slate-200/70"
              @click="showAddProject = false"
            >
              Cancel
            </button>
            <button
              type="submit"
              class="rounded-lg bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
              :disabled="creatingProj"
            >
              Create Workstation
            </button>
          </div>
        </form>

        <div v-if="store.projects.length === 0" class="py-5 text-center text-slate-500">
          <FolderSearch class="mx-auto mb-1.5 h-6 w-6 text-slate-300" />
          No projects registered yet.
        </div>

        <div v-else class="space-y-1.5">
          <div
            v-for="p in store.projects"
            :key="p.id"
            class="rounded-xl border border-slate-200/70 bg-slate-50/70 p-2.5"
          >
            <div v-if="editingProjectId === p.id" class="space-y-2">
              <input v-model="editName" type="text" class="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs" />
              <input v-model="editDesc" type="text" class="w-full rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs" />
              <div class="flex justify-end gap-1">
                <button type="button" class="rounded bg-slate-200 px-2 py-1 text-[11px]" @click="editingProjectId = null">
                  <X class="h-3 w-3" />
                </button>
                <button type="button" class="rounded bg-emerald-600 px-2 py-1 text-[11px] text-white" @click="saveEdit(p.id)">
                  <Check class="h-3 w-3" />
                </button>
              </div>
            </div>

            <div v-else class="flex items-center justify-between gap-2">
              <div
                class="min-w-0 flex-1 cursor-pointer"
                @click="store.openPanel('project', { targetId: p.id })"
              >
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="truncate font-semibold text-slate-900 hover:text-sky-700">{{ p.name }}</span>
                  <span
                    v-if="p.source === 'antigravity' || p.antigravityProjectId"
                    class="rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[9px] font-bold text-indigo-700"
                  >
                    Antigravity
                  </span>
                  <span class="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-mono text-slate-600">
                    {{ formatProgress(p.progressPercent, p.progressStatus) }}
                  </span>
                </div>
                <div class="truncate font-mono text-[10px] text-slate-500">{{ p.path }}</div>
              </div>

              <div class="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  class="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
                  title="Edit project"
                  @click="startEdit(p)"
                >
                  <Pencil class="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  class="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  title="Delete project"
                  @click="store.deleteProject(p.id)"
                >
                  <Trash2 class="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Honest Runtime Adapter Health -->
      <div v-if="store.overview.adapters.length > 0" class="rounded-xl border border-slate-200/80 bg-white/80 p-3 space-y-2">
        <div class="flex items-center gap-1.5 font-semibold text-slate-900">
          <Cpu class="h-4 w-4 text-sky-600" />
          <span>Agent Runtime Adapters (Honest Detection)</span>
        </div>
        <div class="space-y-1.5">
          <div
            v-for="ad in store.overview.adapters"
            :key="ad.adapterType"
            class="flex items-start justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-2"
          >
            <div>
              <div class="flex items-center gap-1.5">
                <span class="font-mono font-bold uppercase text-slate-800">{{ ad.adapterType }}</span>
                <span
                  class="rounded px-1.5 py-0.5 text-[9px] font-bold"
                  :class="CONNECTION_MODE_META[ad.connectionMode].badgeClass"
                >
                  {{ CONNECTION_MODE_META[ad.connectionMode].label }}
                </span>
              </div>
              <div class="mt-0.5 text-[11px] text-slate-600">{{ ad.detail }}</div>
            </div>
            <span
              class="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold"
              :class="ad.available ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-200 text-slate-600'"
            >
              {{ ad.available ? 'Available' : 'Unavailable' }}
            </span>
          </div>
        </div>
      </div>
    </div>
  </DraggablePanel>
</template>
