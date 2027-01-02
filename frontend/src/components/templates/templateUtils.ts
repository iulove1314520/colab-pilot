import { formatSchemaParamValue, getSchemaDefaults } from '@/components/deploy/schemaUtils'
import { KIND_LABELS } from '@/lib/domainLabels'
import type {
  Kind,
  PluginSchema,
  PluginSpec,
  ScalarParamValue,
  Template,
} from '@/types/api'

export const BUILTIN_SCHEMA_KINDS: readonly Kind[] = [
  'clean',
  'comfyui',
  'minimax_h3',
  'llama_cpp',
  'jupyter',
]

export interface TemplateEditorState {
  id?: string
  name: string
  kind: Kind
  params: Record<string, ScalarParamValue>
  rawJson: string
  plugin: PluginSpec | null
}

export const EMPTY_TEMPLATE_EDITOR: TemplateEditorState = {
  name: '',
  kind: 'clean',
  params: {},
  rawJson: '{}',
  plugin: null,
}

export function getSupportedKinds(schemaByKind: Map<Kind, PluginSchema>): Kind[] {
  return schemaByKind.size > 0 ? Array.from(schemaByKind.keys()) : [...BUILTIN_SCHEMA_KINDS]
}

export function getFilterKinds(
  schemaByKind: Map<Kind, PluginSchema>,
  templates: readonly Template[] | undefined,
): Kind[] {
  const kinds = new Set<Kind>(getSupportedKinds(schemaByKind))
  for (const tpl of templates ?? []) kinds.add(tpl.kind)
  return Array.from(kinds)
}

export function createInitialEditorState(firstSchema: PluginSchema | undefined): TemplateEditorState {
  if (!firstSchema) return EMPTY_TEMPLATE_EDITOR
  return {
    name: '',
    kind: firstSchema.kind,
    params: getSchemaDefaults(firstSchema.parameters_schema),
    rawJson: '{}',
    plugin: null,
  }
}

export function isTemplateEditorDirty(
  initial: TemplateEditorState,
  current: TemplateEditorState,
): boolean {
  if (
    initial.name !== current.name ||
    initial.kind !== current.kind ||
    initial.rawJson !== current.rawJson
  ) {
    return true
  }
  const initialKeys = Object.keys(initial.params)
  const currentKeys = Object.keys(current.params)
  if (initialKeys.length !== currentKeys.length) return true
  for (const key of initialKeys) {
    if (initial.params[key] !== current.params[key]) return true
  }
  return JSON.stringify(initial.plugin ?? null) !== JSON.stringify(current.plugin ?? null)
}

export function matchesTemplateSearch(
  tpl: Template,
  query: string,
  schema: PluginSchema | undefined,
): boolean {
  if (!query) return true
  if (tpl.name.toLowerCase().includes(query)) return true
  if (KIND_LABELS[tpl.kind].toLowerCase().includes(query)) return true
  const props = schema?.parameters_schema.properties
  return Object.entries(tpl.parameters).some(([key, value]) => {
    const prop = props?.[key]
    const title = prop?.title ?? ''
    const formatted = formatSchemaParamValue(value, prop)
    return (
      key.toLowerCase().includes(query) ||
      title.toLowerCase().includes(query) ||
      String(value).toLowerCase().includes(query) ||
      formatted.toLowerCase().includes(query)
    )
  })
}
