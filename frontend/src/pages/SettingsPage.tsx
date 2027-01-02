import * as React from 'react'
import { useSearchParams } from 'react-router'
import { PageHeader } from '@/components/layout/PageHeader'
import { AccountSettingsTab } from '@/components/settings/AccountSettingsTab'
import { PolicySettingsTab } from '@/components/settings/PolicySettingsTab'
import { SecuritySettingsTab } from '@/components/settings/SecuritySettingsTab'
import { SystemSettingsTab } from '@/components/settings/SystemSettingsTab'
import { TelegramSettingsTab } from '@/components/settings/TelegramSettingsTab'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Tabs'

type SettingsTab = 'policy' | 'security' | 'account' | 'telegram' | 'system'

const VALID_SETTINGS_TABS = new Set<SettingsTab>([
  'policy',
  'security',
  'account',
  'telegram',
  'system',
])

const SETTINGS_TAB_ITEMS: Array<{ value: SettingsTab; label: string }> = [
  { value: 'policy', label: '调度与策略' },
  { value: 'security', label: '安全与 Passkey' },
  { value: 'account', label: 'Google 账号' },
  { value: 'telegram', label: 'Telegram 通知' },
  { value: 'system', label: '外观与系统' },
]

function resolveSettingsTab(raw: string | null): SettingsTab {
  if (raw && VALID_SETTINGS_TABS.has(raw as SettingsTab)) {
    return raw as SettingsTab
  }
  return 'policy'
}

export function SettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = resolveSettingsTab(searchParams.get('tab'))

  const handleTabChange = React.useCallback(
    (next: SettingsTab) => {
      const nextParams = new URLSearchParams(searchParams)
      if (next === 'policy') {
        nextParams.delete('tab')
      } else {
        nextParams.set('tab', next)
      }
      setSearchParams(nextParams, { replace: true })
    },
    [searchParams, setSearchParams],
  )

  return (
    <div className="space-y-4 max-w-4xl">
      <PageHeader
        title="系统设置"
        description="统一管理默认调度策略、Passkey 安全凭据、Google 账号、Telegram 通知与系统状态"
      />

      <Tabs
        value={activeTab}
        onValueChange={handleTabChange}
        idPrefix="settings"
        className="space-y-4"
      >
        <TabsList
          aria-label="系统设置分类"
          className="flex max-w-full overflow-x-auto sm:inline-flex"
        >
          {SETTINGS_TAB_ITEMS.map((item) => (
            <TabsTrigger
              key={item.value}
              value={item.value}
              className="shrink-0 whitespace-nowrap"
            >
              {item.label}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="policy">
          <PolicySettingsTab />
        </TabsContent>

        <TabsContent value="security">
          <SecuritySettingsTab />
        </TabsContent>

        <TabsContent value="account">
          <AccountSettingsTab />
        </TabsContent>

        <TabsContent value="telegram">
          <TelegramSettingsTab />
        </TabsContent>

        <TabsContent value="system">
          <SystemSettingsTab />
        </TabsContent>
      </Tabs>
    </div>
  )
}
