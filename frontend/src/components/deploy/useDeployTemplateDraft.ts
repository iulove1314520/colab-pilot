import * as React from 'react'
import { toast } from 'sonner'
import {
  FORM_VALIDATION_ERROR_MESSAGE,
  buildTemplateUpdatePayload,
  validateAndPickFormParams,
} from '@/components/deploy/deployFlow'
import {
  getDirtySchemaKeys,
  getSchemaDefaults,
} from '@/components/deploy/schemaUtils'
import {
  useSaveTemplate,
  useTemplatePlan,
  useTemplates,
  useUnsavedChangesGuard,
} from '@/hooks'
import { formatApiError, KIND_LABELS } from '@/lib/domainLabels'
import { useDraftStore } from '@/stores/draftStore'
import type { Kind, PluginSchema, ScalarParamValue, Template, TemplateInput } from '@/types/api'

type SaveAction = 'save_new' | 'update' | 'deploy' | null

function prepareSavableFormParams(
  activeSchema: PluginSchema,
  formValues: Record<string, ScalarParamValue>,
  setFormErrors: (errors: Record<string, string>) => void,
): Record<string, ScalarParamValue> | null {
  if (!activeSchema.can_save) {
    toast.error('该应用类型当前不支持保存模板')
    return null
  }
  const cleanParams = validateAndPickFormParams(activeSchema, formValues, setFormErrors)
  if (!cleanParams) {
    toast.error(FORM_VALIDATION_ERROR_MESSAGE)
    return null
  }
  return cleanParams
}

export function useDeployTemplateDraft(schemas: PluginSchema[]) {
  const savedTemplateId = useDraftStore((s) => s.deploySelectedTemplateId)
  const savedKind = useDraftStore((s) => s.deploySelectedKind)
  const setDeploySelection = useDraftStore((s) => s.setDeploySelection)

  const [customConfigMode, setCustomConfigMode] = React.useState(false)
  const [draftName, setDraftName] = React.useState('')
  const [editedValues, setEditedValues] = React.useState<
    Record<string, ScalarParamValue> | null
  >(null)
  const [formErrors, setFormErrors] = React.useState<Record<string, string>>({})
  const [activeSaveAction, setActiveSaveAction] = React.useState<SaveAction>(null)

  const { data: templatesPage } = useTemplates()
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

  const saveTemplateBase = useSaveTemplate()
  const { mutateAsync: saveTemplateAsync } = saveTemplateBase

  const saveTemplateMutation = {
    isPending: saveTemplateBase.isPending && activeSaveAction === 'save_new',
    mutate: () => {
      if (!activeSchema) {
        toast.error('未选择应用类型')
        return
      }
      const cleanParams = prepareSavableFormParams(activeSchema, formValues, setFormErrors)
      if (!cleanParams) return
      const fallbackName = selectedTemplate
        ? `${selectedTemplate.name} (副本)`
        : `${KIND_LABELS[activeSchema.kind]} 草稿`
      setActiveSaveAction('save_new')
      saveTemplateBase.mutate(
        {
          input: {
            name: draftName.trim() || fallbackName,
            kind: activeSchema.kind,
            parameters: cleanParams,
            plugin: selectedTemplate?.plugin ?? null,
          },
        },
        {
          onSuccess: (created) => {
            setCustomConfigMode(false)
            setDraftName('')
            setEditedValues(null)
            setFormErrors({})
            setDeploySelection({ templateId: created.id, kind: created.kind })
            toast.success(`已保存为模板「${created.name}」`)
          },
          onError: (err) => toast.error(formatApiError(err, '保存模板失败')),
          onSettled: () => setActiveSaveAction((prev) => (prev === 'save_new' ? null : prev)),
        },
      )
    },
  }

  const updateTemplateMutation = {
    isPending: saveTemplateBase.isPending && activeSaveAction === 'update',
    mutate: () => {
      if (!activeSchema || !selectedTemplate) {
        toast.error('请先选择要更新的已保存模板')
        return
      }
      const cleanParams = prepareSavableFormParams(activeSchema, formValues, setFormErrors)
      if (!cleanParams) return
      setActiveSaveAction('update')
      saveTemplateBase.mutate(
        buildTemplateUpdatePayload(selectedTemplate, activeSchema.kind, cleanParams),
        {
          onSuccess: (updated) => {
            setEditedValues(null)
            setFormErrors({})
            toast.success(`已更新模板「${updated.name}」`)
          },
          onError: (err) => toast.error(formatApiError(err, '更新模板失败')),
          onSettled: () => setActiveSaveAction((prev) => (prev === 'update' ? null : prev)),
        },
      )
    },
  }

  const isSavingForDeploy = saveTemplateBase.isPending && activeSaveAction === 'deploy'
  const saveForDeploy = React.useCallback(
    async (vars: { id?: string; input: TemplateInput }) => {
      setActiveSaveAction('deploy')
      try {
        return await saveTemplateAsync(vars)
      } finally {
        setActiveSaveAction((prev) => (prev === 'deploy' ? null : prev))
      }
    },
    [saveTemplateAsync],
  )

  const markTemplateCreated = React.useCallback(
    (created: Template) => {
      setCustomConfigMode(false)
      setDraftName('')
      setEditedValues(null)
      setDeploySelection({ templateId: created.id, kind: created.kind })
    },
    [setDeploySelection],
  )

  const markTemplateUpdated = React.useCallback(() => {
    setDraftName('')
    setEditedValues(null)
  }, [])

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
    activeSchema,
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
    setFormErrors,
    handleSelectKind,
    handleSelectTemplate,
    handleResetToSaved,
    handleFormValuesChange,
    saveTemplateMutation,
    updateTemplateMutation,
    isSavingForDeploy,
    saveForDeploy,
    markTemplateCreated,
    markTemplateUpdated,
  }
}
