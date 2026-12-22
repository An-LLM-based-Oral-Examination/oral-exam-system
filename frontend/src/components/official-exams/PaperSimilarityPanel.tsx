import type { ReactNode } from 'react'
import { ChevronDown, Files } from 'lucide-react'
import { SimilarityBadge } from './SimilarityBadge'
import type { PaperSimilarityReport } from '@/types/examPreparation.types'

export function OverallSimilarity({ percent }: { percent: number }) {
  return (
    <section
      aria-label="Tương đồng bộ đề"
      className="ml-auto flex shrink-0 items-center gap-2 text-sm font-bold whitespace-nowrap text-[#0F2854]"
    >
      <span className="inline-flex items-center gap-2">
        <Files className="size-4 text-[#1C4D8D]" aria-hidden="true" />
        Tương đồng cả đề
      </span>
      <span className="[&>span]:text-lg [&>span]:leading-6 [&>span]:font-extrabold">
        <SimilarityBadge percent={percent} />
      </span>
    </section>
  )
}

export function PaperSimilarityPanel({ report }: { report: PaperSimilarityReport }) {
  const compared = report.comparedPaper
  if (!compared) {
    return (
      <p className="basis-full text-xs text-[#49698C]">
        Chưa có bộ đề đã duyệt phù hợp để đối chiếu.
      </p>
    )
  }
  return (
    <>
      <OverallSimilarity percent={report.similarityPercent} />
      {report.similarityPercent >= 70 && (
        <div className="min-w-0 basis-full text-xs wrap-anywhere">
          <span className="font-semibold">
            {report.similarityPercent >= 80 ? 'Tương đồng rất cao' : 'Tương đồng cao'} ·{' '}
            {compared.setCode}
          </span>
          {' · '}
          {compared.sessionTitle} · {compared.semesterCode}
        </div>
      )}
    </>
  )
}

export function QuestionComparison({
  report,
  questionId,
  warning,
  approvedOverlap,
}: {
  warning?: ReactNode
  approvedOverlap?: boolean
  report?: PaperSimilarityReport
  questionId?: string
}) {
  const compared = report?.comparedPaper
  const canCompare = compared && report.similarityPercent >= 70
  if (!warning && !canCompare) return null
  const current = report?.questions.find((q) => q.questionId === questionId)
  const match = current?.matches[0]
  return (
    <section
      aria-label={warning ? 'Cảnh báo trùng câu giữa các bộ đề' : 'Đối chiếu câu hỏi'}
      className={`rounded-xl border px-3.5 ${
        warning
          ? approvedOverlap
            ? 'border-[#f3bdc9] bg-[#fff1f3] text-[#b73550]'
            : 'border-[#efd092] bg-[#fff7e6] text-[#94600e]'
          : 'border-[#B7CBE0] bg-[#F4FBFD] text-[#1C4D8D]'
      }`}
    >
      {warning && <div className="py-2.5">{warning}</div>}
      {canCompare && (
        <details
          key={`${compared.examSetId}-${questionId}`}
          className={warning ? 'group border-t border-current/20' : 'group'}
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 py-2 text-sm font-bold text-[#1C4D8D] hover:text-[#0F2854]">
            Xem câu đối chiếu
            <ChevronDown
              className="size-4 transition-transform group-open:rotate-180"
              aria-hidden="true"
            />
          </summary>
          {match ? (
            <div className="mb-3 min-w-0 text-[#1C4D8D]">
              <p className="text-xs font-bold">
                Câu {match.orderIndex} của đề {match.setCode}
                {match.percent !== current?.percent && <SimilarityBadge percent={match.percent} />}
                {match.sameSource ? ' · Trùng nguồn' : ''}
              </p>
              <p className="mt-1 text-sm font-bold wrap-anywhere text-[#0F2854]">{match.title}</p>
              <p className="mt-1 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-[#1E3A5F]">
                {match.content}
              </p>
            </div>
          ) : (
            <p className="mb-3 text-sm">Câu này không có câu ghép tương ứng trong đề đối chiếu.</p>
          )}
        </details>
      )}
    </section>
  )
}
