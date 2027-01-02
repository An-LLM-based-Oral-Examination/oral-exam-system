import { useEffect, useState, type ReactNode } from 'react'

// Acquire before mounting the room: a second tab must not resume its session or start timers.
export function ExamAccess({ name, children }: { name: string; children: ReactNode }) {
  const [state, setState] = useState<'waiting' | 'active' | 'blocked' | 'error'>(() =>
    navigator.locks ? 'waiting' : 'active',
  )
  useEffect(() => {
    if (!navigator.locks) return
    let disposed = false
    let release: (() => void) | undefined
    const controller = new AbortController()
    void navigator.locks.request('oral-exam:' + name, { signal: controller.signal }, async () => {
      if (disposed) return
      setState('active')
      await new Promise<void>(resolve => { release = resolve })
    }).catch(() => { if (!disposed) setState('error') })
    const timer = window.setTimeout(() => {
      if (!disposed && !release) setState('blocked')
    }, 400)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      controller.abort()
      release?.()
    }
  }, [name])
  if (state === 'active') return children
  return (
    <main className="grid min-h-dvh place-items-center bg-slate-50 p-6 text-center text-[#0f2854]">
      <p role="status">{state === 'blocked'
        ? 'Bài thi đang mở ở tab khác. Đóng tab đó để tiếp tục tại đây.'
        : state === 'error' ? 'Không thể mở phiên thi. Vui lòng tải lại trang.' : 'Đang mở phiên thi…'}</p>
    </main>
  )
}
