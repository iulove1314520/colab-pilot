import * as React from 'react'
import { toast } from 'sonner'
import {
  getSchemaDefaults,
  pickAllowedSchemaParams,
  validateSchemaParams,
} from '@/components/deploy/schemaUtils'
import {
  useCancelDeployment,
  useCreateDeployment,
  useDeployments,
  useHealth,
  useLastDeployment,
  usePluginSchemas,
  useRedeploy,
  useSaveTemplate,
  useSessions,
  useTemplatePlan,
  useTemplates,
} from '@/hooks'
import { KIND_LABELS } from '@/lib/domainLabels'
import { useDraftStore } from '@/stores/draftStore'
import type { Kind, ScalarParamValue } from '@/types/api'

export function useDeployWorkflow() {
  const savedSessionId = useDraftStore((s) => s.deploySelectedSessionId)
  const savedTemplateId = useDraftStore((s) => s.deploySelectedTemplateId)
  const setDeploySelection = useDraftStore((s) => s.setDeploySelection)

  const [selectedKind, setSelectedKind] = React.useState<Kind>('clean')
  const [draftName, setDraftName] = React.useState('')
  const [paramOverridesByKind, setParamOverridesByKind] = React.useState<
    Record<string, Record<string, ScalarParamValue>>
  >({})
  const [formErrors, setFormErrors] = React.useState<Record<string, string>>({})

  const { data: health } = useHealth()

  const {
    data: schemasPage,
    isLoading: schemasLoading,
    isError: schemasError,
    refetch: refetchSchemas,
  } = usePluginSchemas()

  const { data: templatesPage } = useTemplates()

  const { data: sessionsPage } = useSessions()

  const { data: deploymentsPage } = useDeployments()

  const { data: lastDeployment } = useLastDeployment()

  const schemas = React.useMemo(() => schemasPage?.items ?? [], [schemasPage])
  const templates = React.useMemo(() => templatesPage?.items ?? [], [templatesPage])
  const activeSchema = React.useMemo(
    () => schemas.find((s) => s.kind === selectedKind) ?? schemas[0] ?? null,
    [schemas, selectedKind],
  )

  const activePilotSessions = React.useMemo(
    () =>
      (sessionsPage?.items ?? []).filter(
        (s) => s.ownership === 'pilot' && (s.status === 'active' || s.status === 'unclaimed'),
      ),
    [sessionsPage],
  )

  const selectedSessionId =
    savedSessionId && activePilotSessions.some((s) => s.id === savedSessionId)
      ? savedSessionId
      : (activePilotSessions[0]?.id ?? '')

  const matchingTemplates = React.useMemo(
    () => templates.filter((t) => t.kind === activeSchema?.kind),
    [templates, activeSchema],
  )

  const selectedTemplateId =
    savedTemplateId && matchingTemplates.some((t) => t.id === savedTemplateId)
      ? savedTemplateId
      : (matchingTemplates[0]?.id ?? '')

  // Preview deployment plan for the selected saved template (descriptive only)
  const { data: templatePlan } = useTemplatePlan(selectedTemplateId || undefined)

  const formValues = React.useMemo(() => {
    if (!activeSchema) return {}
    return getSchemaDefaults(
      activeSchema.parameters_schema,
      paramOverridesByKind[activeSchema.kind],
    )
  }, [activeSchema, paramOverridesByKind])

  const currentDeployment = lastDeployment ?? deploymentsPage?.items[0] ?? null
  const isDeploymentActive =
    currentDeployment !== null &&
    (currentDeployment.status === 'pending' || currentDeployment.status === 'running')

  const saveTemplateBase = useSaveTemplate({
    onSuccess: (created) => {
      setDraftName('')
      setDeploySelection({ templateId: created.id })
      toast.success(`已保存为模板「${created.name}」`)
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存模板失败'),
  })

  const saveTemplateMutation = {
    isPending: saveTemplateBase.isPending,
    mutate: () => {
      if (!activeSchema) {
        toast.error('未选择应用类型')
        return
      }
      const errs = validateSchemaParams(activeSchema.parameters_schema, formValues)
      if (Object.keys(errs).length > 0) {
        setFormErrors(errs)
        toast.error('请先修正表单参数校验错误')
        return
      }
      setFormErrors({})
      const cleanParams = pickAllowedSchemaParams(
        activeSchema.parameters_schema,
        formValues,
      )
      saveTemplateBase.mutate({
        input: {
          name: draftName.trim() || `${KIND_LABELS[activeSchema.kind]} 草稿`,
          kind: activeSchema.kind,
          parameters: cleanParams,
          plugin: null,
        },
      })
    },
  }

  const autoSaveTemplateForDeploy = useSaveTemplate()
  const createDeploymentBase = useCreateDeployment({
    onSuccess: (dep) => {
      toast.success(`已发起部署：${dep.configuration.name}`)
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '发起部署失败'),
  })

  const deployMutation = {
    isPending: autoSaveTemplateForDeploy.isPending || createDeploymentBase.isPending,
    mutate: () => {
      void (async () => {
        try {
          if (!activeSchema) throw new Error('请选择应用')
          if (!activeSchema.deployable) {
            throw new Error('该应用类型当前仅支持保存草稿，尚不可部署')
          }
          if (!selectedSessionId) throw new Error('请先选择运行中的 pilot 实例')
          let tplId = selectedTemplateId
          if (!tplId) {
            const errs = validateSchemaParams(activeSchema.parameters_schema, formValues)
            if (Object.keys(errs).length > 0) {
              setFormErrors(errs)
              throw new Error('请先修正表单参数校验错误')
            }
            const created = await autoSaveTemplateForDeploy.mutateAsync({
              input: {
                name: draftName.trim() || `${KIND_LABELS[activeSchema.kind]} 默认部署`,
                kind: activeSchema.kind,
                parameters: pickAllowedSchemaParams(activeSchema.parameters_schema, formValues),
                plugin: null,
              },
            })
            tplId = created.id
          }
          createDeploymentBase.mutate({
            session_id: selectedSessionId,
            template_id: tplId,
          })
        } catch (err) {
          toast.error(err instanceof Error ? err.message : '发起部署失败')
        }
      })()
    },
  }

  const cancelMutation = useCancelDeployment({
    onSuccess: () => {
      toast.info('部署已取消；关联运行实例仍处于运行状态')
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '取消部署失败'),
  })

  const redeployMutation = useRedeploy({
    onSuccess: () => {
      toast.success('已按记录配置重新发起部署')
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '重新部署失败'),
  })

  const handleSelectKind = React.useCallback((kind: Kind) => {
    setSelectedKind(kind)
    setFormErrors({})
  }, [])

  const handleFormValuesChange = React.useCallback(
    (next: Record<string, ScalarParamValue>) => {
      if (!activeSchema) return
      setParamOverridesByKind((prev) => ({
        ...prev,
        [activeSchema.kind]: next,
      }))
      setFormErrors({})
    },
    [activeSchema],
  )

  return {
    schemasPage,
    schemasLoading,
    schemasError,
    refetchSchemas,
    schemas,
    activeSchema,
    activePilotSessions,
    selectedSessionId,
    matchingTemplates,
    selectedTemplateId,
    templatePlan,
    draftName,
    setDraftName,
    formValues,
    formErrors,
    currentDeployment,
    isDeploymentActive,
    isMockProvider: health?.provider === 'mock',
    setDeploySelection,
    handleSelectKind,
    handleFormValuesChange,
    saveTemplateMutation,
    deployMutation,
    cancelMutation,
    redeployMutation,
  }
}
