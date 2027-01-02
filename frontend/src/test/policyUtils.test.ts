import { describe, expect, it } from 'vitest'
import {
  createDefaultCandidate,
  getDefaultCandidateMinVram,
  moveCandidate,
  updateCandidateMinVram,
} from '@/components/scheduler/policyUtils'
import type { Candidate, Gpu } from '@/types/api'

describe('policyUtils', () => {
  describe('getDefaultCandidateMinVram & createDefaultCandidate', () => {
    it('returns 80000 MiB for A100 and 0 MiB for other GPUs', () => {
      expect(getDefaultCandidateMinVram('A100')).toBe(80000)
      const nonA100: Gpu[] = ['G4', 'H100', 'L4', 'T4']
      for (const gpu of nonA100) {
        expect(getDefaultCandidateMinVram(gpu)).toBe(0)
      }
    })

    it('creates default Candidate objects with the GPU default VRAM', () => {
      expect(createDefaultCandidate('A100')).toEqual({ gpu: 'A100', min_vram_mib: 80000 })
      expect(createDefaultCandidate('L4')).toEqual({ gpu: 'L4', min_vram_mib: 0 })
    })
  })

  describe('moveCandidate', () => {
    const base: Candidate[] = [
      { gpu: 'G4', min_vram_mib: 0 },
      { gpu: 'H100', min_vram_mib: 0 },
      { gpu: 'A100', min_vram_mib: 80000 },
    ]

    it('moves a candidate up or down without mutating the input array', () => {
      const originalSnapshot = base.map((c) => ({ ...c }))

      const movedUp = moveCandidate(base, 2, -1)
      expect(movedUp?.map((c) => c.gpu)).toEqual(['G4', 'A100', 'H100'])

      const movedDown = moveCandidate(base, 0, 1)
      expect(movedDown?.map((c) => c.gpu)).toEqual(['H100', 'G4', 'A100'])

      expect(base).toEqual(originalSnapshot)
    })

    it('returns null when target index or source index is out of bounds', () => {
      expect(moveCandidate(base, 0, -1)).toBeNull()
      expect(moveCandidate(base, 2, 1)).toBeNull()
      expect(moveCandidate(base, -1, 1)).toBeNull()
      expect(moveCandidate(base, 3, -1)).toBeNull()
      expect(moveCandidate([], 0, 1)).toBeNull()
    })
  })

  describe('updateCandidateMinVram', () => {
    it('updates min_vram_mib only for the matching GPU without mutating original objects', () => {
      const first: Candidate = { gpu: 'G4', min_vram_mib: 0 }
      const second: Candidate = { gpu: 'A100', min_vram_mib: 80000 }
      const priority = [first, second]

      const updated = updateCandidateMinVram(priority, 'G4', 24576)

      expect(updated).toEqual([
        { gpu: 'G4', min_vram_mib: 24576 },
        { gpu: 'A100', min_vram_mib: 80000 },
      ])
      expect(updated).not.toBe(priority)
      expect(first.min_vram_mib).toBe(0)
      expect(updated[1]).toBe(second)
    })

    it('leaves candidates unchanged when GPU is not present', () => {
      const priority: Candidate[] = [{ gpu: 'L4', min_vram_mib: 16384 }]
      const updated = updateCandidateMinVram(priority, 'T4', 8192)
      expect(updated).toEqual([{ gpu: 'L4', min_vram_mib: 16384 }])
    })
  })
})
