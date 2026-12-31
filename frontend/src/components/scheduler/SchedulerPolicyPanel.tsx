import * as React from 'react'
import { ChevronRight, Play, RotateCcw, ShieldCheck } from 'lucide-react'
import { PreflightResultCard } from '@/components/scheduler/PreflightResultCard'
import {
  formatAdvancedPolicySummary,
  gbToMib,
  mibToGb,
  minutesToSeconds,
  secondsToMinutes,
  WAIT_PRESETS,
} from '@/components/scheduler/schedulerUnits'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Input, Label, SelectField } from '@/components/ui/Input'
import { cn } from '@/lib/utils'
import type { SchedulerFormDraft } from '@/stores/draftStore'
import type { Account, Policy, Preflight, Template } from '@/types/api'

interface SchedulerPolicyPanelProps {
  draft: SchedulerFormDraft
  hasLastSubmitted: boolean
  accounts: Account[]
  activeAccountId: string
  templates: Template[]
  preflightResult: Preflight | null
  isTaskInFlight: boolean
  isPreflighting: boolean
  isStarting: boolean
  onRestoreLastSubmitted: () => void
  onUpdateDraft: (patch: Partial<SchedulerFormDraft>) => void
  onUpdatePolicy: (patch: Partial<Policy>) => void
  onPreflight: () => void
  onStart: () => void
}

interface NumericPolicyInputProps {
  id: string
  value: number
  min: number
  max?: number
  step?: number
  onCommit: (next: number) => void
}

function NumericPolicyInput({
  id,
  value,
  min,
  max,
  step,
  onCommit,
}: NumericPolicyInputProps) {
  const [editingText, setEditingText] = React.useState<string | null>(null)
  const displayValue = editingText ?? String(value)

  const handleChange = (raw: string) => {
    const trimmed = raw.trim()
    if (trimmed === '') {
      setEditingText('')
      return
    }
    const parsed = Number(trimmed)
    const withinMax = max === undefined || parsed <= max
    if (Number.isFinite(parsed) && parsed >= min && withinMax) {
      setEditingText(null)
      onCommit(parsed)
      return
    }
    setEditingText(raw)
  }

  return (
    <Input
      id={id}
      type="number"
      min={min}
      max={max}
      step={step}
      className="mono-num"
      value={displayValue}
      onChange={(e) => handleChange(e.target.value)}
      onBlur={() => setEditingText(null)}
    />
  )
}

interface AdvancedPolicyFieldsProps {
  policy: Policy
  onUpdatePolicy: (patch: Partial<Policy>) => void
}

function AdvancedPolicyFields({ policy, onUpdatePolicy }: AdvancedPolicyFieldsProps) {
  const globalVramGb = mibToGb(policy.min_vram_mib)

  return (
    <div
      id="advanced-policy-section"
      className="grid grid-cols-2 gap-3 rounded-lg border border-border-subtle bg-bg-subtle/40 p-3"
    >
      <div>
        <Label htmlFor="global-vram">全局最低显存 (GB)</Label>
        <Input
          id="global-vram"
          type="number"
          min={0}
          step={1}
          placeholder="不限制（留空）"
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
        <Label htmlFor="retry-init">初始重试间隔 (秒)</Label>
        <NumericPolicyInput
          id="retry-init"
          min={10}
          value={policy.retry.initial_seconds}
          onCommit={(next) =>
            onUpdatePolicy({
              retry: {
                ...policy.retry,
                initial_seconds: Math.max(10, Math.round(next)),
              },
            })
          }
        />
      </div>
      <div>
        <Label htmlFor="retry-cap">最大退避上限 (秒)</Label>
        <NumericPolicyInput
          id="retry-cap"
          min={30}
          value={policy.retry.cap_seconds}
          onCommit={(next) =>
            onUpdatePolicy({
              retry: {
                ...policy.retry,
                cap_seconds: Math.max(30, Math.round(next)),
              },
            })
          }
        />
      </div>
      <div>
        <Label htmlFor="retry-mult">退避倍率</Label>
        <NumericPolicyInput
          id="retry-mult"
          min={1}
          max={5}
          step={0.1}
          value={policy.retry.multiplier}
          onCommit={(next) =>
            onUpdatePolicy({
              retry: {
                ...policy.retry,
                multiplier: Math.max(1, next),
              },
            })
          }
        />
      </div>
    </div>
  )
}

