import * as React from 'react'
import { FileCodeCorner, Rocket, RotateCcw, Save, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router'
import { SchemaForm } from '@/components/deploy/SchemaForm'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Input, Label, SelectField } from '@/components/ui/Input'
import {
  formatErrorCode,
  KIND_LABELS,
  SESSION_STATE_BADGE,
  STAGE_LABELS,
} from '@/lib/domainLabels'
import type {
  DeploymentPlan,
  PluginSchema,
  ScalarParamValue,
  Session,
  Template,
} from '@/types/api'

interface DeployConfigPanelProps {
  activeSchema: PluginSchema
  activePilotSessions: Session[]
  selectedSessionId: string
  selectedSession: Session | null
  sessionFallbackNotice?: string | null
  matchingTemplates: Template[]
  selectedTemplateId: string
  selectedTemplate: Template | null
  isCustomMode: boolean
  isDirty: boolean
  dirtyKeys: ReadonlySet<string>
  templatePlan: DeploymentPlan | undefined
  draftName: string
  formValues: Record<string, ScalarParamValue>
  formErrors: Record<string, string>
  isMockProvider: boolean
  isSavingTemplate: boolean
  isUpdatingTemplate: boolean
  isClaimingSession: boolean
  isDeploying: boolean
  onSelectSession: (sessionId: string) => void
  onSelectTemplate: (templateId: string) => void
  onResetToSaved: () => void
  onDraftNameChange: (name: string) => void
  onFormValuesChange: (values: Record<string, ScalarParamValue>) => void
  onSaveAsNewTemplate: () => void
  onUpdateTemplate: () => void
  onClaimSession: () => void
  onDeploy: () => void
}

function formatClaimDeadlineSuffix(claimBy: string | null | undefined, nowMs: number): string {
  if (!claimBy) return ''
  const targetMs = new Date(claimBy).getTime()
  if (Number.isNaN(targetMs)) return ''
  const remainingMs = targetMs - nowMs
  if (remainingMs <= 0) {
    return '（接管窗口已过期，如接管失败请重新申请实例）'
  }
  if (remainingMs < 60_000) {
    return '（剩余接管时间不足 1 分钟）'
  }
  const minutes = Math.ceil(remainingMs / 60_000)
  return `（剩余接管时间 ${minutes} 分钟）`
}

function UnclaimedSessionBanner({
  claimBy,
  isClaiming,
  isDeploying,
  onClaim,
}: {
  claimBy: string | null | undefined
  isClaiming: boolean
  isDeploying: boolean
  onClaim: () => void
}) {
  const [nowMs, setNowMs] = React.useState(() => Date.now())

  React.useEffect(() => {
    if (!claimBy) return
    const id = setInterval(() => setNowMs(Date.now()), 15_000)
    return () => clearInterval(id)
  }, [claimBy])

  const deadlineSuffix = formatClaimDeadlineSuffix(claimBy, nowMs)

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-warn/30 bg-status-warn-bg px-3 py-2 text-xs text-status-warn"
    >
      <div className="flex items-center gap-2">
        <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>当前实例处于待接管状态，需先接管后才能部署{deadlineSuffix}</span>
      </div>
      <Button
        variant="outline"
        size="sm"
        loading={isClaiming}
        disabled={isDeploying}
        onClick={onClaim}
        className="shrink-0 border-status-warn/40 text-status-warn hover:bg-status-warn/15"
      >
        立即接管
      </Button>
    </div>
  )
}

