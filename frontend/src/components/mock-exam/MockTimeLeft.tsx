import { useEffect, useState } from 'react'
import { secondsUntilExpiry } from '@/utils/mockExamSessionStorage'

export function MockTimeLeft({ expiresAt }: { expiresAt: string }) {
  const [, refresh] = useState(0)
  const seconds = secondsUntilExpiry(expiresAt)
  const running = seconds > 0
  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => refresh(tick => tick + 1), 1000)
    return () => window.clearInterval(timer)
  }, [running])
  if (!running) return <>Đã hết giờ</>
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0')
  const ss = String(seconds % 60).padStart(2, '0')
  return <>Còn {mm}:{ss}</>
}
