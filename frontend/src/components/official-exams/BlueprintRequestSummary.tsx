import type { ReactNode } from 'react'
import { CalendarClock, ClipboardList } from 'lucide-react'
import { ds } from '@/design/system'
import { preparationDate } from '@/lib/examPreparation'
import type { ExamBlueprint } from '@/types/examPreparation.types'

export function BlueprintRequestSummary({
  blueprint,
  courseCode,
  sessionTitle,
  name,
  deadline,
  setCount,
  notes,
  children,
}: {
  blueprint?: Pick<ExamBlueprint, 'version' | 'totalQuestions' | 'durationMinutes'> | null
  courseCode: string
  sessionTitle: string
  name: string
  deadline: string
  setCount: number
  notes?: string | null
  children?: ReactNode
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white text-sm text-[#1E3A5F]">
      <div className="space-y-1.5 bg-gradient-to-br from-[#DCEFFA] to-[#F4FBFD] px-4 py-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className={ds.infoChip}>{courseCode}</span>
          <span className="min-w-0 font-medium wrap-anywhere">{sessionTitle}</span>
        </div>
        <h3 className="text-lg leading-snug font-bold wrap-anywhere text-[#0F2854]">{name}</h3>
        {blueprint && (
          <p className="text-sm font-medium text-[#1E3A5F] tabular-nums">
            {blueprint.version != null && <>Phiên bản {blueprint.version} · </>}
            {blueprint.totalQuestions} câu ·{' '}
            {blueprint.durationMinutes} phút
          </p>
        )}
      </div>
      <div className="space-y-2 border-t border-[#B9CEE4] px-4 py-3">
        <dl className="grid gap-2 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-5">
          <div className="flex flex-wrap items-center gap-1.5">
            <CalendarClock className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
            <dt>Hạn nộp</dt>
            <dd className="font-bold text-[#0F2854]">
              {preparationDate(deadline)}
            </dd>
          </div>
          <div className="flex items-center gap-1.5">
            <ClipboardList className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
            <dt>Chỉ tiêu</dt>
            <dd className="font-bold text-[#0F2854]">{setCount} bộ đề</dd>
          </div>
        </dl>
        {children}
        {notes?.trim() && (
          <p className="border-t border-[#D6E4F0] pt-2 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
            {notes}
          </p>
        )}
      </div>
    </div>
  )
}
