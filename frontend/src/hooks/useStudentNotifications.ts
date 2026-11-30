import { useCallback, useEffect, useRef, useState } from 'react'
import { notificationService } from '@/services/notification.service'
import type { StudentNotification } from '@/types/notification.types'

const PAGE_SIZE = 20
const POLL_INTERVAL_MS = 20_000

export function useStudentNotifications(isOpen: boolean, enabled = true) {
  const [items, setItems] = useState<StudentNotification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [totalCount, setTotalCount] = useState(0)
  const [page, setPage] = useState(0)
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestId = useRef(0)
  const pageRef = useRef(0)
  const inFlightRef = useRef(false)

  const loadPage = useCallback(async (targetPage: number, append: boolean, silent = false) => {
    const currentRequest = ++requestId.current
    inFlightRef.current = true
    if (!silent) {
      if (append) setIsLoadingMore(true)
      else setIsLoading(true)
      setError(null)
    }

    try {
      const result = await notificationService.list(targetPage, PAGE_SIZE)
      if (currentRequest !== requestId.current) return

      setItems((current) => {
        if (!append) return result.items
        const existingIds = new Set(current.map((item) => item.id))
        return [...current, ...result.items.filter((item) => !existingIds.has(item.id))]
      })
      setUnreadCount(result.unreadCount)
      setTotalCount(result.totalCount)
      setPage(result.page)
      pageRef.current = result.page
    } catch (cause) {
      if (!silent && currentRequest === requestId.current) {
        const message = cause instanceof Error ? cause.message : 'Không thể tải thông báo.'
        setError(message)
      }
    } finally {
      if (currentRequest === requestId.current) {
        inFlightRef.current = false
        setIsLoading(false)
        setIsLoadingMore(false)
      }
    }
  }, [])

  const refresh = useCallback(() => loadPage(1, false, false), [loadPage])

  const pollQuietly = useCallback(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    if (inFlightRef.current || pageRef.current > 1) return
    void loadPage(1, false, true)
  }, [loadPage])

  useEffect(() => {
    if (!enabled) return
    const initialLoad = window.setTimeout(() => void refresh(), 0)
    const handleFocus = () => void pollQuietly()
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void pollQuietly()
    }
    const intervalId = window.setInterval(pollQuietly, POLL_INTERVAL_MS)
    window.addEventListener('focus', handleFocus)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      window.clearTimeout(initialLoad)
      window.clearInterval(intervalId)
      window.removeEventListener('focus', handleFocus)
      document.removeEventListener('visibilitychange', handleVisibility)
      requestId.current += 1
    }
  }, [enabled, pollQuietly, refresh])

  useEffect(() => {
    if (!isOpen) return
    const refreshOnOpen = window.setTimeout(() => void refresh(), 0)
    return () => window.clearTimeout(refreshOnOpen)
  }, [isOpen, refresh])

  const markRead = useCallback(
    async (notification: StudentNotification) => {
      if (notification.isRead) return
      setItems((current) =>
        current.map((item) => (item.id === notification.id ? { ...item, isRead: true } : item)),
      )
      setUnreadCount((current) => Math.max(0, current - 1))
      try {
        await notificationService.markRead(notification.id)
      } catch (cause) {
        await refresh()
        throw cause
      }
    },
    [refresh],
  )

  const markAllRead = useCallback(async () => {
    const previousItems = items
    const previousUnreadCount = unreadCount
    setItems((current) => current.map((item) => ({ ...item, isRead: true })))
    setUnreadCount(0)
    try {
      await notificationService.markAllRead()
    } catch (cause) {
      setItems(previousItems)
      setUnreadCount(previousUnreadCount)
      throw cause
    }
  }, [items, unreadCount])

  const hasMore = page > 0 && items.length < totalCount

  return {
    items,
    unreadCount,
    isLoading,
    isLoadingMore,
    error,
    hasMore,
    refresh,
    loadMore: () => loadPage(page + 1, true),
    markRead,
    markAllRead,
  }
}
