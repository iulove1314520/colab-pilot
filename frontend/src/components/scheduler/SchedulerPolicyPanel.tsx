import { Play, RotateCcw, ShieldCheck } from 'lucide-react'
import { AutoDeployTemplateField } from '@/components/scheduler/AutoDeployTemplateField'
import {
  PolicyAdvancedFieldsSection,
  PolicyTimingBudgetFields,
} from '@/components/scheduler/PolicyNumericFields'
import { PreflightResultCard } from '@/components/scheduler/PreflightResultCard'
import type { BoundTemplateIssue } from '@/components/scheduler/templateSelectionUtils'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Label, SelectField } from '@/components/ui/Input'
import { ACCOUNT_STATUS_BADGE } from '@/lib/domainLabels'
import type { SchedulerFormDraft } from '@/stores/draftStore'
import type { Account, Policy, Preflight, Template } from '@/types/api'

const SCHEDULER_ADVANCED_IDS = {
  section: 'advanced-policy-section',
  minVram: 'global-vram',
  retryInit: 'retry-init',
  retryCap: 'retry-cap',
  retryMult: 'retry-mult',
} as const

interface SchedulerPolicyPanelProps {
  draft: SchedulerFormDraft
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
  deployableTemplates,
  draftTemplateCount,
  templateIssue,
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
    <Panel
      data-testid="scheduler-policy-panel"
      className="lg:sticky lg:top-[calc(4.5rem+env(safe-area-inset-top))] lg:max-h-[calc(100dvh-5rem-env(safe-area-inset-top))] lg:overflow-y-auto"
    >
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

        <PolicyTimingBudgetFields
          policy={draft.policy}
          onUpdatePolicy={onUpdatePolicy}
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
          ids={SCHEDULER_ADVANCED_IDS}
          title="高级策略 (重试退避与全局显存)"
          minVramPlaceholder="不限制（留空）"
          variant="default"
        />

        {/* Preflight Result Card (POST /api/v1/scheduler/preflight) */}
        {preflightResult ? <PreflightResultCard result={preflightResult} /> : null}

        <div className="grid grid-cols-1 gap-2 border-t border-border-subtle pt-3 sm:grid-cols-2">
          <Button
            variant="secondary"
            size="lg"
            disabled={
              draft.policy.priority.length === 0 || !activeAccountId || Boolean(templateIssue)
            }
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
              isTaskInFlight ||
              draft.policy.priority.length === 0 ||
              !activeAccountId ||
              Boolean(templateIssue)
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
