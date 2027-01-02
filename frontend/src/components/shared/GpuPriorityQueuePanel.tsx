import * as React from 'react'
import { ArrowDown, ArrowUp, ChevronDown, ChevronUp, GripVertical } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { NumberInput } from '@/components/ui/NumberInput'
import { Tooltip } from '@/components/ui/Tooltip'
import { gbToMib, mibToGb } from '@/lib/policyUnits'
import { POLICY_BOUNDS } from '@/lib/policyValidation'
import { cn, formatCuRate } from '@/lib/utils'
import type { Candidate, Gpu, Hardware } from '@/types/api'

interface CandidateVramInputProps {
  gpu: Gpu
  vramGb: number
  variant: 'scheduler' | 'settings'
  disabled?: boolean
  resetToken?: number
  onChangeMib: (minVramMib: number) => void
  onValidityChange?: (isValid: boolean, error: string | null) => void
}

function CandidateVramInput({
  gpu,
  vramGb,
  variant,
  disabled = false,
  resetToken,
  onChangeMib,
  onValidityChange,
}: CandidateVramInputProps) {
  const isSettings = variant === 'settings'
  const inputBox = (
    <div
      className={cn(
        'flex items-center rounded border border-border-default focus-within:border-accent focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent',
        isSettings ? 'bg-bg-surface' : 'bg-bg-inset',
      )}
    >
      <NumberInput
        min={POLICY_BOUNDS.minVramGb.min}
        step={1}
        fallback={0}
        integer
        zeroAsEmpty
        unit="GB"
        hideErrorMessage
        resetToken={resetToken}
        disabled={disabled}
        placeholder="不限"
        aria-label={`${gpu} 最低显存 (GB)`}
        value={vramGb}
        onValueChange={(gb) => onChangeMib(gbToMib(gb))}
        onValidityChange={onValidityChange}
        className={cn(
          'mono-num h-auto min-h-0 rounded-none border-0 bg-transparent text-right text-xs focus:border-transparent',
          isSettings ? 'w-16 px-2 py-1' : 'w-14 px-1.5 py-0.5',
        )}
      />
      <span
        className={cn(
          'text-text-tertiary',
          isSettings ? 'pr-2 text-caption' : 'pr-1.5 text-micro',
        )}
      >
        GB
      </span>
    </div>
  )

  if (isSettings) return inputBox

  return (
    <label className="flex items-center gap-1.5 text-caption text-text-tertiary">
      <span>最低显存</span>
      {inputBox}
    </label>
  )
}

function CandidateRowHeader({
  candidate,
  index,
  isSettings,
  hw,
}: {
  candidate: Candidate
  index: number
  isSettings: boolean
  hw: Hardware | undefined
}) {
  if (isSettings) {
    return (
      <span className="mono-num font-medium text-text-primary">
        P{index + 1} · NVIDIA {candidate.gpu}
      </span>
    )
  }

  return (
    <div className="flex items-center gap-2.5">
      <GripVertical className="h-4 w-4 cursor-grab text-text-tertiary" aria-hidden="true" />
      <span className="mono-num flex h-5 w-5 items-center justify-center rounded bg-accent-muted text-caption font-semibold text-accent-text">
        P{index + 1}
      </span>
      <span className="font-medium text-text-primary">NVIDIA {candidate.gpu}</span>
      <span className="mono-num text-text-tertiary">
        {hw?.rate.cu_per_hour != null ? formatCuRate(hw.rate.cu_per_hour) : '费率未知'}
      </span>
    </div>
  )
}

function CandidateReorderButtons({
  gpu,
  isSettings,
  disableUp,
  disableDown,
  onMovePriority,
}: {
  gpu: Gpu
  isSettings: boolean
  disableUp: boolean
  disableDown: boolean
  onMovePriority: (gpu: Gpu, dir: -1 | 1) => void
}) {
  if (isSettings) {
    return (
      <div className="flex items-center gap-1">
        <Tooltip content="上移" disabled={disableUp}>
          <Button
            type="button"
            variant="secondary"
            size="icon"
            aria-label={`上移 ${gpu}`}
            disabled={disableUp}
            onClick={() => onMovePriority(gpu, -1)}
            className="h-7 w-7"
          >
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </Tooltip>
        <Tooltip content="下移" disabled={disableDown}>
          <Button
            type="button"
            variant="secondary"
            size="icon"
            aria-label={`下移 ${gpu}`}
            disabled={disableDown}
            onClick={() => onMovePriority(gpu, 1)}
            className="h-7 w-7"
          >
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        </Tooltip>
      </div>
    )
  }

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`上移 ${gpu}`}
        disabled={disableUp}
        onClick={() => onMovePriority(gpu, -1)}
      >
        <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`下移 ${gpu}`}
        disabled={disableDown}
        onClick={() => onMovePriority(gpu, 1)}
      >
        <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
      </Button>
    </>
  )
}

