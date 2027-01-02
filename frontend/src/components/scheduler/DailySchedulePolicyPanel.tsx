import { RefreshCw, RotateCcw, Save, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router'
import { AutoDeployTemplateField } from '@/components/scheduler/AutoDeployTemplateField'
import {
  PolicyAdvancedFieldsSection,
  PolicyTimingBudgetFields,
} from '@/components/scheduler/PolicyNumericFields'
import { mibToGb, secondsToMinutes } from '@/components/scheduler/schedulerUnits'
import type { BoundTemplateIssue } from '@/components/scheduler/templateSelectionUtils'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { cn } from '@/lib/utils'
import type { Policy, Template } from '@/types/api'
import { formatGpuChain, formatGpuChainWithVram } from './dailyScheduleUtils'

const DAILY_ADVANCED_IDS = {
  section: 'daily-advanced-policy',
  minVram: 'daily-min-vram',
  retryInit: 'daily-retry-init',
  retryCap: 'daily-retry-cap',
  retryMult: 'daily-retry-mult',
} as const

interface DailySchedulePolicyPanelProps {
  useCustomPolicy: boolean
  customPolicy: Policy
  draftPolicy: Policy
  defaultPolicy?: Policy | null
  defaultPolicyLoading?: boolean
  defaultPolicyError?: boolean
  templateId: string | null
  deployableTemplates: Template[]
  draftTemplateCount: number
  templateIssue: BoundTemplateIssue | null
  isTemplateBlockingSave: boolean
  isDirty: boolean
  isSaving: boolean
  submitError: { message: string; isReadOnly: boolean } | null
  onToggleCustomPolicy: (checked: boolean) => void
  onUpdateCustomPolicy: (patch: Partial<Policy>) => void
  onSyncDraftPolicy: () => void
  onTemplateChange: (templateId: string | null) => void
  onReset: () => void
  onSave: () => void
}

function InheritedDefaultPolicyCard({
  defaultPolicy,
  isLoading,
  isError,
}: {
  defaultPolicy: Policy | null
  isLoading: boolean
  isError: boolean
}) {
  const globalVramGb = defaultPolicy ? mibToGb(defaultPolicy.min_vram_mib) : 0
  const maxWaitMinutes = defaultPolicy ? secondsToMinutes(defaultPolicy.max_wait_seconds) : null

  return (
    <div
      data-testid="inherited-default-policy-card"
      className="space-y-2.5 rounded-lg border border-border-subtle bg-bg-inset/60 p-3.5"
    >
      <div className="text-xs font-semibold text-text-primary">当前继承的系统默认策略</div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-text-secondary">默认 GPU 顺位</span>
        <Link
          to="/settings#default-policy"
          className="text-xs font-medium text-accent-text transition-colors hover:underline"
        >
          前往系统设置编辑 →
        </Link>
      </div>

      {defaultPolicy ? (
        <>
          <div className="mono-num rounded border border-border-subtle bg-bg-surface px-2.5 py-1.5 text-xs font-medium text-text-primary">
            {formatGpuChainWithVram(defaultPolicy)}
          </div>

          <div className="grid grid-cols-2 gap-3 pt-0.5">
            <div>
              <div className="text-caption text-text-tertiary">最大等待</div>
              <div className="mono-num mt-0.5 text-xs font-medium text-text-primary">
                {maxWaitMinutes} 分钟
              </div>
            </div>
            <div>
              <div className="text-caption text-text-tertiary">重试退避</div>
              <div className="mono-num mt-0.5 text-xs font-medium text-text-primary">
                {defaultPolicy.retry.initial_seconds}s → {defaultPolicy.retry.cap_seconds}s · ×
                {defaultPolicy.retry.multiplier}
              </div>
            </div>
            <div>
              <div className="text-caption text-text-tertiary">全局最低显存</div>
              <div className="mono-num mt-0.5 text-xs font-medium text-text-primary">
                {globalVramGb > 0 ? `≥ ${globalVramGb} GB` : '不限'}
              </div>
            </div>
            <div>
              <div className="text-caption text-text-tertiary">最高费率</div>
              <div className="mono-num mt-0.5 text-xs font-medium text-text-primary">
                {defaultPolicy.max_cu_per_hour !== null
                  ? `${defaultPolicy.max_cu_per_hour} CU/h`
                  : '不限'}
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="rounded border border-border-subtle bg-bg-surface px-2.5 py-2 text-xs text-text-tertiary">
          {isLoading
            ? '正在加载系统默认策略...'
            : isError
              ? '暂时无法加载系统默认策略，请前往系统设置查看。'
              : '未获取到系统默认策略，请前往系统设置确认。'}
        </div>
      )}

      <p className="border-t border-border-subtle/70 pt-2 text-caption leading-relaxed text-text-tertiary">
        触发时将自动沿用系统设置中的默认策略；如需为每日定时单独配置，请勾选上方覆盖选项。
      </p>
    </div>
  )
}

function CustomPolicyEditor({
  policy,
  draftPolicy,
  onUpdatePolicy,
  onSyncDraftPolicy,
}: {
  policy: Policy
  draftPolicy: Policy
  onUpdatePolicy: (patch: Partial<Policy>) => void
  onSyncDraftPolicy: () => void
}) {
  return (
    <div className="space-y-3 rounded-lg border border-border-subtle bg-bg-subtle/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-caption text-text-tertiary">目标 GPU 顺位</div>
          <div className="mt-0.5 text-xs font-medium text-text-primary mono-num">
            {formatGpuChain(policy)}
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onSyncDraftPolicy}
          title={`同步即时任务草稿 (${formatGpuChain(draftPolicy)})`}
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          同步当前草稿
        </Button>
      </div>

      <PolicyTimingBudgetFields
        policy={policy}
        onUpdatePolicy={onUpdatePolicy}
        maxWaitId="daily-max-wait"
        maxRateId="daily-max-rate"
        maxRatePlaceholder="不限制 (留空)"
      />

      <PolicyAdvancedFieldsSection
        policy={policy}
        onUpdatePolicy={onUpdatePolicy}
        ids={DAILY_ADVANCED_IDS}
        title="高级策略 (重试退避与显存)"
        minVramPlaceholder="不限制"
        variant="compact"
      />
    </div>
  )
}

