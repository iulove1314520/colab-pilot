import { Play, RotateCcw, ShieldCheck } from 'lucide-react'
import { PreflightResultCard } from '@/components/scheduler/PreflightResultCard'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Input, Label, SelectField } from '@/components/ui/Input'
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
  return (
    <Panel className="sticky top-18">
      <PanelHeader
        title="调度策略参数 (Policy)"
        description="自动保存非敏感草稿；自动停止与费用上限由系统设置统一管控"
        action={
          hasLastSubmitted ? (
            <Button variant="ghost" size="sm" onClick={onRestoreLastSubmitted}>
              <RotateCcw className="h-3.5 w-3.5" />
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
            <Label htmlFor="global-vram">全局最低显存 (MiB)</Label>
            <Input
              id="global-vram"
              type="number"
              min={0}
              step={1024}
              className="mono-num"
              value={draft.policy.min_vram_mib}
              onChange={(e) =>
                onUpdatePolicy({
                  min_vram_mib: Math.max(0, Number(e.target.value) || 0),
                })
              }
            />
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
          <div>
            <Label htmlFor="max-wait">最大等待时间 (秒)</Label>
            <Input
              id="max-wait"
              type="number"
              min={60}
              step={300}
              className="mono-num"
              value={draft.policy.max_wait_seconds}
              onChange={(e) =>
                onUpdatePolicy({
                  max_wait_seconds: Math.max(60, Number(e.target.value) || 7200),
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="retry-init">初始重试间隔 (秒)</Label>
            <Input
              id="retry-init"
              type="number"
              min={10}
              className="mono-num"
              value={draft.policy.retry.initial_seconds}
              onChange={(e) =>
                onUpdatePolicy({
                  retry: {
                    ...draft.policy.retry,
                    initial_seconds: Math.max(10, Number(e.target.value) || 60),
                  },
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="retry-cap">最大退避上限 (秒)</Label>
            <Input
              id="retry-cap"
              type="number"
              min={30}
              className="mono-num"
              value={draft.policy.retry.cap_seconds}
              onChange={(e) =>
                onUpdatePolicy({
                  retry: {
                    ...draft.policy.retry,
                    cap_seconds: Math.max(30, Number(e.target.value) || 180),
                  },
                })
              }
            />
          </div>
          <div>
            <Label htmlFor="retry-mult">退避倍率</Label>
            <Input
              id="retry-mult"
              type="number"
              min={1}
              max={5}
              step={0.1}
              className="mono-num"
              value={draft.policy.retry.multiplier}
              onChange={(e) =>
                onUpdatePolicy({
                  retry: {
                    ...draft.policy.retry,
                    multiplier: Math.max(1, Number(e.target.value) || 2),
                  },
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
            <ShieldCheck className="h-4 w-4" />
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
            <Play className="h-4 w-4" />
            {isTaskInFlight ? '调度进行中' : '开始自动调度申请 GPU'}
          </Button>
        </div>
      </PanelBody>
    </Panel>
  )
}