export interface GpuPriorityListProps {
  priority: Candidate[]
  variant?: 'scheduler' | 'settings'
  hwByGpu?: Map<Gpu, Hardware>
  disabled?: boolean
  resetToken?: number
  ariaLabel?: string
  onMovePriority: (gpu: Gpu, dir: -1 | 1) => void
  onReorderPriority?: (fromGpu: Gpu, toGpu: Gpu) => void
  onUpdateMinVram: (gpu: Gpu, minVramMib: number) => void
  onFieldValidityChange?: (field: string, isValid: boolean, error: string | null) => void
}

export function GpuPriorityList({
  priority,
  variant = 'scheduler',
  hwByGpu,
  disabled = false,
  resetToken,
  ariaLabel,
  onMovePriority,
  onReorderPriority,
  onUpdateMinVram,
  onFieldValidityChange,
}: GpuPriorityListProps) {
  const [draggedGpu, setDraggedGpu] = React.useState<Gpu | null>(null)
  const isSettings = variant === 'settings'
  const draggable = !isSettings && !disabled && Boolean(onReorderPriority)

  const handleDropOn = (targetGpu: Gpu) => {
    if (!draggedGpu || draggedGpu === targetGpu || !onReorderPriority) return
    onReorderPriority(draggedGpu, targetGpu)
    setDraggedGpu(null)
  }

  return (
    <div className="space-y-2" aria-label={ariaLabel}>
      {priority.map((candidate, index) => (
        <div
          key={candidate.gpu}
          draggable={draggable}
          onDragStart={draggable ? () => setDraggedGpu(candidate.gpu) : undefined}
          onDragOver={draggable ? (e) => e.preventDefault() : undefined}
          onDrop={draggable ? () => handleDropOn(candidate.gpu) : undefined}
          onDragEnd={draggable ? () => setDraggedGpu(null) : undefined}
          className={cn(
            'flex flex-wrap items-center justify-between gap-2 border border-border-subtle text-xs',
            isSettings
              ? 'rounded-lg bg-bg-inset/60 px-3.5 py-2'
              : 'rounded-md bg-bg-subtle/50 px-3 py-2',
            draggedGpu === candidate.gpu && 'opacity-50 border-accent',
          )}
        >
          <CandidateRowHeader
            candidate={candidate}
            index={index}
            isSettings={isSettings}
            hw={hwByGpu?.get(candidate.gpu)}
          />

          <div className="flex items-center gap-2">
            <CandidateVramInput
              gpu={candidate.gpu}
              vramGb={mibToGb(candidate.min_vram_mib)}
              variant={variant}
              disabled={disabled}
              resetToken={resetToken}
              onChangeMib={(minVramMib) => onUpdateMinVram(candidate.gpu, minVramMib)}
              onValidityChange={
                onFieldValidityChange
                  ? (isValid, error) =>
                      onFieldValidityChange(`candidate_vram_${candidate.gpu}`, isValid, error)
                  : undefined
              }
            />

            <CandidateReorderButtons
              gpu={candidate.gpu}
              isSettings={isSettings}
              disableUp={disabled || index === 0}
              disableDown={disabled || index === priority.length - 1}
              onMovePriority={onMovePriority}
            />
          </div>
        </div>
      ))}
    </div>
  )
}

export interface GpuPriorityQueuePanelProps {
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
  return (
    <Panel>
      <PanelHeader
        title="申请优先级顺位"
        description="拖拽或使用箭头调整顺序；单卡最低显存高于全局设置时，以单卡要求为准"
      />
      <PanelBody>
        <GpuPriorityList
          priority={priority}
          variant="scheduler"
          hwByGpu={hwByGpu}
          onMovePriority={onMovePriority}
          onReorderPriority={onReorderPriority}
          onUpdateMinVram={onUpdateMinVram}
        />
      </PanelBody>
    </Panel>
  )
}
