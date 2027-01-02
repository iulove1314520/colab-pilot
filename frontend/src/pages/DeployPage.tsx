import { TriangleAlert } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { DeployConfigPanel } from '@/components/deploy/DeployConfigPanel'
import { DeploymentProgressPanel } from '@/components/deploy/DeploymentProgressPanel'
import { PluginSchemaCatalog } from '@/components/deploy/PluginSchemaCatalog'
import { useDeployWorkflow } from '@/components/deploy/useDeployWorkflow'
import { Callout } from '@/components/ui/Callout'
import { ErrorState, PageLoadingSkeleton } from '@/components/ui/StateViews'
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog'
import { formatApiError } from '@/lib/domainLabels'

export function DeployPage() {
  const { catalog, session, templateDraft, execution, progress } = useDeployWorkflow()

  if (catalog.schemasLoading) return <PageLoadingSkeleton cards={3} />
  if (catalog.schemasError || !catalog.schemasPage || !templateDraft.activeSchema) {
    return (
      <ErrorState
        message={formatApiError(catalog.schemasErrorDetail, '无法加载应用插件规范，请稍后重试')}
        onRetry={() => void catalog.refetchSchemas()}
      />
    )
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="应用部署"
        description="选择内置插件规范或已保存模板，部署并跟踪分阶段运行日志"
      />

      {catalog.isMockProvider ? (
        <Callout
          tone="warn"
          icon={<TriangleAlert className="h-3.5 w-3.5" />}
          className="px-3.5"
        >
          <span>
            当前为 <strong>仅模拟模式</strong>：纯净 GPU、ComfyUI、llama.cpp 与 Jupyter 均执行后台模拟阶段推进，不会下载真实模型或启动真实公网服务；MiniMax H3 仅支持保存草稿。
          </span>
        </Callout>
      ) : null}

      <PluginSchemaCatalog
        schemas={catalog.schemas}
        selectedKind={templateDraft.activeSchema.kind}
        isMockProvider={catalog.isMockProvider}
        onSelectKind={templateDraft.handleSelectKind}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 items-stretch">
        {/* Left 6 cols: Form + Plan Preview + Deploy */}
        <div className="lg:col-span-6">
          <DeployConfigPanel
            schema={{
              activeSchema: templateDraft.activeSchema,
              isMockProvider: catalog.isMockProvider,
            }}
            session={{
              activePilotSessions: session.activePilotSessions,
              selectedSessionId: session.selectedSessionId,
              selectedSession: session.selectedSession,
              fallbackNotice: session.sessionFallbackNotice,
            }}
            draft={{
              matchingTemplates: templateDraft.matchingTemplates,
              selectedTemplateId: templateDraft.selectedTemplateId,
              selectedTemplate: templateDraft.selectedTemplate,
              isCustomMode: templateDraft.isCustomMode,
              isDirty: templateDraft.isDirty,
              dirtyKeys: templateDraft.dirtyKeys,
              templatePlan: templateDraft.templatePlan,
              draftName: templateDraft.draftName,
              formValues: templateDraft.formValues,
              formErrors: templateDraft.formErrors,
            }}
            actions={{
              onSelectSession: session.handleSelectSession,
              onSelectTemplate: templateDraft.handleSelectTemplate,
              onResetToSaved: templateDraft.handleResetToSaved,
              onDraftNameChange: templateDraft.setDraftName,
              onFormValuesChange: templateDraft.handleFormValuesChange,
              onSaveAsNewTemplate: () => templateDraft.saveTemplateMutation.mutate(),
              onUpdateTemplate: () => templateDraft.updateTemplateMutation.mutate(),
              onClaimSession: () => session.claimSessionMutation.mutate(),
              onDeploy: (mode) => execution.deployMutation.mutate(mode),
            }}
            pending={{
              isSavingTemplate: templateDraft.saveTemplateMutation.isPending,
              isUpdatingTemplate: templateDraft.updateTemplateMutation.isPending,
              isClaimingSession: session.claimSessionMutation.isPending,
              isDeploying: execution.deployMutation.isPending,
              pendingDeployMode: execution.deployMutation.pendingMode,
            }}
          />
        </div>

        {/* Right 6 cols: 7-Stage Deployment Progress & Logs */}
        <div className="lg:col-span-6">
          <DeploymentProgressPanel
            deployment={progress.currentDeployment}
            activePilotSessions={session.activePilotSessions}
            selectedSession={session.selectedSession}
            isDeploymentActive={progress.isDeploymentActive}
            isCancelling={execution.cancelMutation.isPending}
            isRedeploying={execution.redeployMutation.isPending}
            onCancel={(id, onSuccess) => execution.cancelMutation.mutate(id, { onSuccess })}
            onRedeploy={(id, sessionId) =>
              execution.redeployMutation.mutate(sessionId ? { id, session_id: sessionId } : { id })
            }
          />
        </div>
      </div>

      <UnsavedChangesDialog
        guard={templateDraft.unsavedGuard}
        title="放弃未保存的部署参数？"
        description="当前部署参数有尚未保存的更改，切换页面、应用或模板将丢失这些修改。"
      />
    </div>
  )
}
