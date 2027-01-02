import * as React from 'react'
import { RotateCcw, Save, TriangleAlert } from 'lucide-react'
import { useLocation } from 'react-router'
import { toast } from 'sonner'
import { DefaultPolicyEditor } from '@/components/settings/DefaultPolicyEditor'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Label } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import { ErrorState, PageLoadingSkeleton } from '@/components/ui/StateViews'
import { Switch } from '@/components/ui/Switch'
import { useDashboard, useHealth, useSettings, useUpdateSettings } from '@/hooks'
import { isConflictError } from '@/lib/domainLabels'
import { cn, getErrorMessage } from '@/lib/utils'
import type { Dashboard, Health, Policy, Settings } from '@/types/api'

function isDefaultPolicyValid(policy: Policy): boolean {
  return policy.priority.length >= 1 && policy.priority.length <= 5
}

function arePoliciesEqual(a: Policy, b: Policy): boolean {
  if (
    a.min_vram_mib !== b.min_vram_mib ||
    a.max_cu_per_hour !== b.max_cu_per_hour ||
    a.max_wait_seconds !== b.max_wait_seconds ||
    a.retry.initial_seconds !== b.retry.initial_seconds ||
    a.retry.cap_seconds !== b.retry.cap_seconds ||
    a.retry.multiplier !== b.retry.multiplier ||
    a.retry.jitter_fraction !== b.retry.jitter_fraction ||
    a.priority.length !== b.priority.length
  ) {
    return false
  }
  return a.priority.every(
    (cand, idx) =>
      cand.gpu === b.priority[idx]?.gpu && cand.min_vram_mib === b.priority[idx]?.min_vram_mib,
  )
}

type SettingsLockMode = 'none' | 'full_task' | 'raise_session_cu_only' | 'full_session'

function resolveSettingsLockMode(
  activeTask: Dashboard['task'] | undefined,
  activeSession: Dashboard['session'] | undefined,
): SettingsLockMode {
  if (activeTask) return 'full_task'
  if (!activeSession) return 'none'
  return activeSession.status === 'active' ? 'raise_session_cu_only' : 'full_session'
}

function getSettingsHeaderDescription(health: Health | undefined): string {
  if (health?.provider === 'colab') {
    if (health.colab_allow_allocate) {
      return 'Colab 实时分配已启用：保存的调度与成本保护策略将应用于真实 GPU 分配与计费'
    }
    return 'Colab 只读模式：保存设置仅更新本地调度策略与低余额告警阈值，不会触发真实 GPU 分配'
  }
  return '设置将同步至后端并应用于后续调度任务与成本保护策略'
}

function getLockBannerMessage(lockMode: SettingsLockMode): string | null {
  if (lockMode === 'full_task') {
    return '当前存在进行中的调度任务：全部调度与成本保护配置已锁定，请等待任务结束后再修改。'
  }
  if (lockMode === 'raise_session_cu_only') {
    return '当前存在运行中的 GPU 会话：仅允许调高「单次消费上限（CU）」，其余配置需等待会话结束后修改。'
  }
  if (lockMode === 'full_session') {
    return '当前存在未结束的 GPU 会话：全部配置已锁定，需等待会话进入运行中或完全释放后再修改。'
  }
  return null
}

