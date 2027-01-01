import * as React from 'react'
import { usePluginSchemas, useTemplates } from '@/hooks'
import {
  buildSchemaByKind,
  partitionTemplatesByDeployability,
  resolveBoundTemplateIssue,
} from './templateSelectionUtils'

export function useBoundTemplateCatalog(templateId: string | null) {
  const templatesQuery = useTemplates()
  const schemasQuery = usePluginSchemas()

  const templates = React.useMemo(() => templatesQuery.data?.items ?? [], [templatesQuery.data])
  const schemaByKind = React.useMemo(
    () => buildSchemaByKind(schemasQuery.data?.items ?? []),
    [schemasQuery.data],
  )
  const { deployableTemplates, draftTemplates } = React.useMemo(
    () => partitionTemplatesByDeployability(templates, schemaByKind),
    [templates, schemaByKind],
  )
  const draftTemplateCount = draftTemplates.length
  const templateCatalogReady = templatesQuery.isSuccess && schemasQuery.isSuccess
  const templateIssue = React.useMemo(
    () =>
      resolveBoundTemplateIssue({
        templateId,
        templates,
        schemaByKind,
        ready: templateCatalogReady,
      }),
    [templateId, templates, schemaByKind, templateCatalogReady],
  )

  return {
    templates,
    schemaByKind,
    deployableTemplates,
    draftTemplateCount,
    templateCatalogReady,
    templateIssue,
  }
}
