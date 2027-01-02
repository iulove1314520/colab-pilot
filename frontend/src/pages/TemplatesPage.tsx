import * as React from 'react'
import { Plus, Search, Upload, X } from 'lucide-react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { getSchemaDefaults } from '@/components/deploy/schemaUtils'
import { PageHeader } from '@/components/layout/PageHeader'
import { TemplateCard } from '@/components/templates/TemplateCard'
import {
  TemplateEditorDialog,
  type TemplateEditorState,
} from '@/components/templates/TemplateEditorDialog'
import { Button } from '@/components/ui/Button'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { FileInput, Input } from '@/components/ui/Input'
import { EmptyState, ErrorState, PageLoadingSkeleton } from '@/components/ui/StateViews'
import {
  useCopyTemplate,
  useDeleteTemplate,
  useExportTemplate,
  useImportTemplate,
  usePluginSchemas,
  useSaveTemplate,
  useSetDefaultTemplate,
  useTemplates,
} from '@/hooks'
import { KIND_LABELS } from '@/lib/domainLabels'
import { cn, downloadFile } from '@/lib/utils'
import { sanitizeNonSensitiveParams, useDraftStore } from '@/stores/draftStore'
import type {
  Kind,
  PluginSchema,
  ScalarParamValue,
  Template,
  TemplateInput,
} from '@/types/api'

type KindFilter = 'all' | Kind

const ALL_KINDS = Object.keys(KIND_LABELS) as Kind[]

const EMPTY_TEMPLATE_EDITOR: TemplateEditorState = {
  name: '',
  kind: 'clean',
  params: {},
  rawJson: '{}',
  plugin: null,
}

function matchesTemplateSearch(
  tpl: Template,
  query: string,
  schema: PluginSchema | undefined,
): boolean {
  if (!query) return true
  if (tpl.name.toLowerCase().includes(query)) return true
  if (KIND_LABELS[tpl.kind].toLowerCase().includes(query)) return true
  const props = schema?.parameters_schema.properties
  return Object.entries(tpl.parameters).some(([key, value]) => {
    const title = props?.[key]?.title ?? ''
    return (
      key.toLowerCase().includes(query) ||
      title.toLowerCase().includes(query) ||
      String(value).toLowerCase().includes(query)
    )
  })
}

