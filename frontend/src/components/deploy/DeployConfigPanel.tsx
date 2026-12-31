import { AlertTriangle, FileCode2, Rocket, RotateCcw, Save } from 'lucide-react'
import { Link } from 'react-router-dom'
import { SchemaForm } from '@/components/deploy/SchemaForm'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Input, Label, SelectField } from '@/components/ui/Input'
import { KIND_LABELS, STAGE_LABELS } from '@/lib/domainLabels'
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
  isDeploying: boolean
  onSelectSession: (sessionId: string) => void
  onSelectTemplate: (templateId: string) => void
  onResetToSaved: () => void
  onDraftNameChange: (name: string) => void
  onFormValuesChange: (values: Record<string, ScalarParamValue>) => void
  onSaveAsNewTemplate: () => void
  onUpdateTemplate: () => void
  onDeploy: () => void
}

function DeployPlanPreview({
  plan,
  isDirty,
}: {
  plan: DeploymentPlan
  isDirty: boolean
}) {
  return (
    <div className="rounded-md border border-border-default bg-bg-inset p-3.5 text-xs space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-text-primary">
          <FileCode2 className="h-3.5 w-3.5 text-accent" />
          <span>部署计划预览 (Plan)</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {plan.simulation_only ? (
            <Badge tone="warn">仅模拟预览 (simulation_only)</Badge>
          ) : null}
          <Badge tone={plan.deployable ? 'active' : 'danger'}>
            {plan.deployable ? '可执行' : '已阻断'}
          </Badge>
          {isDirty ? <Badge tone="warn">预览基于上次已保存版本</Badge> : null}
        </div>
      </div>

      {plan.blockers.length > 0 ? (
        <div className="rounded border border-status-danger/30 bg-status-danger-bg px-2.5 py-1.5 text-status-danger">
          阻断原因：{plan.blockers.join(', ')}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <div className="text-[10px] text-text-tertiary">
            预期路径 (required_files · 仅声明，非已检测)
          </div>
          <div className="mono-num mt-1 text-text-secondary break-all">
            {plan.required_files.length > 0 ? plan.required_files.join(', ') : '无'}
          </div>
        </div>
        <div>
          <div className="text-[10px] text-text-tertiary">
            回环服务目标 (services · 仅文本，无公网入口)
          </div>
          <div className="mono-num mt-1 text-text-primary">
            {plan.services.length > 0 ? plan.services.join(', ') : '无'}
          </div>
        </div>
      </div>

      {plan.skipped_stages.length > 0 ? (
        <div className="text-[11px] text-text-tertiary">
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
): string {
  if (!deployable) return '当前不可部署'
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
  isSavingTemplate,
  isUpdatingTemplate,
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
  | 'isDeploying'
  | 'onSaveAsNewTemplate'
  | 'onUpdateTemplate'
  | 'onDeploy'
>) {
  const deployLabel = getDeployButtonLabel(
    activeSchema.deployable,
    isCustomMode || isDirty,
    isMockProvider,
  )
  const canSave = activeSchema.can_save
  const deployDisabled =
    !activeSchema.deployable ||
    !selectedSessionId ||
    isSavingTemplate ||
    isUpdatingTemplate

  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle pt-3">
      <Button
        variant="secondary"
        size="md"
        disabled={!canSave || isUpdatingTemplate || isDeploying}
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
          disabled={!canSave || isSavingTemplate || isDeploying}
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
  isDeploying,
  onSelectSession,
  onSelectTemplate,
  onResetToSaved,
  onDraftNameChange,
  onFormValuesChange,
  onSaveAsNewTemplate,
  onUpdateTemplate,
  onDeploy,
}: DeployConfigPanelProps) {
  const showDraftNameInput = isCustomMode || isDirty
  const draftNamePlaceholder = selectedTemplate
    ? `例如：${selectedTemplate.name} (副本)`
    : `例如：${KIND_LABELS[activeSchema.kind]} 生产配置`

  return (
    <Panel>
      <PanelHeader
        title={`参数配置 · ${KIND_LABELS[activeSchema.kind]}`}
        description="依据 JSON Schema 2020-12 动态渲染并校验，不含密钥或未知字段"
      />
      <PanelBody className="space-y-4">
        {!activeSchema.deployable ? (
          <div className="flex items-start gap-2 rounded-md border border-status-warn/30 bg-status-warn-bg px-3 py-2 text-xs text-status-warn">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              <strong className="font-mono">{activeSchema.kind}</strong> 当前标记为{' '}
              <code className="font-mono">deployable=false</code>：仅支持校验并保存为模板草稿，不可执行部署。
            </span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="dep-session">目标运行实例（仅 pilot 实例）</Label>
            {activePilotSessions.length === 0 ? (
              <div className="flex items-center justify-between rounded-md border border-status-warn/30 bg-status-warn-bg px-3 py-2 text-xs text-status-warn">
                <span>无可用 pilot 实例</span>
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
                    {s.id} ({s.gpu ?? '未知'} · {s.status})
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
        {templatePlan ? <DeployPlanPreview plan={templatePlan} isDirty={isDirty} /> : null}

        <DeployActionBar
          activeSchema={activeSchema}
          selectedSessionId={selectedSessionId}
          selectedTemplate={selectedTemplate}
          isCustomMode={isCustomMode}
          isDirty={isDirty}
          isMockProvider={isMockProvider}
          isSavingTemplate={isSavingTemplate}
          isUpdatingTemplate={isUpdatingTemplate}
          isDeploying={isDeploying}
          onSaveAsNewTemplate={onSaveAsNewTemplate}
          onUpdateTemplate={onUpdateTemplate}
          onDeploy={onDeploy}
        />
      </PanelBody>
    </Panel>
  )
}
