import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStudentNotifications } from '../useStudentNotifications'
import { notificationService } from '@/services/notification.service'
import type { StudentNotification } from '@/types/notification.types'

vi.mock('@/services/notification.service', () => ({
  notificationService: {
    list: vi.fn(),
    markRead: vi.fn(),
    markAllRead: vi.fn(),
  },
}))

function makeNotif(id: string): StudentNotification {
  return {
    id,
    userId: 'u-1',
    type: 'EXAM_PREPARATION_REQUESTED',
    title: `Title ${id}`,
    message: `Msg ${id}`,
    relatedEntityName: 'official_exam_session',
    relatedEntityId: '00000000-0000-4000-8000-000000000010',
    metadata: {},
    isRead: false,
    readAt: null,
    createdAt: '2026-11-30T00:00:00Z',
  }
}

describe('useStudentNotifications polling concurrency guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('does not hijack in-flight loadMore when window focus triggers silent poll', async () => {
    let resolvePage2!: (value: Awaited<ReturnType<typeof notificationService.list>>) => void
    vi.mocked(notificationService.list)
      .mockResolvedValueOnce({
        items: [makeNotif('n-1')],
        unreadCount: 2,
        totalCount: 2,
        page: 1,
        pageSize: 20,
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePage2 = resolve
          }),
      )

    const { result } = renderHook(() => useStudentNotifications(false, true))

    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.items).toHaveLength(1)
    expect(result.current.hasMore).toBe(true)

    act(() => {
      void result.current.loadMore()
    })
    expect(result.current.isLoadingMore).toBe(true)

    // Focus event fires silent poll while page 2 is still in-flight -> must be skipped!
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(notificationService.list).toHaveBeenCalledTimes(2)

    await act(async () => {
      resolvePage2({
        items: [makeNotif('n-2')],
        unreadCount: 2,
        totalCount: 2,
        page: 2,
        pageSize: 20,
      })
    })

    await waitFor(() => expect(result.current.isLoadingMore).toBe(false))
    expect(result.current.items.map((n) => n.id)).toEqual(['n-1', 'n-2'])
  })

  it('resets notifications cleanly when userId changes or enabled turns false', async () => {
    vi.mocked(notificationService.list)
      .mockResolvedValueOnce({
        items: [makeNotif('user-a-notif')],
        unreadCount: 1,
        totalCount: 1,
        page: 1,
        pageSize: 20,
      })
      .mockResolvedValueOnce({
        items: [makeNotif('user-b-notif')],
        unreadCount: 0,
        totalCount: 1,
        page: 1,
        pageSize: 20,
      })

    const { result, rerender } = renderHook(
      ({ enabled, userId }: { enabled: boolean; userId: string | null }) =>
        useStudentNotifications(false, enabled, userId),
      { initialProps: { enabled: true, userId: 'user-a' as string | null } },
    )

    await waitFor(() => expect(result.current.items.map((n) => n.id)).toEqual(['user-a-notif']))
    expect(result.current.unreadCount).toBe(1)

    rerender({ enabled: false, userId: null })
    await waitFor(() => expect(result.current.items).toEqual([]))
    expect(result.current.unreadCount).toBe(0)

    rerender({ enabled: true, userId: 'user-b' })
    await waitFor(() => expect(result.current.items.map((n) => n.id)).toEqual(['user-b-notif']))
    expect(result.current.unreadCount).toBe(0)
  })
})
