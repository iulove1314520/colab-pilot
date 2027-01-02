import { KeyRound } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { getPluginSourceLabel, KIND_LABELS } from '@/lib/domainLabels'
import { cn } from '@/lib/utils'
import type { Kind, PluginSchema } from '@/types/api'

interface PluginSchemaCatalogProps {
  schemas: PluginSchema[]
  selectedKind: Kind
  isMockProvider: boolean
  onSelectKind: (kind: Kind) => void
}

export function PluginSchemaCatalog({
  schemas,
  selectedKind,
  isMockProvider,
  onSelectKind,
}: PluginSchemaCatalogProps) {
  return (
    <Panel>
      <PanelHeader
        title="应用类型与插件目录"
        description="按后端配置动态控制可部署与保存能力；模拟模式下仅作流程验证"
      />
      <PanelBody className="space-y-2">
        {schemas.map((schema) => {
          const isSelected = schema.kind === selectedKind
          return (
            <button
              key={schema.kind}
              type="button"
              onClick={() => onSelectKind(schema.kind)}
              className={cn(
                'w-full rounded-md border p-3 text-left transition-colors cursor-pointer',
                isSelected
                  ? 'border-accent bg-accent-muted/35'
                  : 'border-border-subtle bg-bg-subtle/30 hover:border-border-default',
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-text-primary">
                  {KIND_LABELS[schema.kind]}
                </span>
                <div className="flex items-center gap-1.5">
                  <Badge tone="neutral">{getPluginSourceLabel(schema.source)}</Badge>
                  {schema.deployable ? (
                    <Badge tone="active">
                      {isMockProvider ? '仅模拟可部署' : '可部署'}
                    </Badge>
                  ) : (
                    <Badge tone="warn">仅保存草稿</Badge>
                  )}
                </div>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-caption text-text-tertiary">
                <span className="mono-num">
                  参数项：{Object.keys(schema.parameters_schema.properties ?? {}).length}
                </span>
                {schema.needs.length > 0 ? (
                  <span className="inline-flex items-center gap-1 text-status-warn">
                    <KeyRound className="h-3 w-3" />
                    需服务端凭据：{schema.needs.join(', ')}
                  </span>
                ) : null}
              </div>
            </button>
          )
        })}
      </PanelBody>
    </Panel>
  )
}
