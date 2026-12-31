import * as React from 'react'
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { cn, formatCuRate } from '@/lib/utils'
import type { Candidate, Gpu, Hardware } from '@/types/api'

interface GpuPriorityQueuePanelProps {
  priority: Candidate[]
  hwByGpu: Map<Gpu, Hardware>
  onMovePriority: (gpu: Gpu, dir: -1 | 1) => void
  onReorderPriority: (fromGpu: Gpu, toGpu: Gpu) => void
  onUpdateMinVram: (gpu: Gpu, minVramMib: number) => void
}

export function GpuPriorityQueuePanel({
  priority,
  hwByGpu,
  onMovePriority,
  onReorderPriority,
  onUpdateMinVram,
}: GpuPriorityQueuePanelProps) {
  const [draggedGpu, setDraggedGpu] = React.useState<Gpu | null>(null)

  const handleDropOn = (targetGpu: Gpu) => {
    if (!draggedGpu || draggedGpu === targetGpu) return
    onReorderPriority(draggedGpu, targetGpu)
    setDraggedGpu(null)
  }

  return (
    <Panel>
      <PanelHeader
        title="申请优先级顺位"
        description="拖拽或使用箭头调整顺序；A100 默认 80000 MiB 阈值用于筛选 80GB 显存档位"
      />
      <PanelBody className="space-y-2">
        {priority.map((candidate, index) => {
          const hw = hwByGpu.get(candidate.gpu)
          return (
            <div
              key={candidate.gpu}
              draggable
              onDragStart={() => setDraggedGpu(candidate.gpu)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => handleDropOn(candidate.gpu)}
              onDragEnd={() => setDraggedGpu(null)}
              className={cn(
                'flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-bg-subtle/50 px-3 py-2 text-xs',
                draggedGpu === candidate.gpu && 'opacity-50 border-accent',
              )}
            >
              <div className="flex items-center gap-2.5">
                <GripVertical className="h-4 w-4 cursor-grab text-text-tertiary" />
                <span className="mono-num flex h-5 w-5 items-center justify-center rounded bg-accent-muted text-[11px] font-semibold text-accent">
                  P{index + 1}
                </span>
                <span className="font-medium text-text-primary">
                  NVIDIA {candidate.gpu}
                </span>
                <span className="mono-num text-text-tertiary">
                  {hw?.rate.cu_per_hour != null
                    ? formatCuRate(hw.rate.cu_per_hour)
                    : '费率未知'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1 text-[11px] text-text-tertiary">
                  最低 MiB
                  <input
                    type="number"
                    min={0}
                    step={1024}
                    value={candidate.min_vram_mib}
                    onChange={(e) => {
                      const val = Math.max(0, Number(e.target.value) || 0)
                      onUpdateMinVram(candidate.gpu, val)
                    }}
                    className="mono-num w-20 rounded border border-border-default bg-bg-inset px-1.5 py-0.5 text-xs text-text-primary"
                  />
                </label>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`上移 ${candidate.gpu}`}
                  disabled={index === 0}
                  onClick={() => onMovePriority(candidate.gpu, -1)}
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`下移 ${candidate.gpu}`}
                  disabled={index === priority.length - 1}
                  onClick={() => onMovePriority(candidate.gpu, 1)}
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          )
        })}
      </PanelBody>
    </Panel>
  )
}
