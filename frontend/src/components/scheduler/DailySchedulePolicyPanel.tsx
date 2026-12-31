import * as React from 'react'
import { AlertTriangle, ChevronRight, RefreshCw, RotateCcw, Save } from 'lucide-react'
import {
  formatAdvancedPolicySummary,
  gbToMib,
  mibToGb,
  minutesToSeconds,
  secondsToMinutes,
} from '@/components/scheduler/schedulerUnits'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Input, Label, SelectField } from '@/components/ui/Input'
import { cn } from '@/lib/utils'
import type { Policy, Template } from '@/types/api'
import { formatGpuChain } from './dailyScheduleUtils'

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
  const [advancedOpen, setAdvancedOpen] = React.useState(false)
  const waitMinutes = secondsToMinutes(policy.max_wait_seconds)
  const globalVramGb = mibToGb(policy.min_vram_mib)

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

      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="daily-max-wait">最大等待时间 (分钟)</Label>
          <Input
            id="daily-max-wait"
            type="number"
            min={1}
            step={10}
            className="mono-num"
            value={waitMinutes}
            onChange={(e) => {
              const parsed = Number(e.target.value)
              if (Number.isFinite(parsed) && parsed >= 1) {
                onUpdatePolicy({ max_wait_seconds: minutesToSeconds(parsed) })
              }
            }}
          />
        </div>
        <div>
          <Label htmlFor="daily-max-rate">最高费率 (CU/h)</Label>
          <Input
            id="daily-max-rate"
            type="number"
            min={0}
            step={0.5}
            placeholder="不限制 (留空)"
            className="mono-num"
            value={policy.max_cu_per_hour ?? ''}
            onChange={(e) =>
              onUpdatePolicy({
                max_cu_per_hour: e.target.value === '' ? null : Number(e.target.value),
              })
            }
          />
        </div>
      </div>

      <div>
        <button
          type="button"
          aria-expanded={advancedOpen}
          aria-controls="daily-advanced-policy"
          onClick={() => setAdvancedOpen((prev) => !prev)}
          className="flex w-full cursor-pointer items-center justify-between rounded-md border border-border-default bg-bg-inset/70 px-2.5 py-2 text-left transition-colors hover:bg-bg-subtle"
        >
          <div className="min-w-0">
            <div className="text-xs font-medium text-text-primary">高级策略 (重试退避与显存)</div>
            <div className="mt-0.5 truncate text-[11px] text-text-tertiary">
              {formatAdvancedPolicySummary(policy)}
            </div>
          </div>
          <ChevronRight
            className={cn(
              'ml-2 h-4 w-4 shrink-0 text-text-tertiary transition-transform',
              advancedOpen && 'rotate-90',
            )}
            aria-hidden="true"
          />
        </button>

        {advancedOpen ? (
          <div
            id="daily-advanced-policy"
            className="mt-2 grid grid-cols-2 gap-3 rounded-md border border-border-subtle bg-bg-inset/40 p-2.5"
          >
            <div>
              <Label htmlFor="daily-min-vram">全局最低显存 (GB)</Label>
              <Input
                id="daily-min-vram"
                type="number"
                min={0}
                step={1}
                placeholder="不限制"
                className="mono-num"
                value={globalVramGb === 0 ? '' : globalVramGb}
                onChange={(e) => {
                  const raw = e.target.value.trim()
                  onUpdatePolicy({
                    min_vram_mib: raw === '' ? 0 : gbToMib(Number(raw)),
                  })
                }}
              />
            </div>
            <div>
              <Label htmlFor="daily-retry-init">初始重试间隔 (秒)</Label>
              <Input
                id="daily-retry-init"
                type="number"
                min={10}
                className="mono-num"
                value={policy.retry.initial_seconds}
                onChange={(e) => {
                  const parsed = Number(e.target.value)
                  if (Number.isFinite(parsed) && parsed >= 10) {
                    onUpdatePolicy({
                      retry: { ...policy.retry, initial_seconds: Math.round(parsed) },
                    })
                  }
                }}
              />
            </div>
            <div>
              <Label htmlFor="daily-retry-cap">最大退避上限 (秒)</Label>
              <Input
                id="daily-retry-cap"
                type="number"
                min={30}
                className="mono-num"
                value={policy.retry.cap_seconds}
                onChange={(e) => {
                  const parsed = Number(e.target.value)
                  if (Number.isFinite(parsed) && parsed >= 30) {
                    onUpdatePolicy({
                      retry: { ...policy.retry, cap_seconds: Math.round(parsed) },
                    })
                  }
                }}
              />
            </div>
            <div>
              <Label htmlFor="daily-retry-mult">退避倍率</Label>
              <Input
                id="daily-retry-mult"
                type="number"
                min={1}
                max={5}
                step={0.1}
                className="mono-num"
                value={policy.retry.multiplier}
                onChange={(e) => {
                  const parsed = Number(e.target.value)
                  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 5) {
                    onUpdatePolicy({
                      retry: { ...policy.retry, multiplier: parsed },
                    })
                  }
                }}
              />
            </div>
          </div>
        ) : null}
      </div>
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
        title="调度策略参数 (Policy)"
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
                {tpl.name} ({tpl.kind})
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
              未覆盖自定义策略（<code className="mono-num text-text-secondary">policy: null</code>
              ）：触发时将自动继承「系统设置」中的默认 GPU 顺位与退避策略。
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
                <div className="mb-0.5 font-semibold">后端只读模式限制 (HTTP 501)</div>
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
