import * as React from 'react'
import {
  Copy,
  Download,
  PenLine,
  Plus,
  Rocket,
  Star,
  Trash,
  Upload,
} from 'lucide-react'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { SchemaForm } from '@/components/deploy/SchemaForm'
import {
  getSchemaDefaults,
  pickAllowedSchemaParams,
  validateSchemaParams,
} from '@/components/deploy/schemaUtils'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { Input, Label, SelectField, Textarea } from '@/components/ui/Input'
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
import { downloadFile, formatDateTime } from '@/lib/utils'
import { sanitizeNonSensitiveParams, useDraftStore } from '@/stores/draftStore'
import type {
  Kind,
  PluginSpec,
  ScalarParamValue,
  Template,
  TemplateInput,
} from '@/types/api'

interface EditorState {
  id?: string
  name: string
  kind: Kind
  params: Record<string, ScalarParamValue>
  rawJson: string
  plugin: PluginSpec | null
}

const EMPTY_EDITOR: EditorState = {
  name: '',
  kind: 'clean',
  params: {},
  rawJson: '{}',
  plugin: null,
}

export function TemplatesPage() {
  const navigate = useNavigate()
  const updateSchedulerDraft = useDraftStore((s) => s.updateSchedulerDraft)
  const setDeploySelection = useDraftStore((s) => s.setDeploySelection)
  const clearDeletedTemplate = useDraftStore((s) => s.clearDeletedTemplate)

  const [editorOpen, setEditorOpen] = React.useState(false)
  const [editor, setEditor] = React.useState<EditorState>(EMPTY_EDITOR)
  const [formErrors, setFormErrors] = React.useState<Record<string, string>>({})
  const [deleteTarget, setDeleteTarget] = React.useState<Template | null>(null)
  const [exportingId, setExportingId] = React.useState<string | null>(null)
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
  const activeEditorSchema = schemaByKind.get(editor.kind)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-subtle bg-bg-surface px-4 py-3">
        <div className="text-xs text-text-secondary">
          支持按后端应用规范编辑内置模板草稿；导入导出仅包含模板配置本身，不含 ID、默认值标记、密钥或信任状态。
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            disabled={importMutation.isPending}
            className="hidden"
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
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setEditor(EMPTY_EDITOR)
              setFormErrors({})
              setEditorOpen(true)
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            新建模板
          </Button>
        </div>
      </div>

      {templates.length === 0 ? (
        <EmptyState
          title="尚未创建部署模板"
          description="创建模板以复用非敏感标量参数，并支持在 GPU 调度成功后自动部署。"
          action={
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setEditor(EMPTY_EDITOR)
                setFormErrors({})
                setEditorOpen(true)
              }}
            >
              新建模板
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {templates.map((tpl) => {
            const schema = schemaByKind.get(tpl.kind)
            const isDraftTemplate = Boolean(schema && !schema.deployable)
            return (
              <Panel
                key={tpl.id}
                className={tpl.is_default ? 'border-accent-border' : undefined}
              >
                <PanelHeader
                  title={
                    <div className="flex flex-wrap items-center gap-2">
                      <span>{tpl.name}</span>
                      {tpl.is_default ? <Badge tone="active">默认模板</Badge> : null}
                      {isDraftTemplate ? <Badge tone="warn">草稿</Badge> : null}
                    </div>
                  }
                  description={`类型：${KIND_LABELS[tpl.kind]} · 更新于 ${formatDateTime(tpl.updated_at)}`}
                  action={
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={isDraftTemplate}
                      title={
                        isDraftTemplate
                          ? '草稿模板暂不支持直接部署，您仍可编辑、复制、导出或删除'
                          : undefined
                      }
                      onClick={() => handleUseTemplate(tpl)}
                    >
                      <Rocket className="h-3.5 w-3.5" />
                      去部署
                    </Button>
                  }
                />
                <PanelBody className="space-y-3">
                  {isDraftTemplate ? (
                    <p className="rounded-md border border-status-warn/30 bg-status-warn-bg px-2.5 py-1.5 text-caption leading-relaxed text-status-warn">
                      草稿模板暂不支持直接部署，您仍可编辑、复制、导出或删除此模板。
                    </p>
                  ) : null}
                  <div className="rounded-md border border-border-subtle bg-bg-inset px-3 py-2 font-mono text-caption text-text-secondary overflow-x-auto">
                    {Object.keys(tpl.parameters).length === 0
                      ? '{}'
                      : JSON.stringify(tpl.parameters)}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1 border-t border-border-subtle pt-2.5">
                    {!tpl.is_default ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={defaultMutation.isPending && defaultMutation.variables === tpl.id}
                        onClick={() => defaultMutation.mutate(tpl.id)}
                      >
                        <Star className="h-3.5 w-3.5" />
                        设为默认
                      </Button>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const s = schemaByKind.get(tpl.kind)
                        setEditor({
                          id: tpl.id,
                          name: tpl.name,
                          kind: tpl.kind,
                          params: s
                            ? getSchemaDefaults(s.parameters_schema, tpl.parameters)
                            : tpl.parameters,
                          rawJson: JSON.stringify(tpl.parameters, null, 2),
                          plugin: tpl.plugin ?? null,
                        })
                        setFormErrors({})
                        setEditorOpen(true)
                      }}
                    >
                      <PenLine className="h-3.5 w-3.5" />
                      编辑
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={copyMutation.isPending && copyMutation.variables === tpl.id}
                      onClick={() => copyMutation.mutate(tpl.id)}
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      loading={exportingId === tpl.id}
                      onClick={() => void handleExportSingle(tpl)}
                    >
                      <Download className="h-3.5 w-3.5" />
                      导出
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-status-danger hover:text-status-danger"
                      onClick={() => setDeleteTarget(tpl)}
                    >
                      <Trash className="h-3.5 w-3.5" />
                      删除
                    </Button>
                  </div>
                </PanelBody>
              </Panel>
            )
          })}
        </div>
      )}

      {/* Schema-Driven Template Editor Dialog */}
      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent
          title={editor.id ? '编辑部署模板' : '新建部署模板'}
          description="内置应用按后端参数规范校验并渲染；仅提交非敏感标量参数"
        >
          <form
            className="space-y-3.5"
            onSubmit={(e) => {
              e.preventDefault()
              if (!editor.name.trim()) {
                toast.warning('请输入模板名称')
                return
              }
              if (activeEditorSchema) {
                const errs = validateSchemaParams(
                  activeEditorSchema.parameters_schema,
                  editor.params,
                )
                if (Object.keys(errs).length > 0) {
                  setFormErrors(errs)
                  return
                }
                const cleanParams = pickAllowedSchemaParams(
                  activeEditorSchema.parameters_schema,
                  editor.params,
                )
                saveMutation.mutate({
                  id: editor.id,
                  input: {
                    name: editor.name.trim(),
                    kind: editor.kind,
                    parameters: cleanParams,
                    plugin: editor.plugin,
                  },
                })
                return
              }
              try {
                const parsed = JSON.parse(editor.rawJson || '{}') as Record<
                  string,
                  ScalarParamValue
                >
                saveMutation.mutate({
                  id: editor.id,
                  input: {
                    name: editor.name.trim(),
                    kind: editor.kind,
                    parameters: sanitizeNonSensitiveParams(parsed),
                    plugin: editor.plugin,
                  },
                })
              } catch {
                toast.error('参数 JSON 格式无效')
              }
            }}
          >
            <div>
              <Label htmlFor="tpl-name">模板名称</Label>
              <Input
                id="tpl-name"
                required
                value={editor.name}
                onChange={(e) => setEditor({ ...editor, name: e.target.value })}
              />
            </div>
            <div>
              <Label htmlFor="tpl-kind">应用类型</Label>
              <SelectField
                id="tpl-kind"
                value={editor.kind}
                onChange={(e) => {
                  const nextKind = e.target.value as Kind
                  const s = schemaByKind.get(nextKind)
                  setEditor({
                    ...editor,
                    kind: nextKind,
                    params: s ? getSchemaDefaults(s.parameters_schema) : {},
                  })
                  setFormErrors({})
                }}
              >
                {(Object.keys(KIND_LABELS) as Kind[]).map((k) => (
                  <option key={k} value={k}>
                    {KIND_LABELS[k]}
                  </option>
                ))}
              </SelectField>
            </div>

            {activeEditorSchema ? (
              <SchemaForm
                schema={activeEditorSchema.parameters_schema}
                values={editor.params}
                errors={formErrors}
                idPrefix="tpl-editor"
                onChange={(next) => {
                  setEditor({ ...editor, params: next })
                  setFormErrors({})
                }}
              />
            ) : (
              <div>
                <Label htmlFor="tpl-params">非敏感参数 JSON</Label>
                <Textarea
                  id="tpl-params"
                  className="font-mono text-xs min-h-[110px]"
                  value={editor.rawJson}
                  onChange={(e) => setEditor({ ...editor, rawJson: e.target.value })}
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setEditorOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" variant="primary" loading={saveMutation.isPending}>
                保存
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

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
