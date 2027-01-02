import type { Account } from '@/types/api'

export type GoogleAccountTone = 'connected' | 'expired' | 'unavailable' | 'unconnected'

export const GOOGLE_ACCOUNT_STYLES: Record<
  GoogleAccountTone,
  { pill: string; avatar: string; dot: string }
> = {
  connected: {
    pill: 'border-border-subtle bg-bg-subtle/70 text-text-secondary hover:border-border-default hover:text-text-primary',
    avatar: 'bg-accent-muted text-accent-text',
    dot: 'bg-status-active',
  },
  expired: {
    pill: 'border-status-danger/35 bg-status-danger-bg/80 text-status-danger hover:border-status-danger/60',
    avatar: 'bg-status-danger/20 text-status-danger',
    dot: 'bg-status-danger',
  },
  unavailable: {
    pill: 'border-status-warn/35 bg-status-warn-bg/60 text-status-warn hover:border-status-warn/60',
    avatar: 'bg-status-warn/20 text-status-warn',
    dot: 'bg-status-warn',
  },
  unconnected: {
    pill: 'border-border-default bg-bg-subtle/50 text-text-secondary hover:border-border-strong hover:text-text-primary',
    avatar: 'bg-bg-elevated text-text-tertiary',
    dot: 'bg-text-tertiary',
  },
}

export function getGoogleAccountDisplay(account: Account | null) {
  const initial = (account?.email ?? 'G').slice(0, 1).toUpperCase()
  if (!account) {
    return {
      tone: 'unconnected' as GoogleAccountTone,
      label: '未授权 Google',
      ariaLabel: '未授权 Google 账号，前往连接',
      initial,
    }
  }
  if (account.status === 'connected') {
    const label = account.email ?? account.id ?? '已连接 Google'
    return {
      tone: 'connected' as GoogleAccountTone,
      label,
      ariaLabel: `Google 账号已连接：${label}`,
      initial,
    }
  }
  if (account.status === 'expired') {
    const identity = account.email ?? account.id
    return {
      tone: 'expired' as GoogleAccountTone,
      label: '授权已失效',
      ariaLabel: `Google 授权已失效（${identity}），点击前往重新授权`,
      initial,
    }
  }
  const identity = account.email ?? account.id
  return {
    tone: 'unavailable' as GoogleAccountTone,
    label: '状态不可用',
    ariaLabel: `Google 账号状态不可用（${identity}），点击查看详情`,
    initial,
  }
}
