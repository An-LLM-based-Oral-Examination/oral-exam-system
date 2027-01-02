import type { ReactNode } from 'react'
import { examResultStyles } from './examResultStyles'
import { cn } from '@/lib/utils'

const CLASSIFICATION_STYLES: Record<string, string> = {
  'Xuất sắc': 'bg-[#edfbf6] text-[#0f765b]',
  Giỏi: 'bg-[#eefbf4] text-[#14765e]',
  Khá: 'bg-[#C9F0FF] text-[#083967]',
  'Trung bình': 'bg-[#fff8eb] text-[#8a5511]',
  Yếu: 'bg-[#fff1f3] text-[#b8344b]',
  'Đang chờ chấm điểm': 'bg-[#fff8eb] text-[#8a5511]',
  'Đang chấm': 'bg-[#fff8eb] text-[#8a5511]',
  'Chưa có điểm': 'bg-[#eef5fd] text-[#0F2854]',
}

function classifyScore(score: number | null): string {
  if (score === null || !Number.isFinite(score)) return 'Chưa có điểm'
  if (score >= 9.0) return 'Xuất sắc'
  if (score >= 8.0) return 'Giỏi'
  if (score >= 6.5) return 'Khá'
  if (score >= 5.0) return 'Trung bình'
  return 'Yếu'
}

interface ScorecardTotalProps {
  score: number | null
  classification?: string
  label?: string
  pending?: boolean
  variant?: 'exam' | 'default'
  status?: ReactNode
  action?: ReactNode
}

export function ScorecardTotal({ score, classification, label = 'Điểm', pending, variant, status, action }: ScorecardTotalProps) {
  const grade = classification ?? classifyScore(score)
  const badge = (
      <span className={cn(
        'rounded-full border border-current/25 px-3 py-1 text-center text-xs font-bold',
        CLASSIFICATION_STYLES[grade] ?? 'bg-[#eef5fd] text-[#0F2854]',
      )}>
        {grade}
      </span>
  )
  if (variant === 'exam') {
    return (
      <div className={examResultStyles.score}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">{label}</p>
          {status === undefined ? badge : status}
        </div>
        <p className={examResultStyles.total}>
          {pending ? 'Chờ chấm' : score != null && Number.isFinite(score) ? score.toFixed(2) : '—'}
          {!pending && score != null && <span className="ml-1 text-sm font-semibold">/10</span>}
        </p>
        {action}
      </div>
    )
  }
  return (
    <div className="flex max-w-full shrink-0 items-center gap-3 self-start rounded-2xl bg-white/10 px-4 py-3">
      <div className="shrink-0">
        <p className="text-xs font-semibold text-[#BDE8F5]">{label}</p>
        {pending ? (
          <p className="text-2xl leading-none font-black tracking-[-0.02em] sm:text-3xl">Chờ chấm</p>
        ) : (
          <p className="text-4xl leading-none font-black tracking-[-0.04em] tabular-nums">
            {score != null && Number.isFinite(score) ? score.toFixed(2) : '—'}
            <span className="ml-1 text-sm font-semibold text-[#BDE8F5]">/10</span>
          </p>
        )}
      </div>
      {badge}
    </div>
  )
}
