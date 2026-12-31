import * as React from 'react'
import { toast } from 'sonner'
import {
  getDirtySchemaKeys,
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
import type { Deployment, Kind, ScalarParamValue } from '@/types/api'

function isDeploymentStatusActive(deployment: Deployment | null | undefined): boolean {
  return deployment != null && (deployment.status === 'pending' || deployment.status === 'running')
}

export function useDeployWorkflow() {
  const savedSessionId = useDraftStore((s) => s.deploySelectedSessionId)
  const savedTemplateId = useDraftStore((s) => s.deploySelectedTemplateId)
  const savedKind = useDraftStore((s) => s.deploySelectedKind)
  const setDeploySelection = useDraftStore((s) => s.setDeploySelection)

  const [customConfigMode, setCustomConfigMode] = React.useState(false)
  const [draftName, setDraftName] = React.useState('')
  const [editedValues, setEditedValues] = React.useState<
    Record<string, ScalarParamValue> | null
  >(null)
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
  const { data: lastDeployment } = useLastDeployment({
    refetchWhen: isDeploymentStatusActive,
  })
  const isLastDeploymentActive = isDeploymentStatusActive(lastDeployment)
  const { data: deploymentsPage } = useDeployments({
    refetchWhen: (page) =>
      isLastDeploymentActive || isDeploymentStatusActive(page?.items[0]),
  })

  const schemas = React.useMemo(() => schemasPage?.items ?? [], [schemasPage])
  const templates = React.useMemo(() => templatesPage?.items ?? [], [templatesPage])

  const matchedSavedTemplate = React.useMemo(
    () => (savedTemplateId ? (templates.find((t) => t.id === savedTemplateId) ?? null) : null),
    [templates, savedTemplateId],
  )

  const effectiveKind: Kind = matchedSavedTemplate?.kind ?? (savedKind || 'clean')

  const activeSchema = React.useMemo(
    () => schemas.find((s) => s.kind === effectiveKind) ?? schemas[0] ?? null,
    [schemas, effectiveKind],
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

  const selectedTemplateId = React.useMemo(() => {
    if (customConfigMode) return ''
    if (savedTemplateId && matchingTemplates.some((t) => t.id === savedTemplateId)) {
      return savedTemplateId
    }
    return (
      matchingTemplates.find((t) => t.is_default)?.id ??
      matchingTemplates[0]?.id ??
      ''
    )
  }, [customConfigMode, savedTemplateId, matchingTemplates])

  const selectedTemplate = React.useMemo(
    () => matchingTemplates.find((t) => t.id === selectedTemplateId) ?? null,
    [matchingTemplates, selectedTemplateId],
  )

  const isCustomMode = !selectedTemplate

  // Preview deployment plan for the selected saved template (descriptive only)
  const { data: templatePlan } = useTemplatePlan(selectedTemplateId || undefined)

  const baselineValues = React.useMemo(() => {
    if (!activeSchema) return {}
    return getSchemaDefaults(
      activeSchema.parameters_schema,
      selectedTemplate?.parameters,
    )
  }, [activeSchema, selectedTemplate])

  const formValues = editedValues ?? baselineValues

  const dirtyKeys = React.useMemo(() => {
    if (!activeSchema || !selectedTemplate) return new Set<string>()
    return getDirtySchemaKeys(activeSchema.parameters_schema, baselineValues, formValues)
  }, [activeSchema, selectedTemplate, baselineValues, formValues])

  const isDirty = dirtyKeys.size > 0

  const currentDeployment = lastDeployment ?? deploymentsPage?.items[0] ?? null
  const isDeploymentActive = isDeploymentStatusActive(currentDeployment)

  const saveAsNewBase = useSaveTemplate({
    onSuccess: (created) => {
      setCustomConfigMode(false)
      setDraftName('')
      setEditedValues(null)
      setFormErrors({})
      setDeploySelection({ templateId: created.id, kind: created.kind })
      toast.success(`已保存为模板「${created.name}」`)
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存模板失败'),
  })

  const updateTemplateBase = useSaveTemplate({
    onSuccess: (updated) => {
      setEditedValues(null)
      setFormErrors({})
      toast.success(`已更新模板「${updated.name}」`)
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '更新模板失败'),
  })

  const validateCurrentForm = React.useCallback(() => {
    if (!activeSchema) {
      toast.error('未选择应用类型')
      return null
    }
    const errs = validateSchemaParams(activeSchema.parameters_schema, formValues)
    if (Object.keys(errs).length > 0) {
      setFormErrors(errs)
      toast.error('请先修正表单参数校验错误')
      return null
    }
    setFormErrors({})
    return pickAllowedSchemaParams(activeSchema.parameters_schema, formValues)
  }, [activeSchema, formValues])

  const saveTemplateMutation = {
    isPending: saveAsNewBase.isPending,
    mutate: () => {
      if (!activeSchema) {
        toast.error('未选择应用类型')
        return
      }
      if (!activeSchema.can_save) {
        toast.error('该应用类型当前不支持保存模板')
        return
      }
      const cleanParams = validateCurrentForm()
      if (!cleanParams) return
      const fallbackName = selectedTemplate
        ? `${selectedTemplate.name} (副本)`
        : `${KIND_LABELS[activeSchema.kind]} 草稿`
      saveAsNewBase.mutate({
        input: {
          name: draftName.trim() || fallbackName,
          kind: activeSchema.kind,
          parameters: cleanParams,
          plugin: selectedTemplate?.plugin ?? null,
        },
      })
    },
  }

  const updateTemplateMutation = {
    isPending: updateTemplateBase.isPending,
    mutate: () => {
      if (!activeSchema || !selectedTemplate) {
        toast.error('请先选择要更新的已保存模板')
        return
      }
      if (!activeSchema.can_save) {
        toast.error('该应用类型当前不支持保存模板')
        return
      }
      const cleanParams = validateCurrentForm()
      if (!cleanParams) return
      updateTemplateBase.mutate({
        id: selectedTemplate.id,
        input: {
          name: selectedTemplate.name,
          kind: activeSchema.kind,
          parameters: cleanParams,
          plugin: selectedTemplate.plugin,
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
          if (!selectedSessionId) throw new Error('请先选择运行中的托管实例')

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

          let tplId = selectedTemplate?.id ?? ''
          if (!selectedTemplate) {
            if (!activeSchema.can_save) {
              throw new Error('该应用类型当前不支持保存自定义配置')
            }
            const created = await autoSaveTemplateForDeploy.mutateAsync({
              input: {
                name: draftName.trim() || `${KIND_LABELS[activeSchema.kind]} 自定义部署`,
                kind: activeSchema.kind,
                parameters: cleanParams,
                plugin: null,
              },
            })
            tplId = created.id
            setCustomConfigMode(false)
            setDraftName('')
            setEditedValues(null)
            setDeploySelection({ templateId: created.id, kind: created.kind })
          } else if (isDirty) {
            if (!activeSchema.can_save) {
              throw new Error('该应用类型当前不支持保存修改后的配置')
            }
            const updated = await autoSaveTemplateForDeploy.mutateAsync({
              id: selectedTemplate.id,
              input: {
                name: selectedTemplate.name,
                kind: activeSchema.kind,
                parameters: cleanParams,
                plugin: selectedTemplate.plugin,
              },
            })
            tplId = updated.id
            setEditedValues(null)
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

  const handleSelectKind = React.useCallback(
    (kind: Kind) => {
      const nextMatching = templates.filter((t) => t.kind === kind)
      const nextTpl =
        nextMatching.find((t) => t.is_default) ?? nextMatching[0] ?? null
      setCustomConfigMode(false)
      setEditedValues(null)
      setFormErrors({})
      setDeploySelection({
        kind,
        templateId: nextTpl?.id ?? '',
      })
    },
    [templates, setDeploySelection],
  )

  const handleSelectTemplate = React.useCallback(
    (templateId: string) => {
      setEditedValues(null)
      setFormErrors({})
      if (!templateId) {
        setCustomConfigMode(true)
        setDeploySelection({
          templateId: '',
          kind: activeSchema?.kind ?? effectiveKind,
        })
        return
      }
      setCustomConfigMode(false)
      const found = templates.find((t) => t.id === templateId)
      setDeploySelection({
        templateId,
        kind: found?.kind ?? activeSchema?.kind ?? effectiveKind,
      })
    },
    [templates, activeSchema, effectiveKind, setDeploySelection],
  )

  const handleResetToSaved = React.useCallback(() => {
    setEditedValues(null)
    setFormErrors({})
  }, [])

  const handleFormValuesChange = React.useCallback(
    (next: Record<string, ScalarParamValue>) => {
      setEditedValues(next)
      setFormErrors({})
    },
    [],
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
    isMockProvider: health?.provider === 'mock',
    setDeploySelection,
    handleSelectKind,
    handleSelectTemplate,
    handleResetToSaved,
    handleFormValuesChange,
    saveTemplateMutation,
    updateTemplateMutation,
    deployMutation,
    cancelMutation,
    redeployMutation,
  }
}
