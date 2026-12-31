import * as React from 'react'
import { AlertTriangle, Fingerprint, RotateCcw, Save, Server, Trash2 } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { toast } from 'sonner'
import { ApiError } from '@/api/client'
import { DefaultPolicyEditor } from '@/components/settings/DefaultPolicyEditor'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Input, Label, SelectField } from '@/components/ui/Input'
import { NumberInput } from '@/components/ui/NumberInput'
import { ErrorState, PageLoadingSkeleton } from '@/components/ui/StateViews'
import { Switch } from '@/components/ui/Switch'
import {
  useDashboard,
  useDeletePasskey,
  useHealth,
  usePasskeyRegisterOptions,
  usePasskeys,
  useSettings,
  useUpdateSettings,
  useVerifyPasskeyRegister,
} from '@/hooks'
import {
  HEALTH_PROVIDER_BADGE,
  HEALTH_STATUS_LABEL,
  WS_STATE_BADGE,
  type BadgeTone,
} from '@/lib/domainLabels'
import { API_BASE_URL } from '@/lib/env'
import { cn, formatDateTime, getErrorMessage } from '@/lib/utils'
import {
  isWebAuthnSupported,
  parseCreationOptionsFromJSON,
  serializeAttestationCredential,
} from '@/lib/webauthn'
import { useAuthStore } from '@/stores/authStore'
import { useUiStore, type ThemeMode } from '@/stores/uiStore'
import type { Dashboard, Health, PasskeySummary, Policy, Settings } from '@/types/api'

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

function getAllocationCapabilityBadge(health: Health | undefined): {
  label: string
  tone: BadgeTone
  dot?: boolean
} {
  if (!health) return { label: '未知', tone: 'neutral' }
  if (health.provider === 'colab') {
    return health.colab_allow_allocate
      ? { label: '实时分配已启用', tone: 'active', dot: true }
      : { label: '只读模式（未启用分配）', tone: 'warn', dot: true }
  }
  if (health.provider === 'mock') {
    return { label: '模拟分配环境', tone: 'warn', dot: true }
  }
  return { label: '已禁用', tone: 'danger', dot: true }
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

function getPasskeyCapabilityState(
  passkeySupported: boolean,
  browserSupportsWebAuthn: boolean,
): {
  canRegister: boolean
  badgeTone: BadgeTone
  badgeLabel: string
  notice: string | null
} {
  if (!passkeySupported) {
    return {
      canRegister: false,
      badgeTone: 'warn',
      badgeLabel: '服务端未配置 PILOT_ORIGIN',
      notice:
        '服务端尚未配置 PILOT_ORIGIN，无法注册或使用 Passkey。请在服务端环境变量中设置完整的 HTTPS 访问地址（PILOT_ORIGIN）后重启服务。',
    }
  }
  if (!browserSupportsWebAuthn) {
    return {
      canRegister: false,
      badgeTone: 'neutral',
      badgeLabel: '浏览器环境不支持 WebAuthn',
      notice:
        '当前浏览器不支持 WebAuthn 或页面未通过 HTTPS 安全连接访问。请使用受支持的浏览器并通过 HTTPS 打开管理面板后再绑定 Passkey。',
    }
  }
  return {
    canRegister: true,
    badgeTone: 'active',
    badgeLabel: 'Passkey 可用',
    notice: null,
  }
}

function isSettingsConflictError(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 409 || err.code === 'conflict')
}

