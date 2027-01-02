import { Rocket, Save } from 'lucide-react'
import type { DirtyDeployMode } from '@/components/deploy/deployFlow'
import { Button } from '@/components/ui/Button'
import type { PluginSchema, Template } from '@/types/api'

export interface DeployActionBarProps {
  activeSchema: PluginSchema
  selectedSessionId: string
  selectedTemplate: Template | null
  isCustomMode: boolean
  isDirty: boolean
  isMockProvider: boolean
  isSessionUnclaimed: boolean
  isSavingTemplate: boolean
  isUpdatingTemplate: boolean
  isClaimingSession: boolean
  isDeploying: boolean
  pendingDeployMode?: DirtyDeployMode | null
  onSaveAsNewTemplate: () => void
  onUpdateTemplate: () => void
  onDeploy: (dirtyMode?: DirtyDeployMode) => void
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

function DirtyTemplateActionBar({
  canSave,
  deployDisabled,
  isBusyOther,
  isSessionUnclaimed,
  isSavingTemplate,
  isDeploying,
  pendingDeployMode,
  onSaveAsNewTemplate,
  onDeploy,
}: {
  canSave: boolean
  deployDisabled: boolean
  isBusyOther: boolean
  isSessionUnclaimed: boolean
  isSavingTemplate: boolean
  isDeploying: boolean
  pendingDeployMode?: DirtyDeployMode | null
  onSaveAsNewTemplate: () => void
  onDeploy: (dirtyMode?: DirtyDeployMode) => void
}) {
  const updateDeployLabel = isSessionUnclaimed
    ? '接管、更新当前模板并部署'
    : '更新当前模板并部署'
  const saveAsNewDeployLabel = isSessionUnclaimed
    ? '接管、另存为新模板并部署'
    : '另存为新模板并部署'

  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle pt-3">
      <Button
        variant="ghost"
        size="md"
        disabled={!canSave || isBusyOther}
        loading={isSavingTemplate}
        onClick={onSaveAsNewTemplate}
      >
        仅保存副本
      </Button>
      <Button
        variant="secondary"
        size="md"
        disabled={deployDisabled || !canSave}
        loading={isDeploying && pendingDeployMode === 'update'}
        onClick={() => onDeploy('update')}
      >
        {updateDeployLabel}
      </Button>
      <Button
        variant="primary"
        size="md"
        disabled={deployDisabled || !canSave}
        loading={isDeploying && pendingDeployMode === 'save_as_new'}
        onClick={() => onDeploy('save_as_new')}
      >
        <Rocket className="h-3.5 w-3.5" />
        {saveAsNewDeployLabel}
      </Button>
    </div>
  )
}

function StandardDeployActionBar({
  canSave,
  deployDisabled,
  isCustomMode,
  showUpdateBtn,
  deployLabel,
  isSavingTemplate,
  isUpdatingTemplate,
  isClaimingSession,
  isDeploying,
  onSaveAsNewTemplate,
  onUpdateTemplate,
  onDeploy,
}: {
  canSave: boolean
  deployDisabled: boolean
  isCustomMode: boolean
  showUpdateBtn: boolean
  deployLabel: string
  isSavingTemplate: boolean
  isUpdatingTemplate: boolean
  isClaimingSession: boolean
  isDeploying: boolean
  onSaveAsNewTemplate: () => void
  onUpdateTemplate: () => void
  onDeploy: (dirtyMode?: DirtyDeployMode) => void
}) {
  const blockSave = !canSave || isClaimingSession || isDeploying
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle pt-3">
      <Button
        variant="secondary"
        size="md"
        disabled={blockSave || isUpdatingTemplate}
        loading={isSavingTemplate}
        onClick={onSaveAsNewTemplate}
      >
        <Save className="h-3.5 w-3.5" />
        {isCustomMode ? '保存为模板草稿' : '另存为新模板'}
      </Button>
      {showUpdateBtn ? (
        <Button
          variant="secondary"
          size="md"
          disabled={blockSave || isSavingTemplate}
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
        onClick={() => onDeploy()}
      >
        <Rocket className="h-3.5 w-3.5" />
        {deployLabel}
      </Button>
    </div>
  )
}

export function DeployActionBar(props: DeployActionBarProps) {
  const { activeSchema, selectedSessionId, selectedTemplate, isCustomMode, isDirty } = props
  const isActionBusy =
    props.isSavingTemplate || props.isUpdatingTemplate || props.isClaimingSession || props.isDeploying
  const deployDisabled = !activeSchema.deployable || !selectedSessionId || isActionBusy

  if (selectedTemplate && isDirty && activeSchema.deployable) {
    return (
      <DirtyTemplateActionBar
        canSave={activeSchema.can_save}
        deployDisabled={deployDisabled}
        isBusyOther={props.isUpdatingTemplate || props.isClaimingSession || props.isDeploying}
        isSessionUnclaimed={props.isSessionUnclaimed}
        isSavingTemplate={props.isSavingTemplate}
        isDeploying={props.isDeploying}
        pendingDeployMode={props.pendingDeployMode}
        onSaveAsNewTemplate={props.onSaveAsNewTemplate}
        onDeploy={props.onDeploy}
      />
    )
  }

  const deployLabel = getDeployButtonLabel(
    activeSchema.deployable,
    isCustomMode || isDirty,
    props.isMockProvider,
    props.isSessionUnclaimed,
  )

  return (
    <StandardDeployActionBar
      canSave={activeSchema.can_save}
      deployDisabled={deployDisabled}
      isCustomMode={isCustomMode}
      showUpdateBtn={Boolean(selectedTemplate && isDirty)}
      deployLabel={deployLabel}
      isSavingTemplate={props.isSavingTemplate}
      isUpdatingTemplate={props.isUpdatingTemplate}
      isClaimingSession={props.isClaimingSession}
      isDeploying={props.isDeploying}
      onSaveAsNewTemplate={props.onSaveAsNewTemplate}
      onUpdateTemplate={props.onUpdateTemplate}
      onDeploy={props.onDeploy}
    />
  )
}
