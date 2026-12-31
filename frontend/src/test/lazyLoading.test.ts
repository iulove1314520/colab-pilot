import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it, vi } from 'vitest'
import { loadMockEngine } from '@/api/mock/loadMockEngine'
import { realtimeClient } from '@/api/wsClient'

describe('Dynamic mockEngine loading', () => {
  it('caches and returns the same mockEngine singleton across calls', async () => {
    const [first, second] = await Promise.all([loadMockEngine(), loadMockEngine()])
    expect(first).toBe(second)
    expect(typeof first.getDashboard).toBe('function')
    expect(typeof first.subscribeWs).toBe('function')
  })

  it('does not leak mock WebSocket subscriptions across rapid connect/disconnect cycles', async () => {
    const engine = await loadMockEngine()
    const unsubSpy = vi.fn()
    const subscribeSpy = vi.spyOn(engine, 'subscribeWs').mockReturnValue(unsubSpy)
    const qc = new QueryClient()

    realtimeClient.disconnect()
    realtimeClient.connect(qc)
    realtimeClient.disconnect()
    realtimeClient.connect(qc)

    // Flush microtasks for loadMockEngine().then(...)
    await Promise.resolve()
    await Promise.resolve()

    expect(subscribeSpy).toHaveBeenCalledTimes(1)

    realtimeClient.disconnect()
    expect(unsubSpy).toHaveBeenCalledTimes(1)

    subscribeSpy.mockRestore()
  })
})
