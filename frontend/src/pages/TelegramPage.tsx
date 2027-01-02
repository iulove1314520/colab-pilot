import { PageHeader } from '@/components/layout/PageHeader'
import { TelegramSettingsTab } from '@/components/settings/TelegramSettingsTab'

export function TelegramPage() {
  return (
    <div className="space-y-4 max-w-4xl">
      <PageHeader
        title="Telegram 通知"
        description="管理 Telegram Bot 连通状态与调度、部署、实例告警事件订阅"
      />
      <TelegramSettingsTab />
    </div>
  )
}
