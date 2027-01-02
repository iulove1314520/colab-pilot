import * as React from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { PageHeader } from '@/components/shared/PageHeader'
import { AccountSettingsTab } from '@/components/settings/AccountSettingsTab'
import { isSettingsDraftDirty } from '@/components/settings/policySettingsState'
import { PolicySettingsTab } from '@/components/settings/PolicySettingsTab'
import { SecuritySettingsTab } from '@/components/settings/SecuritySettingsTab'
import { SystemSettingsTab } from '@/components/settings/SystemSettingsTab'
import { TelegramSettingsTab } from '@/components/settings/TelegramSettingsTab'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Tabs'
import { UnsavedChangesDialog } from '@/components/ui/UnsavedChangesDialog'
import { useSettings, useUnsavedChangesGuard } from '@/hooks'
import type { Settings } from '@/types/api'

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
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { data: settingsData } = useSettings()
  const [policyDraftOverride, setPolicyDraftOverride] = React.useState<Partial<Settings>>({})

  const isPolicyHash = location.hash === '#default-policy'
  const activeTab: SettingsTab = isPolicyHash
    ? 'policy'
    : resolveSettingsTab(searchParams.get('tab'))

  const isPolicyDirty = React.useMemo(() => {
    if (!settingsData || Object.keys(policyDraftOverride).length === 0) return false
    return isSettingsDraftDirty(settingsData, { ...settingsData, ...policyDraftOverride })
  }, [settingsData, policyDraftOverride])

  const unsavedGuard = useUnsavedChangesGuard(isPolicyDirty)

  React.useEffect(() => {
    if (!isPolicyHash || !searchParams.has('tab')) return
    const nextParams = new URLSearchParams(searchParams)
    nextParams.delete('tab')
    const nextSearch = nextParams.toString()
    void navigate(
      {
        pathname: location.pathname,
        search: nextSearch ? `?${nextSearch}` : '',
        hash: location.hash,
      },
      { replace: true },
    )
  }, [isPolicyHash, location.hash, location.pathname, navigate, searchParams])

  const handleTabChange = React.useCallback(
    (next: SettingsTab) => {
      const nextParams = new URLSearchParams(searchParams)
      if (next === 'policy') {
        nextParams.delete('tab')
      } else {
        nextParams.set('tab', next)
      }
      const nextSearch = nextParams.toString()
      void navigate(
        {
          pathname: location.pathname,
          search: nextSearch ? `?${nextSearch}` : '',
          hash: '',
        },
        { replace: true },
      )
    },
    [location.pathname, navigate, searchParams],
  )

  return (
    <div className="mx-auto max-w-5xl space-y-4">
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
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap"
            >
              <span>{item.label}</span>
              {item.value === 'policy' && isPolicyDirty ? (
                <span
                  data-testid="policy-tab-dirty-dot"
                  title="有未保存更改"
                  aria-hidden="true"
                  className="h-1.5 w-1.5 rounded-full bg-status-warn"
                />
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="policy">
          <PolicySettingsTab
            draftOverride={policyDraftOverride}
            onDraftOverrideChange={setPolicyDraftOverride}
          />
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

      <UnsavedChangesDialog
        guard={unsavedGuard}
        title="放弃未保存的设置更改？"
        description="调度与成本策略有尚未保存的更改，离开当前页面将丢失这些修改。"
      />
    </div>
  )
}
