import * as React from 'react'
import { Plus, Upload } from 'lucide-react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { PageHeader } from '@/components/shared/PageHeader'
import { TemplateDeleteDialog } from '@/components/templates/TemplateDeleteDialog'
import {
  TemplateEditorDialog,
  type TemplateEditorState,
} from '@/components/templates/TemplateEditorDialog'
import {
  TemplateGallery,
  type KindFilter,
} from '@/components/templates/TemplateGallery'
import {
  downloadExportedTemplate,
  parseImportedTemplateJson,
} from '@/components/templates/templateIo'
import {
  createInitialEditorState,
  EMPTY_TEMPLATE_EDITOR,
  getFilterKinds,
  isTemplateEditorDirty,
  matchesTemplateSearch,
} from '@/components/templates/templateUtils'
import { Button } from '@/components/ui/Button'
import { FileInput } from '@/components/ui/Input'
import { ErrorState, PageLoadingSkeleton } from '@/components/ui/StateViews'
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog'
import {
  useAutoSchedule,
  useCopyTemplate,
  useDeleteTemplate,
  useExportTemplate,
  useImportTemplate,
  usePluginSchemas,
  useSaveTemplate,
  useSetDefaultTemplate,
  useTemplates,
  useUnsavedChangesGuard,
} from '@/hooks'
import { formatApiError } from '@/lib/domainLabels'
import { getSchemaDefaults } from '@/lib/schemaUtils'
import { useDraftStore } from '@/stores/draftStore'
import type { ErrorCode, Template } from '@/types/api'

const DELETE_TEMPLATE_ERROR_OVERRIDES: Partial<Record<ErrorCode, string>> = {
  conflict: '该模板正被进行中的调度任务或已启用的每日自动定时使用，请先取消任务或解除绑定后再删除',
}

