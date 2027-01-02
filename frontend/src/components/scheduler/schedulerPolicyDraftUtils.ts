import { createDefaultCandidate, moveCandidate } from '@/lib/policyUtils'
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
    priority: [policy.priority[0] ?? createDefaultCandidate('L4')],
  }
}

export function togglePriorityCandidate(
  priority: Candidate[],
  mode: 'single' | 'priority',
  gpu: Gpu,
): { next: Candidate[]; blockedLastRemoval: boolean } {
  if (mode === 'single') {
    return { next: [createDefaultCandidate(gpu)], blockedLastRemoval: false }
  }
  const exists = priority.some((c) => c.gpu === gpu)
  if (exists) {
    if (priority.length === 1) {
      return { next: priority, blockedLastRemoval: true }
    }
    return { next: priority.filter((c) => c.gpu !== gpu), blockedLastRemoval: false }
  }
  return { next: [...priority, createDefaultCandidate(gpu)], blockedLastRemoval: false }
}

export function movePriorityCandidate(
  priority: Candidate[],
  gpu: Gpu,
  dir: -1 | 1,
): Candidate[] | null {
  const idx = priority.findIndex((c) => c.gpu === gpu)
  if (idx === -1) return null
  return moveCandidate(priority, idx, dir)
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
