import type { Candidate, Gpu } from '@/types/api'

export function getDefaultCandidateMinVram(gpu: Gpu): number {
  return gpu === 'A100' ? 80000 : 0
}

export function createDefaultCandidate(gpu: Gpu): Candidate {
  return {
    gpu,
    min_vram_mib: getDefaultCandidateMinVram(gpu),
  }
}

export function moveCandidate(
  priority: Candidate[],
  index: number,
  direction: -1 | 1,
): Candidate[] | null {
  if (index < 0 || index >= priority.length) return null
  const target = index + direction
  if (target < 0 || target >= priority.length) return null
  const next = [...priority]
  const [moved] = next.splice(index, 1)
  next.splice(target, 0, moved)
  return next
}

export function updateCandidateMinVram(
  priority: Candidate[],
  gpu: Gpu,
  minVramMib: number,
): Candidate[] {
  return priority.map((c) => (c.gpu === gpu ? { ...c, min_vram_mib: minVramMib } : c))
}
