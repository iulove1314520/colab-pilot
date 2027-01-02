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
import {
  mergeValidationErrorMaps,
  SETTINGS_BOUNDS,
  updateFieldErrorMap,
  validatePolicy,
} from '@/lib/policyValidation'
import { cn, getErrorMessage } from '@/lib/utils'
import {
  computeSettingsFormState,
  getLockBannerMessage,
  getSettingsHeaderDescription,
  resolveSettingsLockMode,
  type SettingsLockMode,
} from '@/components/settings/policySettingsState'
import type { Health, Settings } from '@/types/api'

function StickyPolicySaveBar({
  isDirty,
  isPolicyValid,
  errorCount,
  showRaiseOnlyHint,
  saveDisabled,
  isSaving,
  onReset,
  onSave,
}: {
  isDirty: boolean
  isPolicyValid: boolean
  errorCount: number
  showRaiseOnlyHint: boolean
  saveDisabled: boolean
  isSaving: boolean
  onReset: () => void
  onSave: () => void
}) {
  if (!isDirty && errorCount === 0) return null

  const statusHint = showRaiseOnlyHint
    ? { text: '请调高于当前上限后保存', className: 'text-status-warn' }
    : !isPolicyValid
      ? { text: '请至少选择 1 个默认 GPU 后保存', className: 'text-status-danger' }
      : errorCount > 0
        ? { text: `有 ${errorCount} 项配置待修正，请修正后再保存`, className: 'text-status-danger' }
        : { text: '调度与成本策略有未保存的修改', className: 'text-text-secondary' }

  return (
    <div
      role="region"
      aria-label="未保存设置操作栏"
      data-testid="policy-sticky-save-bar"
      className="sticky bottom-mobile-nav-offset z-20 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-default bg-bg-elevated/95 px-4 py-3 shadow-popover backdrop-blur-md transition-all lg:bottom-4"
    >
      <div className="flex flex-wrap items-center gap-2.5">
        {errorCount > 0 ? (
          <Badge tone="danger" dot>
            {errorCount} 项配置待修正
          </Badge>
        ) : (
          <Badge tone="warn" dot>
            未保存更改
          </Badge>
        )}
        <span className={cn('text-xs', statusHint.className)}>{statusHint.text}</span>
      </div>

      <div className="flex items-center gap-2">
        <Button variant="secondary" size="sm" disabled={isSaving} onClick={onReset}>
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
    </div>
  )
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
  const [draftErrors, setDraftErrors] = React.useState<Record<string, string>>({})
  const [resetVersion, setResetVersion] = React.useState(0)

  const handleFieldValidityChange = React.useCallback(
    (field: string, isValid: boolean, error: string | null) => {
      setDraftErrors((prev) => updateFieldErrorMap(prev, field, isValid, error))
    },
    [],
  )

  const handleReset = () => {
    setDraftErrors({})
    setResetVersion((v) => v + 1)
    onReset()
  }

  const lockBannerMessage = getLockBannerMessage(lockMode)
  const {
    otherFieldsLocked,
    sessionCuLocked,
    isDirty,
    isPolicyValid,
    canSaveUnderLock,
    showRaiseOnlyHint,
  } = computeSettingsFormState(data, form, lockMode)

  const policyValidation = validatePolicy(form.policy)
  const combinedErrors = mergeValidationErrorMaps(policyValidation.errors, draftErrors)
  const errorCount = Object.keys(combinedErrors).length
  const hasValidationErrors = errorCount > 0
  const showBar = isDirty || hasValidationErrors
  const saveDisabled =
    !isDirty || !isPolicyValid || !canSaveUnderLock || hasValidationErrors || isSaving

  return (
    <div className={cn(showBar && 'pb-20 lg:pb-4')}>
      <Panel>
        <PanelHeader
          title="默认调度与成本保护配置"
          description={getSettingsHeaderDescription(effectiveHealth)}
          action={
            hasValidationErrors ? (
              <Badge
                tone="danger"
                data-testid="settings-validation-pill"
                className="border border-status-danger/40"
              >
                {errorCount} 项配置待修正
              </Badge>
            ) : undefined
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
                min={SETTINGS_BOUNDS.runMinutes.min}
                fallback={120}
                integer
                unit="分钟"
                resetToken={resetVersion}
                disabled={otherFieldsLocked}
                value={form.run_minutes}
                onValueChange={(next) => onUpdateForm({ run_minutes: next })}
                onValidityChange={(isValid, err) =>
                  handleFieldValidityChange('run_minutes', isValid, err)
                }
              />
            </div>
            <div>
              <Label htmlFor="set-max-cu">单次消费上限（CU）</Label>
              <NumberInput
                id="set-max-cu"
                className="mono-num"
                min={SETTINGS_BOUNDS.maxSessionCu.min}
                fallback={30}
                unit="CU"
                resetToken={resetVersion}
                disabled={sessionCuLocked}
                value={form.max_session_cu}
                onValueChange={(next) => onUpdateForm({ max_session_cu: next })}
                onValidityChange={(isValid, err) =>
                  handleFieldValidityChange('max_session_cu', isValid, err)
                }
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
                min={SETTINGS_BOUNDS.reserveCu.min}
                fallback={50}
                unit="CU"
                resetToken={resetVersion}
                disabled={otherFieldsLocked}
                value={form.reserve_cu}
                onValueChange={(next) => onUpdateForm({ reserve_cu: next })}
                onValidityChange={(isValid, err) =>
                  handleFieldValidityChange('reserve_cu', isValid, err)
                }
              />
            </div>
            <div>
              <Label htmlFor="set-claim-mins">未接管回收时间（分钟）</Label>
              <NumberInput
                id="set-claim-mins"
                className="mono-num"
                min={SETTINGS_BOUNDS.claimMinutes.min}
                fallback={15}
                integer
                unit="分钟"
                resetToken={resetVersion}
                disabled={otherFieldsLocked}
                value={form.claim_minutes}
                onValueChange={(next) => onUpdateForm({ claim_minutes: next })}
                onValidityChange={(isValid, err) =>
                  handleFieldValidityChange('claim_minutes', isValid, err)
                }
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
            resetToken={resetVersion}
            onChange={(nextPolicy) => onUpdateForm({ policy: nextPolicy })}
            onFieldValidityChange={handleFieldValidityChange}
          />
        </PanelBody>
      </Panel>

      <StickyPolicySaveBar
        isDirty={isDirty}
        isPolicyValid={isPolicyValid}
        errorCount={errorCount}
        showRaiseOnlyHint={showRaiseOnlyHint}
        saveDisabled={saveDisabled}
        isSaving={isSaving}
        onReset={handleReset}
        onSave={onSave}
      />
    </div>
  )
}

export interface PolicySettingsTabProps {
  draftOverride: Partial<Settings>
  onDraftOverrideChange: React.Dispatch<React.SetStateAction<Partial<Settings>>>
}

export function PolicySettingsTab({
  draftOverride,
  onDraftOverrideChange,
}: PolicySettingsTabProps) {
  const location = useLocation()
  const { data, isLoading, isError, error, refetch } = useSettings()
  const { data: health } = useHealth()
  const { data: dashboard, refetch: refetchDashboard } = useDashboard()

  const form: Settings | null = data ? { ...data, ...draftOverride } : null
  const updateForm = (patch: Partial<Settings>) =>
    onDraftOverrideChange((prev) => ({ ...prev, ...patch }))

  const saveMutation = useUpdateSettings({
    onSuccess: () => {
      onDraftOverrideChange({})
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
      onReset={() => onDraftOverrideChange({})}
      onSave={() => saveMutation.mutate(form)}
    />
  )
}
