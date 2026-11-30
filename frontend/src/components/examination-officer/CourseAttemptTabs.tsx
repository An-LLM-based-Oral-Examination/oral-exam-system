import { Link } from 'react-router-dom'
import { PlusCircle } from 'lucide-react'
import type { ExamAttemptType, OfficialExamSession } from '@/types/officialExam.types'
import { cn } from '@/lib/utils'
import { ds } from '@/design/system'

interface CourseAttemptTabsProps {
  activeSession: OfficialExamSession
  feSession: OfficialExamSession | null
  reSession: OfficialExamSession | null
  onCreateAttempt?: (attemptType: ExamAttemptType) => void
  creatingAttempt?: boolean
}

export function CourseAttemptTabs({
  activeSession,
  feSession,
  reSession,
  onCreateAttempt,
  creatingAttempt = false,
}: CourseAttemptTabsProps) {
  const activeAttempt: ExamAttemptType = activeSession.examAttemptType === 'RE' ? 'RE' : 'FE'

  return (
    <div
      role="tablist"
      aria-label="Chuyển đổi đợt Thi lần 1 và Thi lại"
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#9EB7D2] bg-white p-3"
    >
      <div className="flex flex-wrap items-center gap-2">
        {feSession ? (
          <Link
            role="tab"
            aria-selected={activeAttempt === 'FE'}
            to={`/examination-officer/exams/${feSession.id}`}
            className={cn(
              'inline-flex min-h-10 items-center gap-2 rounded-xl border px-4 text-xs font-bold transition',
              activeAttempt === 'FE'
                ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                : 'border-[#7290B0] bg-[#F8FBFD] text-[#1C4D8D] hover:border-[#1C4D8D] hover:bg-[#e8f4fc]',
            )}
          >
            <span>Thi lần 1</span>
            {typeof feSession.candidateCount === 'number' && (
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 font-mono text-[11px]',
                  activeAttempt === 'FE' ? 'bg-white/20' : 'bg-[#E7F3FB] text-[#1C4D8D]',
                )}
              >
                {feSession.candidateCount} SV
              </span>
            )}
          </Link>
        ) : onCreateAttempt ? (
          <button
            type="button"
            disabled={creatingAttempt}
            onClick={() => onCreateAttempt('FE')}
            className={ds.outlineButton}
          >
            <PlusCircle className="size-4" /> Mở đợt Thi lần 1
          </button>
        ) : null}

        {reSession ? (
          <Link
            role="tab"
            aria-selected={activeAttempt === 'RE'}
            to={`/examination-officer/exams/${reSession.id}`}
            className={cn(
              'inline-flex min-h-10 items-center gap-2 rounded-xl border px-4 text-xs font-bold transition',
              activeAttempt === 'RE'
                ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                : 'border-[#7290B0] bg-[#F8FBFD] text-[#1C4D8D] hover:border-[#1C4D8D] hover:bg-[#e8f4fc]',
            )}
          >
            <span>Thi lại</span>
            {typeof reSession.candidateCount === 'number' && (
              <span
                className={cn(
                  'rounded-full px-2 py-0.5 font-mono text-[11px]',
                  activeAttempt === 'RE' ? 'bg-white/20' : 'bg-[#E7F3FB] text-[#1C4D8D]',
                )}
              >
                {reSession.candidateCount} SV
              </span>
            )}
          </Link>
        ) : onCreateAttempt ? (
          <button
            type="button"
            disabled={creatingAttempt}
            onClick={() => onCreateAttempt('RE')}
            className={ds.outlineButton}
          >
            <PlusCircle className="size-4" /> Mở đợt Thi lại
          </button>
        ) : null}
      </div>

      <p className="text-xs font-semibold text-[#1E3A5F]">
        Hai đợt <strong className="text-[#0F2854]">Thi lần 1</strong> và{' '}
        <strong className="text-[#0F2854]">Thi lại</strong> vận hành danh sách thí sinh, ca thi,
        công bố điểm và phúc khảo hoàn toàn độc lập.
      </p>
    </div>
  )
}
