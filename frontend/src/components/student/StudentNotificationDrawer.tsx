import { formatViDateTime } from '@/lib/formatViDateTime'
import { drawerButtons } from '@/design/drawerButtons'
import { StatusTabs } from '@/components/common/StatusTabs'
import { ds } from '@/design/system'
import { RefreshButton } from '@/components/common/RefreshButton'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Award,
  Bell,
  ChevronDown,
  ChevronUp,
  CheckCheck,
  FileText,
  LoaderCircle,
  RefreshCw,
  Scale,
  X,
  type LucideIcon,
} from 'lucide-react'
import type { StudentNotification } from '@/types/notification.types'

type NotificationTab = 'all' | 'unread'

interface NotificationCategoryVisual {
  Icon: LucideIcon
  iconWrapClass: string
}

function resolveNotificationCategoryVisual(type: string): NotificationCategoryVisual {
  const normalized = (type ?? '').trim().toUpperCase()

  if (
    normalized.includes('GRADE') ||
    normalized.includes('SHIFT_FINALIZED') ||
    normalized.endsWith('_PUBLISHED')
  ) {
    return {
      Icon: Award,
      iconWrapClass: 'bg-[#E8F8F1] text-[#14765E]',
    }
  }

  if (normalized.startsWith('APPEAL_')) {
    return {
      Icon: Scale,
      iconWrapClass: 'bg-[#FEF4E2] text-[#B45309]',
    }
  }

  if (
    normalized.startsWith('EXAM_') ||
    normalized.startsWith('QUESTION_REVIEW') ||
    normalized.startsWith('BLUEPRINT')
  ) {
    return {
      Icon: FileText,
      iconWrapClass: 'bg-[#E6F0FA] text-[#1C4D8D]',
    }
  }

  return {
    Icon: Bell,
    iconWrapClass: 'bg-[#EFF4F9] text-[#0F2854]',
  }
}

function formatFullCreatedAt(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Vừa xong'
  return formatViDateTime(date, {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
    hour12: false,
  })
}

function formatRelativeCreatedAt(value: string, nowMs: number): string {
  const date = new Date(value)
  const targetMs = date.getTime()
  if (Number.isNaN(targetMs)) return 'Vừa xong'

  const diffSeconds = Math.floor((nowMs - targetMs) / 1000)
  if (diffSeconds < 60) return 'Vừa xong'

  const diffMinutes = Math.floor(diffSeconds / 60)
  if (diffMinutes < 60) return `${diffMinutes} phút trước`

  const diffHours = Math.floor(diffMinutes / 60)
  if (diffHours < 24) return `${diffHours} giờ trước`

  const diffDays = Math.floor(diffHours / 24)
  if (diffDays === 1) return 'Hôm qua'
  if (diffDays < 7) return `${diffDays} ngày trước`
  if (diffDays < 14) return 'Tuần trước'

  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date)
}

function formatUnreadBadge(count: number): string {
  return count > 9 ? '9+' : String(count)
}

function formatReadableMessage(message: string): string {
  // Cho phép ngắt dòng tự nhiên sau dấu "/" (vd: Chrome/Desktop) để tránh khoảng trống dài cuối dòng
  return message.replace(/([^\s/])\/([^\s/])/g, '$1/\u200B$2')
}

export interface StudentNotificationDrawerProps {
  open: boolean
  onClose: () => void
  notifications: StudentNotification[]
  unreadCount: number
  isLoading: boolean
  isLoadingMore: boolean
  error: string | null
  hasMore: boolean
  onRetry: () => void
  onLoadMore: () => void
  onMarkAllRead: () => void
  onSelect: (notification: StudentNotification) => void
  hasTargetRoute?: (notification: StudentNotification) => boolean
  onMarkRead?: (notification: StudentNotification) => void
  useStatusTabs?: boolean
  portalLabel?: string
}

export function StudentNotificationDrawer(props: StudentNotificationDrawerProps) {
  if (!props.open) return null
  return <NotificationCenterContent {...props} />
}

interface NotificationCardProps {
  notification: StudentNotification
  nowMs: number
  navigable: boolean
  onSelect: (notification: StudentNotification) => void
  onMarkRead?: (notification: StudentNotification) => void
}

