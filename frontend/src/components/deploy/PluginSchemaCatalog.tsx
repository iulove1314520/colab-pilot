import { KeyRound } from 'lucide-react'
import { formatCredentialNeed } from '@/components/deploy/schemaUtils'
import { Badge } from '@/components/ui/Badge'
import { KIND_LABELS } from '@/lib/domainLabels'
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
    <section aria-label="应用类型选择">
      <div className="grid grid-flow-col auto-cols-[minmax(176px,1fr)] gap-2.5 overflow-x-auto pb-1">
        {schemas.map((schema) => {
          const isSelected = schema.kind === selectedKind
          const paramCount = Object.keys(schema.parameters_schema.properties ?? {}).length
          const deployLabel = schema.deployable
            ? isMockProvider
              ? '仅模拟可部署'
              : '可部署'
            : '仅保存草稿'

          return (
            <button
              key={schema.kind}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelectKind(schema.kind)}
              className={cn(
                'flex flex-col justify-between gap-1.5 rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer min-w-0',
                isSelected
                  ? 'border-accent bg-accent-muted/35 shadow-surface'
                  : 'border-border-subtle bg-bg-surface hover:border-border-default',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className={cn(
                    'truncate text-xs font-semibold',
                    isSelected ? 'text-accent-text' : 'text-text-primary',
                  )}
                >
                  {KIND_LABELS[schema.kind]}
                </span>
                <span className="mono-num shrink-0 text-caption text-text-tertiary">
                  {paramCount} 项
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <Badge tone={schema.deployable ? 'active' : 'warn'}>{deployLabel}</Badge>
                {schema.needs.length > 0 ? (
                  <span
                    className="inline-flex min-w-0 items-center gap-1 text-micro text-status-warn"
                    title={`需服务端凭据：${schema.needs.map(formatCredentialNeed).join('、')}`}
                  >
                    <KeyRound className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>
                      需凭据：{schema.needs.map(formatCredentialNeed).join('、')}
                    </span>
                  </span>
                ) : null}
              </div>
            </button>
          )
        })}
      </div>
    </section>
  )
}
