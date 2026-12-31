import { BookOpen, ZoomIn, ZoomOut } from 'lucide-react'
import { useLayoutEffect, useRef, type ReactNode } from 'react'

export function ExamTitle({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <div className="mr-auto flex min-w-0 items-center gap-3">
      <span className="hidden size-10 shrink-0 place-items-center rounded-xl border border-white/30 bg-white/10 sm:grid">
        <BookOpen size={22} aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <h1 id={id} className="truncate text-base leading-tight font-bold sm:text-lg" title={title}>{title}</h1>
        <p className="mt-1 text-xs text-blue-100 sm:text-sm">{children}</p>
      </div>
    </div>
  )
}

export function ExamQuestionNav({ count, total, current, children }: {
  count: number
  total: number
  current: number
  children: ReactNode
}) {
  const strip = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = strip.current
    const active = row?.querySelector('[aria-current="step"]')
    if (!row || !active) return
    const bounds = row.getBoundingClientRect()
    const button = active.getBoundingClientRect()
    if (button.left < bounds.left) row.scrollLeft += button.left - bounds.left
    if (button.right > bounds.right) row.scrollLeft += button.right - bounds.right
  }, [current, total])

  return (
    <nav aria-label="Câu hỏi" className="flex shrink-0 items-center gap-4 border-b border-[#cfdeef] bg-white px-3 py-2 md:px-7 md:py-2.5">
      <div ref={strip} className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto">{children}</div>
      <div className="shrink-0 text-xs font-semibold text-[#425f85] sm:text-sm">
        Đã lưu {count}/{total}<span className="hidden sm:inline"> câu trả lời</span>
        <div className="mt-1 h-1.5 overflow-hidden rounded bg-blue-100">
          <div className="h-full bg-emerald-600" style={{ width: (total ? 100 * count / total : 0) + '%' }} />
        </div>
      </div>
    </nav>
  )
}

export function ExamReaderControls({ scale, onChange }: { scale: number; onChange: (value: number) => void }) {
  const button = 'grid size-10 place-items-center rounded-xl border border-white/30 bg-white/10 hover:bg-white/20 disabled:opacity-50'
  return (
    <div className="hidden items-center gap-1 lg:flex">
      <button type="button" data-space-ignore="true" aria-label="Giảm cỡ chữ" className={button}
        disabled={scale <= 100} onClick={() => onChange(scale - 15)}>
        <ZoomOut size={18} />
      </button>
      <span className="w-12 text-center text-sm tabular-nums">{scale}%</span>
      <button type="button" data-space-ignore="true" aria-label="Tăng cỡ chữ" className={button}
        disabled={scale >= 130} onClick={() => onChange(scale + 15)}>
        <ZoomIn size={18} />
      </button>
    </div>
  )
}
