import * as React from 'react'
import { LogIn, LogOut, RefreshCw, ShieldCheck, TriangleAlert, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import {
  EmptyState,
  InlineErrorBanner,
  PageLoadingSkeleton,
} from '@/components/ui/StateViews'
import {
  useAccounts,
  useCompleteGoogleOAuth,
  useHealth,
  useLogoutAccount,
  useStartGoogleOAuth,
} from '@/hooks'
import { ACCOUNT_STATUS_BADGE, RATE_SOURCE_LABEL } from '@/lib/domainLabels'
import { formatCuRate, formatNumber, formatRelativeTime } from '@/lib/utils'
import type { Account, Health, OAuthStartResponse } from '@/types/api'
import { AccountOAuthDialog } from './AccountOAuthDialog'

function getErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback
}

function getNonColabNotice(health: Health | undefined): string | null {
  if (!health || health.provider === 'colab') return null
  if (health.provider === 'mock') {
    return '当前后端运行在模拟模式（mock），Google OAuth 授权登录与账号退出登录功能不可用。切换至 Colab 生产模式后可管理真实 Google 账号。'
  }
  return '当前后端运行在非 Colab 模式，Google OAuth 授权登录与账号退出登录功能不可用。'
}

function AccountCard({
  acc,
  canManageGoogleAuth,
  oauthPending,
  isRefreshing,
  onRefresh,
  onReauthorize,
  onLogoutClick,
}: {
  acc: Account
  canManageGoogleAuth: boolean
  oauthPending: boolean
  isRefreshing: boolean
  onRefresh: () => void
  onReauthorize: () => void
  onLogoutClick: (account: Account) => void
}) {
  const isExpired = acc.status === 'expired'
  const isUnavailable = acc.status === 'unavailable'
  return (
    <Panel>
      <PanelHeader
        title={
          <div className="flex flex-wrap items-center gap-2">
            <span>{acc.email ?? acc.id}</span>
            <Badge tone={ACCOUNT_STATUS_BADGE[acc.status].tone} dot>
              {ACCOUNT_STATUS_BADGE[acc.status].label}
            </Badge>
          </div>
        }
        description={`账号 ID: ${acc.id}${acc.sampled_at ? ` · 采样于 ${formatRelativeTime(acc.sampled_at)}` : ' · 暂无最新采样'}`}
        action={
          <Button
            variant="danger"
            size="sm"
            disabled={!canManageGoogleAuth}
            onClick={() => onLogoutClick(acc)}
          >
            <LogOut className="h-3.5 w-3.5" />
            退出登录
          </Button>
        }
      />
      <PanelBody className="space-y-4">
        {isExpired ? (
          <Callout
            tone="danger"
            role="alert"
            icon={<TriangleAlert className="h-4 w-4" />}
            action={
              <Button
                variant="primary"
                size="sm"
                disabled={!canManageGoogleAuth || oauthPending}
                loading={oauthPending}
                onClick={onReauthorize}
              >
                重新授权
              </Button>
            }
          >
            <span>
              Google 授权已失效，本地任务与会话仍可查看。请重新完成 OAuth 授权以恢复 Colab
              同步（支持弹窗拦截直达链接）。
            </span>
          </Callout>
        ) : null}

        {isUnavailable ? (
          <Callout
            tone="warn"
            role="status"
            icon={<TriangleAlert className="h-4 w-4" />}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  loading={isRefreshing}
                  onClick={onRefresh}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  重试同步
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!canManageGoogleAuth || oauthPending}
                  onClick={onReauthorize}
                >
                  重新授权
                </Button>
              </div>
            }
          >
            <span>
              暂时无法连接 Google Colab 接口，可能是网络波动或上游服务临时不可用，本地任务与会话仍可查看。
            </span>
          </Callout>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-md border border-border-subtle bg-bg-subtle/40 px-3.5 py-3">
            <div className="flex items-center gap-1.5 text-caption text-text-tertiary">
              <Zap className="h-3.5 w-3.5 text-accent-text" />
              CU 余额
            </div>
            <div className="mono-num mt-1.5 text-lg font-semibold text-text-primary">
              {acc.balance_cu !== null ? `${formatNumber(acc.balance_cu, 2)} CU` : '不可用'}
            </div>
          </div>
          <div className="rounded-md border border-border-subtle bg-bg-subtle/40 px-3.5 py-3">
            <div className="text-caption text-text-tertiary">账号总消耗速率</div>
            <div className="mono-num mt-1.5 text-lg font-semibold text-text-primary">
              {acc.rate.cu_per_hour !== null ? formatCuRate(acc.rate.cu_per_hour) : '不可用'}
            </div>
            <div className="mt-0.5 text-caption text-text-tertiary">
              来源：{RATE_SOURCE_LABEL[acc.rate.source]}
            </div>
          </div>
          <div className="rounded-md border border-border-subtle bg-bg-subtle/40 px-3.5 py-3">
            <div className="text-caption text-text-tertiary">当前分配实例数</div>
            <div className="mono-num mt-1.5 text-lg font-semibold text-text-primary">
              {acc.assignment_count !== null ? acc.assignment_count : '不可用'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-caption text-text-tertiary">
          <ShieldCheck className="h-3.5 w-3.5 text-accent-text" />
          <span>
            账号级速率覆盖该账号下的所有 Colab 运行时分配；退出登录前需先释放由 Colab Pilot 管理的实例。
          </span>
        </div>
      </PanelBody>
    </Panel>
  )
}

export function AccountSettingsTab() {
  const [oauthFlow, setOauthFlow] = React.useState<OAuthStartResponse | null>(null)
  const [oauthCode, setOauthCode] = React.useState('')
  const [popupBlocked, setPopupBlocked] = React.useState(false)
  const [logoutTarget, setLogoutTarget] = React.useState<Account | null>(null)

  const { data: page, isLoading, isError, error, refetch, isFetching } = useAccounts()
  const { data: health } = useHealth()
  const canManageGoogleAuth = health?.provider === 'colab'
  const nonColabNotice = getNonColabNotice(health)

  const startOAuthMutation = useStartGoogleOAuth({
    onSuccess: (flow) => {
      setOauthFlow(flow)
      setOauthCode('')
      const popup = window.open(flow.authorization_url, '_blank', 'noopener,noreferrer')
      setPopupBlocked(popup === null)
    },
    onError: (err) => toast.error(getErrorMessage(err, '启动 Google OAuth 失败')),
  })

  const completeOAuthMutation = useCompleteGoogleOAuth({
    onSuccess: () => {
      setOauthFlow(null)
      setOauthCode('')
      setPopupBlocked(false)
      toast.success('Google 账号授权成功')
    },
    onError: (err) => toast.error(getErrorMessage(err, '提交授权码失败')),
  })

  const logoutMutation = useLogoutAccount({
    onSuccess: () => {
      setLogoutTarget(null)
      toast.info('已退出该 Google 账号授权')
    },
    onError: (err) => {
      setLogoutTarget(null)
      toast.error(getErrorMessage(err, '退出登录失败'))
    },
  })

  const closeOAuthDialog = () => {
    setOauthFlow(null)
    setOauthCode('')
    setPopupBlocked(false)
  }

  if (isLoading) return <PageLoadingSkeleton cards={2} />

  const accounts = page?.items ?? []
  const oauthStartDisabled = !canManageGoogleAuth || startOAuthMutation.isPending
  const accountsErrorMessage = getErrorMessage(
    error,
    '无法获取 Google 账号状态，请重试或直接发起 OAuth 授权。',
  )
  const showEmptyState = !isError && accounts.length === 0

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-body-sm text-text-secondary">
          Google OAuth 凭据完全由 VPS 后端托管，前端仅提交一次性授权码，绝不存储或记录令牌。
        </p>
        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            loading={isFetching}
            onClick={() => void refetch()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            刷新状态
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={oauthStartDisabled}
            loading={startOAuthMutation.isPending}
            onClick={() => startOAuthMutation.mutate()}
          >
            <LogIn className="h-3.5 w-3.5" />
            Google OAuth 登录
          </Button>
        </div>
      </div>

      {nonColabNotice ? (
        <Callout
          tone="warn"
          role="status"
          icon={<TriangleAlert className="h-4 w-4" />}
          className="rounded-lg px-4 py-3"
        >
          <span>{nonColabNotice}</span>
        </Callout>
      ) : null}

      {isError ? (
        <InlineErrorBanner
          title="Google 账号状态加载失败"
          message={accountsErrorMessage}
          onRetry={() => void refetch()}
          isRetrying={isFetching}
        />
      ) : null}

      {accounts.map((acc) => (
        <AccountCard
          key={acc.id}
          acc={acc}
          canManageGoogleAuth={canManageGoogleAuth}
          oauthPending={startOAuthMutation.isPending}
          isRefreshing={isFetching}
          onRefresh={() => void refetch()}
          onReauthorize={() => startOAuthMutation.mutate()}
          onLogoutClick={setLogoutTarget}
        />
      ))}

      {showEmptyState ? (
        <EmptyState
          title="尚未连接 Google 账号"
          description={
            nonColabNotice
              ? '当前后端处于模拟或非 Colab 模式，无法发起真实 Google OAuth 授权。'
              : '点击「Google OAuth 登录」，在新标签页完成授权并将返回的一次性授权码提交给后端。'
          }
          action={
            <Button
              variant="primary"
              size="sm"
              disabled={oauthStartDisabled}
              loading={startOAuthMutation.isPending}
              onClick={() => startOAuthMutation.mutate()}
            >
              立即授权登录
            </Button>
          }
        />
      ) : null}

      <AccountOAuthDialog
        oauthFlow={oauthFlow}
        oauthCode={oauthCode}
        popupBlocked={popupBlocked}
        submitting={completeOAuthMutation.isPending}
        onCodeChange={setOauthCode}
        onClose={closeOAuthDialog}
        onSubmit={(flowId, code) =>
          completeOAuthMutation.mutate({ flow_id: flowId, code })
        }
      />

      <ConfirmDialog
        open={Boolean(logoutTarget)}
        onOpenChange={(open) => {
          if (!open) setLogoutTarget(null)
        }}
        title={`退出账号 ${logoutTarget?.email ?? logoutTarget?.id ?? ''}`}
        description="若该账号下仍有由 Colab Pilot 托管的运行中实例或未决分配，后端将拒绝退出请求。"
        confirmLabel="确认退出"
        destructive
        loading={logoutMutation.isPending}
        onConfirm={() => {
          if (logoutTarget) logoutMutation.mutate(logoutTarget.id)
        }}
      />
    </div>
  )
}