export function TemplatesPage() {
  const navigate = useNavigate()
  const updateSchedulerDraft = useDraftStore((s) => s.updateSchedulerDraft)
  const setDeploySelection = useDraftStore((s) => s.setDeploySelection)
  const clearDeletedTemplate = useDraftStore((s) => s.clearDeletedTemplate)

  const [editorOpen, setEditorOpen] = React.useState(false)
  const [editor, setEditor] = React.useState<TemplateEditorState>(EMPTY_TEMPLATE_EDITOR)
  const [formErrors, setFormErrors] = React.useState<Record<string, string>>({})
  const [deleteTarget, setDeleteTarget] = React.useState<Template | null>(null)
  const [exportingId, setExportingId] = React.useState<string | null>(null)
  const [searchQuery, setSearchQuery] = React.useState('')
  const [kindFilter, setKindFilter] = React.useState<KindFilter>('all')
  const fileInputRef = React.useRef<HTMLInputElement>(null)

  const { data: page, isLoading, isError, refetch } = useTemplates()
  const { data: schemasPage } = usePluginSchemas()

  const schemaByKind = React.useMemo(
    () => new Map((schemasPage?.items ?? []).map((s) => [s.kind, s])),
    [schemasPage],
  )

  const saveMutation = useSaveTemplate({
    onSuccess: () => {
      toast.success(editor.id ? '模板已更新' : '新模板已创建')
      setEditorOpen(false)
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '保存模板失败'),
  })

  const copyMutation = useCopyTemplate({
    onSuccess: () => {
      toast.success('已复制模板')
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '复制模板失败'),
  })

  const defaultMutation = useSetDefaultTemplate({
    onSuccess: () => {
      toast.success('已设为默认模板')
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '设为默认模板失败'),
  })

  const deleteMutation = useDeleteTemplate({
    onSuccess: (_ack, deletedId) => {
      clearDeletedTemplate(deletedId)
      toast.info('模板已删除')
      setDeleteTarget(null)
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除模板失败'),
  })

  const exportMutation = useExportTemplate()
  const importMutation = useImportTemplate()

  const handleOpenCreate = () => {
    setEditor(EMPTY_TEMPLATE_EDITOR)
    setFormErrors({})
    setEditorOpen(true)
  }

  const handleOpenEdit = (tpl: Template) => {
    const s = schemaByKind.get(tpl.kind)
    setEditor({
      id: tpl.id,
      name: tpl.name,
      kind: tpl.kind,
      params: s ? getSchemaDefaults(s.parameters_schema, tpl.parameters) : tpl.parameters,
      rawJson: JSON.stringify(tpl.parameters, null, 2),
      plugin: tpl.plugin ?? null,
    })
    setFormErrors({})
    setEditorOpen(true)
  }

  const handleExportSingle = async (tpl: Template) => {
    setExportingId(tpl.id)
    try {
      const exported = await exportMutation.mutateAsync(tpl.id)
      downloadFile(
        `template-${tpl.id}.json`,
        JSON.stringify(exported, null, 2),
        'application/json',
      )
      toast.success(`已导出模板「${tpl.name}」（不含 ID 与凭据）`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导出失败')
    } finally {
      setExportingId(null)
    }
  }

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (importMutation.isPending) {
      e.target.value = ''
      return
    }
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text()) as Partial<TemplateInput>
      if (!parsed.name || !parsed.kind) {
        toast.warning('JSON 缺少 name 或 kind 字段')
        return
      }
      await importMutation.mutateAsync({
        name: parsed.name,
        kind: parsed.kind,
        parameters: sanitizeNonSensitiveParams(
          (parsed.parameters ?? {}) as Record<string, ScalarParamValue>,
        ),
        plugin: parsed.plugin ?? null,
      })
      toast.success(`已导入模板「${parsed.name}」`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '导入失败：JSON 格式无效')
    } finally {
      e.target.value = ''
    }
  }

  const handleUseTemplate = (tpl: Template) => {
    const schema = schemaByKind.get(tpl.kind)
    if (schema && !schema.deployable) {
      toast.warning(`模板「${tpl.name}」为草稿状态，暂不支持直接部署`)
      return
    }
    updateSchedulerDraft({ templateId: tpl.id })
    setDeploySelection({ templateId: tpl.id, kind: tpl.kind })
    toast.success(`已绑定模板「${tpl.name}」`)
    navigate('/deploy')
  }

  if (isLoading) return <PageLoadingSkeleton cards={3} />
  if (isError || !page) return <ErrorState onRetry={() => void refetch()} />

  const templates = page.items
  const normalizedQuery = searchQuery.trim().toLowerCase()
  const filteredTemplates = templates.filter((tpl) => {
    if (kindFilter !== 'all' && tpl.kind !== kindFilter) return false
    return matchesTemplateSearch(tpl, normalizedQuery, schemaByKind.get(tpl.kind))
  })
  const hasActiveFilters = normalizedQuery.length > 0 || kindFilter !== 'all'

  return (
    <div className="space-y-4">
      <PageHeader
        title="部署模板"
        description="支持按后端应用规范编辑内置模板草稿；导入导出仅包含模板配置本身，不含 ID、默认值标记、密钥或信任状态。"
        actions={
          <>
            <FileInput
              ref={fileInputRef}
              accept="application/json"
              disabled={importMutation.isPending}
              onChange={(e) => void handleImportFile(e)}
            />
            <Button
              variant="secondary"
              size="sm"
              loading={importMutation.isPending}
              disabled={importMutation.isPending}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              导入 JSON
            </Button>
            <Button variant="primary" size="sm" onClick={handleOpenCreate}>
              <Plus className="h-3.5 w-3.5" />
              新建模板
            </Button>
          </>
        }
      />

      {templates.length > 0 ? (
        <div className="space-y-3 rounded-lg border border-border-subtle bg-bg-surface p-3.5">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-tertiary"
              aria-hidden="true"
            />
            <Input
              aria-label="搜索模板"
              placeholder="搜索模板名称或参数值..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8 pr-8"
            />
            {searchQuery ? (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-xs p-0.5 text-text-tertiary hover:text-text-primary cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="按应用类型筛选">
            <button
              type="button"
              aria-pressed={kindFilter === 'all'}
              onClick={() => setKindFilter('all')}
              className={cn(
                'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                kindFilter === 'all'
                  ? 'border-accent bg-accent-muted/35 text-accent-text'
                  : 'border-border-subtle bg-bg-subtle/40 text-text-secondary hover:border-border-default hover:text-text-primary',
              )}
            >
              全部
            </button>
            {ALL_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={kindFilter === kind}
                onClick={() => setKindFilter(kind)}
                className={cn(
                  'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                  kindFilter === kind
                    ? 'border-accent bg-accent-muted/35 text-accent-text'
                    : 'border-border-subtle bg-bg-subtle/40 text-text-secondary hover:border-border-default hover:text-text-primary',
                )}
              >
                {KIND_LABELS[kind]}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {templates.length === 0 ? (
        <EmptyState
          title="尚未创建部署模板"
          description="创建模板以复用非敏感标量参数，并支持在 GPU 调度成功后自动部署。"
          action={
            <Button variant="primary" size="sm" onClick={handleOpenCreate}>
              新建模板
            </Button>
          }
        />
      ) : filteredTemplates.length === 0 ? (
        <EmptyState
          title="没有匹配的部署模板"
          description="尝试调整搜索关键词或切换应用类型筛选条件。"
          action={
            hasActiveFilters ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearchQuery('')
                  setKindFilter('all')
                }}
              >
                重置筛选条件
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filteredTemplates.map((tpl) => (
            <TemplateCard
              key={tpl.id}
              template={tpl}
              schema={schemaByKind.get(tpl.kind)}
              isSettingDefault={
                defaultMutation.isPending && defaultMutation.variables === tpl.id
              }
              isCopying={copyMutation.isPending && copyMutation.variables === tpl.id}
              isExporting={exportingId === tpl.id}
              onUse={handleUseTemplate}
              onEdit={handleOpenEdit}
              onSetDefault={(target) => defaultMutation.mutate(target.id)}
              onCopy={(target) => copyMutation.mutate(target.id)}
              onExport={(target) => void handleExportSingle(target)}
              onDelete={setDeleteTarget}
            />
          ))}
        </div>
      )}

      <TemplateEditorDialog
        open={editorOpen}
        editor={editor}
        formErrors={formErrors}
        schemaByKind={schemaByKind}
        isSaving={saveMutation.isPending}
        onOpenChange={setEditorOpen}
        onEditorChange={setEditor}
        onFormErrorsChange={setFormErrors}
        onSave={(payload) => saveMutation.mutate(payload)}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title={`删除模板「${deleteTarget?.name ?? ''}」`}
        description="删除后无法恢复，但已执行的部署记录不受影响。"
        confirmLabel="确认删除"
        destructive
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id)
        }}
      />
    </div>
  )
}
