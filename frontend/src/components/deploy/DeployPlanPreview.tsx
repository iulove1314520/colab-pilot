import { FileCodeCorner } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Callout } from '@/components/ui/Callout'
import { formatErrorCode, STAGE_LABELS } from '@/lib/domainLabels'
import type { DeploymentPlan } from '@/types/api'

export interface DeployPlanPreviewProps {
  plan: DeploymentPlan
  isDirty: boolean
  isSessionUnclaimed: boolean
}

export function DeployPlanPreview({
  plan,
  isDirty,
  isSessionUnclaimed,
}: DeployPlanPreviewProps) {
  return (
    <div className="rounded-md border border-border-default bg-bg-inset p-3.5 text-xs space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-text-primary">
          <FileCodeCorner className="h-3.5 w-3.5 text-accent-text" />
          <span>部署计划预览</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {plan.simulation_only ? (
            <Badge tone="warn">仅模拟预览</Badge>
          ) : null}
          {!plan.deployable ? (
            <Badge tone="danger">已阻断</Badge>
          ) : isSessionUnclaimed ? (
            <Badge tone="warn">需先接管实例</Badge>
          ) : (
            <Badge tone="active">可执行</Badge>
          )}
          {isDirty ? <Badge tone="warn">预览基于上次已保存版本</Badge> : null}
        </div>
      </div>

      {plan.blockers.length > 0 ? (
        <Callout tone="danger" size="sm" className="text-xs">
          阻断原因：{plan.blockers.map((code) => formatErrorCode(code)).join('、')}
        </Callout>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <div className="text-micro text-text-tertiary">
            所需模型与文件（部署时校验）
          </div>
          <div className="mono-num mt-1 text-text-secondary break-all">
            {plan.required_files.length > 0 ? plan.required_files.join(', ') : '无'}
          </div>
        </div>
        <div>
          <div className="text-micro text-text-tertiary">
            仅限实例本地访问的服务（不开放公网）
          </div>
          <div className="mono-num mt-1 text-text-primary">
            {plan.services.length > 0 ? plan.services.join(', ') : '无'}
          </div>
        </div>
      </div>

      {plan.skipped_stages.length > 0 ? (
        <div className="text-caption text-text-tertiary">
          预计跳过阶段：
          {plan.skipped_stages.map((s) => STAGE_LABELS[s] ?? s).join('、')}
        </div>
      ) : null}
    </div>
  )
}
