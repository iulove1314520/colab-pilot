import * as React from 'react'
import { Play, RotateCcw, ShieldCheck, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router'
import { AutoDeployTemplateField } from '@/components/scheduler/AutoDeployTemplateField'
import { formatGpuChain } from '@/components/scheduler/dailyScheduleUtils'
import {
  PolicyAdvancedFieldsSection,
  PolicyTimingBudgetFields,
} from '@/components/scheduler/PolicyNumericFields'
import { PreflightResultCard } from '@/components/scheduler/PreflightResultCard'
import type { BoundTemplateIssue } from '@/components/scheduler/templateSelectionUtils'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Label, SelectField } from '@/components/ui/Input'
import { ACCOUNT_STATUS_BADGE } from '@/lib/domainLabels'
import {
  mergeValidationErrorMaps,
  updateFieldErrorMap,
  validatePolicy,
} from '@/lib/policyValidation'
import type { SchedulerFormDraft } from '@/stores/draftStore'
import type { Account, Policy, Preflight, Template } from '@/types/api'

const SCHEDULER_ADVANCED_IDS = {
  section: 'advanced-policy-section',
  minVram: 'global-vram',
  retryInit: 'retry-init',
  retryCap: 'retry-cap',
  retryMult: 'retry-mult',
} as const

interface PolicySourceStatusStripProps {
  isPolicyCustomized: boolean
  systemDefaultPolicy: Policy | null
  settingsLoading: boolean
  settingsError: boolean
}

function PolicySourceStatusStrip({
  isPolicyCustomized,
  systemDefaultPolicy,
  settingsLoading,
  settingsError,
}: PolicySourceStatusStripProps) {
  const defaultChainText = systemDefaultPolicy
    ? `系统默认：${formatGpuChain(systemDefaultPolicy)}`
    : settingsLoading
      ? '正在同步系统默认策略...'
      : settingsError
        ? '系统默认策略加载失败，当前使用本地兜底配置'
        : null

  return (
    <div
      data-testid="scheduler-policy-source-strip"
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-bg-inset/60 px-3 py-2"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Badge tone={isPolicyCustomized ? 'warn' : 'info'}>
          {isPolicyCustomized ? '已自定义覆盖' : '已继承系统默认策略'}
        </Badge>
        {isPolicyCustomized && defaultChainText ? (
          <span className="mono-num truncate text-caption text-text-tertiary">
            {defaultChainText}
          </span>
        ) : !isPolicyCustomized && (settingsError || settingsLoading) && defaultChainText ? (
          <span
            className={
              settingsError
                ? 'text-caption text-status-warn'
                : 'text-caption text-text-tertiary'
            }
          >
            {defaultChainText}
          </span>
        ) : null}
      </div>
      <Link
        to="/settings#default-policy"
        className="shrink-0 text-xs font-medium text-accent-text transition-colors hover:underline"
      >
        前往系统设置 →
      </Link>
    </div>
  )
}

interface SchedulerPolicyPanelProps {
  draft: SchedulerFormDraft
  isPolicyCustomized: boolean
  systemDefaultPolicy: Policy | null
  settingsLoading: boolean
  settingsError: boolean
  hasLastSubmitted: boolean
  accounts: Account[]
  activeAccountId: string
  deployableTemplates: Template[]
  draftTemplateCount: number
  templateIssue: BoundTemplateIssue | null
  preflightResult: Preflight | null
  isTaskInFlight: boolean
  isPreflighting: boolean
  isStarting: boolean
  onResetPolicyToSystemDefault: () => void
  onRestoreLastSubmitted: () => void
  onUpdateDraft: (patch: Partial<SchedulerFormDraft>) => void
  onUpdatePolicy: (patch: Partial<Policy>) => void
  onPreflight: () => void
  onStart: () => void
}

function AccountSelectorField({
  accounts,
  activeAccountId,
  onSelectAccount,
}: {
  accounts: Account[]
  activeAccountId: string
  onSelectAccount: (accountId: string) => void
}) {
  const selectedAccount = accounts.find((a) => a.id === activeAccountId) ?? null
  const needsReauth =
    selectedAccount !== null &&
    (selectedAccount.status === 'expired' || selectedAccount.status === 'unavailable')

  return (
    <div className="space-y-2">
      <Label htmlFor="sched-account">使用账号</Label>
      {accounts.length === 0 ? (
        <Callout
          tone="warn"
          icon={<TriangleAlert className="h-3.5 w-3.5" />}
          action={
            <Button asChild variant="outline" size="sm">
              <Link to="/account">前往连接 Google 账号</Link>
            </Button>
          }
        >
          暂无已连接 Google 账号，需先完成授权后才能发起调度
        </Callout>
      ) : (
        <>
          <SelectField
            id="sched-account"
            value={activeAccountId}
            onChange={(e) => onSelectAccount(e.target.value)}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.email ?? a.id}（{ACCOUNT_STATUS_BADGE[a.status].label}）
              </option>
            ))}
          </SelectField>
          {needsReauth ? (
            <Callout
              tone="warn"
              size="sm"
              icon={<TriangleAlert className="h-3.5 w-3.5" />}
              action={
                <Button asChild variant="outline" size="sm">
                  <Link to="/account">前往重新授权</Link>
                </Button>
              }
            >
              {selectedAccount.status === 'expired'
                ? '当前账号授权已失效，请重新授权后再发起调度'
                : '当前账号状态暂不可用，请检查账号状态或重新授权'}
            </Callout>
          ) : null}
        </>
      )}
    </div>
  )
}

