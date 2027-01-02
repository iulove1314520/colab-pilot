import { downloadFile } from '@/lib/utils'
import { sanitizeNonSensitiveParams } from '@/stores/draftStore'
import type { ScalarParamValue, TemplateInput } from '@/types/api'

export type ParsedTemplateImport =
  | { ok: true; payload: TemplateInput }
  | { ok: false; reason: 'missing_fields' }

export function parseImportedTemplateJson(rawText: string): ParsedTemplateImport {
  const parsed = JSON.parse(rawText) as Partial<TemplateInput>
  if (!parsed.name || !parsed.kind) {
    return { ok: false, reason: 'missing_fields' }
  }
  return {
    ok: true,
    payload: {
      name: parsed.name,
      kind: parsed.kind,
      parameters: sanitizeNonSensitiveParams(
        (parsed.parameters ?? {}) as Record<string, ScalarParamValue>,
      ),
      plugin: parsed.plugin ?? null,
    },
  }
}

export function downloadExportedTemplate(templateId: string, exported: unknown): void {
  downloadFile(
    `template-${templateId}.json`,
    JSON.stringify(exported, null, 2),
    'application/json',
  )
}
