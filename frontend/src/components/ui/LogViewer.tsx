import * as React from 'react'
import { Check, Copy, Terminal } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import type { Log } from '@/types/api'
import { Button } from './Button'
import { InlineErrorBanner } from './StateViews'

interface LogViewerProps {
  logs: Log[]
  title?: string
  maxHeightClass?: string
  emptyText?: string
  loadingText?: string
  isLoading?: boolean
  isError?: boolean
  errorTitle?: string
  errorMessage?: string
  onRetry?: () => void
  isRetrying?: boolean
  className?: string
}

const AUTO_FOLLOW_THRESHOLD_PX = 24

const LOG_TIME_FORMATTER = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

const LEVEL_STYLES: Record<Log['level'], string> = {
  info: 'text-status-info',
  warning: 'text-status-warn',
  error: 'text-status-danger',
}

function LogViewerContent({
  logs,
  emptyText,
  loadingText,
  isLoading,
  isError,
  errorTitle,
  errorMessage,
  onRetry,
  isRetrying,
}: {
  logs: Log[]
  emptyText: string
  loadingText: string
  isLoading: boolean
  isError: boolean
  errorTitle: string
  errorMessage?: string
  onRetry?: () => void
  isRetrying: boolean
}) {
  return (
    <>
      {isError ? (
        <InlineErrorBanner
          title={errorTitle}
          message={errorMessage}
          onRetry={onRetry}
          isRetrying={isRetrying}
          className={cn('font-sans', logs.length > 0 && 'mb-3')}
        />
      ) : null}
      {logs.length === 0 ? (
        isError ? null : (
          <p className="py-6 text-center text-text-tertiary">
            {isLoading ? loadingText : emptyText}
          </p>
        )
      ) : (
        <div className="space-y-1">
          {logs.map((entry) => (
            <div key={entry.id} className="flex items-start gap-2 break-all">
              <span className="mono-num shrink-0 text-text-tertiary">
                {LOG_TIME_FORMATTER.format(new Date(entry.at))}
              </span>
              <span
                className={cn(
                  'shrink-0 w-14 uppercase font-medium',
                  LEVEL_STYLES[entry.level],
                )}
              >
                {entry.level}
              </span>
              {entry.gpu ? (
                <span className="shrink-0 text-text-tertiary">[{entry.gpu}]</span>
              ) : null}
              {entry.code ? (
                <span className="shrink-0 text-status-warn">({entry.code})</span>
              ) : null}
              <span className="text-text-primary">{entry.message}</span>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

export const LogViewer = React.memo(function LogViewer({
  logs,
  title = '实时日志',
  maxHeightClass = 'max-h-64',
  emptyText = '暂无日志输出',
  loadingText = '正在加载日志...',
  isLoading = false,
  isError = false,
  errorTitle,
  errorMessage,
  onRetry,
  isRetrying = false,
  className,
}: LogViewerProps) {
  const scrollContainerRef = React.useRef<HTMLDivElement>(null)
  const shouldAutoFollowRef = React.useRef(true)
  const [copied, setCopied] = React.useState(false)

  const handleScroll = React.useCallback(() => {
    const container = scrollContainerRef.current
    if (!container) return
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight
    shouldAutoFollowRef.current = distanceFromBottom <= AUTO_FOLLOW_THRESHOLD_PX
  }, [])

  const lastLogId = logs.length > 0 ? logs[logs.length - 1].id : null

  React.useEffect(() => {
    const container = scrollContainerRef.current
    if (!container || logs.length === 0 || !shouldAutoFollowRef.current) return
    container.scrollTop = container.scrollHeight
  }, [logs.length, lastLogId])

  const handleCopy = async () => {
    const text = logs
      .map(
        (l) =>
          `${LOG_TIME_FORMATTER.format(new Date(l.at))} [${l.level.toUpperCase()}]${l.gpu ? ` [${l.gpu}]` : ''}${l.code ? ` (${l.code})` : ''} ${l.message}`,
      )
      .join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      toast.error('复制失败，请检查浏览器剪贴板权限或手动复制')
    }
  }

  return (
    <div
      className={cn(
        'overflow-hidden rounded-lg border border-border-subtle bg-bg-inset',
        className,
      )}
    >
      <div className="flex items-center justify-between border-b border-border-subtle bg-bg-subtle/60 px-3 py-2">
        <div className="flex items-center gap-2 text-xs font-medium text-text-secondary">
          <Terminal className="h-3.5 w-3.5 text-text-tertiary" />
          <span>{title}</span>
          <span className="mono-num text-caption text-text-tertiary">({logs.length})</span>
        </div>
        <Button variant="ghost" size="sm" onClick={handleCopy} disabled={logs.length === 0}>
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {copied ? '已复制' : '复制'}
        </Button>
      </div>
      <div
        ref={scrollContainerRef}
        role="log"
        aria-label={title}
        onScroll={handleScroll}
        className={cn(
          'overflow-y-auto p-3 font-mono text-caption leading-5',
          maxHeightClass,
        )}
      >
        <LogViewerContent
          logs={logs}
          emptyText={emptyText}
          loadingText={loadingText}
          isLoading={isLoading}
          isError={isError}
          errorTitle={errorTitle ?? `${title}加载失败`}
          errorMessage={errorMessage}
          onRetry={onRetry}
          isRetrying={isRetrying}
        />
      </div>
    </div>
  )
})
