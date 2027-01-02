import * as React from 'react'
import { useDeployExecution } from '@/components/deploy/useDeployExecution'
import { useDeployTargetSession } from '@/components/deploy/useDeployTargetSession'
import { useDeployTemplateDraft } from '@/components/deploy/useDeployTemplateDraft'
import { useHealth, usePluginSchemas } from '@/hooks'

export function useDeployWorkflow() {
  const { data: health } = useHealth()
  const {
    data: schemasPage,
    isLoading: schemasLoading,
    isError: schemasError,
    error: schemasErrorDetail,
    refetch: refetchSchemas,
  } = usePluginSchemas()

  const schemas = React.useMemo(() => schemasPage?.items ?? [], [schemasPage])

  const targetSession = useDeployTargetSession()
  const draft = useDeployTemplateDraft(schemas)
  const deployExecution = useDeployExecution({
    activeSchema: draft.activeSchema,
    selectedSessionId: targetSession.selectedSessionId,
    isSelectedSessionUnclaimed: targetSession.isSelectedSessionUnclaimed,
    selectedTemplate: draft.selectedTemplate,
    isDirty: draft.isDirty,
    draftName: draft.draftName,
    formValues: draft.formValues,
    setFormErrors: draft.setFormErrors,
    onTemplateCreated: draft.markTemplateCreated,
    onTemplateUpdated: draft.markTemplateUpdated,
    claimForDeploy: targetSession.claimForDeploy,
    isClaimingForDeploy: targetSession.isClaimingForDeploy,
    saveForDeploy: draft.saveForDeploy,
    isSavingForDeploy: draft.isSavingForDeploy,
  })

  return {
    catalog: {
      schemasPage,
      schemasLoading,
      schemasError,
      schemasErrorDetail,
      refetchSchemas,
      schemas,
      isMockProvider: health?.provider === 'mock',
    },
    session: {
      activePilotSessions: targetSession.activePilotSessions,
      selectedSessionId: targetSession.selectedSessionId,
      selectedSession: targetSession.selectedSession,
      sessionFallbackNotice: targetSession.sessionFallbackNotice,
      handleSelectSession: targetSession.handleSelectSession,
      claimSessionMutation: targetSession.claimSessionMutation,
    },
    templateDraft: {
      activeSchema: draft.activeSchema,
      matchingTemplates: draft.matchingTemplates,
      selectedTemplateId: draft.selectedTemplateId,
      selectedTemplate: draft.selectedTemplate,
      isCustomMode: draft.isCustomMode,
      isDirty: draft.isDirty,
      dirtyKeys: draft.dirtyKeys,
      unsavedGuard: draft.unsavedGuard,
      templatePlan: draft.templatePlan,
      draftName: draft.draftName,
      setDraftName: draft.setDraftName,
      formValues: draft.formValues,
      formErrors: draft.formErrors,
      handleSelectKind: draft.handleSelectKind,
      handleSelectTemplate: draft.handleSelectTemplate,
      handleResetToSaved: draft.handleResetToSaved,
      handleFormValuesChange: draft.handleFormValuesChange,
      saveTemplateMutation: draft.saveTemplateMutation,
      updateTemplateMutation: draft.updateTemplateMutation,
    },
    execution: {
      deployMutation: deployExecution.deployMutation,
      cancelMutation: deployExecution.cancelMutation,
      redeployMutation: deployExecution.redeployMutation,
    },
    progress: {
      currentDeployment: deployExecution.currentDeployment,
      isDeploymentActive: deployExecution.isDeploymentActive,
    },
  }
}
