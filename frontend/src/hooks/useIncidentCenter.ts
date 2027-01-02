import { createContext, useContext, useEffect, useState } from 'react'
import { createAntiCheatHubConnection } from '@/services/signalr.service'
import { incidentSummary, type PendingIncident } from '@/services/incidentCenter.service'

export const PendingIncidents = createContext<readonly PendingIncident[] | null>(null)
export const usePendingIncidents = () => useContext(PendingIncidents)
export const useIncidentCount = () => usePendingIncidents()?.length ?? 0
type Notice = { text: string; to: string }

export function useOfficerInbox(enabled: boolean) {
  const [items, setItems] = useState<PendingIncident[] | null>(null)
  const [notice, setNotice] = useState<Notice>()
  useEffect(() => {
    if (!enabled) return
    let disposed = false,
      running = false,
      again = false
    let known: Set<string> | undefined
    let pending: Awaited<ReturnType<typeof incidentSummary>> = []
    let toastTimer: number | undefined, debounce: number | undefined
    const hub = (() => {
      try {
        return createAntiCheatHubConnection()
      } catch {
        return null
      }
    })()
    const refresh = async () => {
      if (disposed) return
      if (running) {
        again = true
        return
      }
      running = true
      try {
        const items = await incidentSummary()
        if (disposed) return
        const current = new Set(items.map((item) => item.id))
        const arrived = known ? items.filter((i) => !known?.has(i.id)) : []
        known = current
        setItems(items)
        pending = [...pending.filter((i) => current.has(i.id)), ...arrived]
        if (!pending.length) setNotice(undefined)
        else {
          const item = pending[0]
          const single = pending.length === 1
          setNotice({
            text: single
              ? item.roomLab +
                ' · Ghế ' +
                (item.seatNumber ?? '—') +
                (item.kind === 'DISCIPLINE' ? ' · Đề nghị đình chỉ' : ' · Sự cố thi')
              : pending.length +
                ' yêu cầu mới từ ' +
                new Set(pending.map((i) => i.shiftId)).size +
                ' phòng',
            to:
              '/examination-officer/monitor?tab=incidents' +
              (single ? '&incident=' + encodeURIComponent(item.id) : ''),
          })
          if (arrived.length) {
            window.clearTimeout(toastTimer)
            toastTimer = window.setTimeout(() => {
              pending = []
              setNotice(undefined)
            }, 10000)
          }
        }
      } catch {
        /* Retain last known count until polling recovers. */
      } finally {
        running = false
        if (!disposed) window.dispatchEvent(new Event('oes:incidents'))
        if (again) {
          again = false
          void refresh()
        }
      }
    }
    const schedule = () => {
      if (disposed) return
      window.clearTimeout(debounce)
      debounce = window.setTimeout(() => void refresh(), 180)
    }
    const join = async () => {
      try {
        await hub?.invoke('JoinIncidentInbox')
      } catch {
        /* Polling remains available. */
      }
      schedule()
    }
    let retry: number | undefined
    const reconnect = () => {
      if (!disposed) {
        window.clearTimeout(retry)
        retry = window.setTimeout(connect, 5000)
      }
    }
    function connect() {
      if (!disposed && hub) void hub.start().then(join).catch(reconnect)
    }
    hub?.on('IncidentQueueChanged', schedule)
    hub?.onreconnected(join)
    hub?.onclose(reconnect)
    // StrictMode may dispose this effect immediately. Let connect check the
    // active subscription before opening a socket that would be stopped mid-handshake.
    queueMicrotask(connect)
    void refresh()
    const interval = window.setInterval(() => void refresh(), 15000)
    const events = ['focus', 'online', 'oes:refresh-incidents']
    for (const event of events) window.addEventListener(event, schedule)
    const visible = () => {
      if (!document.hidden) schedule()
    }
    document.addEventListener('visibilitychange', visible)
    return () => {
      disposed = true
      for (const event of events) window.removeEventListener(event, schedule)
      document.removeEventListener('visibilitychange', visible)
      window.clearInterval(interval)
      for (const timer of [retry, debounce, toastTimer]) window.clearTimeout(timer)
      hub?.off('IncidentQueueChanged', schedule)
      void hub?.stop().catch(() => {})
    }
  }, [enabled])
  return { count: items?.length ?? 0, items, notice }
}