function DeployPlanPreview({
  plan,
  isDirty,
  isSessionUnclaimed,
}: {
  plan: DeploymentPlan
  isDirty: boolean
  isSessionUnclaimed: boolean
}) {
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
        <div className="rounded border border-status-danger/30 bg-status-danger-bg px-2.5 py-1.5 text-status-danger">
          阻断原因：{plan.blockers.map((code) => formatErrorCode(code)).join('、')}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <div className="text-micro text-text-tertiary">
            预期文件（仅声明，非已检测）
          </div>
          <div className="mono-num mt-1 text-text-secondary break-all">
            {plan.required_files.length > 0 ? plan.required_files.join(', ') : '无'}
          </div>
        </div>
        <div>
          <div className="text-micro text-text-tertiary">
            本地回环服务（仅文本，无公网入口）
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

function getDeployButtonLabel(
  deployable: boolean,
  needsSaveBeforeDeploy: boolean,
  isMockProvider: boolean,
  isSessionUnclaimed: boolean,
): string {
  if (!deployable) return '当前不可部署'
  if (isSessionUnclaimed) {
    if (needsSaveBeforeDeploy) {
      return isMockProvider ? '接管、保存并开始模拟部署' : '接管、保存并开始部署'
    }
    return isMockProvider ? '接管并开始模拟部署' : '接管并开始部署'
  }
  if (needsSaveBeforeDeploy) {
    return isMockProvider ? '保存并开始模拟部署' : '保存并开始部署'
  }
  return isMockProvider ? '开始模拟部署' : '开始部署'
}

function DirtyTemplateBanner({
  templateName,
  onReset,
}: {
  templateName: string
  onReset: () => void
}) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-status-warn/30 bg-status-warn-bg px-3 py-2 text-xs text-status-warn"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-status-warn"
          aria-hidden="true"
        />
        <span>已基于「{templateName}」修改参数（未保存）</span>
        <Badge tone="warn">已修改</Badge>
      </div>
      <button
        type="button"
        onClick={onReset}
        className="inline-flex items-center gap-1 text-xs font-medium text-status-warn underline underline-offset-2 hover:opacity-85 cursor-pointer"
      >
        <RotateCcw className="h-3 w-3" />
        恢复模板默认值
      </button>
    </div>
  )
}

function DeployActionBar({
  activeSchema,
  selectedSessionId,
  selectedTemplate,
  isCustomMode,
  isDirty,
  isMockProvider,
  isSessionUnclaimed,
  isSavingTemplate,
  isUpdatingTemplate,
  isClaimingSession,
  isDeploying,
  onSaveAsNewTemplate,
  onUpdateTemplate,
  onDeploy,
}: Pick<
  DeployConfigPanelProps,
  | 'activeSchema'
  | 'selectedSessionId'
  | 'selectedTemplate'
  | 'isCustomMode'
  | 'isDirty'
  | 'isMockProvider'
  | 'isSavingTemplate'
  | 'isUpdatingTemplate'
  | 'isClaimingSession'
  | 'isDeploying'
  | 'onSaveAsNewTemplate'
  | 'onUpdateTemplate'
  | 'onDeploy'
> & { isSessionUnclaimed: boolean }) {
  const deployLabel = getDeployButtonLabel(
    activeSchema.deployable,
    isCustomMode || isDirty,
    isMockProvider,
    isSessionUnclaimed,
  )
  const canSave = activeSchema.can_save
  const deployDisabled =
    !activeSchema.deployable ||
    !selectedSessionId ||
    isSavingTemplate ||
    isUpdatingTemplate ||
    isClaimingSession

  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle pt-3">
      <Button
        variant="secondary"
        size="md"
        disabled={!canSave || isUpdatingTemplate || isClaimingSession || isDeploying}
        loading={isSavingTemplate}
        onClick={onSaveAsNewTemplate}
      >
        <Save className="h-3.5 w-3.5" />
        {isCustomMode ? '保存为模板草稿' : '另存为新模板'}
      </Button>
      {selectedTemplate && isDirty ? (
        <Button
          variant="secondary"
          size="md"
          disabled={!canSave || isSavingTemplate || isClaimingSession || isDeploying}
          loading={isUpdatingTemplate}
          onClick={onUpdateTemplate}
        >
          更新模板
        </Button>
      ) : null}
      <Button
        variant="primary"
        size="md"
        disabled={deployDisabled}
        loading={isDeploying}
        onClick={onDeploy}
      >
        <Rocket className="h-3.5 w-3.5" />
        {deployLabel}
      </Button>
    </div>
  )
}

