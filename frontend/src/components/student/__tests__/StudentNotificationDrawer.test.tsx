import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { StudentNotificationDrawer } from '../StudentNotificationDrawer'
import type { StudentNotification } from '@/types/notification.types'

function buildNotification(overrides: Partial<StudentNotification> = {}): StudentNotification {
  return {
    id: overrides.id ?? 'notif-1',
    userId: 'user-1',
    type: overrides.type ?? 'OFFICIAL_GRADE_PUBLISHED',
    title: overrides.title ?? 'Điểm thi chính thức PRN231',
    message: overrides.message ?? 'Điểm chính thức đã được công bố.',
    relatedEntityName: null,
    relatedEntityId: null,
    metadata: {},
    isRead: overrides.isRead ?? false,
    readAt: null,
    createdAt: overrides.createdAt ?? new Date(Date.now() - 2 * 60_000).toISOString(),
  }
}

function createBaseProps() {
  return {
    open: true,
    onClose: vi.fn(),
    notifications: [
      buildNotification({ id: 'n-1', type: 'OFFICIAL_GRADE_PUBLISHED', title: 'Điểm PRN231', isRead: false }),
      buildNotification({ id: 'n-2', type: 'EXAM_PREPARATION_REQUESTED', title: 'Yêu cầu đề SWT301', isRead: true }),
      buildNotification({ id: 'n-3', type: 'APPEAL_SUBMITTED', title: 'Đơn phúc khảo #1', isRead: false }),
      buildNotification({ id: 'n-4', type: 'SYSTEM_ANNOUNCEMENT', title: 'Bảo trì hệ thống', isRead: false }),
    ],
    unreadCount: 12,
    isLoading: false,
    isLoadingMore: false,
    error: null as string | null,
    hasMore: true,
    onRetry: vi.fn(),
    onLoadMore: vi.fn(),
    onMarkAllRead: vi.fn(),
    onSelect: vi.fn(),
    onMarkRead: vi.fn(),
    portalLabel: 'Cổng Khảo thí',
  }
}

describe('StudentNotificationDrawer', () => {
  it('renders Popover mode with role pill, All/Unread tabs with 9+ badge, and Đọc tất cả footer without Xem tất cả thông báo', () => {
    const props = createBaseProps()
    render(<StudentNotificationDrawer {...props} />)

    expect(screen.getByRole('dialog', { name: 'Thông báo' })).toBeInTheDocument()
    expect(screen.getByText('Cổng Khảo thí')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Tất cả' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: /Chưa đọc/i })).toHaveTextContent('9+')
    expect(screen.getByText('Điểm PRN231')).toBeInTheDocument()
    expect(screen.getByText('Yêu cầu đề SWT301')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Đọc tất cả' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Xem tất cả thông báo' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Đọc tất cả' }))
    expect(props.onMarkAllRead).toHaveBeenCalledTimes(1)
  })

  it('starts on the first status tab and supports keyboard filtering', () => {
    render(<StudentNotificationDrawer {...createBaseProps()} useStatusTabs />)
    const first = screen.getByRole('tab', { name: 'Tất cả' })
    expect(first).toHaveAttribute('aria-selected', 'true')
    fireEvent.keyDown(first, { key: 'ArrowRight' })
    expect(screen.getByRole('tab', { name: /Chưa đọc/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByText('Yêu cầu đề SWT301')).not.toBeInTheDocument()
  })

  it('filters unread items when switching to Chưa đọc tab and shows all-read empty state when none unread', () => {
    const props = createBaseProps()
    render(<StudentNotificationDrawer {...props} />)

    fireEvent.click(screen.getByRole('tab', { name: /Chưa đọc/i }))
    expect(screen.getByText('Điểm PRN231')).toBeInTheDocument()
    expect(screen.queryByText('Yêu cầu đề SWT301')).not.toBeInTheDocument()

    const allReadProps = {
      ...createBaseProps(),
      notifications: [buildNotification({ id: 'n-read', title: 'Đã đọc rồi', isRead: true })],
      unreadCount: 0,
    }
    const { rerender } = render(<StudentNotificationDrawer {...allReadProps} open={false} />)
    rerender(<StudentNotificationDrawer {...allReadProps} open />)
    const unreadTabs = screen.getAllByRole('tab', { name: /Chưa đọc/i })
    fireEvent.click(unreadTabs[unreadTabs.length - 1])
    expect(screen.getByText('Bạn đã đọc hết tất cả thông báo')).toBeInTheDocument()
  })

  it('renders all loaded notifications directly in Popover and calls onLoadMore when hasMore is true', () => {
    const manyItems = Array.from({ length: 9 }, (_, i) =>
      buildNotification({ id: `item-${i + 1}`, title: `Thông báo số ${i + 1}`, isRead: i % 2 === 0 }),
    )
    const props = { ...createBaseProps(), notifications: manyItems, unreadCount: 4, hasMore: true }
    render(<StudentNotificationDrawer {...props} />)

    expect(screen.getByText('Thông báo số 9')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tải thêm thông báo' }))
    expect(props.onLoadMore).toHaveBeenCalledTimes(1)
  })

  it('renders loading skeleton, error retry, empty state, non-navigable mark-read, and closes on Escape', () => {
    const loadingProps = { ...createBaseProps(), isLoading: true }
    const { rerender } = render(<StudentNotificationDrawer {...loadingProps} />)
    expect(screen.getByRole('status', { name: 'Đang tải thông báo' })).toBeInTheDocument()

    const errorProps = { ...createBaseProps(), error: 'Mất kết nối máy chủ.' }
    rerender(<StudentNotificationDrawer {...errorProps} />)
    expect(screen.getByRole('alert')).toContainElement(screen.getByText('Không tải được danh sách thông báo'))
    expect(screen.queryByText(errorProps.error)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(errorProps.onRetry).toHaveBeenCalledTimes(1)

    const emptyProps = { ...createBaseProps(), notifications: [], unreadCount: 0 }
    rerender(<StudentNotificationDrawer {...emptyProps} />)
    expect(screen.getByText('Bạn chưa có thông báo mới.')).toBeInTheDocument()

    const nonNavProps = {
      ...createBaseProps(),
      notifications: [buildNotification({ id: 'n-only', title: 'Chỉ xem thôi', isRead: false })],
      unreadCount: 1,
      hasTargetRoute: () => false,
    }
    rerender(<StudentNotificationDrawer {...nonNavProps} />)
    expect(screen.getByText('Chỉ xem')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }))
    expect(nonNavProps.onMarkRead).toHaveBeenCalledWith(nonNavProps.notifications[0])

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(nonNavProps.onClose).toHaveBeenCalledTimes(1)
  })
})
