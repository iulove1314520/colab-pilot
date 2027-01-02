import * as React from 'react'
import { AlertCircle } from 'lucide-react'
import { toast } from 'sonner'
import { SchemaForm } from '@/components/deploy/SchemaForm'
import {
  getSchemaDefaults,
  pickAllowedSchemaParams,
  validateSchemaParams,
} from '@/components/deploy/schemaUtils'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { Input, Label, SelectField, Textarea } from '@/components/ui/Input'
import { KIND_LABELS } from '@/lib/domainLabels'
import { cn } from '@/lib/utils'
import { sanitizeNonSensitiveParams } from '@/stores/draftStore'
import type {
  Kind,
  PluginSchema,
  ScalarParamValue,
  TemplateInput,
} from '@/types/api'
import { getSupportedKinds, type TemplateEditorState } from './templateUtils'

export type { TemplateEditorState }

interface TemplateEditorDialogProps {
  open: boolean
  editor: TemplateEditorState
  formErrors: Record<string, string>
  schemaByKind: Map<Kind, PluginSchema>
  schemasLoading?: boolean
  isSaving: boolean
  onOpenChange: (open: boolean) => void
  onEditorChange: (next: TemplateEditorState) => void
  onFormErrorsChange: (errors: Record<string, string>) => void
  onSave: (payload: { id?: string; input: TemplateInput }) => void
}

function buildSavePayload(
  editor: TemplateEditorState,
  activeEditorSchema: PluginSchema | undefined,
  onFormErrorsChange: (errors: Record<string, string>) => void,
): { id?: string; input: TemplateInput } | null {
  if (activeEditorSchema) {
    const errs = validateSchemaParams(activeEditorSchema.parameters_schema, editor.params)
    if (Object.keys(errs).length > 0) {
      onFormErrorsChange(errs)
      return null
    }
    const cleanParams = pickAllowedSchemaParams(
      activeEditorSchema.parameters_schema,
      editor.params,
    )
    return {
      id: editor.id,
      input: {
        name: editor.name.trim(),
        kind: editor.kind,
        parameters: cleanParams,
        plugin: editor.plugin,
      },
    }
  }
  try {
    const parsed = JSON.parse(editor.rawJson || '{}') as Record<string, ScalarParamValue>
    return {
      id: editor.id,
      input: {
        name: editor.name.trim(),
        kind: editor.kind,
        parameters: sanitizeNonSensitiveParams(parsed),
        plugin: editor.plugin,
      },
    }
  } catch {
    toast.error('参数 JSON 格式无效')
    return null
  }
}

export function TemplateEditorDialog({
  open,
  editor,
  formErrors,
  schemaByKind,
  schemasLoading = false,
  isSaving,
  onOpenChange,
  onEditorChange,
  onFormErrorsChange,
  onSave,
}: TemplateEditorDialogProps) {
  const formId = React.useId()
  const nameErrorId = React.useId()
  const nameInputRef = React.useRef<HTMLInputElement>(null)
  const [nameError, setNameError] = React.useState<string | null>(null)
  const activeEditorSchema = schemaByKind.get(editor.kind)
  const supportedKinds = getSupportedKinds(schemaByKind)
  const isUnsupportedKind = !supportedKinds.includes(editor.kind)
  const displayedNameError = open ? nameError : null

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) setNameError(null)
    onOpenChange(nextOpen)
  }

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!editor.name.trim()) {
      setNameError('请输入模板名称')
      nameInputRef.current?.focus()
      return
    }
    setNameError(null)
    if (isUnsupportedKind) {
      toast.warning('当前模板类型为未受信任插件，请先切换为受支持的应用类型后再保存')
      return
    }
    const payload = buildSavePayload(editor, activeEditorSchema, onFormErrorsChange)
    if (payload) onSave(payload)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        title={editor.id ? '编辑部署模板' : '新建部署模板'}
        description="内置应用将按参数要求自动校验，仅保存普通配置项（不含密钥或凭据）。"
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => handleOpenChange(false)}>
              取消
            </Button>
            <Button
              type="submit"
              form={formId}
              variant="primary"
              loading={isSaving}
              disabled={isUnsupportedKind || schemasLoading}
            >
              保存
            </Button>
          </div>
        }
      >
        <form id={formId} noValidate className="space-y-3.5" onSubmit={handleSubmit}>
          <div>
            <Label htmlFor="tpl-name">模板名称</Label>
            <Input
              ref={nameInputRef}
              id="tpl-name"
              aria-invalid={displayedNameError ? true : undefined}
              aria-describedby={displayedNameError ? nameErrorId : undefined}
              className={cn(
                displayedNameError &&
                  'border-status-danger ring-2 ring-status-danger/20 focus:border-status-danger',
              )}
              value={editor.name}
              onChange={(e) => {
                if (nameError) setNameError(null)
                onEditorChange({ ...editor, name: e.target.value })
              }}
            />
            {displayedNameError ? (
              <p
                id={nameErrorId}
                role="alert"
                className="mt-1.5 flex items-center gap-1 text-caption text-status-danger"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{displayedNameError}</span>
              </p>
            ) : null}
          </div>
          <div>
            <Label htmlFor="tpl-kind">应用类型</Label>
            <SelectField
              id="tpl-kind"
              value={editor.kind}
              disabled={schemasLoading}
              onChange={(e) => {
                const nextKind = e.target.value as Kind
                const s = schemaByKind.get(nextKind)
                onEditorChange({
                  ...editor,
                  kind: nextKind,
                  params: s ? getSchemaDefaults(s.parameters_schema) : {},
                  rawJson: '{}',
                  plugin: null,
                })
                onFormErrorsChange({})
              }}
            >
              {isUnsupportedKind ? (
                <option value={editor.kind} disabled>
                  {KIND_LABELS[editor.kind]}（服务端未受信任）
                </option>
              ) : null}
              {supportedKinds.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </SelectField>
          </div>

          {isUnsupportedKind ? (
            <Callout tone="warn" size="sm">
              当前模板类型为「{KIND_LABELS[editor.kind]}
              」，服务端策略已禁止保存未受信任插件。请先切换为受支持的应用类型后再保存。
            </Callout>
          ) : null}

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
              <Label htmlFor="tpl-params">自定义参数（JSON 格式）</Label>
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
