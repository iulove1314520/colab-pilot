import { PageHeader } from '@/components/layout/PageHeader'
import { AccountSettingsTab } from '@/components/settings/AccountSettingsTab'

export function AccountPage() {
  return (
    <div className="space-y-4 max-w-4xl">
      <PageHeader
        title="Google 账号"
        description="管理用于 Colab GPU 调度的 Google OAuth 授权状态与算力余额"
      />
      <AccountSettingsTab />
    </div>
  )
}
