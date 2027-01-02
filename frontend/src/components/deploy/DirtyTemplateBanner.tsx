import { RotateCcw } from 'lucide-react'
import { Callout } from '@/components/ui/Callout'

export interface DirtyTemplateBannerProps {
  templateName: string
  onReset: () => void
}

export function DirtyTemplateBanner({
  templateName,
  onReset,
}: DirtyTemplateBannerProps) {
  return (
    <Callout
      tone="warn"
      role="status"
      action={
        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-1 text-xs font-medium text-status-warn underline underline-offset-2 hover:opacity-85 cursor-pointer"
        >
          <RotateCcw className="h-3 w-3" />
          恢复模板默认值
        </button>
      }
    >
      <div className="flex items-start gap-2">
        <span
          className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-status-warn"
          aria-hidden="true"
        />
        <span>已基于「{templateName}」修改参数（未保存）· 切换页面或模板前将提示确认</span>
      </div>
    </Callout>
  )
}
