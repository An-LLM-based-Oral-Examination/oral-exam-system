import { useCallback, useSyncExternalStore } from 'react'

// End the UI action at the shift boundary even if the server is still collecting sealed answers.
export function useDisciplineWindow(status?: string, startTime?: string, endTime?: string) {
  const start = Date.parse(startTime ?? '')
  const end = Date.parse(endTime ?? '')
  const active = status?.trim().toUpperCase() === 'IN_PROGRESS'
  const subscribe = useCallback(
    (change: () => void) => {
      if (!active) return () => {}
      const now = Date.now()
      const timers = [start, end]
        .filter((time) => time > now && time - now <= 2_147_483_647)
        .map((time) => window.setTimeout(change, time - now))
      return () => timers.forEach((id) => window.clearTimeout(id))
    },
    [active, start, end],
  )
  return useSyncExternalStore(subscribe, () => {
    const now = Date.now()
    return active && start <= now && now < end
  })
}

export function canSuspendTicket(ticket?: {
  status: string | null
  submittedAt?: string | null
  isCheckedIn?: boolean
  isLocked?: boolean
  isAbsent?: boolean
  isSuspended?: boolean
}) {
  const status = ticket?.status?.trim().toUpperCase()
  return (
    (status === 'IN_PROGRESS' || status === 'LOCKED') &&
    ticket?.isCheckedIn !== false &&
    !ticket?.submittedAt &&
    !ticket?.isLocked &&
    !ticket?.isAbsent &&
    !ticket?.isSuspended
  )
}
