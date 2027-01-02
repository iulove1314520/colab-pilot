import { TriangleAlert } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { DeployConfigPanel } from '@/components/deploy/DeployConfigPanel'
import { DeploymentProgressPanel } from '@/components/deploy/DeploymentProgressPanel'
import { PluginSchemaCatalog } from '@/components/deploy/PluginSchemaCatalog'
import { useDeployWorkflow } from '@/components/deploy/useDeployWorkflow'
import { Callout } from '@/components/ui/Callout'
import { ErrorState, PageLoadingSkeleton } from '@/components/ui/StateViews'

export function DeployPage() {
  const {
    schemasPage,
    schemasLoading,
    schemasError,
    refetchSchemas,
    schemas,
    activeSchema,
    activePilotSessions,
    selectedSessionId,
    selectedSession,
    sessionFallbackNotice,
    matchingTemplates,
    selectedTemplateId,
    selectedTemplate,
    isCustomMode,
    isDirty,
    dirtyKeys,
    templatePlan,
    draftName,
    setDraftName,
    formValues,
    formErrors,
    currentDeployment,
    isDeploymentActive,
    isMockProvider,
    handleSelectSession,
    handleSelectKind,
    handleSelectTemplate,
    handleResetToSaved,
    handleFormValuesChange,
    saveTemplateMutation,
    updateTemplateMutation,
    claimSessionMutation,
    deployMutation,
    cancelMutation,
    redeployMutation,
  } = useDeployWorkflow()

  if (schemasLoading) return <PageLoadingSkeleton cards={3} />
  if (schemasError || !schemasPage || !activeSchema) {
    return <ErrorState onRetry={() => void refetchSchemas()} />
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="应用部署"
        description="选择内置插件规范或已保存模板，部署并跟踪分阶段运行日志"
      />

      {isMockProvider ? (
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

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left 5 cols: Built-in Plugin Schema Catalog */}
        <div className="xl:col-span-5">
          <PluginSchemaCatalog
            schemas={schemas}
            selectedKind={activeSchema.kind}
            isMockProvider={isMockProvider}
            onSelectKind={handleSelectKind}
          />
        </div>

        {/* Right 7 cols: Form + Plan Preview + Deploy */}
        <div className="space-y-4 xl:col-span-7">
          <DeployConfigPanel
            activeSchema={activeSchema}
            activePilotSessions={activePilotSessions}
            selectedSessionId={selectedSessionId}
            selectedSession={selectedSession}
            sessionFallbackNotice={sessionFallbackNotice}
            matchingTemplates={matchingTemplates}
            selectedTemplateId={selectedTemplateId}
            selectedTemplate={selectedTemplate}
            isCustomMode={isCustomMode}
            isDirty={isDirty}
            dirtyKeys={dirtyKeys}
            templatePlan={templatePlan}
            draftName={draftName}
            formValues={formValues}
            formErrors={formErrors}
            isMockProvider={isMockProvider}
            isSavingTemplate={saveTemplateMutation.isPending}
            isUpdatingTemplate={updateTemplateMutation.isPending}
            isClaimingSession={claimSessionMutation.isPending}
            isDeploying={deployMutation.isPending}
            onSelectSession={handleSelectSession}
            onSelectTemplate={handleSelectTemplate}
            onResetToSaved={handleResetToSaved}
            onDraftNameChange={setDraftName}
            onFormValuesChange={handleFormValuesChange}
            onSaveAsNewTemplate={() => saveTemplateMutation.mutate()}
            onUpdateTemplate={() => updateTemplateMutation.mutate()}
            onClaimSession={() => claimSessionMutation.mutate()}
            onDeploy={() => deployMutation.mutate()}
          />
        </div>
      </div>

      {/* 7-Stage Deployment Progress & Logs */}
      <DeploymentProgressPanel
        deployment={currentDeployment}
        activePilotSessions={activePilotSessions}
        selectedSession={selectedSession}
        isDeploymentActive={isDeploymentActive}
        isCancelling={cancelMutation.isPending}
        isRedeploying={redeployMutation.isPending}
        onCancel={(id, onSuccess) => cancelMutation.mutate(id, { onSuccess })}
        onRedeploy={(id, sessionId) =>
          redeployMutation.mutate(sessionId ? { id, session_id: sessionId } : { id })
        }
      />
    </div>
  )
}