function NotificationCard({
  notification,
  nowMs,
  navigable,
  onSelect,
  onMarkRead,
}: NotificationCardProps) {
  const [isExpanded, setIsExpanded] = useState(false)
  const [hasOverflow, setHasOverflow] = useState(false)
  const titleRef = useRef<HTMLSpanElement>(null)
  const messageRef = useRef<HTMLSpanElement>(null)
  const contentId = useId()
  const displayedTitle = formatReadableMessage(notification.title)
  const displayedMessage = notification.message
    ? formatReadableMessage(notification.message)
    : null

  useLayoutEffect(() => {
    if (isExpanded) return

    const measureOverflow = () => {
      const hasOverflowingText = [titleRef.current, messageRef.current].some((element) => {
        if (!element) return false

        const range = document.createRange()
        if (typeof range.getClientRects !== 'function') return false
        range.selectNodeContents(element)
        const linePositions = new Set(
          Array.from(range.getClientRects()).map((rectangle) => Math.round(rectangle.top)),
        )
        return linePositions.size > 2
      })
      setHasOverflow((current) => (current === hasOverflowingText ? current : hasOverflowingText))
    }

    measureOverflow()

    const resizeObserver =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measureOverflow)
    if (resizeObserver) {
      if (titleRef.current) resizeObserver.observe(titleRef.current)
      if (messageRef.current) resizeObserver.observe(messageRef.current)
    }
    window.addEventListener('resize', measureOverflow)

    return () => {
      resizeObserver?.disconnect()
      window.removeEventListener('resize', measureOverflow)
    }
  }, [displayedMessage, displayedTitle, isExpanded])

  const { Icon, iconWrapClass } = resolveNotificationCategoryVisual(notification.type)
  const fullTime = formatFullCreatedAt(notification.createdAt)
  const relativeTime = formatRelativeCreatedAt(notification.createdAt, nowMs)
  const cardToneClass = notification.isRead
    ? 'border-transparent bg-white hover:bg-[#F7FAFD]'
    : 'border-[#D6E6F7] bg-[#EEF5FC] hover:bg-[#E4F0FB]'
  const titleClassName = `min-w-0 flex-1 text-left text-[13px] leading-5 font-bold text-[#0F2854] text-wrap [overflow-wrap:anywhere] ${isExpanded ? '' : 'line-clamp-2'}`
  const messageClassName = `mt-2 block w-full text-left text-xs leading-[18px] text-[#334155] text-wrap [overflow-wrap:anywhere] ${isExpanded ? '' : 'line-clamp-2'}`

  const titleAndMessage = (
    <>
      <span className={`flex w-full items-center gap-2.5 ${notification.isRead ? '' : 'pr-4'}`}>
        <span
          className={`grid size-9 shrink-0 place-items-center rounded-full ${iconWrapClass}`}
          aria-hidden="true"
        >
          <Icon className="size-[17px]" strokeWidth={1.9} />
        </span>
        <span ref={titleRef} className={titleClassName}>
          {displayedTitle}
        </span>
      </span>

      {displayedMessage ? (
        <span ref={messageRef} className={messageClassName}>
          {displayedMessage}
        </span>
      ) : null}
    </>
  )
  const notificationContent = (
    <>
      {titleAndMessage}
      <span className="mt-2 flex w-full flex-wrap items-center gap-2 text-xs text-[#64748B]">
        <time dateTime={notification.createdAt} title={fullTime}>
          {relativeTime}
        </time>
        {!navigable ? (
          <span className="rounded bg-[#E2EBF4] px-1.5 py-0.5 text-[11px] font-medium text-[#334155]">
            Chỉ xem
          </span>
        ) : null}
      </span>
    </>
  )

  return (
    <article className={`relative rounded-2xl border px-3.5 py-3 text-left transition ${cardToneClass}`}>
      <div id={contentId}>
        {navigable ? (
          <button
            type="button"
            onClick={() => onSelect(notification)}
            className="block w-full text-left focus-visible:outline-2 focus-visible:outline-[#1C4D8D]"
          >
            {notificationContent}
          </button>
        ) : (
          <div>{notificationContent}</div>
        )}
      </div>

      {!notification.isRead ? (
        <span
          className="pointer-events-none absolute top-3.5 right-3.5 size-2.5 rounded-full bg-[#1C4D8D] ring-2 ring-[#EEF5FC]"
          aria-hidden="true"
        />
      ) : null}

      {hasOverflow ? (
        <div className="mt-1 flex w-full justify-end">
          <button
            type="button"
            aria-expanded={isExpanded}
            aria-controls={contentId}
            aria-label={`${isExpanded ? 'Thu gọn' : 'Xem thêm'} nội dung thông báo: ${notification.title}`}
            onClick={() => setIsExpanded((current) => !current)}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1 py-1 text-[11px] font-bold text-[#1C4D8D] transition hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-[#1C4D8D]"
          >
            {isExpanded ? (
              <>
                Thu gọn <ChevronUp className="size-3.5" aria-hidden="true" />
              </>
            ) : (
              <>
                Xem thêm <ChevronDown className="size-3.5" aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      ) : null}

      {!navigable && !notification.isRead && onMarkRead ? (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => onMarkRead(notification)}
            className="text-xs font-bold text-[#1C4D8D] transition hover:text-[#0F2854] hover:underline focus-visible:outline-2 focus-visible:outline-[#1C4D8D]"
          >
            Đánh dấu đã đọc
          </button>
        </div>
      ) : null}
    </article>
  )
}

function NotificationCenterContent({
  onClose,
  notifications,
  unreadCount,
  isLoading,
  isLoadingMore,
  error,
  hasMore,
  onRetry,
  onLoadMore,
  onMarkAllRead,
  onSelect,
  hasTargetRoute,
  onMarkRead,
  useStatusTabs,
  portalLabel = 'Trung tâm thông báo',
}: StudentNotificationDrawerProps) {
  const [activeTab, setActiveTab] = useState<NotificationTab>('all')
  const [nowMs, setNowMs] = useState(() => Date.now())
  const popoverRef = useRef<HTMLElement>(null)

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    popoverRef.current?.focus()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const visibleNotifications = useMemo(() => {
    if (activeTab === 'unread') {
      return notifications.filter((item) => !item.isRead)
    }
    return notifications
  }, [activeTab, notifications])

  const effectiveUnreadCount = Math.max(
    unreadCount,
    notifications.reduce((sum, item) => sum + (item.isRead ? 0 : 1), 0),
  )
  const hasEffectiveUnread = unreadCount > 0 || notifications.some((item) => !item.isRead)
  const badgeText = formatUnreadBadge(unreadCount > 0 ? unreadCount : effectiveUnreadCount)

  const tabBar = useStatusTabs ? (
    <div className={ds.listFilters}>
      <StatusTabs<NotificationTab>
        label="Lọc trạng thái thông báo"
        value={activeTab}
        onChange={setActiveTab}
        options={[
          { value: 'all', label: 'Tất cả', dotClass: 'bg-[#4988C4]' },
          { value: 'unread', label: 'Chưa đọc', dotClass: 'bg-[#d99a10]', count: hasEffectiveUnread ? badgeText : undefined },
        ]}
      />
    </div>
  ) : (
    <div className="shrink-0 bg-white px-4 pt-1 pb-3 sm:px-5">
      <div
        role="tablist"
        aria-label="Lọc trạng thái thông báo"
        className="grid grid-cols-2 gap-1 rounded-xl bg-[#EFF4F9] p-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'all'}
          onClick={() => setActiveTab('all')}
          className={
            activeTab === 'all'
              ? 'flex items-center justify-center gap-2 rounded-lg bg-white py-2 text-xs font-bold text-[#0F2854] shadow-xs transition focus-visible:outline-2 focus-visible:outline-[#1C4D8D]'
              : 'flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold text-[#475569] transition hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-[#1C4D8D]'
          }
        >
          Tất cả
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'unread'}
          onClick={() => setActiveTab('unread')}
          className={
            activeTab === 'unread'
              ? 'flex items-center justify-center gap-2 rounded-lg bg-white py-2 text-xs font-bold text-[#0F2854] shadow-xs transition focus-visible:outline-2 focus-visible:outline-[#1C4D8D]'
              : 'flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold text-[#475569] transition hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-[#1C4D8D]'
          }
        >
          <span>Chưa đọc</span>
          {hasEffectiveUnread ? (
            <span className="inline-flex min-w-5 items-center justify-center rounded-md bg-[#DCEAFB] px-1.5 py-0.5 text-[11px] leading-none font-bold text-[#1C4D8D] tabular-nums">
              {badgeText}
            </span>
          ) : null}
        </button>
      </div>
    </div>
  )

  const listContent = isLoading ? (
    <div
      role="status"
      aria-label="Đang tải thông báo"
      className="space-y-2 px-3.5 pb-3"
    >
      {Array.from({ length: 4 }).map((_, index) => (
        <div
          key={index}
          className="space-y-2 rounded-2xl border border-[#EEF4F9] bg-[#FAFBFD] p-3.5"
        >
          <div className="flex items-center gap-2.5">
            <div className="size-9 shrink-0 animate-pulse rounded-full bg-[#E5EFF8] motion-reduce:animate-none" />
            <div className="h-3.5 w-3/4 animate-pulse rounded-md bg-[#E5EFF8] motion-reduce:animate-none" />
          </div>
          <div className="h-3 w-full animate-pulse rounded-md bg-[#EDF4FA] motion-reduce:animate-none" />
          <div className="h-2.5 w-1/4 animate-pulse rounded-md bg-[#EDF4FA] motion-reduce:animate-none" />
        </div>
      ))}
    </div>
  ) : error ? (
    <div className="px-4 py-3">
      <div
        role="alert"
        className="rounded-2xl border border-[#F3C2C8] bg-[#FDECEC] p-4 text-xs text-[#9F3045]"
      >
        <p className="font-bold">Không tải được danh sách thông báo</p>
        <p className="mt-1 leading-relaxed">{error}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[#E7A6AF] bg-white px-3 py-1.5 text-xs font-bold text-[#9F3045] transition hover:bg-[#FFF5F6] focus-visible:outline-2 focus-visible:outline-[#9F3045]"
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          Thử lại
        </button>
      </div>
    </div>
  ) : visibleNotifications.length === 0 ? (
    <div className="flex min-h-[240px] flex-col items-center justify-center px-6 py-8 text-center">
      <div className="grid size-12 place-items-center rounded-2xl bg-[#EFF4F9] text-[#4988C4]">
        <Bell className="size-6" strokeWidth={1.8} aria-hidden="true" />
      </div>
      <p className="mt-3 text-sm font-bold text-[#0F2854]">
        {activeTab === 'unread' && notifications.length > 0
          ? 'Bạn đã đọc hết tất cả thông báo'
          : 'Bạn chưa có thông báo mới.'}
      </p>
      <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#475569]">
        {activeTab === 'unread' && notifications.length > 0
          ? 'Mọi cập nhật mới về ca thi, đề thi và kết quả sẽ hiển thị tại đây.'
          : 'Các thông báo về lịch thi, thẩm định đề và kết quả sẽ xuất hiện ở đây.'}
      </p>
    </div>
  ) : (
    <div className="space-y-2 px-3.5 pb-3">
      {visibleNotifications.map((notification) => {
        const navigable = hasTargetRoute ? hasTargetRoute(notification) : true
        return (
          <NotificationCard
            key={notification.id}
            notification={notification}
            nowMs={nowMs}
            navigable={navigable}
            onSelect={onSelect}
            onMarkRead={onMarkRead}
          />
        )
      })}
      {hasMore ? (
        <button
          type="button"
          onClick={onLoadMore}
          disabled={isLoadingMore}
          className="mt-1 flex w-full items-center justify-center gap-2 rounded-xl border border-[#CBD8E6] bg-white px-4 py-2.5 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#9EB7D2] enabled:hover:bg-[#F4F9FD] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-wait disabled:opacity-60"
        >
          {isLoadingMore ? (
            <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          ) : null}
          <span>{isLoadingMore ? 'Đang tải…' : 'Tải thêm thông báo'}</span>
        </button>
      ) : null}
    </div>
  )

  const footerBar = (
    <div className="shrink-0 border-t border-[#E2EBF4] bg-white px-4 py-3.5">
      <button
        type="button"
        onClick={onMarkAllRead}
        disabled={unreadCount === 0 || isLoading}
        className={`${drawerButtons.secondary} w-full`}
      >
        <CheckCheck className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
        <span>Đọc tất cả</span>
      </button>
    </div>
  )

  const popoverOverlay = (
    <>
      <button
        type="button"
        aria-label="Đóng thông báo"
        onClick={onClose}
        className="fixed inset-0 z-[70] cursor-default bg-[#0F2854]/10 transition-opacity motion-reduce:transition-none"
      />
      <aside
        ref={popoverRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Thông báo"
        onClick={(event) => event.stopPropagation()}
        className="fixed top-[72px] right-3 z-[80] flex max-h-[min(calc(100dvh-88px),620px)] w-[min(calc(100vw-24px),408px)] flex-col overflow-hidden rounded-[22px] border border-[#CBD8E6] bg-white shadow-[0_20px_50px_rgba(15,40,84,0.16)] focus:outline-none sm:top-[82px] sm:right-6 xl:right-8"
      >
        <header className="flex shrink-0 items-center justify-between gap-2 px-5 pt-4 pb-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="text-lg font-bold tracking-[-0.02em] text-[#0F2854]">Thông báo</h2>
            <span className="truncate rounded-full bg-[#EFF4F9] px-2.5 py-0.5 text-xs font-semibold text-[#1E3A5F]">
              {portalLabel}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <RefreshButton label="Làm mới thông báo" onClick={onRetry} busy={isLoading} className={drawerButtons.icon} />
            <button
              type="button"
              onClick={onClose}
              aria-label="Đóng"
              className={drawerButtons.icon}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {tabBar}

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{listContent}</div>

        {footerBar}
      </aside>
    </>
  )

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(popoverOverlay, document.body)
  }
  return popoverOverlay
}
