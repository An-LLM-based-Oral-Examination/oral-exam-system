import { useCallback, useEffect, useRef, useState } from 'react'
import { userMessage } from '@/lib/userMessage'
import { notificationService } from '@/services/notification.service'
import type { StudentNotification } from '@/types/notification.types'

const PAGE_SIZE = 20
const POLL_INTERVAL_MS = 20_000

export function useStudentNotifications(isOpen: boolean, enabled = true, userId?: string | null) {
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
  const itemsRef = useRef<StudentNotification[]>([])
  const unreadCountRef = useRef(0)
  const markAllReadPendingRef = useRef(false)
  const activeAbortRef = useRef<AbortController | null>(null)

  const loadPage = useCallback(async (targetPage: number, append: boolean, silent = false) => {
    const currentRequest = ++requestId.current
    activeAbortRef.current?.abort()
    const controller = new AbortController()
    activeAbortRef.current = controller
    inFlightRef.current = true
    if (!silent) {
      if (append) setIsLoadingMore(true)
      else setIsLoading(true)
      setError(null)
    }

    try {
      const result = await notificationService.list(targetPage, PAGE_SIZE, controller.signal, silent)
      if (currentRequest !== requestId.current || controller.signal.aborted) return

      setItems((current) => {
        const nextItems = !append
          ? result.items
          : (() => {
              const existingIds = new Set(current.map((item) => item.id))
              return [...current, ...result.items.filter((item) => !existingIds.has(item.id))]
            })()
        itemsRef.current = nextItems
        return nextItems
      })
      unreadCountRef.current = result.unreadCount
      setUnreadCount(result.unreadCount)
      setTotalCount(result.totalCount)
      setPage(result.page)
      pageRef.current = result.page
    } catch (cause) {
      if (controller.signal.aborted) return
      if (!silent && currentRequest === requestId.current) {
        setError(userMessage(cause, 'Không thể tải thông báo.'))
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

  const resetState = useCallback((nextLoading: boolean) => {
    requestId.current += 1
    activeAbortRef.current?.abort()
    activeAbortRef.current = null
    inFlightRef.current = false
    markAllReadPendingRef.current = false
    itemsRef.current = []
    unreadCountRef.current = 0
    pageRef.current = 0
    setItems([])
    setUnreadCount(0)
    setTotalCount(0)
    setPage(0)
    setError(null)
    setIsLoading(nextLoading)
    setIsLoadingMore(false)
  }, [])

  useEffect(() => {
    requestId.current += 1
    activeAbortRef.current?.abort()
    activeAbortRef.current = null
    if (!enabled) {
      const resetTimer = window.setTimeout(() => resetState(false), 0)
      return () => {
        window.clearTimeout(resetTimer)
      }
    }
    const initialLoad = window.setTimeout(() => {
      resetState(true)
      void refresh()
    }, 0)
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
      activeAbortRef.current?.abort()
    }
  }, [enabled, userId, pollQuietly, refresh, resetState])

  useEffect(() => {
    if (!isOpen || !enabled) return
    const refreshOnOpen = window.setTimeout(() => void refresh(), 0)
    return () => window.clearTimeout(refreshOnOpen)
  }, [enabled, isOpen, refresh])

  const markRead = useCallback(
    async (notification: StudentNotification) => {
      if (notification.isRead) return
      setItems((current) => {
        const nextItems = current.map((item) =>
          item.id === notification.id ? { ...item, isRead: true } : item,
        )
        itemsRef.current = nextItems
        return nextItems
      })
      setUnreadCount((current) => {
        const nextCount = Math.max(0, current - 1)
        unreadCountRef.current = nextCount
        return nextCount
      })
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
    if (markAllReadPendingRef.current) return
    markAllReadPendingRef.current = true
    const previousItems = itemsRef.current
    const previousUnreadCount = unreadCountRef.current
    setItems((current) => {
      const nextItems = current.map((item) => ({ ...item, isRead: true }))
      itemsRef.current = nextItems
      return nextItems
    })
    unreadCountRef.current = 0
    setUnreadCount(0)
    try {
      await notificationService.markAllRead()
    } catch (cause) {
      itemsRef.current = previousItems
      unreadCountRef.current = previousUnreadCount
      setItems(previousItems)
      setUnreadCount(previousUnreadCount)
      throw cause
    } finally {
      markAllReadPendingRef.current = false
    }
  }, [])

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
