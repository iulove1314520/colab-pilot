import * as React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { generateIdempotencyKey } from '@/api/client'
import { api, queryKeys } from '@/api/endpoints'
import {
  getSchemaDefaults,
  pickAllowedSchemaParams,
  validateSchemaParams,
} from '@/components/deploy/schemaUtils'
import { KIND_LABELS } from '@/lib/domainLabels'
import { useDraftStore } from '@/stores/draftStore'
import type { Kind, ScalarParamValue } from '@/types/api'

export function useDeployWorkflow() {
  const queryClient = useQueryClient()
  const savedSessionId = useDraftStore((s) => s.deploySelectedSessionId)
  const savedTemplateId = useDraftStore((s) => s.deploySelectedTemplateId)
  const setDeploySelection = useDraftStore((s) => s.setDeploySelection)

  const [selectedKind, setSelectedKind] = React.useState<Kind>('clean')
  const [draftName, setDraftName] = React.useState('')
  const [paramOverridesByKind, setParamOverridesByKind] = React.useState<
    Record<string, Record<string, ScalarParamValue>>
  >({})
  const [formErrors, setFormErrors] = React.useState<Record<string, string>>({})

  const { data: health } = useQuery({
    queryKey: queryKeys.health,
    queryFn: () => api.getHealth(),
  })

  const {
    data: schemasPage,
    isLoading: schemasLoading,
    isError: schemasError,
    refetch: refetchSchemas,
  } = useQuery({
    queryKey: queryKeys.pluginSchemas(),
    queryFn: () => api.getPluginSchemas(),
  })

  const { data: templatesPage } = useQuery({
    queryKey: queryKeys.templates,
    queryFn: () => api.getTemplates(),
  })

  const { data: sessionsPage } = useQuery({
    queryKey: queryKeys.sessions,
    queryFn: () => api.getSessions(),
  })

  const { data: deploymentsPage } = useQuery({
    queryKey: queryKeys.deployments,
    queryFn: () => api.getDeployments(),
    refetchInterval: 4000,
  })

  const { data: lastDeployment } = useQuery({
    queryKey: queryKeys.lastDeployment,
    queryFn: () => api.getLastDeployment(),
    refetchInterval: 4000,
  })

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
  const { data: templatePlan } = useQuery({
    queryKey: queryKeys.templatePlan(selectedTemplateId || 'none'),
    queryFn: () => api.getTemplatePlan(selectedTemplateId),
    enabled: Boolean(selectedTemplateId),
  })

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

  const saveTemplateMutation = useMutation({
    mutationFn: () => {
      if (!activeSchema) throw new Error('未选择应用类型')
      const errs = validateSchemaParams(activeSchema.parameters_schema, formValues)
      if (Object.keys(errs).length > 0) {
        setFormErrors(errs)
        throw new Error('请先修正表单参数校验错误')
      }
      setFormErrors({})
      const cleanParams = pickAllowedSchemaParams(
        activeSchema.parameters_schema,
        formValues,
      )
      return api.createTemplate({
        name: draftName.trim() || `${KIND_LABELS[activeSchema.kind]} 草稿`,
        kind: activeSchema.kind,
        parameters: cleanParams,
        plugin: null,
      })
    },
    onSuccess: (created) => {
      setDraftName('')
      setDeploySelection({ templateId: created.id })
      void queryClient.invalidateQueries({ queryKey: queryKeys.templates })
      toast.success(`已保存为模板「${created.name}」`)
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存模板失败'),
  })

  const deployMutation = useMutation({
    mutationFn: async () => {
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
        const created = await api.createTemplate({
          name: draftName.trim() || `${KIND_LABELS[activeSchema.kind]} 默认部署`,
          kind: activeSchema.kind,
          parameters: pickAllowedSchemaParams(activeSchema.parameters_schema, formValues),
          plugin: null,
        })
        tplId = created.id
        void queryClient.invalidateQueries({ queryKey: queryKeys.templates })
      }
      return api.createDeployment({
        session_id: selectedSessionId,
        template_id: tplId,
      })
    },
    onSuccess: (dep) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.deployments })
      void queryClient.invalidateQueries({ queryKey: queryKeys.lastDeployment })
      toast.success(`已发起部署：${dep.configuration.name}`)
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '发起部署失败'),
  })

  const cancelMutation = useMutation({
    mutationFn: (id: string) => api.cancelDeployment(id, generateIdempotencyKey()),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.deployments })
      void queryClient.invalidateQueries({ queryKey: queryKeys.lastDeployment })
      void queryClient.invalidateQueries({ queryKey: queryKeys.sessions })
      toast.info('部署已取消；关联运行实例仍处于运行状态')
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '取消部署失败'),
  })

  const redeployMutation = useMutation({
    mutationFn: (id: string) => api.redeploy(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.deployments })
      void queryClient.invalidateQueries({ queryKey: queryKeys.lastDeployment })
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