export function DailySchedulePolicyPanel({
  useCustomPolicy,
  customPolicy,
  draftPolicy,
  defaultPolicy = null,
  defaultPolicyLoading = false,
  defaultPolicyError = false,
  templateId,
  deployableTemplates,
  draftTemplateCount,
  templateIssue,
  isTemplateBlockingSave,
  isDirty,
  isSaving,
  submitError,
  onToggleCustomPolicy,
  onUpdateCustomPolicy,
  onSyncDraftPolicy,
  onTemplateChange,
  onReset,
  onSave,
}: DailySchedulePolicyPanelProps) {
  const activeChain = formatGpuChain(useCustomPolicy ? customPolicy : draftPolicy)

  return (
    <Panel className="sticky top-18">
      <PanelHeader
        title="调度策略参数"
        description="可覆盖每日定时专用策略，或留空以继承系统默认设置"
      />
      <PanelBody className="space-y-4">
        <AutoDeployTemplateField
          id="daily-deploy-template"
          templateId={templateId}
          deployableTemplates={deployableTemplates}
          draftTemplateCount={draftTemplateCount}
          templateIssue={templateIssue}
          isBlocking={isTemplateBlockingSave}
          onChange={onTemplateChange}
        />

        <div className="space-y-3">
          <label
            htmlFor="daily-override-policy"
            className="flex cursor-pointer items-start gap-2.5 select-none"
          >
            <input
              id="daily-override-policy"
              type="checkbox"
              checked={useCustomPolicy}
              onChange={(e) => onToggleCustomPolicy(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-border-default bg-bg-inset accent-accent"
            />
            <span className="text-xs leading-relaxed text-text-secondary">
              使用当前 GPU 顺位与策略覆盖默认设置 ({activeChain})
            </span>
          </label>

          {useCustomPolicy ? (
            <CustomPolicyEditor
              policy={customPolicy}
              draftPolicy={draftPolicy}
              onUpdatePolicy={onUpdateCustomPolicy}
              onSyncDraftPolicy={onSyncDraftPolicy}
            />
          ) : (
            <InheritedDefaultPolicyCard
              defaultPolicy={defaultPolicy}
              isLoading={defaultPolicyLoading}
              isError={defaultPolicyError}
            />
          )}
        </div>

        {submitError ? (
          <div
            role="alert"
            className={cn(
              'flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs leading-relaxed',
              submitError.isReadOnly
                ? 'border-status-warn/35 bg-status-warn-bg text-status-warn'
                : 'border-status-danger/35 bg-status-danger-bg text-status-danger',
            )}
          >
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              {submitError.isReadOnly ? (
                <div className="mb-0.5 font-semibold">后端只读模式限制</div>
              ) : null}
              <span>{submitError.message}</span>
            </div>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-2 border-t border-border-subtle pt-3 sm:grid-cols-2">
          <Button
            type="button"
            variant="secondary"
            size="lg"
            disabled={!isDirty || isSaving}
            onClick={onReset}
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            恢复当前生效配置
          </Button>
          <Button
            type="button"
            variant="primary"
            size="lg"
            disabled={isTemplateBlockingSave}
            loading={isSaving}
            onClick={onSave}
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            保存每日定时调度
          </Button>
        </div>
      </PanelBody>
    </Panel>
  )
}
