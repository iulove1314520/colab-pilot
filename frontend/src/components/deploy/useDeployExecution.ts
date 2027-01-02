import * as React from 'react'
import { toast } from 'sonner'
import {
  executeDeployFlow,
  isDeploymentStatusActive,
  type DirtyDeployMode,
} from '@/components/deploy/deployFlow'
import {
  useCancelDeployment,
  useCreateDeployment,
  useLastDeployment,
  useRedeploy,
} from '@/hooks'
import { formatApiError } from '@/lib/domainLabels'
import type { PluginSchema, ScalarParamValue, Template, TemplateInput } from '@/types/api'

export interface UseDeployExecutionParams {
  activeSchema: PluginSchema | null
  selectedSessionId: string
  isSelectedSessionUnclaimed: boolean
  selectedTemplate: Template | null
  isDirty: boolean
  draftName: string
  formValues: Record<string, ScalarParamValue>
  setFormErrors: (errors: Record<string, string>) => void
  onTemplateCreated: (created: Template) => void
  onTemplateUpdated: () => void
  claimForDeploy: (sessionId: string) => Promise<unknown>
  isClaimingForDeploy: boolean
  saveForDeploy: (vars: { id?: string; input: TemplateInput }) => Promise<Template>
  isSavingForDeploy: boolean
}

export function useDeployExecution({
  activeSchema,
  selectedSessionId,
  isSelectedSessionUnclaimed,
  selectedTemplate,
  isDirty,
  draftName,
  formValues,
  setFormErrors,
  onTemplateCreated,
  onTemplateUpdated,
  claimForDeploy,
  isClaimingForDeploy,
  saveForDeploy,
  isSavingForDeploy,
}: UseDeployExecutionParams) {
  const [pendingDeployMode, setPendingDeployMode] = React.useState<DirtyDeployMode | null>(null)

  const { data: lastDeployment } = useLastDeployment({
    refetchWhen: isDeploymentStatusActive,
  })

  const createDeploymentBase = useCreateDeployment({
    onSuccess: (dep) => {
      toast.success(`已发起部署：${dep.configuration.name}`)
    },
    onError: (err) => toast.error(formatApiError(err, '发起部署失败')),
  })

  const cancelMutation = useCancelDeployment({
    onSuccess: () => {
      toast.info('部署已取消；关联运行实例仍处于运行状态')
    },
    onError: (err) => toast.error(formatApiError(err, '取消部署失败')),
  })

  const redeployMutation = useRedeploy({
    onSuccess: () => {
      toast.success('已按记录配置重新发起部署')
    },
    onError: (err) => toast.error(formatApiError(err, '重新部署失败')),
  })

  const currentDeployment = lastDeployment ?? null
  const isDeploymentActive = isDeploymentStatusActive(currentDeployment)

  const deployMutation = {
    isPending: isClaimingForDeploy || isSavingForDeploy || createDeploymentBase.isPending,
    pendingMode: pendingDeployMode,
    mutate: (dirtyMode?: DirtyDeployMode) => {
      setPendingDeployMode(dirtyMode ?? null)
      void executeDeployFlow({
        activeSchema,
        selectedSessionId,
        isSelectedSessionUnclaimed,
        selectedTemplate,
        isDirty,
        dirtyMode,
        draftName,
        formValues,
        setFormErrors,
        onTemplateCreated,
        onTemplateUpdated,
        claimSession: claimForDeploy,
        saveTemplate: saveForDeploy,
        createDeployment: (body) => createDeploymentBase.mutate(body),
      })
        .catch((err: unknown) => {
          toast.error(formatApiError(err, '发起部署失败'))
        })
        .finally(() => {
          setPendingDeployMode(null)
        })
    },
  }

  return {
    deployMutation,
    cancelMutation,
    redeployMutation,
    currentDeployment,
    isDeploymentActive,
  }
}