export function DeployConfigPanel({
  activeSchema,
  activePilotSessions,
  selectedSessionId,
  selectedSession,
  sessionFallbackNotice = null,
  matchingTemplates,
  selectedTemplateId,
  selectedTemplate,
  isCustomMode,
  isDirty,
  dirtyKeys,
  templatePlan,
  draftName,
  formValues,
  formErrors,
  isMockProvider,
  isSavingTemplate,
  isUpdatingTemplate,
  isClaimingSession,
  isDeploying,
  onSelectSession,
  onSelectTemplate,
  onResetToSaved,
  onDraftNameChange,
  onFormValuesChange,
  onSaveAsNewTemplate,
  onUpdateTemplate,
  onClaimSession,
  onDeploy,
}: DeployConfigPanelProps) {
  const isSessionUnclaimed = selectedSession?.status === 'unclaimed'
  const showDraftNameInput = isCustomMode || isDirty
  const draftNamePlaceholder = selectedTemplate
    ? `例如：${selectedTemplate.name} (副本)`
    : `例如：${KIND_LABELS[activeSchema.kind]} 生产配置`

  return (
    <Panel>
      <PanelHeader
        title={`参数配置 · ${KIND_LABELS[activeSchema.kind]}`}
        description="按应用参数规范动态渲染并校验，不含密钥或未知字段"
      />
      <PanelBody className="space-y-4">
        {!activeSchema.deployable ? (
          <div className="flex items-start gap-2 rounded-md border border-status-warn/30 bg-status-warn-bg px-3 py-2 text-xs text-status-warn">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              <strong>{KIND_LABELS[activeSchema.kind]}</strong> 当前暂不支持直接部署：仅支持校验并保存为模板草稿。
            </span>
          </div>
        ) : null}

        {sessionFallbackNotice ? (
          <div
            role="status"
            className="flex items-start gap-2 rounded-md border border-status-warn/30 bg-status-warn-bg px-3 py-2 text-xs text-status-warn"
          >
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{sessionFallbackNotice}</span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="dep-session">目标运行实例（仅托管实例）</Label>
            {activePilotSessions.length === 0 ? (
              <div className="flex items-center justify-between rounded-md border border-status-warn/30 bg-status-warn-bg px-3 py-2 text-xs text-status-warn">
                <span>无可用托管实例</span>
                <Button asChild variant="outline" size="sm">
                  <Link to="/scheduler">去申请</Link>
                </Button>
              </div>
            ) : (
              <SelectField
                id="dep-session"
                value={selectedSessionId}
                onChange={(e) => onSelectSession(e.target.value)}
              >
                {activePilotSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.id} ({s.gpu ?? '未知'} · {SESSION_STATE_BADGE[s.status].label})
                  </option>
                ))}
              </SelectField>
            )}
          </div>

          <div>
            <Label htmlFor="dep-saved-tpl">配置来源 / 已保存模板</Label>
            <SelectField
              id="dep-saved-tpl"
              value={selectedTemplateId}
              onChange={(e) => onSelectTemplate(e.target.value)}
            >
              <option value="">新建自定义配置</option>
              {matchingTemplates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </SelectField>
          </div>
        </div>

        {isSessionUnclaimed ? (
          <UnclaimedSessionBanner
            claimBy={selectedSession?.claim_by}
            isClaiming={isClaimingSession}
            isDeploying={isDeploying}
            onClaim={onClaimSession}
          />
        ) : null}

        {selectedTemplate && isDirty ? (
          <DirtyTemplateBanner
            templateName={selectedTemplate.name}
            onReset={onResetToSaved}
          />
        ) : null}

        {showDraftNameInput ? (
          <div>
            <Label htmlFor="dep-draft-name">
              {isCustomMode ? '新模板名称（保存草稿或部署时使用）' : '新模板名称（另存为新模板时使用）'}
            </Label>
            <Input
              id="dep-draft-name"
              placeholder={draftNamePlaceholder}
              value={draftName}
              onChange={(e) => onDraftNameChange(e.target.value)}
            />
          </div>
        ) : null}

        <SchemaForm
          schema={activeSchema.parameters_schema}
          values={formValues}
          errors={formErrors}
          dirtyKeys={dirtyKeys}
          idPrefix={`deploy-${activeSchema.kind}`}
          onChange={onFormValuesChange}
        />

        {/* Template Plan Preview (GET /api/v1/templates/{id}/plan) */}
        {templatePlan ? (
          <DeployPlanPreview
            plan={templatePlan}
            isDirty={isDirty}
            isSessionUnclaimed={isSessionUnclaimed}
          />
        ) : null}

        <DeployActionBar
          activeSchema={activeSchema}
          selectedSessionId={selectedSessionId}
          selectedTemplate={selectedTemplate}
          isCustomMode={isCustomMode}
          isDirty={isDirty}
          isMockProvider={isMockProvider}
          isSessionUnclaimed={isSessionUnclaimed}
          isSavingTemplate={isSavingTemplate}
          isUpdatingTemplate={isUpdatingTemplate}
          isClaimingSession={isClaimingSession}
          isDeploying={isDeploying}
          onSaveAsNewTemplate={onSaveAsNewTemplate}
          onUpdateTemplate={onUpdateTemplate}
          onDeploy={onDeploy}
        />
      </PanelBody>
    </Panel>
  )
}
