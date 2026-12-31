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
import { NumberInput } from '@/components/ui/NumberInput'
import { ACCOUNT_STATUS_BADGE, KIND_LABELS } from '@/lib/domainLabels'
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
        <NumberInput
          id="global-vram"
          min={0}
          step={1}
          fallback={0}
          integer
          zeroAsEmpty
          placeholder="不限制（留空）"
          className="mono-num"
          value={globalVramGb}
          onValueChange={(gb) => onUpdatePolicy({ min_vram_mib: gbToMib(gb) })}
        />
      </div>
      <div>
        <Label htmlFor="retry-init">初始重试间隔 (秒)</Label>
        <NumberInput
          id="retry-init"
          min={10}
          integer
          className="mono-num"
          value={policy.retry.initial_seconds}
          onValueChange={(next) =>
            onUpdatePolicy({
              retry: {
                ...policy.retry,
                initial_seconds: next,
              },
            })
          }
        />
      </div>
      <div>
        <Label htmlFor="retry-cap">最大退避上限 (秒)</Label>
        <NumberInput
          id="retry-cap"
          min={30}
          integer
          className="mono-num"
          value={policy.retry.cap_seconds}
          onValueChange={(next) =>
            onUpdatePolicy({
              retry: {
                ...policy.retry,
                cap_seconds: next,
              },
            })
          }
        />
      </div>
      <div>
        <Label htmlFor="retry-mult">退避倍率</Label>
        <NumberInput
          id="retry-mult"
          min={1}
          max={5}
          step={0.1}
          className="mono-num"
          value={policy.retry.multiplier}
          onValueChange={(next) =>
            onUpdatePolicy({
              retry: {
                ...policy.retry,
                multiplier: next,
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

  return (
    <Panel className="sticky top-18">
      <PanelHeader
        title="调度策略参数"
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
                  {a.email ?? a.id}（{ACCOUNT_STATUS_BADGE[a.status].label}）
                </option>
              ))
            )}
          </SelectField>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <Label htmlFor="max-wait">最大等待时间 (分钟)</Label>
            <NumberInput
              id="max-wait"
              min={1}
              step={10}
              integer
              className="mono-num"
              value={waitMinutes}
              onValueChange={(minutes) =>
                onUpdatePolicy({ max_wait_seconds: minutesToSeconds(minutes) })
              }
            />
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {WAIT_PRESETS.map((preset) => {
                const isActive = waitMinutes === preset.minutes
                return (
                  <button
                    key={preset.minutes}
                    type="button"
                    onClick={() => {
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
                {tpl.name}（{KIND_LABELS[tpl.kind]}）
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
            预检调度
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