export function SchedulerPolicyPanel({
  draft,
  hasLastSubmitted,
  accounts,
  activeAccountId,
  templates,
  preflightResult,
  isTaskInFlight,
  isPreflighting,
  isStarting,
  onRestoreLastSubmitted,
  onUpdateDraft,
  onUpdatePolicy,
  onPreflight,
  onStart,
}: SchedulerPolicyPanelProps) {
  const [advancedOpen, setAdvancedOpen] = React.useState(false)
  const waitMinutes = secondsToMinutes(draft.policy.max_wait_seconds)
  const [editingWaitText, setEditingWaitText] = React.useState<string | null>(null)

  const waitInputValue = editingWaitText ?? String(waitMinutes)

  const handleWaitMinutesChange = (raw: string) => {
    const trimmed = raw.trim()
    if (trimmed === '') {
      setEditingWaitText('')
      return
    }
    const parsed = Number(trimmed)
    if (Number.isFinite(parsed) && parsed >= 1) {
      setEditingWaitText(null)
      onUpdatePolicy({ max_wait_seconds: minutesToSeconds(parsed) })
      return
    }
    setEditingWaitText(raw)
  }

  const handleWaitMinutesBlur = () => {
    setEditingWaitText(null)
  }

  return (
    <Panel className="sticky top-18">
      <PanelHeader
        title="调度策略参数 (Policy)"
        description="自动保存非敏感草稿；自动停止与费用上限由系统设置统一管控"
        action={
          hasLastSubmitted ? (
            <Button variant="ghost" size="sm" onClick={onRestoreLastSubmitted}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              恢复上次
            </Button>
          ) : null
        }
      />
      <PanelBody className="space-y-4">
        <div>
          <Label htmlFor="sched-account">使用账号</Label>
          <SelectField
            id="sched-account"
            value={activeAccountId}
            onChange={(e) => onUpdateDraft({ accountId: e.target.value })}
          >
            {accounts.length === 0 ? (
              <option value="">暂无已连接账号</option>
            ) : (
              accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.email ?? a.id} ({a.status})
                </option>
              ))
            )}
          </SelectField>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="max-wait">最大等待时间 (分钟)</Label>
            <Input
              id="max-wait"
              type="number"
              min={1}
              step={10}
              className="mono-num"
              value={waitInputValue}
              onChange={(e) => handleWaitMinutesChange(e.target.value)}
              onBlur={handleWaitMinutesBlur}
            />
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {WAIT_PRESETS.map((preset) => {
                const isActive = waitMinutes === preset.minutes
                return (
                  <button
                    key={preset.minutes}
                    type="button"
                    onClick={() => {
                      setEditingWaitText(null)
                      onUpdatePolicy({
                        max_wait_seconds: minutesToSeconds(preset.minutes),
                      })
                    }}
                    className={cn(
                      'cursor-pointer rounded border px-2 py-0.5 text-[11px] transition-colors',
                      isActive
                        ? 'border-accent bg-accent-muted font-medium text-accent'
                        : 'border-border-subtle bg-bg-subtle/60 text-text-secondary hover:text-text-primary',
                    )}
                  >
                    {preset.label}
                  </button>
                )
              })}
            </div>
          </div>
          <div>
            <Label htmlFor="max-cu-rate">最高费率 (CU/h)</Label>
            <Input
              id="max-cu-rate"
              type="number"
              min={0}
              step={0.5}
              placeholder="不限制（留空）"
              className="mono-num"
              value={draft.policy.max_cu_per_hour ?? ''}
              onChange={(e) =>
                onUpdatePolicy({
                  max_cu_per_hour: e.target.value === '' ? null : Number(e.target.value),
                })
              }
            />
          </div>
        </div>

        <div>
          <Label htmlFor="sched-tpl">申请成功后自动部署模板</Label>
          <SelectField
            id="sched-tpl"
            value={draft.templateId ?? ''}
            onChange={(e) => onUpdateDraft({ templateId: e.target.value || null })}
          >
            <option value="">不自动部署</option>
            {templates.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name} ({tpl.kind})
              </option>
            ))}
          </SelectField>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            aria-expanded={advancedOpen}
            aria-controls="advanced-policy-section"
            onClick={() => setAdvancedOpen((prev) => !prev)}
            className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-border-default bg-bg-subtle/60 px-3 py-2.5 text-left transition-colors hover:bg-bg-subtle"
          >
            <div className="min-w-0">
              <div className="text-xs font-medium text-text-primary">
                高级策略 (重试退避与全局显存)
              </div>
              <div className="mt-0.5 truncate text-[11px] text-text-tertiary">
                {formatAdvancedPolicySummary(draft.policy)}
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
            <AdvancedPolicyFields
              policy={draft.policy}
              onUpdatePolicy={onUpdatePolicy}
            />
          ) : null}
        </div>

        {/* Preflight Result Card (POST /api/v1/scheduler/preflight) */}
        {preflightResult ? <PreflightResultCard result={preflightResult} /> : null}

        <div className="grid grid-cols-1 gap-2 border-t border-border-subtle pt-3 sm:grid-cols-2">
          <Button
            variant="secondary"
            size="lg"
            disabled={draft.policy.priority.length === 0 || !activeAccountId}
            loading={isPreflighting}
            onClick={onPreflight}
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            预检调度 (Preflight)
          </Button>
          <Button
            variant="primary"
            size="lg"
            disabled={
              isTaskInFlight || draft.policy.priority.length === 0 || !activeAccountId
            }
            loading={isStarting}
            onClick={onStart}
          >
            <Play className="h-4 w-4" aria-hidden="true" />
            {isTaskInFlight ? '调度进行中' : '开始自动调度申请 GPU'}
          </Button>
        </div>
      </PanelBody>
    </Panel>
  )
}
