import {
  pickAllowedSchemaParams,
  validateSchemaParams,
} from '@/components/deploy/schemaUtils'
import { formatApiError, KIND_LABELS } from '@/lib/domainLabels'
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

export type DirtyDeployMode = 'update' | 'save_as_new'

export const FORM_VALIDATION_ERROR_MESSAGE = '请先修正表单参数校验错误'

export const CLAIM_ERROR_OVERRIDES: Partial<Record<ErrorCode, string>> = {
  conflict: '实例接管窗口已过期或状态已变更，请重新申请实例',
}

export function validateAndPickFormParams(
  activeSchema: PluginSchema,
  formValues: Record<string, ScalarParamValue>,
  setFormErrors: (errors: Record<string, string>) => void,
): Record<string, ScalarParamValue> | null {
  const errs = validateSchemaParams(activeSchema.parameters_schema, formValues)
  if (Object.keys(errs).length > 0) {
    setFormErrors(errs)
    return null
  }
  setFormErrors({})
  return pickAllowedSchemaParams(activeSchema.parameters_schema, formValues)
}

export function buildTemplateUpdatePayload(
  selectedTemplate: Template,
  kind: Kind,
  cleanParams: Record<string, ScalarParamValue>,
): { id: string; input: TemplateInput } {
  return {
    id: selectedTemplate.id,
    input: {
      name: selectedTemplate.name,
      kind,
      parameters: cleanParams,
      plugin: selectedTemplate.plugin,
    },
  }
}

export function isDeploymentStatusActive(deployment: Deployment | null | undefined): boolean {
  return deployment != null && (deployment.status === 'pending' || deployment.status === 'running')
}

export function resolveSelectedSession(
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

export interface DeployFlowParams {
  activeSchema: PluginSchema | null
  selectedSessionId: string
  isSelectedSessionUnclaimed: boolean
  selectedTemplate: Template | null
  isDirty: boolean
  dirtyMode?: DirtyDeployMode
  draftName: string
  formValues: Record<string, ScalarParamValue>
  setFormErrors: (errors: Record<string, string>) => void
  onTemplateCreated: (created: Template) => void
  onTemplateUpdated: () => void
  claimSession: (sessionId: string) => Promise<unknown>
  saveTemplate: (vars: { id?: string; input: TemplateInput }) => Promise<Template>
  createDeployment: (body: { session_id: string; template_id: string }) => void
}

async function resolveDeployTemplateId(
  params: DeployFlowParams,
  activeSchema: PluginSchema,
  cleanParams: Record<string, ScalarParamValue>,
): Promise<string> {
  const { selectedTemplate, isDirty, dirtyMode, draftName } = params
  if (!selectedTemplate) {
    const created = await params.saveTemplate({
      input: {
        name: draftName.trim() || `${KIND_LABELS[activeSchema.kind]} 自定义部署`,
        kind: activeSchema.kind,
        parameters: cleanParams,
        plugin: null,
      },
    })
    params.onTemplateCreated(created)
    return created.id
  }
  if (!isDirty) return selectedTemplate.id
  if (dirtyMode === 'save_as_new') {
    const created = await params.saveTemplate({
      input: {
        name: draftName.trim() || `${selectedTemplate.name} (副本)`,
        kind: activeSchema.kind,
        parameters: cleanParams,
        plugin: selectedTemplate.plugin,
      },
    })
    params.onTemplateCreated(created)
    return created.id
  }
  const updated = await params.saveTemplate(
    buildTemplateUpdatePayload(selectedTemplate, activeSchema.kind, cleanParams),
  )
  params.onTemplateUpdated()
  return updated.id
}

export async function executeDeployFlow(params: DeployFlowParams): Promise<void> {
  const {
    activeSchema,
    selectedSessionId,
    isSelectedSessionUnclaimed,
    selectedTemplate,
    isDirty,
    formValues,
    setFormErrors,
  } = params

  if (!activeSchema) throw new Error('请选择应用')
  if (!activeSchema.deployable) {
    throw new Error('该应用类型当前仅支持保存草稿，尚不可部署')
  }
  if (!selectedSessionId) throw new Error('请先选择运行中的托管实例')

  const cleanParams = validateAndPickFormParams(activeSchema, formValues, setFormErrors)
  if (!cleanParams) {
    throw new Error(FORM_VALIDATION_ERROR_MESSAGE)
  }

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

  const tplId = await resolveDeployTemplateId(params, activeSchema, cleanParams)
  params.createDeployment({
    session_id: selectedSessionId,
    template_id: tplId,
  })
}
