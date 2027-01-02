import { ExternalLink, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Callout } from '@/components/ui/Callout'
import { Dialog, DialogContent } from '@/components/ui/Dialog'
import { Input, Label } from '@/components/ui/Input'
import { formatDateTime } from '@/lib/utils'
import type { OAuthStartResponse } from '@/types/api'

export function AccountOAuthDialog({
  oauthFlow,
  oauthCode,
  popupBlocked,
  submitting,
  onCodeChange,
  onClose,
  onSubmit,
}: {
  oauthFlow: OAuthStartResponse | null
  oauthCode: string
  popupBlocked: boolean
  submitting: boolean
  onCodeChange: (value: string) => void
  onClose: () => void
  onSubmit: (flowId: string, code: string) => void
}) {
  return (
    <Dialog
      open={Boolean(oauthFlow)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        title="完成 Google OAuth 授权"
        description={
          oauthFlow
            ? `请在新标签页完成登录，并在 ${formatDateTime(oauthFlow.expires_at)} 前将一次性授权码粘贴至此提交。`
            : undefined
        }
      >
        {oauthFlow ? (
          <form
            className="space-y-3.5"
            onSubmit={(e) => {
              e.preventDefault()
              const trimmed = oauthCode.trim()
              if (!trimmed) return
              onSubmit(oauthFlow.flow_id, trimmed)
            }}
          >
            {popupBlocked ? (
              <Callout
                tone="warn"
                role="alert"
                icon={<TriangleAlert className="h-4 w-4" />}
                title="浏览器已拦截授权弹窗"
                action={
                  <Button asChild variant="primary" size="sm">
                    <a
                      href={oauthFlow.authorization_url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      打开 Google 授权页
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </Button>
                }
              >
                <span>
                  请点击右侧按钮手动打开 Google 授权页，完成授权后将一次性授权码粘贴到下方提交。
                </span>
              </Callout>
            ) : null}
            <div className="flex items-center justify-between rounded-md border border-border-subtle bg-bg-subtle/40 px-3 py-2 text-xs">
              <span className="mono-num text-text-tertiary">授权会话：{oauthFlow.flow_id}</span>
              <Button asChild variant="outline" size="sm">
                <a
                  href={oauthFlow.authorization_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  重新打开授权页
                  <ExternalLink className="h-3 w-3" />
                </a>
              </Button>
            </div>
            <div>
              <Label htmlFor="oauth-code">一次性授权码</Label>
              <Input
                id="oauth-code"
                type="password"
                autoComplete="off"
                placeholder="粘贴 Google 返回的授权码"
                value={oauthCode}
                onChange={(e) => onCodeChange(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={onClose}>
                取消
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={!oauthCode.trim()}
                loading={submitting}
              >
                提交完成授权
              </Button>
            </div>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