function computeSettingsFormState(
  data: Settings,
  form: Settings,
  lockMode: SettingsLockMode,
) {
  const otherFieldsLocked = lockMode !== 'none'
  const sessionCuLocked = lockMode === 'full_task' || lockMode === 'full_session'
  const hasPolicyChanges = !arePoliciesEqual(form.policy, data.policy)
  const hasOtherFieldChanges =
    form.run_minutes !== data.run_minutes ||
    form.reserve_cu !== data.reserve_cu ||
    form.claim_minutes !== data.claim_minutes ||
    form.release_on_deploy_failure !== data.release_on_deploy_failure ||
    hasPolicyChanges
  const hasSessionCuChange = form.max_session_cu !== data.max_session_cu
  const isDirty = hasOtherFieldChanges || hasSessionCuChange
  const isPolicyValid = isDefaultPolicyValid(form.policy)
  const isValidActiveSessionRaise =
    lockMode === 'raise_session_cu_only' &&
    !hasOtherFieldChanges &&
    form.max_session_cu > data.max_session_cu
  const canSaveUnderLock = lockMode === 'none' || isValidActiveSessionRaise
  const showRaiseOnlyHint =
    lockMode === 'raise_session_cu_only' &&
    hasSessionCuChange &&
    form.max_session_cu <= data.max_session_cu

  return {
    otherFieldsLocked,
    sessionCuLocked,
    isDirty,
    isPolicyValid,
    canSaveUnderLock,
    showRaiseOnlyHint,
  }
}