export function TemplatesPage() {
  const navigate = useNavigate()
  const updateSchedulerDraft = useDraftStore((s) => s.updateSchedulerDraft)
  const setDeploySelection = useDraftStore((s) => s.setDeploySelection)
  const clearDeletedTemplate = useDraftStore((s) => s.clearDeletedTemplate)

  const [editorOpen, setEditorOpen] = React.useState(false)
  const [editor, setEditor] = React.useState<TemplateEditorState>(EMPTY_TEMPLATE_EDITOR)
  const [initialEditor, setInitialEditor] =
    React.useState<TemplateEditorState>(EMPTY_TEMPLATE_EDITOR)
  const [formErrors, setFormErrors] = React.useState<Record<string, string>>({})
  const [deleteTarget, setDeleteTarget] = React.useState<Template | null>(null)
  const [exportingId, setExportingId] = React.useState<string | null>(null)
  const [searchQuery, setSearchQuery] = React.useState('')
  const [kindFilter, setKindFilter] = React.useState<KindFilter>('all')
  const fileInputRef = React.useRef<HTMLInputElement>(null)

  const { data: page, isLoading, isError, error, refetch } = useTemplates()
  const { data: schemasPage, isLoading: schemasLoading } = usePluginSchemas()
  const { data: autoSchedule } = useAutoSchedule()
  const schemasLoaded = Boolean(schemasPage)

  const isEditorDirty = React.useMemo(
    () => editorOpen && isTemplateEditorDirty(initialEditor, editor),
    [editorOpen, initialEditor, editor],
  )
  const editorGuard = useUnsavedChangesGuard(isEditorDirty)

  const schemaByKind = React.useMemo(
    () => new Map((schemasPage?.items ?? []).map((s) => [s.kind, s])),
    [schemasPage],
  )
  const filterKinds = React.useMemo(
    () => getFilterKinds(schemaByKind, page?.items),
    [schemaByKind, page?.items],
  )

  const saveMutation = useSaveTemplate({
    onSuccess: () => {
      toast.success(editor.id ? '模板已更新' : '新模板已创建')
      setEditorOpen(false)
    },
    onError: (err) => toast.error(formatApiError(err, '保存模板失败')),
  })

  const copyMutation = useCopyTemplate({
    onSuccess: () => toast.success('已复制模板'),
    onError: (err) => toast.error(formatApiError(err, '复制模板失败')),
  })

  const defaultMutation = useSetDefaultTemplate({
    onSuccess: () => toast.success('已设为默认模板'),
    onError: (err) => toast.error(formatApiError(err, '设为默认模板失败')),
  })

  const deleteMutation = useDeleteTemplate({
    onSuccess: (_ack, deletedId) => {
      clearDeletedTemplate(deletedId)
      toast.info('模板已删除')
      setDeleteTarget(null)
    },
    onError: (err) =>
      toast.error(formatApiError(err, '删除模板失败', DELETE_TEMPLATE_ERROR_OVERRIDES)),
  })

  const exportMutation = useExportTemplate()
  const importMutation = useImportTemplate()

  const handleOpenCreate = () => {
    const initial = createInitialEditorState(schemasPage?.items[0])
    setInitialEditor(initial)
    setEditor(initial)
    setFormErrors({})
    setEditorOpen(true)
  }

  const handleOpenEdit = (tpl: Template) => {
    const s = schemaByKind.get(tpl.kind)
    const initial: TemplateEditorState = {
      id: tpl.id,
      name: tpl.name,
      kind: tpl.kind,
      params: s ? getSchemaDefaults(s.parameters_schema, tpl.parameters) : tpl.parameters,
      rawJson: JSON.stringify(tpl.parameters, null, 2),
      plugin: tpl.plugin ?? null,
    }
    setInitialEditor(initial)
    setEditor(initial)
    setFormErrors({})
    setEditorOpen(true)
  }

  const handleEditorOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setEditorOpen(true)
      return
    }
    editorGuard.guardAction(() => {
      setEditorOpen(false)
    })
  }

  const handleExportSingle = async (tpl: Template) => {
    setExportingId(tpl.id)
    try {
      const exported = await exportMutation.mutateAsync(tpl.id)
      downloadExportedTemplate(tpl.id, exported)
      toast.success(`已导出模板「${tpl.name}」（不含 ID 与凭据）`)
    } catch (err) {
      toast.error(formatApiError(err, '导出失败'))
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
      const parsed = parseImportedTemplateJson(await file.text())
      if (!parsed.ok) {
        toast.warning('JSON 缺少 name 或 kind 字段')
        return
      }
      await importMutation.mutateAsync(parsed.payload)
      toast.success(`已导入模板「${parsed.payload.name}」`)
    } catch (err) {
      toast.error(formatApiError(err, '导入失败：JSON 格式无效'))
    } finally {
      e.target.value = ''
    }
  }

  const handleUseTemplate = (tpl: Template) => {
    const schema = schemaByKind.get(tpl.kind)
    if (!schema || !schema.deployable) {
      toast.warning(
        schemasLoading
          ? '应用规范加载中，请稍后再试'
          : `模板「${tpl.name}」为草稿状态，暂不支持直接部署`,
      )
      return
    }
    updateSchedulerDraft({ templateId: tpl.id })
    setDeploySelection({ templateId: tpl.id, kind: tpl.kind })
    toast.success(`已绑定模板「${tpl.name}」`)
    navigate('/deploy')
  }

  if (isLoading) return <PageLoadingSkeleton cards={3} />
  if (isError || !page) {
    return (
      <ErrorState
        message={formatApiError(error, '无法加载部署模板列表，请稍后重试')}
        onRetry={() => void refetch()}
      />
    )
  }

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

      <TemplateGallery
        templates={templates}
        filteredTemplates={filteredTemplates}
        filterKinds={filterKinds}
        searchQuery={searchQuery}
        kindFilter={kindFilter}
        hasActiveFilters={hasActiveFilters}
        schemaByKind={schemaByKind}
        schemasLoaded={schemasLoaded}
        settingDefaultId={defaultMutation.isPending ? (defaultMutation.variables ?? null) : null}
        copyingId={copyMutation.isPending ? (copyMutation.variables ?? null) : null}
        exportingId={exportingId}
        onSearchChange={setSearchQuery}
        onKindFilterChange={setKindFilter}
        onResetFilters={() => {
          setSearchQuery('')
          setKindFilter('all')
        }}
        onCreate={handleOpenCreate}
        onUse={handleUseTemplate}
        onEdit={handleOpenEdit}
        onSetDefault={(target) => defaultMutation.mutate(target.id)}
        onCopy={(target) => copyMutation.mutate(target.id)}
        onExport={(target) => void handleExportSingle(target)}
        onDelete={setDeleteTarget}
      />

      <TemplateEditorDialog
        open={editorOpen}
        editor={editor}
        formErrors={formErrors}
        schemaByKind={schemaByKind}
        schemasLoading={schemasLoading}
        isSaving={saveMutation.isPending}
        onOpenChange={handleEditorOpenChange}
        onEditorChange={setEditor}
        onFormErrorsChange={setFormErrors}
        onSave={(payload) => saveMutation.mutate(payload)}
      />

      <UnsavedChangesDialog
        guard={editorGuard}
        title="放弃未保存的模板修改？"
        description="关闭模板编辑器将丢失当前尚未保存的修改。"
      />

      <TemplateDeleteDialog
        target={deleteTarget}
        autoSchedule={autoSchedule}
        isDeleting={deleteMutation.isPending}
        onClose={() => setDeleteTarget(null)}
        onConfirm={(id) => deleteMutation.mutate(id)}
      />
    </div>
  )
}
