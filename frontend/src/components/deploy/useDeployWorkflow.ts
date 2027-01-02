import * as React from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import {
  CLAIM_ERROR_OVERRIDES,
  executeDeployFlow,
  isDeploymentStatusActive,
  resolveCurrentDeployment,
  resolveSelectedSession,
  type DirtyDeployMode,
} from '@/components/deploy/deployFlow'
import {
  getDirtySchemaKeys,
  getSchemaDefaults,
  pickAllowedSchemaParams,
  validateSchemaParams,
} from '@/components/deploy/schemaUtils'
import {
  useCancelDeployment,
  useClaimSession,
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
  useUnsavedChangesGuard,
} from '@/hooks'
import { formatApiError, KIND_LABELS } from '@/lib/domainLabels'
import { useDraftStore } from '@/stores/draftStore'
import type { Kind, ScalarParamValue } from '@/types/api'

function isAnyPending(...flags: boolean[]): boolean {
  return flags.some(Boolean)
}

export function useDeployWorkflow() {
  const [searchParams, setSearchParams] = useSearchParams()
  const querySessionId = searchParams.get('session_id')?.trim() ?? ''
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
  const [pendingDeployMode, setPendingDeployMode] = React.useState<DirtyDeployMode | null>(null)

  const { data: health } = useHealth()

  const { data: schemasPage, isLoading: schemasLoading, isError: schemasError, error: schemasErrorDetail, refetch: refetchSchemas } = usePluginSchemas()

  const { data: templatesPage } = useTemplates()
  const { data: sessionsPage } = useSessions()
  const { data: deploymentsPage } = useDeployments({
    refetchWhen: (page) => isDeploymentStatusActive(page?.items[0]),
  })
  const hasDeployments = (deploymentsPage?.items.length ?? 0) > 0
  const { data: lastDeployment } = useLastDeployment({
    enabled: hasDeployments,
    refetchWhen: isDeploymentStatusActive,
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

  const sessionResolution = React.useMemo(
    () => resolveSelectedSession(activePilotSessions, querySessionId, savedSessionId),
    [activePilotSessions, querySessionId, savedSessionId],
  )
  const selectedSession = sessionResolution.session
  const selectedSessionId = selectedSession?.id ?? ''
  const isSelectedSessionUnclaimed = selectedSession?.status === 'unclaimed'

  const sessionsLoaded = sessionsPage !== undefined
  const sessionFallbackNotice = React.useMemo(() => {
    if (!querySessionId || !sessionsLoaded || sessionResolution.queryMatched) {
      return null
    }
    if (selectedSession) {
      return `指定实例 ${querySessionId} 当前不可用或已释放，已自动切换至 ${selectedSession.id}。`
    }
    return `指定实例 ${querySessionId} 当前不可用或已释放，且暂无其他可用托管实例。`
  }, [querySessionId, sessionsLoaded, sessionResolution.queryMatched, selectedSession])

  React.useEffect(() => {
    if (!sessionsLoaded || !querySessionId) return
    if (selectedSessionId && savedSessionId !== selectedSessionId) {
      setDeploySelection({ sessionId: selectedSessionId })
    }
  }, [sessionsLoaded, querySessionId, selectedSessionId, savedSessionId, setDeploySelection])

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

  const hasUnsavedChanges = React.useMemo(() => {
    if (dirtyKeys.size > 0) return true
    if (!isCustomMode || !activeSchema) return false
    if (draftName.trim().length > 0) return true
    return getDirtySchemaKeys(activeSchema.parameters_schema, baselineValues, formValues).size > 0
  }, [dirtyKeys, isCustomMode, activeSchema, draftName, baselineValues, formValues])

  const isDirty = dirtyKeys.size > 0
  const unsavedGuard = useUnsavedChangesGuard(hasUnsavedChanges)

  const currentDeployment = resolveCurrentDeployment(
    hasDeployments,
    lastDeployment,
    deploymentsPage?.items[0],
  )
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
    onError: (err) => toast.error(formatApiError(err, '保存模板失败')),
  })

  const updateTemplateBase = useSaveTemplate({
    onSuccess: (updated) => {
      setEditedValues(null)
      setFormErrors({})
      toast.success(`已更新模板「${updated.name}」`)
    },
    onError: (err) => toast.error(formatApiError(err, '更新模板失败')),
  })

  const claimSessionBase = useClaimSession({
    onSuccess: () => {
      toast.success('已接管实例，可开始部署')
    },
    onError: (err) => toast.error(formatApiError(err, '接管实例失败', CLAIM_ERROR_OVERRIDES)),
  })

  const claimSessionMutation = {
    isPending: claimSessionBase.isPending,
    mutate: () => {
      if (!selectedSessionId) return
      claimSessionBase.mutate(selectedSessionId)
    },
  }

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

  const claimForDeployBase = useClaimSession()
  const autoSaveTemplateForDeploy = useSaveTemplate()
  const createDeploymentBase = useCreateDeployment({
    onSuccess: (dep) => {
      toast.success(`已发起部署：${dep.configuration.name}`)
    },
    onError: (err) => toast.error(formatApiError(err, '发起部署失败')),
  })

  const deployMutation = {
    isPending: isAnyPending(
      claimForDeployBase.isPending,
      autoSaveTemplateForDeploy.isPending,
      createDeploymentBase.isPending,
    ),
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
        onTemplateCreated: (created) => {
          setCustomConfigMode(false)
          setDraftName('')
          setEditedValues(null)
          setDeploySelection({ templateId: created.id, kind: created.kind })
        },
        onTemplateUpdated: () => {
          setDraftName('')
          setEditedValues(null)
        },
        claimSession: (sessionId) => claimForDeployBase.mutateAsync(sessionId),
        saveTemplate: (vars) => autoSaveTemplateForDeploy.mutateAsync(vars),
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

  const handleSelectKind = React.useCallback(
    (kind: Kind) => {
      if (kind === activeSchema?.kind) return
      unsavedGuard.guardAction(() => {
        const nextMatching = templates.filter((t) => t.kind === kind)
        const nextTpl =
          nextMatching.find((t) => t.is_default) ?? nextMatching[0] ?? null
        setCustomConfigMode(false)
        setDraftName('')
        setEditedValues(null)
        setFormErrors({})
        setDeploySelection({
          kind,
          templateId: nextTpl?.id ?? '',
        })
      })
    },
    [activeSchema?.kind, templates, setDeploySelection, unsavedGuard],
  )

  const handleSelectTemplate = React.useCallback(
    (templateId: string) => {
      if (templateId === selectedTemplateId && (!templateId ? isCustomMode : !isCustomMode)) {
        return
      }
      unsavedGuard.guardAction(() => {
        setDraftName('')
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
      })
    },
    [
      selectedTemplateId,
      isCustomMode,
      templates,
      activeSchema,
      effectiveKind,
      setDeploySelection,
      unsavedGuard,
    ],
  )

  const handleSelectSession = React.useCallback(
    (sessionId: string) => {
      setDeploySelection({ sessionId })
      if (searchParams.has('session_id')) {
        const nextParams = new URLSearchParams(searchParams)
        if (sessionId) {
          nextParams.set('session_id', sessionId)
        } else {
          nextParams.delete('session_id')
        }
        setSearchParams(nextParams, { replace: true })
      }
    },
    [searchParams, setSearchParams, setDeploySelection],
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
    schemasErrorDetail,
    refetchSchemas,
    schemas,
    activeSchema,
    activePilotSessions,
    selectedSessionId,
    selectedSession,
    sessionFallbackNotice,
    isSelectedSessionUnclaimed,
    matchingTemplates,
    selectedTemplateId,
    selectedTemplate,
    isCustomMode,
    isDirty,
    dirtyKeys,
    unsavedGuard,
    templatePlan,
    draftName,
    setDraftName,
    formValues,
    formErrors,
    currentDeployment,
    isDeploymentActive,
    isMockProvider: health?.provider === 'mock',
    setDeploySelection,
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
  }
}
