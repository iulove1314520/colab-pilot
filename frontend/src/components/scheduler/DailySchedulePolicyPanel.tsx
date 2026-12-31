import { AlertTriangle, RefreshCw, RotateCcw, Save } from 'lucide-react'
import {
  PolicyAdvancedFieldsSection,
  PolicyTimingBudgetFields,
} from '@/components/scheduler/PolicyNumericFields'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Label, SelectField } from '@/components/ui/Input'
import { KIND_LABELS } from '@/lib/domainLabels'
import { cn } from '@/lib/utils'
import type { Policy, Template } from '@/types/api'
import { formatGpuChain } from './dailyScheduleUtils'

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
  templateId: string | null
  templates: Template[]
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
          <div className="text-[11px] text-text-tertiary">目标 GPU 顺位</div>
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
  templateId,
  templates,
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
        <div>
          <Label htmlFor="daily-deploy-template">申请成功后自动部署模板</Label>
          <SelectField
            id="daily-deploy-template"
            value={templateId ?? ''}
            onChange={(e) => onTemplateChange(e.target.value || null)}
          >
            <option value="">不自动部署</option>
            {templates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name}（{KIND_LABELS[tpl.kind]}）
              </option>
            ))}
          </SelectField>
        </div>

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
            <div className="rounded-lg border border-border-subtle bg-bg-inset/50 px-3 py-2.5 text-xs text-text-tertiary">
              未覆盖自定义策略：触发时将自动继承「系统设置」中的默认 GPU 顺位与退避策略。
            </div>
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
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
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
