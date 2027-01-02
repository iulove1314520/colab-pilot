import { Search, X } from 'lucide-react'
import { TemplateCard } from '@/components/templates/TemplateCard'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { EmptyState } from '@/components/ui/StateViews'
import { KIND_LABELS } from '@/lib/domainLabels'
import { cn } from '@/lib/utils'
import type { Kind, PluginSchema, Template } from '@/types/api'

export type KindFilter = 'all' | Kind

interface TemplateGalleryProps {
  templates: Template[]
  filteredTemplates: Template[]
  filterKinds: Kind[]
  searchQuery: string
  kindFilter: KindFilter
  hasActiveFilters: boolean
  schemaByKind: Map<Kind, PluginSchema>
  schemasLoaded: boolean
  settingDefaultId: string | null
  copyingId: string | null
  exportingId: string | null
  onSearchChange: (value: string) => void
  onKindFilterChange: (kind: KindFilter) => void
  onResetFilters: () => void
  onCreate: () => void
  onUse: (template: Template) => void
  onEdit: (template: Template) => void
  onSetDefault: (template: Template) => void
  onCopy: (template: Template) => void
  onExport: (template: Template) => void
  onDelete: (template: Template) => void
}

export function TemplateGallery({
  templates,
  filteredTemplates,
  filterKinds,
  searchQuery,
  kindFilter,
  hasActiveFilters,
  schemaByKind,
  schemasLoaded,
  settingDefaultId,
  copyingId,
  exportingId,
  onSearchChange,
  onKindFilterChange,
  onResetFilters,
  onCreate,
  onUse,
  onEdit,
  onSetDefault,
  onCopy,
  onExport,
  onDelete,
}: TemplateGalleryProps) {
  return (
    <>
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
              onChange={(e) => onSearchChange(e.target.value)}
              className="pl-8 pr-8"
            />
            {searchQuery ? (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => onSearchChange('')}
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
              onClick={() => onKindFilterChange('all')}
              className={cn(
                'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                kindFilter === 'all'
                  ? 'border-accent bg-accent-muted/35 text-accent-text'
                  : 'border-border-subtle bg-bg-subtle/40 text-text-secondary hover:border-border-default hover:text-text-primary',
              )}
            >
              全部
            </button>
            {filterKinds.map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={kindFilter === kind}
                onClick={() => onKindFilterChange(kind)}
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
          description="创建模板以保存常用运行参数，并支持在 GPU 调度成功后自动部署。"
          action={
            <Button variant="primary" size="sm" onClick={onCreate}>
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
              <Button variant="secondary" size="sm" onClick={onResetFilters}>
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
              schemasLoaded={schemasLoaded}
              isSettingDefault={settingDefaultId === tpl.id}
              isCopying={copyingId === tpl.id}
              isExporting={exportingId === tpl.id}
              onUse={onUse}
              onEdit={onEdit}
              onSetDefault={onSetDefault}
              onCopy={onCopy}
              onExport={onExport}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}
    </>
  )
}