export function SettingsPage() {
  const location = useLocation()
  const wsState = useUiStore((s) => s.wsState)
  const theme = useUiStore((s) => s.theme)
  const setTheme = useUiStore((s) => s.setTheme)
  const passkeySupported = useAuthStore((s) => s.passkeySupported)
  const passkeyCapability = getPasskeyCapabilityState(passkeySupported, isWebAuthnSupported())

  const { data, isLoading, isError, error, refetch } = useSettings()

  const { data: health } = useHealth()
  const { data: dashboard, refetch: refetchDashboard } = useDashboard()

  const { data: passkeysPage, isLoading: passkeysLoading } = usePasskeys()

  const [passkeyLabel, setPasskeyLabel] = React.useState('1Password Passkey')
  const [registeringPasskey, setRegisteringPasskey] = React.useState(false)
  const [deletePasskeyTarget, setDeletePasskeyTarget] =
    React.useState<PasskeySummary | null>(null)

  const deletePasskeyMutation = useDeletePasskey({
    onSuccess: () => {
      setDeletePasskeyTarget(null)
      toast.info('已删除该 Passkey')
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除 Passkey 失败'),
  })

  const registerOptionsMutation = usePasskeyRegisterOptions()
  const verifyRegisterMutation = useVerifyPasskeyRegister()

  const handleRegisterPasskey = async () => {
    if (!passkeyCapability.canRegister) {
      toast.error(passkeyCapability.notice ?? '当前环境不支持绑定 Passkey')
      return
    }
    setRegisteringPasskey(true)
    try {
      const optionsJson = await registerOptionsMutation.mutateAsync()
      const publicKey = parseCreationOptionsFromJSON(optionsJson)
      const cred = (await navigator.credentials.create({
        publicKey,
      })) as PublicKeyCredential | null
      if (!cred) {
        toast.info('已取消 Passkey 绑定')
        return
      }
      const serialized = serializeAttestationCredential(cred)
      await verifyRegisterMutation.mutateAsync({
        credential: serialized,
        label: passkeyLabel.trim() || '1Password Passkey',
      })
      setPasskeyLabel('1Password Passkey')
      toast.success('新 Passkey 已绑定，下次可一键登录')
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        toast.info('已取消 Passkey 注册')
      } else {
        toast.error(err instanceof Error ? err.message : '绑定 Passkey 失败')
      }
    } finally {
      setRegisteringPasskey(false)
    }
  }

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
      if (isSettingsConflictError(err)) {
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

  const effectiveHealth = health ?? dashboard?.health
  const lockMode = resolveSettingsLockMode(dashboard?.task, dashboard?.session)
  const lockBannerMessage = getLockBannerMessage(lockMode)
  const allocationCapability = getAllocationCapabilityBadge(effectiveHealth)
  const {
    otherFieldsLocked,
    sessionCuLocked,
    isDirty,
    isPolicyValid,
    canSaveUnderLock,
    showRaiseOnlyHint,
  } = computeSettingsFormState(data, form, lockMode)
  const saveDisabled = !isDirty || !isPolicyValid || !canSaveUnderLock || saveMutation.isPending

  return (
    <div className="space-y-4 max-w-4xl">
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
                disabled={!isDirty || saveMutation.isPending}
                onClick={() => setDraftOverride({})}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                重置
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={saveDisabled}
                loading={saveMutation.isPending}
                onClick={() => saveMutation.mutate(form)}
              >
                <Save className="h-3.5 w-3.5" />
                保存设置
              </Button>
            </div>
          }
        />
        <PanelBody className="space-y-4">
          {lockBannerMessage ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-md border border-status-warn/30 bg-status-warn-bg px-3.5 py-2.5 text-xs text-status-warn"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{lockBannerMessage}</span>
            </div>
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
                onValueChange={(next) => updateForm({ run_minutes: next })}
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
                onValueChange={(next) => updateForm({ max_session_cu: next })}
              />
              {showRaiseOnlyHint ? (
                <p className="mt-1 text-[11px] text-status-warn">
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
                onValueChange={(next) => updateForm({ reserve_cu: next })}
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
                onValueChange={(next) => updateForm({ claim_minutes: next })}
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
              <span className="text-[11px] text-text-tertiary">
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
              <div className="text-[11px] text-text-tertiary">
                当自动部署阶段失败时，立即释放 GPU 运行时避免空转计费
              </div>
            </div>
            <Switch
              aria-label="部署失败自动释放实例"
              disabled={otherFieldsLocked}
              checked={form.release_on_deploy_failure}
              onCheckedChange={(checked) =>
                updateForm({ release_on_deploy_failure: checked })
              }
            />
          </div>

          <DefaultPolicyEditor
            policy={form.policy}
            disabled={otherFieldsLocked}
            onChange={(nextPolicy) => updateForm({ policy: nextPolicy })}
          />
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          title="安全与 Passkey 管理"
          description="绑定 WebAuthn Passkey（支持 1Password、iCloud 钥匙串、Touch ID / Face ID）实现一键登录"
          action={
            <Badge tone={passkeyCapability.badgeTone}>{passkeyCapability.badgeLabel}</Badge>
          }
        />
        <PanelBody className="space-y-4">
          {passkeyCapability.notice ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-md border border-status-warn/30 bg-status-warn-bg px-3.5 py-2.5 text-xs text-status-warn"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{passkeyCapability.notice}</span>
            </div>
          ) : null}

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Label htmlFor="passkey-label">Passkey 标签</Label>
              <Input
                id="passkey-label"
                maxLength={64}
                disabled={!passkeyCapability.canRegister}
                placeholder="例如：1Password Passkey / MacBook Pro"
                value={passkeyLabel}
                onChange={(e) => setPasskeyLabel(e.target.value)}
              />
            </div>
            <Button
              variant="primary"
              size="md"
              disabled={!passkeyCapability.canRegister || registeringPasskey}
              loading={registeringPasskey}
              onClick={() => void handleRegisterPasskey()}
            >
              <Fingerprint className="h-4 w-4" />
              绑定新 Passkey（支持 1Password）
            </Button>
          </div>

          <div className="rounded-md border border-border-subtle divide-y divide-border-subtle">
            {passkeysLoading ? (
              <div className="px-3.5 py-4 text-xs text-text-tertiary">正在加载已绑定列表...</div>
            ) : (passkeysPage?.items ?? []).length === 0 ? (
              <div className="px-3.5 py-5 text-center text-xs text-text-tertiary">
                尚未绑定任何 Passkey；绑定后可在登录页一键免密登录。
              </div>
            ) : (
              (passkeysPage?.items ?? []).map((pk) => (
                <div
                  key={pk.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-medium text-text-primary">{pk.label}</div>
                    <div className="mono-num mt-0.5 text-[11px] text-text-tertiary">
                      创建于 {formatDateTime(pk.created_at)}
                      {pk.last_used_at
                        ? ` · 最近使用 ${formatDateTime(pk.last_used_at)}`
                        : ' · 尚未使用'}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-status-danger hover:text-status-danger"
                    onClick={() => setDeletePasskeyTarget(pk)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    删除
                  </Button>
                </div>
              ))
            )}
          </div>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader title="本地界面外观" description="仅影响当前浏览器主题" />
        <PanelBody className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="set-theme">主题模式</Label>
            <SelectField
              id="set-theme"
              value={theme}
              onChange={(e) => setTheme(e.target.value as ThemeMode)}
            >
              <option value="dark">深色模式（默认）</option>
              <option value="light">浅色模式</option>
              <option value="system">跟随系统</option>
            </SelectField>
          </div>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          title="系统信息与后端连接状态"
          action={
            <Badge tone={WS_STATE_BADGE[wsState].tone} dot>
              {WS_STATE_BADGE[wsState].label}
            </Badge>
          }
        />
        <PanelBody className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-md border border-border-subtle px-3 py-2.5">
            <span className="flex items-center gap-2 text-text-secondary">
              <Server className="h-3.5 w-3.5 text-text-tertiary" />
              后端健康状态 / 版本
            </span>
            <span className="mono-num font-medium text-text-primary">
              {effectiveHealth
                ? `${HEALTH_STATUS_LABEL[effectiveHealth.status]} · v${effectiveHealth.version}`
                : '--'}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-md border border-border-subtle px-3 py-2.5">
            <span className="text-text-secondary">运行模式</span>
            <Badge
              tone={
                effectiveHealth
                  ? HEALTH_PROVIDER_BADGE[effectiveHealth.provider].tone
                  : 'neutral'
              }
            >
              {effectiveHealth ? HEALTH_PROVIDER_BADGE[effectiveHealth.provider].label : '未知'}
            </Badge>
          </div>
          <div className="flex items-center justify-between rounded-md border border-border-subtle px-3 py-2.5">
            <span className="text-text-secondary">接口地址前缀</span>
            <span className="mono-num text-text-primary">{API_BASE_URL}</span>
          </div>
          <div className="flex items-center justify-between rounded-md border border-border-subtle px-3 py-2.5">
            <span className="text-text-secondary">GPU 分配能力</span>
            <Badge tone={allocationCapability.tone} dot={allocationCapability.dot}>
              {allocationCapability.label}
            </Badge>
          </div>
        </PanelBody>
      </Panel>

      <ConfirmDialog
        open={Boolean(deletePasskeyTarget)}
        onOpenChange={(open) => {
          if (!open) setDeletePasskeyTarget(null)
        }}
        title={`删除 Passkey「${deletePasskeyTarget?.label ?? ''}」`}
        description="删除后该凭证将无法再用于登录 Colab Pilot，不影响已绑定的其他 Passkey 或 Operator Token。"
        confirmLabel="确认删除"
        destructive
        loading={deletePasskeyMutation.isPending}
        onConfirm={() => {
          if (deletePasskeyTarget) deletePasskeyMutation.mutate(deletePasskeyTarget.id)
        }}
      />
    </div>
  )
}
