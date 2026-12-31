import { Check } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { RATE_SOURCE_LABEL } from '@/lib/domainLabels'
import { cn, formatCuRate, formatDurationSeconds, formatNumber } from '@/lib/utils'
import type { Bucket, Candidate, Gpu, Hardware } from '@/types/api'

interface GpuHardwareSelectorProps {
  mode: 'single' | 'priority'
  priority: Candidate[]
  hardwareList: Hardware[]
  statsByGpu: Map<string, Bucket>
  onModeChange: (mode: 'single' | 'priority') => void
  onToggleGpu: (gpu: Gpu) => void
}

export function GpuHardwareSelector({
  mode,
  priority,
  hardwareList,
  statsByGpu,
  onModeChange,
  onToggleGpu,
}: GpuHardwareSelectorProps) {
  return (
    <Panel>
      <PanelHeader
        title="选择目标 GPU 硬件"
        description="可选 GPU 为调度请求选项，不保证实时库存"
        action={
          <div className="inline-flex rounded-md border border-border-default bg-bg-inset p-0.5 text-xs">
            <button
              type="button"
              onClick={() => onModeChange('single')}
              className={cn(
                'rounded-[4px] px-2.5 py-1 font-medium transition-colors cursor-pointer',
                mode === 'single'
                  ? 'bg-accent text-white'
                  : 'text-text-secondary hover:text-text-primary',
              )}
            >
              单 GPU 模式
            </button>
            <button
              type="button"
              onClick={() => onModeChange('priority')}
              className={cn(
                'rounded-[4px] px-2.5 py-1 font-medium transition-colors cursor-pointer',
                mode === 'priority'
                  ? 'bg-accent text-white'
                  : 'text-text-secondary hover:text-text-primary',
              )}
            >
              多 GPU 优先级
            </button>
          </div>
        }
      />
      <PanelBody className="space-y-2.5">
        {hardwareList.map((hw) => {
          const selectedIdx = priority.findIndex((c) => c.gpu === hw.gpu)
          const isSelected = selectedIdx !== -1
          const stat = statsByGpu.get(hw.gpu)
          const vramLabel =
            hw.vram_options_mib.length > 0
              ? hw.vram_options_mib
                  .map((m) => `${Math.round(m / 1024)}GB`)
                  .join(' / ')
              : '未知显存'

          return (
            <button
              key={hw.gpu}
              type="button"
              disabled={!hw.selectable}
              onClick={() => onToggleGpu(hw.gpu)}
              className={cn(
                'w-full rounded-md border p-3.5 text-left transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed',
                isSelected
                  ? 'border-accent bg-accent-muted/35'
                  : 'border-border-subtle bg-bg-subtle/30 hover:border-border-default',
              )}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={cn(
                        'flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border text-[11px] font-semibold mono-num',
                        isSelected
                          ? 'border-accent bg-accent text-white'
                          : 'border-border-strong text-transparent',
                      )}
                    >
                      {mode === 'priority' && isSelected ? (
                        selectedIdx + 1
                      ) : (
                        <Check className="h-3 w-3" />
                      )}
                    </span>
                    <span className="truncate text-sm font-semibold text-text-primary">
                      NVIDIA {hw.gpu}
                    </span>
                  </div>
                  {!hw.selectable ? <Badge tone="danger">不可选</Badge> : null}
                </div>
                <div
                  data-testid={`gpu-card-meta-${hw.gpu}`}
                  className="flex flex-wrap items-center justify-between gap-1.5"
                >
                  <Badge tone="neutral">{vramLabel} VRAM</Badge>
                  <Badge tone="neutral">{RATE_SOURCE_LABEL[hw.rate.source]}</Badge>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 border-t border-border-subtle/70 pt-2.5 text-xs">
                <div>
                  <span className="block text-[10px] text-text-tertiary">参考费率</span>
                  <span className="mono-num font-medium text-text-primary">
                    {hw.rate.cu_per_hour !== null
                      ? formatCuRate(hw.rate.cu_per_hour)
                      : '未知'}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] text-text-tertiary">历史成功率</span>
                  <span className="mono-num font-medium text-accent">
                    {stat && stat.success_ratio !== null
                      ? `${formatNumber(stat.success_ratio * 100, 1)}%`
                      : '--'}
                  </span>
                </div>
                <div>
                  <span className="block text-[10px] text-text-tertiary">平均等待</span>
                  <span className="mono-num font-medium text-text-secondary">
                    {stat && stat.average_wait_seconds !== null
                      ? formatDurationSeconds(stat.average_wait_seconds)
                      : '--'}
                  </span>
                </div>
              </div>
            </button>
          )
        })}
      </PanelBody>
    </Panel>
  )
}