function PolicySettingsFormPanel({
  data,
  form,
  effectiveHealth,
  lockMode,
  isSaving,
  onUpdateForm,
  onReset,
  onSave,
}: {
  data: Settings
  form: Settings
  effectiveHealth: Health | undefined
  lockMode: SettingsLockMode
  isSaving: boolean
  onUpdateForm: (patch: Partial<Settings>) => void
  onReset: () => void
  onSave: () => void
}) {
  const lockBannerMessage = getLockBannerMessage(lockMode)
  const {
    otherFieldsLocked,
    sessionCuLocked,
    isDirty,
    isPolicyValid,
    canSaveUnderLock,
    showRaiseOnlyHint,
  } = computeSettingsFormState(data, form, lockMode)
  const saveDisabled = !isDirty || !isPolicyValid || !canSaveUnderLock || isSaving

  return (
    <Panel>
      <PanelHeader
        title="默认调度与成本保护配置"
        description={getSettingsHeaderDescription(effectiveHealth)}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {isDirty ? <Badge tone="warn">未保存更改</Badge> : null}
            <Button
              variant="secondary"
              size="sm"
              disabled={!isDirty || isSaving}
              onClick={onReset}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              重置
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={saveDisabled}
              loading={isSaving}
              onClick={onSave}
            >
              <Save className="h-3.5 w-3.5" />
              保存设置
            </Button>
          </div>
        }
      />
      <PanelBody className="space-y-4">
        {lockBannerMessage ? (
          <Callout
            tone="warn"
            role="status"
            icon={<TriangleAlert className="h-4 w-4" />}
            className="px-3.5 py-2.5"
          >
            {lockBannerMessage}
          </Callout>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="set-run-mins">默认运行时长（分钟）</Label>
            <NumberInput
              id="set-run-mins"
              className="mono-num"
              min={15}
              fallback={120}
              integer
              disabled={otherFieldsLocked}
              value={form.run_minutes}
              onValueChange={(next) => onUpdateForm({ run_minutes: next })}
            />
          </div>
          <div>
            <Label htmlFor="set-max-cu">单次消费上限（CU）</Label>
            <NumberInput
              id="set-max-cu"
              className="mono-num"
              min={1}
              fallback={30}
              disabled={sessionCuLocked}
              value={form.max_session_cu}
              onValueChange={(next) => onUpdateForm({ max_session_cu: next })}
            />
            {showRaiseOnlyHint ? (
              <p className="mt-1 text-caption text-status-warn">
                会话运行中仅允许调高于当前值（当前 {data.max_session_cu} CU）
              </p>
            ) : null}
          </div>
          <div>
            <Label htmlFor="set-reserve-cu">最低余额保护（CU）</Label>
            <NumberInput
              id="set-reserve-cu"
              className="mono-num"
              min={0}
              fallback={50}
              disabled={otherFieldsLocked}
              value={form.reserve_cu}
              onValueChange={(next) => onUpdateForm({ reserve_cu: next })}
            />
          </div>
          <div>
            <Label htmlFor="set-claim-mins">未接管回收时间（分钟）</Label>
            <NumberInput
              id="set-claim-mins"
              className="mono-num"
              min={1}
              fallback={15}
              integer
              disabled={otherFieldsLocked}
              value={form.claim_minutes}
              onValueChange={(next) => onUpdateForm({ claim_minutes: next })}
            />
          </div>
        </div>

        <div className="flex flex-col gap-2 rounded-md border border-border-subtle bg-bg-subtle/40 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-text-primary">平台并发上限</span>
            <Badge tone="neutral">平台固定上限</Badge>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="mono-num font-medium text-text-primary">
              最大并发实例数：{form.max_sessions}
            </span>
            <span className="hidden text-text-tertiary sm:inline" aria-hidden="true">
              |
            </span>
            <span className="mono-num font-medium text-text-primary">
              最大并发调度数：{form.max_concurrent_requests}
            </span>
            <span className="text-caption text-text-tertiary">
              单账号单实例并发由后端强制约束
            </span>
          </div>
        </div>

        <div
          className={cn(
            'flex items-center justify-between rounded-md border border-border-subtle bg-bg-subtle/40 px-3.5 py-2.5',
            otherFieldsLocked && 'opacity-60',
          )}
        >
          <div>
            <div className="text-xs font-medium text-text-primary">
              部署失败自动释放实例
            </div>
            <div className="text-caption text-text-tertiary">
              当自动部署阶段失败时，立即释放 GPU 运行时避免空转计费
            </div>
          </div>
          <Switch
            aria-label="部署失败自动释放实例"
            disabled={otherFieldsLocked}
            checked={form.release_on_deploy_failure}
            onCheckedChange={(checked) =>
              onUpdateForm({ release_on_deploy_failure: checked })
            }
          />
        </div>

        <DefaultPolicyEditor
          policy={form.policy}
          disabled={otherFieldsLocked}
          onChange={(nextPolicy) => onUpdateForm({ policy: nextPolicy })}
        />
      </PanelBody>
    </Panel>
  )
}

export function PolicySettingsTab() {
  const location = useLocation()
  const { data, isLoading, isError, error, refetch } = useSettings()
  const { data: health } = useHealth()
  const { data: dashboard, refetch: refetchDashboard } = useDashboard()

  const [draftOverride, setDraftOverride] = React.useState<Partial<Settings>>({})
  const form: Settings | null = data ? { ...data, ...draftOverride } : null
  const updateForm = (patch: Partial<Settings>) =>
    setDraftOverride((prev) => ({ ...prev, ...patch }))

  const saveMutation = useUpdateSettings({
    onSuccess: () => {
      setDraftOverride({})
      toast.success('后端系统设置已保存')
    },
    onError: (err) => {
      if (isConflictError(err)) {
        toast.error(
          '当前存在进行中的任务或运行实例，系统已拒绝本次保存。运行中仅允许调高「单次消费上限（CU）」，其余配置请等待结束后重试。',
        )
        void refetchDashboard()
        return
      }
      toast.error(err instanceof Error ? err.message : '保存设置失败')
    },
  })

  React.useEffect(() => {
    if (location.hash !== '#default-policy' || isLoading || !data) return
    const target = document.getElementById('default-policy')
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [location.hash, isLoading, data])

  if (isLoading) return <PageLoadingSkeleton cards={2} />
  if (isError || !data || !form) {
    return (
      <ErrorState
        message={getErrorMessage(error)}
        onRetry={() => void refetch()}
      />
    )
  }

  return (
    <PolicySettingsFormPanel
      data={data}
      form={form}
      effectiveHealth={health ?? dashboard?.health}
      lockMode={resolveSettingsLockMode(dashboard?.task, dashboard?.session)}
      isSaving={saveMutation.isPending}
      onUpdateForm={updateForm}
      onReset={() => setDraftOverride({})}
      onSave={() => saveMutation.mutate(form)}
    />
  )
}
