import { useState, useEffect } from 'react'
import { roomReviews, type RoomReview } from '@/services/incidentCenter.service'

export function useRoomReviews(shiftId: string, live: boolean, reload: number) {
  const [snapshot, setSnapshot] = useState<{
    shiftId: string
    data: RoomReview[]
    stale: boolean
  }>()
  useEffect(() => {
    if (!shiftId) return
    let disposed = false
    let timer: number | undefined
    let pending = false
    async function refresh() {
      if (disposed || pending) return
      pending = true
      window.clearTimeout(timer)
      try {
        const data = await roomReviews(shiftId)
        if (!disposed) setSnapshot({ shiftId, data, stale: false })
      } catch {
        if (!disposed)
          setSnapshot((prev) => ({
            shiftId,
            data: prev?.shiftId === shiftId ? prev.data : [],
            stale: true,
          }))
      } finally {
        pending = false
        if (!disposed && live) timer = window.setTimeout(refresh, 15000)
      }
    }
    void refresh()
    window.addEventListener('online', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.removeEventListener('online', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [shiftId, live, reload])
  return snapshot?.shiftId === shiftId ? snapshot : undefined
}
