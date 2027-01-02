import * as React from 'react'
import { Copy, Download, MoreHorizontal, PenLine, Rocket, Star, Trash } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/Popover'
import { Tooltip } from '@/components/ui/Tooltip'
import { KIND_LABELS } from '@/lib/domainLabels'
import { formatDateTime } from '@/lib/utils'
import type { PluginSchema, ScalarParamValue, Template } from '@/types/api'

interface TemplateCardProps {
  template: Template
  schema: PluginSchema | undefined
  schemasLoaded?: boolean
  isSettingDefault: boolean
  isCopying: boolean
  isExporting: boolean
  onUse: (tpl: Template) => void
  onEdit: (tpl: Template) => void
  onSetDefault: (tpl: Template) => void
  onCopy: (tpl: Template) => void
  onExport: (tpl: Template) => void
  onDelete: (tpl: Template) => void
}

function formatParamValue(value: ScalarParamValue): string {
  if (typeof value === 'boolean') return value ? '是' : '否'
  return String(value)
}

function TemplateParametersPreview({
  parameters,
  schema,
}: {
  parameters: Record<string, ScalarParamValue>
  schema: PluginSchema | undefined
}) {
  const entries = Object.entries(parameters)
  const props = schema?.parameters_schema.properties

  return (
    <div className="space-y-2">
      {entries.length === 0 ? (
        <p className="rounded-md border border-border-subtle bg-bg-inset px-3 py-2 text-caption text-text-tertiary">
          使用默认参数（无额外自定义参数）
        </p>
      ) : (
        <div className="flex flex-wrap gap-1.5" aria-label="模板参数">
          {entries.map(([key, value]) => {
            const label = props?.[key]?.title ?? key
            return (
              <span
                key={key}
                className="inline-flex max-w-full items-center gap-1.5 rounded-sm border border-border-subtle bg-bg-inset px-2 py-1 text-caption"
              >
                <span className="shrink-0 text-text-tertiary">{label}</span>
                <span className="mono-num truncate font-medium text-text-primary">
                  {formatParamValue(value)}
                </span>
              </span>
            )
          })}
        </div>
      )}

      <details className="text-caption">
        <summary className="inline-flex cursor-pointer select-none items-center gap-1 text-text-tertiary hover:text-text-secondary">
          查看原始 JSON
        </summary>
        <pre className="mt-1.5 overflow-x-auto rounded-md border border-border-subtle bg-bg-inset px-3 py-2 font-mono text-caption text-text-secondary">
          {JSON.stringify(parameters, null, 2)}
        </pre>
      </details>
    </div>
  )
}

export function TemplateCard({
  template,
  schema,
  schemasLoaded = false,
  isSettingDefault,
  isCopying,
  isExporting,
  onUse,
  onEdit,
  onSetDefault,
  onCopy,
  onExport,
  onDelete,
}: TemplateCardProps) {
  const [menuOpen, setMenuOpen] = React.useState(false)
  const isDraftTemplate = schemasLoaded
    ? !schema || !schema.deployable
    : Boolean(schema && !schema.deployable)

  return (
    <Panel className={template.is_default ? 'border-accent-border' : undefined}>
      <PanelHeader
        title={
          <div className="flex flex-wrap items-center gap-2">
            <span>{template.name}</span>
            {template.is_default ? <Badge tone="active">默认模板</Badge> : null}
            {isDraftTemplate ? <Badge tone="warn">草稿</Badge> : null}
          </div>
        }
        description={`类型：${KIND_LABELS[template.kind]} · 更新于 ${formatDateTime(template.updated_at)}`}
        action={
          <Tooltip
            content={
              isDraftTemplate
                ? '草稿模板暂不支持直接部署，您仍可编辑、复制、导出或删除'
                : undefined
            }
          >
            <span className="inline-flex">
              <Button
                variant="primary"
                size="sm"
                disabled={isDraftTemplate}
                onClick={() => onUse(template)}
              >
                <Rocket className="h-3.5 w-3.5" />
                去部署
              </Button>
            </span>
          </Tooltip>
        }
      />
      <PanelBody className="space-y-3">
        {isDraftTemplate ? (
          <Callout tone="warn" size="sm">
            草稿模板暂不支持直接部署，您仍可编辑、复制、导出或删除此模板。
          </Callout>
        ) : null}

        <TemplateParametersPreview parameters={template.parameters} schema={schema} />

        <div className="flex items-center justify-end gap-2 border-t border-border-subtle pt-2.5">
          <Button variant="secondary" size="sm" onClick={() => onEdit(template)}>
            <PenLine className="h-3.5 w-3.5" />
            编辑
          </Button>
          <Popover open={menuOpen} onOpenChange={setMenuOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                aria-label="更多操作"
                title="更多操作"
              >
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" sideOffset={6} className="w-40 space-y-0.5 p-1.5">
              {!template.is_default ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-start"
                  loading={isSettingDefault}
                  onClick={() => onSetDefault(template)}
                >
                  <Star className="h-3.5 w-3.5" />
                  设为默认
                </Button>
              ) : null}
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start"
                loading={isCopying}
                onClick={() => onCopy(template)}
              >
                <Copy className="h-3.5 w-3.5" />
                复制
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start"
                loading={isExporting}
                onClick={() => onExport(template)}
              >
                <Download className="h-3.5 w-3.5" />
                导出
              </Button>
              <div className="my-1 border-t border-border-subtle" />
              <Button
                variant="ghost"
                size="sm"
                className="w-full justify-start text-status-danger hover:text-status-danger"
                onClick={() => {
                  setMenuOpen(false)
                  onDelete(template)
                }}
              >
                <Trash className="h-3.5 w-3.5" />
                删除
              </Button>
            </PopoverContent>
          </Popover>
        </div>
      </PanelBody>
    </Panel>
  )
}
