import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { TaskDiagnosticsBody } from '@/components/scheduler/TaskDiagnosticsBody'
import { Badge } from '@/components/ui/Badge'
import { TASK_STATE_BADGE } from '@/lib/domainLabels'
import type { Task } from '@/types/api'

interface FinishedTaskDiagnosticsDrawerProps {
  task: Task
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function FinishedTaskDiagnosticsDrawer({
  task,
  open,
  onOpenChange,
}: FinishedTaskDiagnosticsDrawerProps) {
  const previousFocusRef = React.useRef<HTMLElement | null>(null)
  const statusMeta = TASK_STATE_BADGE[task.status]
  const gpuSequence = task.policy.priority.map((c) => c.gpu).join(' → ')

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/65" />
        <DialogPrimitive.Content
          onOpenAutoFocus={() => {
            if (document.activeElement instanceof HTMLElement) {
              previousFocusRef.current = document.activeElement
            }
          }}
          onCloseAutoFocus={(event) => {
            const target = previousFocusRef.current
            previousFocusRef.current = null
            if (target?.isConnected) {
              event.preventDefault()
              target.focus()
            }
          }}
          className="fixed inset-y-0 right-0 z-50 flex w-full max-w-2xl flex-col border-l border-border-default bg-bg-surface shadow-xl focus:outline-none"
        >
          <div className="flex items-start justify-between gap-3 border-b border-border-subtle px-5 py-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <DialogPrimitive.Title className="text-sm font-semibold text-text-primary">
                  调度任务诊断详情
                </DialogPrimitive.Title>
                <span className="mono-num text-xs text-text-tertiary">{task.id}</span>
                <Badge tone={statusMeta.tone} dot>
                  {statusMeta.label}
                </Badge>
              </div>
              <DialogPrimitive.Description className="mt-1 text-xs text-text-secondary">
                顺位：{gpuSequence}
              </DialogPrimitive.Description>
            </div>
            <DialogPrimitive.Close
              type="button"
              aria-label="关闭诊断抽屉"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-text-tertiary hover:bg-bg-subtle hover:text-text-primary"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </DialogPrimitive.Close>
          </div>

          <div className="flex-1 overflow-y-auto p-5">
            {open ? <TaskDiagnosticsBody key={task.id} task={task} isTaskInFlight={false} /> : null}
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
