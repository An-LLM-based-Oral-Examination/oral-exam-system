import { ChevronDown } from 'lucide-react'

interface Criterion {
  criterionId?: string
  criterionName: string
  score: number
  maxScore?: number
  comment: string | null
  cloCode?: string | null
}

export function StudentCriteriaTable({ rows }: { rows: Criterion[] }) {
  if (!rows?.length) return null
  return (
    <details className="group/criteria overflow-hidden rounded-xl border border-[#A9C5E2] bg-white">
      <summary className="flex cursor-pointer list-none items-center gap-2 bg-[#DEEEFC] px-3 py-2 text-sm font-bold text-[#123866] hover:bg-[#CDE6F8] [&::-webkit-details-marker]:hidden">
        <ChevronDown aria-hidden className="size-4 -rotate-90 transition-transform group-open/criteria:rotate-0" />
        <span>Tiêu chí chấm</span>
        <span className="ml-auto hidden group-open/criteria:inline">Điểm</span>
      </summary>
      {rows.map((row, index) => (
        <div key={(row.criterionId ?? row.criterionName) + index} className="border-t border-[#C0D5EA] px-3 py-2 text-[15px]">
          <div className="flex items-start justify-between gap-2 font-bold text-[#102D51]">
            <p className="min-w-0 wrap-anywhere">
              {row.criterionName}
              {row.cloCode?.trim() && <span className="ml-2 text-sm text-[#185391]">{row.cloCode.trim()}</span>}
            </p>
            <span className="shrink-0 tabular-nums text-[#185391]">
              {row.score.toFixed(1)}/{(row.maxScore ?? 10).toFixed(1)}
            </span>
          </div>
          {row.comment && <p className="mt-1 leading-relaxed whitespace-pre-line text-[#243D5A]">{row.comment}</p>}
        </div>
      ))}
    </details>
  )
}
