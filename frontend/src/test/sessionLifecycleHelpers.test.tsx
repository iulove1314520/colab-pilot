import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api/client'
import { api } from '@/api/endpoints'
import { StopSessionConfirmDialog } from '@/components/sessions/StopSessionConfirmDialog'
import {
  canMutateSession,
  getSessionDeadlineCountdown,
  useSessionLifecycleActions,
} from '@/components/sessions/useSessionLifecycleActions'
import type { Session } from '@/types/api'
import { installApiFetchMock, type ApiFetchMockHandle } from './fixtures/apiFetchMock'

function makeSession(overrides: Partial<Session> = {}): Session {
  const now = Date.now()
  const isoNow = new Date(now).toISOString()
  return {
    id: 'sess_pilot_01',
    account_id: 'acc_primary',
    task_id: 'task_01',
    ownership: 'pilot',
    status: 'active',
    gpu: 'L4',
    region: 'us-central1',
    watchdog: 'armed',
    access: 'private_tunnel',
    started_at: new Date(now - 600_000).toISOString(),
    ended_at: null,
    claim_by: null,
    stop_at: new Date(now + 45 * 60_000).toISOString(),
    uptime_seconds: 600,
    rate: {
      source: 'measured',
      cu_per_hour: 1.96,
      observed_at: isoNow,
    },
    estimated_cu: 0.33,
    metrics: {
      source: 'mock',
      sampled_at: isoNow,
      gpu_name: 'NVIDIA L4',
      gpu_percent: 50,
      vram_used_mib: 8192,
      vram_total_mib: 23040,
      cpu_percent: 20,
      memory_percent: 30,
      disk_percent: 15,
    },
    ...overrides,
  }
}

function LifecycleHarness({ session }: { session: Session }) {
  const { claimMutation, extendMutation, stopMutation, stopTarget, setStopTarget } =
    useSessionLifecycleActions()

  return (
    <div>
      <button type="button" onClick={() => claimMutation.mutate(session.id)}>
        claim
      </button>
      <button type="button" onClick={() => extendMutation.mutate({ id: session.id, minutes: 30 })}>
        extend
      </button>
      <button type="button" onClick={() => setStopTarget(session)}>
        stop
      </button>
      <StopSessionConfirmDialog
        session={stopTarget}
        loading={stopMutation.isPending}
        onClose={() => setStopTarget(null)}
        onConfirm={(id) => stopMutation.mutate(id)}
      />
    </div>
  )
}

function renderHarness(session: Session) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <LifecycleHarness session={session} />
    </QueryClientProvider>,
  )
}

describe('canMutateSession', () => {
  it('returns false for null and non-pilot sessions', () => {
    expect(canMutateSession(null)).toBe(false)
    expect(canMutateSession(makeSession({ ownership: 'external' }))).toBe(false)
    expect(canMutateSession(makeSession({ ownership: 'unknown' }))).toBe(false)
  })

  it('returns false for releasing, released, and unknown pilot sessions', () => {
    expect(canMutateSession(makeSession({ status: 'releasing' }))).toBe(false)
    expect(canMutateSession(makeSession({ status: 'released' }))).toBe(false)
    expect(canMutateSession(makeSession({ status: 'unknown' }))).toBe(false)
  })

  it('returns true for active, unclaimed, verifying, and disconnected pilot sessions', () => {
    expect(canMutateSession(makeSession({ status: 'active' }))).toBe(true)
    expect(canMutateSession(makeSession({ status: 'unclaimed' }))).toBe(true)
    expect(canMutateSession(makeSession({ status: 'verifying' }))).toBe(true)
    expect(canMutateSession(makeSession({ status: 'disconnected' }))).toBe(true)
  })
})

describe('getSessionDeadlineCountdown', () => {
  const baseMs = Date.parse('2026-01-01T12:00:00Z')

  it('returns null seconds with stop kind when neither deadline is set', () => {
    expect(getSessionDeadlineCountdown(null, null, baseMs)).toEqual({
      kind: 'stop',
      label: '自动停止',
      seconds: null,
    })
  })

  it('returns the earliest deadline when both claimBy and stopAt are present', () => {
    const claimBy = '2026-01-01T12:05:00Z'
    const stopAt = '2026-01-01T12:45:00Z'

    expect(getSessionDeadlineCountdown(claimBy, stopAt, baseMs)).toEqual({
      kind: 'claim',
      label: '接管截止',
      seconds: 300,
    })

    expect(getSessionDeadlineCountdown(stopAt, claimBy, baseMs)).toEqual({
      kind: 'stop',
      label: '自动停止',
      seconds: 300,
    })
  })

  it('clamps past deadlines to 0 seconds', () => {
    expect(getSessionDeadlineCountdown('2026-01-01T11:59:00Z', null, baseMs)).toEqual({
      kind: 'claim',
      label: '接管截止',
      seconds: 0,
    })
  })
})

describe('useSessionLifecycleActions and StopSessionConfirmDialog', () => {
  let fetchHandle: ApiFetchMockHandle

  beforeEach(() => {
    fetchHandle = installApiFetchMock()
  })

  afterEach(() => {
    fetchHandle.restore()
    vi.restoreAllMocks()
  })

  it('emits success toasts and closes stop dialog after stop succeeds', async () => {
    const user = userEvent.setup()
    const session = makeSession({ id: 'sess_shared_01', status: 'unclaimed' })

    vi.spyOn(api, 'claimSession').mockResolvedValueOnce({ ...session, status: 'active' })
    vi.spyOn(api, 'extendSession').mockResolvedValueOnce({ ...session, stop_at: null })
    vi.spyOn(api, 'stopSession').mockResolvedValueOnce({ ...session, status: 'releasing' })

    const toastSuccessSpy = vi.spyOn(toast, 'success').mockImplementation(() => '')
    const toastInfoSpy = vi.spyOn(toast, 'info').mockImplementation(() => '')

    renderHarness(session)

    await user.click(screen.getByRole('button', { name: 'claim' }))
    await waitFor(() => {
      expect(toastSuccessSpy).toHaveBeenCalledWith('已确认接管实例，接管倒计时已清除')
    })

    await user.click(screen.getByRole('button', { name: 'extend' }))
    await waitFor(() => {
      expect(toastSuccessSpy).toHaveBeenCalledWith('已延长运行时间 +30 分钟')
    })

    await user.click(screen.getByRole('button', { name: 'stop' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('停止实例 sess_shared_01')).toBeInTheDocument()
    expect(within(dialog).getByText(/临时数据可能永久丢失/)).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: '确认停止实例' }))
    await waitFor(() => {
      expect(toastInfoSpy).toHaveBeenCalledWith('实例正在释放中，等待远端确认释放')
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('emits error toasts and keeps stop dialog open when stop fails', async () => {
    const user = userEvent.setup()
    const session = makeSession({ id: 'sess_shared_02' })

    vi.spyOn(api, 'claimSession').mockRejectedValueOnce(new Error('Claim failed 500'))
    vi.spyOn(api, 'extendSession').mockRejectedValueOnce(
      new ApiError('rate_exceeded', 409, 'rate_exceeded', 'req_1'),
    )
    vi.spyOn(api, 'stopSession').mockRejectedValueOnce(new Error('Stop failed 503'))

    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '')

    renderHarness(session)

    await user.click(screen.getByRole('button', { name: 'claim' }))
    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('Claim failed 500')
    })

    await user.click(screen.getByRole('button', { name: 'extend' }))
    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('超出单次消费或费率上限')
    })

    await user.click(screen.getByRole('button', { name: 'stop' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: '确认停止实例' }))

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledWith('Stop failed 503')
    })
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
