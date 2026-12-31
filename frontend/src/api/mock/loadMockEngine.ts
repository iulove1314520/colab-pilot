import type { mockEngine as MockEngineInstance } from './mockEngine'

let mockEnginePromise: Promise<typeof MockEngineInstance> | null = null

export function loadMockEngine(): Promise<typeof MockEngineInstance> {
  if (!mockEnginePromise) {
    mockEnginePromise = import('./mockEngine')
      .then((mod) => mod.mockEngine)
      .catch((err) => {
        mockEnginePromise = null
        throw err
      })
  }
  return mockEnginePromise
}
