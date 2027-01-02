import { modeFromPolicy, type SchedulerFormDraft } from '@/stores/draftStore'
import type { Candidate, Gpu, Policy } from '@/types/api'

export function resolveEffectiveDraft(
  draft: SchedulerFormDraft,
  isPolicyCustomized: boolean,
  systemDefaultPolicy: Policy | null,
): SchedulerFormDraft {
  if (isPolicyCustomized || !systemDefaultPolicy) {
    return draft
  }
  return {
    ...draft,
    mode: modeFromPolicy(systemDefaultPolicy),
    policy: systemDefaultPolicy,
  }
}

export function buildSingleModePolicy(policy: Policy): Policy {
  return {
    ...policy,
    priority: [policy.priority[0] ?? { gpu: 'L4', min_vram_mib: 0 }],
  }
}

export function togglePriorityCandidate(
  priority: Candidate[],
  mode: 'single' | 'priority',
  gpu: Gpu,
): { next: Candidate[]; blockedLastRemoval: boolean } {
  const defaultMinVram = gpu === 'A100' ? 80000 : 0
  if (mode === 'single') {
    return { next: [{ gpu, min_vram_mib: defaultMinVram }], blockedLastRemoval: false }
  }
  const exists = priority.some((c) => c.gpu === gpu)
  if (exists) {
    if (priority.length === 1) {
      return { next: priority, blockedLastRemoval: true }
    }
    return { next: priority.filter((c) => c.gpu !== gpu), blockedLastRemoval: false }
  }
  return { next: [...priority, { gpu, min_vram_mib: defaultMinVram }], blockedLastRemoval: false }
}

export function movePriorityCandidate(
  priority: Candidate[],
  gpu: Gpu,
  dir: -1 | 1,
): Candidate[] | null {
  const idx = priority.findIndex((c) => c.gpu === gpu)
  if (idx === -1) return null
  const nextIdx = idx + dir
  if (nextIdx < 0 || nextIdx >= priority.length) return null
  const copy = [...priority]
  const [moved] = copy.splice(idx, 1)
  copy.splice(nextIdx, 0, moved)
  return copy
}

export function reorderPriorityCandidate(
  priority: Candidate[],
  fromGpu: Gpu,
  toGpu: Gpu,
): Candidate[] | null {
  if (fromGpu === toGpu) return null
  const copy = [...priority]
  const fromIdx = copy.findIndex((c) => c.gpu === fromGpu)
  const toIdx = copy.findIndex((c) => c.gpu === toGpu)
  if (fromIdx === -1 || toIdx === -1) return null
  const [moved] = copy.splice(fromIdx, 1)
  copy.splice(toIdx, 0, moved)
  return copy
}

export function updatePriorityCandidateMinVram(
  priority: Candidate[],
  gpu: Gpu,
  minVramMib: number,
): Candidate[] {
  return priority.map((c) => (c.gpu === gpu ? { ...c, min_vram_mib: minVramMib } : c))
}
