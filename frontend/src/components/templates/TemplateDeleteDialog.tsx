import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import type { AutoSchedule, Template } from '@/types/api'

interface TemplateDeleteDialogProps {
  target: Template | null
  autoSchedule: AutoSchedule | undefined
  isDeleting: boolean
  onClose: () => void
  onConfirm: (id: string) => void
}

function getScheduleBindingWarning(
  target: Template | null,
  autoSchedule: AutoSchedule | undefined,
): { warningNote?: string; blocked: boolean } {
  if (!target || autoSchedule?.template_id !== target.id) {
    return { blocked: false }
  }
  if (autoSchedule.enabled) {
    return {
      blocked: true,
      warningNote:
        '该模板已绑定到已启用的每日自动定时调度，无法直接删除。请先前往「GPU 调度 → 每日自动定时」更换模板或停用每日定时。',
    }
  }
  return {
    blocked: false,
    warningNote:
      '该模板已关联至每日自动定时（当前未启用），删除后将自动清除该定时配置中的模板绑定。',
  }
}

export function TemplateDeleteDialog({
  target,
  autoSchedule,
  isDeleting,
  onClose,
  onConfirm,
}: TemplateDeleteDialogProps) {
  const { warningNote, blocked } = getScheduleBindingWarning(target, autoSchedule)

  return (
    <ConfirmDialog
      open={Boolean(target)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={`删除模板「${target?.name ?? ''}」`}
      description="删除后无法恢复，但已执行的部署记录不受影响。"
      warningNote={warningNote}
      confirmLabel="确认删除"
      confirmDisabled={blocked}
      destructive
      loading={isDeleting}
      onConfirm={() => {
        if (target) onConfirm(target.id)
      }}
    />
  )
}
