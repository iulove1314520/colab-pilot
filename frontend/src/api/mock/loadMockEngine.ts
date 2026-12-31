import type { mockEngine as mockEngineInstance } from './mockEngine'

type MockEngine = typeof mockEngineInstance

let mockEnginePromise: Promise<MockEngine> | null = null

/**
 * Lazily loads the mock engine module on demand so mockEngine/mockData stay
 * isolated in an async chunk and are never eagerly loaded in live mode.
 */
export function loadMockEngine(): Promise<MockEngine> {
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
