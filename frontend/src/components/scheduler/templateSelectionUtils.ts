import type { Kind, PluginSchema, Template } from '@/types/api'

export type BoundTemplateIssueReason = 'missing' | 'non_deployable'

export interface BoundTemplateIssue {
  reason: BoundTemplateIssueReason
  templateId: string
  templateName: string | null
}

export function buildSchemaByKind(schemas: readonly PluginSchema[]): Map<Kind, PluginSchema> {
  return new Map(schemas.map((schema) => [schema.kind, schema]))
}

export function isTemplateDeployable(
  template: Pick<Template, 'kind'>,
  schemaByKind: ReadonlyMap<Kind, PluginSchema>,
): boolean {
  const schema = schemaByKind.get(template.kind)
  return schema ? schema.deployable : true
}

export function partitionTemplatesByDeployability(
  templates: readonly Template[],
  schemaByKind: ReadonlyMap<Kind, PluginSchema>,
): {
  deployableTemplates: Template[]
  draftTemplates: Template[]
} {
  const deployableTemplates: Template[] = []
  const draftTemplates: Template[] = []

  for (const tpl of templates) {
    if (isTemplateDeployable(tpl, schemaByKind)) {
      deployableTemplates.push(tpl)
    } else {
      draftTemplates.push(tpl)
    }
  }

  return { deployableTemplates, draftTemplates }
}

export function resolveBoundTemplateIssue(params: {
  templateId: string | null
  templates: readonly Template[]
  schemaByKind: ReadonlyMap<Kind, PluginSchema>
  ready: boolean
}): BoundTemplateIssue | null {
  const { templateId, templates, schemaByKind, ready } = params
  if (!ready || !templateId) {
    return null
  }

  const matched = templates.find((tpl) => tpl.id === templateId)
  if (!matched) {
    return {
      reason: 'missing',
      templateId,
      templateName: null,
    }
  }

  if (!isTemplateDeployable(matched, schemaByKind)) {
    return {
      reason: 'non_deployable',
      templateId,
      templateName: matched.name,
    }
  }

  return null
}