export function SchedulerPolicyPanel({
  draft,
  isPolicyCustomized,
  systemDefaultPolicy,
  settingsLoading,
  settingsError,
  hasLastSubmitted,
  accounts,
  activeAccountId,
  deployableTemplates,
  draftTemplateCount,
  templateIssue,
  preflightResult,
  isTaskInFlight,
  isPreflighting,
  isStarting,
  onResetPolicyToSystemDefault,
  onRestoreLastSubmitted,
  onUpdateDraft,
  onUpdatePolicy,
  onPreflight,
  onStart,
}: SchedulerPolicyPanelProps) {
  const [draftErrors, setDraftErrors] = React.useState<Record<string, string>>({})
  const [resetVersion, setResetVersion] = React.useState(0)

  const handleFieldValidityChange = React.useCallback(
    (field: string, isValid: boolean, error: string | null) => {
      setDraftErrors((prev) => updateFieldErrorMap(prev, field, isValid, error))
    },
    [],
  )

  const handleResetToDefault = () => {
    setDraftErrors({})
    setResetVersion((v) => v + 1)
    onResetPolicyToSystemDefault()
  }

  const handleRestoreLast = () => {
    setDraftErrors({})
    setResetVersion((v) => v + 1)
    onRestoreLastSubmitted()
  }

  const policyValidation = validatePolicy(draft.policy)
  const combinedErrors = mergeValidationErrorMaps(policyValidation.errors, draftErrors)
  const errorMessages = Object.values(combinedErrors)
  const hasPolicyErrors = errorMessages.length > 0
  const isActionBlocked =
    draft.policy.priority.length === 0 ||
    !activeAccountId ||
    Boolean(templateIssue) ||
    hasPolicyErrors

  const headerAction =
    isPolicyCustomized || hasLastSubmitted ? (
      <>
        {isPolicyCustomized ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handleResetToDefault}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            恢复系统默认
          </Button>
        ) : null}
        {hasLastSubmitted ? (
          <Button type="button" variant="ghost" size="sm" onClick={handleRestoreLast}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            恢复上次
          </Button>
        ) : null}
      </>
    ) : null

  return (
    <Panel
      data-testid="scheduler-policy-panel"
      className="lg:sticky lg:top-[calc(4.5rem+env(safe-area-inset-top))] lg:max-h-[calc(100dvh-5rem-env(safe-area-inset-top))] lg:overflow-y-auto"
    >
      <PanelHeader
        title="调度策略参数"
        description="自动保存非敏感草稿；自动停止与费用上限由系统设置统一管控"
        action={headerAction}
      />
      <PanelBody className="space-y-4">
        <PolicySourceStatusStrip
          isPolicyCustomized={isPolicyCustomized}
          systemDefaultPolicy={systemDefaultPolicy}
          settingsLoading={settingsLoading}
          settingsError={settingsError}
        />

        <AccountSelectorField
          accounts={accounts}
          activeAccountId={activeAccountId}
          onSelectAccount={(accountId) => onUpdateDraft({ accountId })}
        />

        <PolicyTimingBudgetFields
          policy={draft.policy}
          onUpdatePolicy={onUpdatePolicy}
          onFieldValidityChange={handleFieldValidityChange}
          resetToken={resetVersion}
          maxWaitId="max-wait"
          maxRateId="max-cu-rate"
          maxRatePlaceholder="不限制（留空）"
          showWaitPresets
        />

        <AutoDeployTemplateField
          id="sched-tpl"
          templateId={draft.templateId}
          deployableTemplates={deployableTemplates}
          draftTemplateCount={draftTemplateCount}
          templateIssue={templateIssue}
          isBlocking
          onChange={(templateId) => onUpdateDraft({ templateId })}
        />

        <PolicyAdvancedFieldsSection
          policy={draft.policy}
          onUpdatePolicy={onUpdatePolicy}
          onFieldValidityChange={handleFieldValidityChange}
          resetToken={resetVersion}
          ids={SCHEDULER_ADVANCED_IDS}
          title="高级策略 (重试退避与全局显存)"
          minVramPlaceholder="不限制（留空）"
          variant="default"
        />

        {/* Preflight Result Card (POST /api/v1/scheduler/preflight) */}
        {preflightResult ? <PreflightResultCard result={preflightResult} /> : null}

        <div className="space-y-2 border-t border-border-subtle pt-3">
          {!activeAccountId ? (
            <p className="text-caption text-status-warn">
              请先连接并选择可用的 Google 账号后，再执行预检或开始调度。
            </p>
          ) : null}
          {hasPolicyErrors && draft.policy.priority.length > 0 ? (
            <Callout
              tone="danger"
              role="alert"
              size="sm"
              icon={<TriangleAlert className="h-3.5 w-3.5" />}
            >
              <span>请先修正策略参数：{errorMessages[0]}</span>
            </Callout>
          ) : null}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Button
              variant="secondary"
              size="lg"
              disabled={isActionBlocked}
              loading={isPreflighting}
              onClick={onPreflight}
            >
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              预检调度
            </Button>
            <Button
              variant="primary"
              size="lg"
              disabled={isTaskInFlight || isActionBlocked}
              loading={isStarting}
              onClick={onStart}
            >
              <Play className="h-4 w-4" aria-hidden="true" />
              {isTaskInFlight ? '调度进行中' : '开始自动调度申请 GPU'}
            </Button>
          </div>
        </div>
      </PanelBody>
    </Panel>
  )
}
