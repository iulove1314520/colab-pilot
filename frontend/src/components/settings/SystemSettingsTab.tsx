import { Server } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { Label, SelectField } from '@/components/ui/Input'
import { useDashboard, useHealth } from '@/hooks'
import {
  HEALTH_PROVIDER_BADGE,
  HEALTH_STATUS_LABEL,
  WS_STATE_BADGE,
  type BadgeTone,
} from '@/lib/domainLabels'
import { API_BASE_URL } from '@/lib/env'
import { useUiStore, type ThemeMode } from '@/stores/uiStore'
import type { Health } from '@/types/api'

function getAllocationCapabilityBadge(health: Health | undefined): {
  label: string
  tone: BadgeTone
  dot?: boolean
} {
  if (!health) return { label: '未知', tone: 'neutral' }
  if (health.provider === 'colab') {
    return health.colab_allow_allocate
      ? { label: '实时分配已启用', tone: 'active', dot: true }
      : { label: '只读模式（未启用分配）', tone: 'warn', dot: true }
  }
  if (health.provider === 'mock') {
    return { label: '模拟分配环境', tone: 'warn', dot: true }
  }
  return { label: '已禁用', tone: 'danger', dot: true }
}

export function SystemSettingsTab() {
  const wsState = useUiStore((s) => s.wsState)
  const theme = useUiStore((s) => s.theme)
  const setTheme = useUiStore((s) => s.setTheme)

  const { data: health } = useHealth()
  const { data: dashboard } = useDashboard()

  const effectiveHealth = health ?? dashboard?.health
  const allocationCapability = getAllocationCapabilityBadge(effectiveHealth)

  return (
    <div className="space-y-4">
      <Panel>
        <PanelHeader title="本地界面外观" description="仅影响当前浏览器主题" />
        <PanelBody className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="set-theme">主题模式</Label>
            <SelectField
              id="set-theme"
              value={theme}
              onChange={(e) => setTheme(e.target.value as ThemeMode)}
            >
              <option value="dark">深色模式（默认）</option>
              <option value="light">浅色模式</option>
              <option value="system">跟随系统</option>
            </SelectField>
          </div>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          title="系统信息与后端连接状态"
          action={
            <Badge tone={WS_STATE_BADGE[wsState].tone} dot>
              {WS_STATE_BADGE[wsState].label}
            </Badge>
          }
        />
        <PanelBody className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-md border border-border-subtle px-3 py-2.5">
            <span className="flex items-center gap-2 text-text-secondary">
              <Server className="h-3.5 w-3.5 text-text-tertiary" />
              后端健康状态 / 版本
            </span>
            <span className="mono-num font-medium text-text-primary">
              {effectiveHealth
                ? `${HEALTH_STATUS_LABEL[effectiveHealth.status]} · v${effectiveHealth.version}`
                : '--'}
            </span>
          </div>
          <div className="flex items-center justify-between rounded-md border border-border-subtle px-3 py-2.5">
            <span className="text-text-secondary">运行模式</span>
            <Badge
              tone={
                effectiveHealth
                  ? HEALTH_PROVIDER_BADGE[effectiveHealth.provider].tone
                  : 'neutral'
              }
            >
              {effectiveHealth ? HEALTH_PROVIDER_BADGE[effectiveHealth.provider].label : '未知'}
            </Badge>
          </div>
          <div className="flex items-center justify-between rounded-md border border-border-subtle px-3 py-2.5">
            <span className="text-text-secondary">接口地址前缀</span>
            <span className="mono-num text-text-primary">{API_BASE_URL}</span>
          </div>
          <div className="flex items-center justify-between rounded-md border border-border-subtle px-3 py-2.5">
            <span className="text-text-secondary">GPU 分配能力</span>
            <Badge tone={allocationCapability.tone} dot={allocationCapability.dot}>
              {allocationCapability.label}
            </Badge>
          </div>
        </PanelBody>
      </Panel>
    </div>
  )
}
