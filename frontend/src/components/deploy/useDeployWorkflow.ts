import * as React from 'react'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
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
} from '@/hooks'
import { formatApiError, KIND_LABELS } from '@/lib/domainLabels'
import { useDraftStore } from '@/stores/draftStore'
import type {
  Deployment,
  ErrorCode,
  Kind,
  PluginSchema,
  ScalarParamValue,
  Session,
  Template,
  TemplateInput,
} from '@/types/api'

const CLAIM_ERROR_OVERRIDES: Partial<Record<ErrorCode, string>> = {
  conflict: '实例接管窗口已过期或状态已变更，请重新申请实例',
}

function isDeploymentStatusActive(deployment: Deployment | null | undefined): boolean {
  return deployment != null && (deployment.status === 'pending' || deployment.status === 'running')
}

function resolveSelectedSession(
  activePilotSessions: Session[],
  querySessionId: string,
  savedSessionId: string,
): {
  session: Session | null
  queryMatched: boolean
} {
  if (querySessionId) {
    const matchedQuery = activePilotSessions.find((s) => s.id === querySessionId)
    if (matchedQuery) {
      return { session: matchedQuery, queryMatched: true }
    }
    return { session: activePilotSessions[0] ?? null, queryMatched: false }
  }
  if (savedSessionId) {
    const matched = activePilotSessions.find((s) => s.id === savedSessionId)
    if (matched) return { session: matched, queryMatched: false }
  }
  return { session: activePilotSessions[0] ?? null, queryMatched: false }
}

function resolveCurrentDeployment(
  hasDeployments: boolean,
  lastDeployment: Deployment | null | undefined,
  firstDeployment: Deployment | undefined,
): Deployment | null {
  if (!hasDeployments) return null
  return lastDeployment ?? firstDeployment ?? null
}

interface DeployFlowParams {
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
  claimSession: (sessionId: string) => Promise<unknown>
  saveTemplate: (vars: { id?: string; input: TemplateInput }) => Promise<Template>
  createDeployment: (body: { session_id: string; template_id: string }) => void
}

async function executeDeployFlow(params: DeployFlowParams): Promise<void> {
  const {
    activeSchema,
    selectedSessionId,
    isSelectedSessionUnclaimed,
    selectedTemplate,
    isDirty,
    draftName,
    formValues,
    setFormErrors,
  } = params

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
  const cleanParams = pickAllowedSchemaParams(activeSchema.parameters_schema, formValues)

  const needsSave = !selectedTemplate || isDirty
  if (needsSave && !activeSchema.can_save) {
    throw new Error(
      selectedTemplate ? '该应用类型当前不支持保存修改后的配置' : '该应用类型当前不支持保存自定义配置',
    )
  }

  if (isSelectedSessionUnclaimed) {
    try {
      await params.claimSession(selectedSessionId)
    } catch (claimErr) {
      throw new Error(formatApiError(claimErr, '接管实例失败', CLAIM_ERROR_OVERRIDES), {
        cause: claimErr,
      })
    }
  }

  let tplId = selectedTemplate?.id ?? ''
  if (!selectedTemplate) {
    const created = await params.saveTemplate({
      input: {
        name: draftName.trim() || `${KIND_LABELS[activeSchema.kind]} 自定义部署`,
        kind: activeSchema.kind,
        parameters: cleanParams,
        plugin: null,
      },
    })
    tplId = created.id
    params.onTemplateCreated(created)
  } else if (isDirty) {
    const updated = await params.saveTemplate({
      id: selectedTemplate.id,
      input: {
        name: selectedTemplate.name,
        kind: activeSchema.kind,
        parameters: cleanParams,
        plugin: selectedTemplate.plugin,
      },
    })
    tplId = updated.id
    params.onTemplateUpdated()
  }

  params.createDeployment({
    session_id: selectedSessionId,
    template_id: tplId,
  })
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

  const { data: health } = useHealth()

  const {
    data: schemasPage,
    isLoading: schemasLoading,
    isError: schemasError,
    refetch: refetchSchemas,
  } = usePluginSchemas()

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

  const isDirty = dirtyKeys.size > 0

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
    isPending:
      claimForDeployBase.isPending ||
      autoSaveTemplateForDeploy.isPending ||
      createDeploymentBase.isPending,
    mutate: () => {
      void executeDeployFlow({
        activeSchema,
        selectedSessionId,
        isSelectedSessionUnclaimed,
        selectedTemplate,
        isDirty,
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
          setEditedValues(null)
        },
        claimSession: (sessionId) => claimForDeployBase.mutateAsync(sessionId),
        saveTemplate: (vars) => autoSaveTemplateForDeploy.mutateAsync(vars),
        createDeployment: (body) => createDeploymentBase.mutate(body),
      }).catch((err: unknown) => {
        toast.error(formatApiError(err, '发起部署失败'))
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
