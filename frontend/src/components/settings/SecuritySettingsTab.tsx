import * as React from 'react'
import { Fingerprint, Trash, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import { Panel, PanelBody, PanelHeader } from '@/components/ui/Card'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { Input, Label } from '@/components/ui/Input'
import { InlineErrorBanner } from '@/components/ui/StateViews'
import {
  useDeletePasskey,
  usePasskeyRegisterOptions,
  usePasskeys,
  useVerifyPasskeyRegister,
} from '@/hooks'
import { formatApiError, type BadgeTone } from '@/lib/domainLabels'
import { formatDateTime } from '@/lib/utils'
import {
  isWebAuthnSupported,
  parseCreationOptionsFromJSON,
  serializeAttestationCredential,
} from '@/lib/webauthn'
import { useAuthStore } from '@/stores/authStore'
import type { PasskeySummary } from '@/types/api'

function getPasskeyCapabilityState(
  passkeySupported: boolean,
  browserSupportsWebAuthn: boolean,
): {
  canRegister: boolean
  badgeTone: BadgeTone
  badgeLabel: string
  notice: string | null
} {
  if (!passkeySupported) {
    return {
      canRegister: false,
      badgeTone: 'warn',
      badgeLabel: '服务端未配置 PILOT_ORIGIN',
      notice:
        '服务端尚未配置 PILOT_ORIGIN，无法注册或使用 Passkey。请在服务端环境变量中设置完整的 HTTPS 访问地址（PILOT_ORIGIN）后重启服务。',
    }
  }
  if (!browserSupportsWebAuthn) {
    return {
      canRegister: false,
      badgeTone: 'neutral',
      badgeLabel: '浏览器环境不支持 WebAuthn',
      notice:
        '当前浏览器不支持 WebAuthn 或页面未通过 HTTPS 安全连接访问。请使用受支持的浏览器并通过 HTTPS 打开管理面板后再绑定 Passkey。',
    }
  }
  return {
    canRegister: true,
    badgeTone: 'active',
    badgeLabel: 'Passkey 可用',
    notice: null,
  }
}

export function SecuritySettingsTab() {
  const passkeySupported = useAuthStore((s) => s.passkeySupported)
  const setPasskeyRegistered = useAuthStore((s) => s.setPasskeyRegistered)
  const passkeyCapability = getPasskeyCapabilityState(passkeySupported, isWebAuthnSupported())

  const {
    data: passkeysPage,
    isLoading: passkeysLoading,
    isError: passkeysError,
    error: passkeysErr,
    refetch: refetchPasskeys,
    isFetching: passkeysFetching,
  } = usePasskeys()
  const [passkeyLabel, setPasskeyLabel] = React.useState('1Password Passkey')
  const [registeringPasskey, setRegisteringPasskey] = React.useState(false)
  const [deletePasskeyTarget, setDeletePasskeyTarget] =
    React.useState<PasskeySummary | null>(null)

  React.useEffect(() => {
    if (passkeysPage && !passkeysError) {
      setPasskeyRegistered(passkeysPage.items.length > 0)
    }
  }, [passkeysPage, passkeysError, setPasskeyRegistered])

  const deletePasskeyMutation = useDeletePasskey({
    onSuccess: (_ack, deletedId) => {
      const remaining = (passkeysPage?.items ?? []).filter((pk) => pk.id !== deletedId).length
      setPasskeyRegistered(remaining > 0)
      setDeletePasskeyTarget(null)
      toast.info('已删除该 Passkey')
    },
    onError: (err) => toast.error(formatApiError(err, '删除 Passkey 失败')),
  })

  const registerOptionsMutation = usePasskeyRegisterOptions()
  const verifyRegisterMutation = useVerifyPasskeyRegister()

  const handleRegisterPasskey = async () => {
    if (!passkeyCapability.canRegister) {
      toast.error(passkeyCapability.notice ?? '当前环境不支持绑定 Passkey')
      return
    }
    setRegisteringPasskey(true)
    try {
      const optionsJson = await registerOptionsMutation.mutateAsync()
      const publicKey = parseCreationOptionsFromJSON(optionsJson)
      const cred = (await navigator.credentials.create({
        publicKey,
      })) as PublicKeyCredential | null
      if (!cred) {
        toast.info('已取消 Passkey 绑定')
        return
      }
      const serialized = serializeAttestationCredential(cred)
      await verifyRegisterMutation.mutateAsync({
        credential: serialized,
        label: passkeyLabel.trim() || '1Password Passkey',
      })
      setPasskeyRegistered(true)
      setPasskeyLabel('1Password Passkey')
      toast.success('新 Passkey 已绑定，下次可一键登录')
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        toast.info('已取消 Passkey 注册')
      } else {
        toast.error(formatApiError(err, '绑定 Passkey 失败'))
      }
    } finally {
      setRegisteringPasskey(false)
    }
  }

  const items = passkeysPage?.items ?? []

  return (
    <>
      <Panel>
        <PanelHeader
          title="安全与 Passkey 管理"
          description="绑定 WebAuthn Passkey（支持 1Password、iCloud 钥匙串、Touch ID / Face ID）实现一键登录"
          action={
            <Badge tone={passkeyCapability.badgeTone}>{passkeyCapability.badgeLabel}</Badge>
          }
        />
        <PanelBody className="space-y-4">
          {passkeyCapability.notice ? (
            <Callout
              tone="warn"
              role="status"
              icon={<TriangleAlert className="h-4 w-4" />}
              className="px-3.5 py-2.5"
            >
              {passkeyCapability.notice}
            </Callout>
          ) : null}

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-end">
            <div className="flex-1">
              <Label htmlFor="passkey-label">Passkey 标签</Label>
              <Input
                id="passkey-label"
                maxLength={64}
                disabled={!passkeyCapability.canRegister}
                placeholder="例如：1Password Passkey / MacBook Pro"
                value={passkeyLabel}
                onChange={(e) => setPasskeyLabel(e.target.value)}
              />
            </div>
            <Button
              variant="primary"
              size="md"
              disabled={!passkeyCapability.canRegister || registeringPasskey}
              loading={registeringPasskey}
              onClick={() => void handleRegisterPasskey()}
            >
              <Fingerprint className="h-4 w-4" />
              绑定新 Passkey（支持 1Password）
            </Button>
          </div>

          <div className="rounded-md border border-border-subtle divide-y divide-border-subtle">
            {passkeysError ? (
              <div className="p-3">
                <InlineErrorBanner
                  title="Passkey 列表加载失败"
                  message={formatApiError(passkeysErr, '无法加载已绑定的 Passkey 列表，请重试')}
                  onRetry={() => void refetchPasskeys()}
                  isRetrying={passkeysFetching}
                />
              </div>
            ) : null}
            {passkeysLoading ? (
              <div className="px-3.5 py-4 text-xs text-text-tertiary">正在加载已绑定列表...</div>
            ) : items.length === 0 ? (
              passkeysError ? null : (
                <div className="px-3.5 py-5 text-center text-xs text-text-tertiary">
                  尚未绑定任何 Passkey；绑定后可在登录页一键免密登录。
                </div>
              )
            ) : (
              items.map((pk) => (
                <div
                  key={pk.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-medium text-text-primary">{pk.label}</div>
                    <div className="mono-num mt-0.5 text-caption text-text-tertiary">
                      创建于 {formatDateTime(pk.created_at)}
                      {pk.last_used_at
                        ? ` · 最近使用 ${formatDateTime(pk.last_used_at)}`
                        : ' · 尚未使用'}
                    </div>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-status-danger hover:text-status-danger"
                    onClick={() => setDeletePasskeyTarget(pk)}
                  >
                    <Trash className="h-3.5 w-3.5" />
                    删除
                  </Button>
                </div>
              ))
            )}
          </div>
        </PanelBody>
      </Panel>

      <ConfirmDialog
        open={Boolean(deletePasskeyTarget)}
        onOpenChange={(open) => {
          if (!open) setDeletePasskeyTarget(null)
        }}
        title={`删除 Passkey「${deletePasskeyTarget?.label ?? ''}」`}
        description="删除后该凭证将无法再用于登录 Colab Pilot，不影响已绑定的其他 Passkey 或 Operator Token。"
        confirmLabel="确认删除"
        destructive
        loading={deletePasskeyMutation.isPending}
        onConfirm={() => {
          if (deletePasskeyTarget) deletePasskeyMutation.mutate(deletePasskeyTarget.id)
        }}
      />
    </>
  )
}
