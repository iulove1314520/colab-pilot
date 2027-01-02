import { Bell } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/Popover'
import { cn, formatRelativeTime } from '@/lib/utils'
import { useUiStore } from '@/stores/uiStore'

export function HeaderNotificationsMenu() {
  const notifications = useUiStore((s) => s.notifications)
  const markAllRead = useUiStore((s) => s.markAllNotificationsRead)
  const unreadCount = notifications.filter((n) => !n.read).length

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="消息通知"
          className="relative flex h-8 w-8 items-center justify-center rounded-md text-text-secondary hover:bg-bg-subtle hover:text-text-primary cursor-pointer"
        >
          <Bell className="h-4 w-4" />
          {unreadCount > 0 ? (
            <span className="mono-num absolute right-1 top-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-accent px-1 text-micro font-semibold text-white">
              {unreadCount}
            </span>
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[calc(100vw-1.5rem)]">
        <div className="flex items-center justify-between border-b border-border-subtle px-3.5 py-2.5">
          <span className="text-xs font-semibold text-text-primary">消息通知</span>
          {unreadCount > 0 ? (
            <Button variant="ghost" size="sm" onClick={markAllRead}>
              全部已读
            </Button>
          ) : null}
        </div>
        <div className="max-h-72 overflow-y-auto divide-y divide-border-subtle">
          {notifications.length === 0 ? (
            <p className="py-8 text-center text-xs text-text-tertiary">暂无通知</p>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                className={cn(
                  'px-3.5 py-2.5 text-xs',
                  !n.read && 'bg-accent-muted/40',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-text-primary">{n.title}</span>
                  <span className="shrink-0 text-caption text-text-tertiary">
                    {formatRelativeTime(n.createdAt)}
                  </span>
                </div>
                <p className="mt-1 text-text-secondary leading-relaxed">{n.body}</p>
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
