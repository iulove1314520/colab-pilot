import * as React from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import {
  CLAIM_ERROR_OVERRIDES,
  resolveSelectedSession,
} from '@/components/deploy/deployFlow'
import { useClaimSession, useSessions } from '@/hooks'
import { formatApiError } from '@/lib/domainLabels'
import { useDraftStore } from '@/stores/draftStore'

type ClaimAction = 'manual' | 'deploy' | null

export function useDeployTargetSession() {
  const [searchParams, setSearchParams] = useSearchParams()
  const querySessionId = searchParams.get('session_id')?.trim() ?? ''
  const savedSessionId = useDraftStore((s) => s.deploySelectedSessionId)
  const setDeploySelection = useDraftStore((s) => s.setDeploySelection)

  const [activeClaimAction, setActiveClaimAction] = React.useState<ClaimAction>(null)
  const { data: sessionsPage } = useSessions()
  const claimSessionBase = useClaimSession()
  const { mutateAsync: claimSessionAsync } = claimSessionBase

  const activePilotSessions = React.useMemo(
    () =>
      (sessionsPage?.items ?? []).filter(
        (s) => s.ownership === 'pilot' && (s.status === 'active' || s.status === 'unclaimed'),
      ),
    [sessionsPage],
  )

  const sessionResolution = React.useMemo(
    () => resolveSelectedSession(activePilotSessions, querySessionId, savedSessionId),
    [activePilotSessions, querySessionId, savedSessionId],
  )
  const selectedSession = sessionResolution.session
  const selectedSessionId = selectedSession?.id ?? ''
  const isSelectedSessionUnclaimed = selectedSession?.status === 'unclaimed'

  const sessionsLoaded = sessionsPage !== undefined
  const sessionFallbackNotice = React.useMemo(() => {
    if (!querySessionId || !sessionsLoaded || sessionResolution.queryMatched) {
      return null
    }
    if (selectedSession) {
      return `指定实例 ${querySessionId} 当前不可用或已释放，已自动切换至 ${selectedSession.id}。`
    }
    return `指定实例 ${querySessionId} 当前不可用或已释放，且暂无其他可用托管实例。`
  }, [querySessionId, sessionsLoaded, sessionResolution.queryMatched, selectedSession])

  React.useEffect(() => {
    if (!sessionsLoaded || !querySessionId) return
    if (selectedSessionId && savedSessionId !== selectedSessionId) {
      setDeploySelection({ sessionId: selectedSessionId })
    }
  }, [sessionsLoaded, querySessionId, selectedSessionId, savedSessionId, setDeploySelection])

  const handleSelectSession = React.useCallback(
    (sessionId: string) => {
      setDeploySelection({ sessionId })
      if (searchParams.has('session_id')) {
        const nextParams = new URLSearchParams(searchParams)
        if (sessionId) {
          nextParams.set('session_id', sessionId)
        } else {
          nextParams.delete('session_id')
        }
        setSearchParams(nextParams, { replace: true })
      }
    },
    [searchParams, setSearchParams, setDeploySelection],
  )

  const claimSessionMutation = {
    isPending: claimSessionBase.isPending && activeClaimAction === 'manual',
    mutate: () => {
      if (!selectedSessionId) return
      setActiveClaimAction('manual')
      claimSessionBase.mutate(selectedSessionId, {
        onSuccess: () => {
          toast.success('已接管实例，可开始部署')
        },
        onError: (err) => toast.error(formatApiError(err, '接管实例失败', CLAIM_ERROR_OVERRIDES)),
        onSettled: () => setActiveClaimAction((prev) => (prev === 'manual' ? null : prev)),
      })
    },
  }

  const isClaimingForDeploy = claimSessionBase.isPending && activeClaimAction === 'deploy'
  const claimForDeploy = React.useCallback(
    async (sessionId: string) => {
      setActiveClaimAction('deploy')
      try {
        return await claimSessionAsync(sessionId)
      } finally {
        setActiveClaimAction((prev) => (prev === 'deploy' ? null : prev))
      }
    },
    [claimSessionAsync],
  )

  return {
    activePilotSessions,
    selectedSessionId,
    selectedSession,
    isSelectedSessionUnclaimed,
    sessionFallbackNotice,
    handleSelectSession,
    claimSessionMutation,
    isClaimingForDeploy,
    claimForDeploy,
  }
}
