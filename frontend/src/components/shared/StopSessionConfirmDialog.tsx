import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import type { Session } from '@/types/api'

export interface StopSessionConfirmDialogProps {
  session: Session | null
  loading: boolean
  onClose: () => void
  onConfirm: (sessionId: string) => void
}

export function StopSessionConfirmDialog({
  session,
  loading,
  onClose,
  onConfirm,
}: StopSessionConfirmDialogProps) {
  return (
    <ConfirmDialog
      open={Boolean(session)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={`停止实例 ${session?.id ?? ''}`}
      description="停止操作将进入释放中状态，直至后端确认远端 Colab 运行时彻底释放。"
      warningNote="警告：实例本地磁盘（/content）中未保存至 Google Drive 或外部存储的临时数据可能永久丢失。"
      confirmLabel="确认停止实例"
      destructive
      loading={loading}
      onConfirm={() => {
        if (session) onConfirm(session.id)
      }}
    />
  )
}
