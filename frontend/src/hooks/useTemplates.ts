import { queryOptions, useMutation, useQuery } from '@tanstack/react-query'
import { api, queryKeys } from '@/api/endpoints'
import type { Ack, Kind, Page, Template, TemplateInput } from '@/types/api'
import { invalidateTemplateState } from './invalidation'
import type { MutationOverrides, QueryOverrides } from './types'
import { useInvalidatingMutation } from './useInvalidatingMutation'

export interface PluginSchemasParams {
  kind?: Kind
  limit?: number
  offset?: number
}

export function templatesQueryOptions(limit = 50, offset = 0) {
  return queryOptions({
    queryKey: queryKeys.templates,
    queryFn: () => api.getTemplates(limit, offset),
  })
}

export function pluginSchemasQueryOptions(params?: PluginSchemasParams) {
  return queryOptions({
    queryKey: queryKeys.pluginSchemas(params?.kind),
    queryFn: () => api.getPluginSchemas(params),
  })
}

export function templatePlanQueryOptions(id: string | undefined) {
  return queryOptions({
    queryKey: queryKeys.templatePlan(id ?? 'none'),
    queryFn: () => api.getTemplatePlan(id!),
    enabled: Boolean(id),
  })
}

export function useTemplates(options?: QueryOverrides) {
  return useQuery({
    ...templatesQueryOptions(),
    ...options,
  })
}

export function usePluginSchemas(
  params?: PluginSchemasParams,
  options?: QueryOverrides,
) {
  return useQuery({
    ...pluginSchemasQueryOptions(params),
    ...options,
  })
}

export function useTemplatePlan(id: string | undefined, options?: QueryOverrides) {
  return useQuery({
    ...templatePlanQueryOptions(id),
    ...options,
  })
}

export function useSaveTemplate(
  options?: MutationOverrides<Template, { id?: string; input: TemplateInput }>,
) {
  return useInvalidatingMutation(
    (payload: { id?: string; input: TemplateInput }) =>
      payload.id
        ? api.updateTemplate(payload.id, payload.input)
        : api.createTemplate(payload.input),
    (queryClient, saved) => {
      queryClient.setQueryData<Page<Template>>(queryKeys.templates, (prev) => {
        if (!prev) return prev
        const exists = prev.items.some((item) => item.id === saved.id)
        const items = exists
          ? prev.items.map((item) => (item.id === saved.id ? saved : item))
          : [...prev.items, saved]
        return {
          items,
          total: exists ? prev.total : prev.total + 1,
        }
      })
      void invalidateTemplateState(queryClient)
    },
    options,
  )
}

export function useCopyTemplate(options?: MutationOverrides<Template, string>) {
  return useInvalidatingMutation(
    (id: string) => api.copyTemplate(id),
    (queryClient) => invalidateTemplateState(queryClient),
    options,
  )
}

export function useSetDefaultTemplate(options?: MutationOverrides<Template, string>) {
  return useInvalidatingMutation(
    (id: string) => api.setDefaultTemplate(id),
    (queryClient) => invalidateTemplateState(queryClient),
    options,
  )
}

export function useDeleteTemplate(options?: MutationOverrides<Ack, string>) {
  return useInvalidatingMutation(
    (id: string) => api.deleteTemplate(id),
    (queryClient) => invalidateTemplateState(queryClient),
    options,
  )
}

export function useImportTemplate(options?: MutationOverrides<Template, TemplateInput>) {
  return useInvalidatingMutation(
    (body: TemplateInput) => api.importTemplate(body),
    (queryClient) => invalidateTemplateState(queryClient),
    options,
  )
}

export function useExportTemplate(options?: MutationOverrides<TemplateInput, string>) {
  return useMutation({
    ...options,
    mutationFn: (id: string) => api.exportTemplate(id),
  })
}
