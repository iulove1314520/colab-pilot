import * as React from 'react'
import { toast } from 'sonner'
import { SchemaForm } from '@/components/deploy/SchemaForm'
import {
  getSchemaDefaults,
  pickAllowedSchemaParams,
  validateSchemaParams,
} from '@/components/deploy/schemaUtils'
import { Button } from '@/components/ui/Button'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { Input, Label, SelectField, Textarea } from '@/components/ui/Input'
import { KIND_LABELS } from '@/lib/domainLabels'
import { sanitizeNonSensitiveParams } from '@/stores/draftStore'
import type {
  Kind,
  PluginSchema,
  PluginSpec,
  ScalarParamValue,
  TemplateInput,
} from '@/types/api'

export interface TemplateEditorState {
  id?: string
  name: string
  kind: Kind
  params: Record<string, ScalarParamValue>
  rawJson: string
  plugin: PluginSpec | null
}

interface TemplateEditorDialogProps {
  open: boolean
  editor: TemplateEditorState
  formErrors: Record<string, string>
  schemaByKind: Map<Kind, PluginSchema>
  isSaving: boolean
  onOpenChange: (open: boolean) => void
  onEditorChange: (next: TemplateEditorState) => void
  onFormErrorsChange: (errors: Record<string, string>) => void
  onSave: (payload: { id?: string; input: TemplateInput }) => void
}

export function TemplateEditorDialog({
  open,
  editor,
  formErrors,
  schemaByKind,
  isSaving,
  onOpenChange,
  onEditorChange,
  onFormErrorsChange,
  onSave,
}: TemplateEditorDialogProps) {
  const formId = React.useId()
  const activeEditorSchema = schemaByKind.get(editor.kind)

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!editor.name.trim()) {
      toast.warning('请输入模板名称')
      return
    }
    if (activeEditorSchema) {
      const errs = validateSchemaParams(activeEditorSchema.parameters_schema, editor.params)
      if (Object.keys(errs).length > 0) {
        onFormErrorsChange(errs)
        return
      }
      const cleanParams = pickAllowedSchemaParams(
        activeEditorSchema.parameters_schema,
        editor.params,
      )
      onSave({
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
      const parsed = JSON.parse(editor.rawJson || '{}') as Record<string, ScalarParamValue>
      onSave({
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
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={editor.id ? '编辑部署模板' : '新建部署模板'}
        description="内置应用按后端参数规范校验并渲染；仅提交非敏感标量参数"
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="submit" form={formId} variant="primary" loading={isSaving}>
              保存
            </Button>
          </div>
        }
      >
        <form id={formId} className="space-y-3.5" onSubmit={handleSubmit}>
          <div>
            <Label htmlFor="tpl-name">模板名称</Label>
            <Input
              id="tpl-name"
              required
              value={editor.name}
              onChange={(e) => onEditorChange({ ...editor, name: e.target.value })}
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
                onEditorChange({
                  ...editor,
                  kind: nextKind,
                  params: s ? getSchemaDefaults(s.parameters_schema) : {},
                })
                onFormErrorsChange({})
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
                onEditorChange({ ...editor, params: next })
                onFormErrorsChange({})
              }}
            />
          ) : (
            <div>
              <Label htmlFor="tpl-params">非敏感参数 JSON</Label>
              <Textarea
                id="tpl-params"
                className="min-h-[110px] font-mono text-xs"
                value={editor.rawJson}
                onChange={(e) => onEditorChange({ ...editor, rawJson: e.target.value })}
              />
            </div>
          )}
        </form>
      </DialogContent>
    </Dialog>
  )
}
