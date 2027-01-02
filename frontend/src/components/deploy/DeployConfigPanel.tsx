import { TriangleAlert } from 'lucide-react'
import { Link } from 'react-router'
import { DeployActionBar } from '@/components/deploy/DeployActionBar'
import { DeployPlanPreview } from '@/components/deploy/DeployPlanPreview'
import { DirtyTemplateBanner } from '@/components/deploy/DirtyTemplateBanner'
import type { DirtyDeployMode } from '@/components/deploy/deployFlow'
import { SchemaForm } from '@/components/deploy/SchemaForm'
import { UnclaimedSessionBanner } from '@/components/deploy/UnclaimedSessionBanner'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Input, Label, SelectField } from '@/components/ui/Input'
import { KIND_LABELS, SESSION_STATE_BADGE } from '@/lib/domainLabels'
import type {
  DeploymentPlan,
  PluginSchema,
  ScalarParamValue,
  Session,
  Template,
} from '@/types/api'

export interface DeployConfigSchemaProps {
  activeSchema: PluginSchema
  isMockProvider: boolean
}

export interface DeployConfigSessionProps {
  activePilotSessions: Session[]
  selectedSessionId: string
  selectedSession: Session | null
  fallbackNotice?: string | null
}

export interface DeployConfigDraftProps {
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
}

export interface DeployConfigActionsProps {
  onSelectSession: (sessionId: string) => void
  onSelectTemplate: (templateId: string) => void
  onResetToSaved: () => void
  onDraftNameChange: (name: string) => void
  onFormValuesChange: (values: Record<string, ScalarParamValue>) => void
  onSaveAsNewTemplate: () => void
  onUpdateTemplate: () => void
  onClaimSession: () => void
  onDeploy: (dirtyMode?: DirtyDeployMode) => void
}

export interface DeployConfigPendingProps {
  isSavingTemplate: boolean
  isUpdatingTemplate: boolean
  isClaimingSession: boolean
  isDeploying: boolean
  pendingDeployMode?: DirtyDeployMode | null
}

export interface DeployConfigPanelProps {
  schema: DeployConfigSchemaProps
  session: DeployConfigSessionProps
  draft: DeployConfigDraftProps
  actions: DeployConfigActionsProps
  pending: DeployConfigPendingProps
}

function DraftNameField({
  isCustomMode,
  draftName,
  placeholder,
  onChange,
}: {
  isCustomMode: boolean
  draftName: string
  placeholder: string
  onChange: (name: string) => void
}) {
  return (
    <div className="pt-1">
      <Label htmlFor="dep-draft-name">
        {isCustomMode ? '新模板名称（保存草稿或部署时使用）' : '新模板名称（另存为新模板时使用）'}
      </Label>
      <Input
        id="dep-draft-name"
        placeholder={placeholder}
        value={draftName}
        onChange={(e) => onChange(e.target.value)}
      />
      {!isCustomMode ? (
        <p className="mt-1.5 text-caption text-text-tertiary">
          填写名称后点击「另存为新模板并部署」，不会覆盖原模板
        </p>
      ) : null}
    </div>
  )
}

export function DeployConfigPanel({
  schema,
  session,
  draft,
  actions,
  pending,
}: DeployConfigPanelProps) {
  const { activeSchema, isMockProvider } = schema
  const {
    activePilotSessions,
    selectedSessionId,
    selectedSession,
    fallbackNotice = null,
  } = session
  const {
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
  } = draft
  const isSessionUnclaimed = selectedSession?.status === 'unclaimed'
  const showDraftNameInput = isCustomMode || isDirty
  const draftNamePlaceholder = selectedTemplate
    ? `例如：${selectedTemplate.name} (副本)`
    : `例如：${KIND_LABELS[activeSchema.kind]} 生产配置`

  return (
    <Panel className="flex h-full flex-col">
      <PanelHeader
        title={`参数配置 · ${KIND_LABELS[activeSchema.kind]}`}
        description="调整应用运行参数，可直接部署或保存为模板复用"
      />
      <PanelBody className="flex flex-1 flex-col justify-between gap-4">
        <div className="space-y-3.5">
          {!activeSchema.deployable ? (
            <Callout tone="warn" icon={<TriangleAlert className="h-3.5 w-3.5" />}>
              <strong>{KIND_LABELS[activeSchema.kind]}</strong> 当前暂不支持直接部署：仅支持校验并保存为模板草稿。
            </Callout>
          ) : null}

          {fallbackNotice ? (
            <Callout tone="warn" role="status" icon={<TriangleAlert className="h-3.5 w-3.5" />}>
              {fallbackNotice}
            </Callout>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="dep-session">目标运行实例（仅托管实例）</Label>
              {activePilotSessions.length === 0 ? (
                <Callout tone="warn" action={<Button asChild variant="outline" size="sm"><Link to="/scheduler">去申请</Link></Button>}>
                  无可用托管实例
                </Callout>
              ) : (
                <SelectField
                  id="dep-session"
                  value={selectedSessionId}
                  onChange={(e) => actions.onSelectSession(e.target.value)}
                >
                  {activePilotSessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.gpu ?? '未知'} · {SESSION_STATE_BADGE[s.status].label} · {s.id.slice(0, 8)}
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
                onChange={(e) => actions.onSelectTemplate(e.target.value)}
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
              isClaiming={pending.isClaimingSession}
              isDeploying={pending.isDeploying}
              onClaim={actions.onClaimSession}
            />
          ) : null}

          {selectedTemplate && isDirty ? (
            <DirtyTemplateBanner
              templateName={selectedTemplate.name}
              onReset={actions.onResetToSaved}
            />
          ) : null}

          <SchemaForm
            schema={activeSchema.parameters_schema}
            values={formValues}
            errors={formErrors}
            dirtyKeys={dirtyKeys}
            idPrefix={`deploy-${activeSchema.kind}`}
            onChange={actions.onFormValuesChange}
          />

          {/* Template Plan Preview (GET /api/v1/templates/{id}/plan) */}
          {templatePlan ? (
            <DeployPlanPreview
              plan={templatePlan}
              isDirty={isDirty}
              isSessionUnclaimed={isSessionUnclaimed}
            />
          ) : null}

          {showDraftNameInput ? (
            <DraftNameField
              isCustomMode={isCustomMode}
              draftName={draftName}
              placeholder={draftNamePlaceholder}
              onChange={actions.onDraftNameChange}
            />
          ) : null}
        </div>
        <DeployActionBar
          activeSchema={activeSchema}
          selectedSessionId={selectedSessionId}
          selectedTemplate={selectedTemplate}
          isCustomMode={isCustomMode}
          isDirty={isDirty}
          isMockProvider={isMockProvider}
          isSessionUnclaimed={isSessionUnclaimed}
          isSavingTemplate={pending.isSavingTemplate}
          isUpdatingTemplate={pending.isUpdatingTemplate}
          isClaimingSession={pending.isClaimingSession}
          isDeploying={pending.isDeploying}
          pendingDeployMode={pending.pendingDeployMode}
          onSaveAsNewTemplate={actions.onSaveAsNewTemplate}
          onUpdateTemplate={actions.onUpdateTemplate}
          onDeploy={actions.onDeploy}
        />
      </PanelBody>
    </Panel>
  )
}
