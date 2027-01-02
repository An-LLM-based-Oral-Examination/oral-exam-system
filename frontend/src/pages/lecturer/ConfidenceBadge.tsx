import { cn } from '@/lib/utils'
import { formatConfidence } from './reviewAnswerUtils'
import { CONFIDENCE_THRESHOLD } from './reviewSections'

export function ConfidenceBadge({ score }: { score?: number | null }) {
  return (
    <span
      className={cn(
        'inline-flex min-w-10 items-center justify-center rounded-full px-2 py-0.5 align-middle leading-4 font-bold whitespace-nowrap tabular-nums',
        score == null
          ? 'bg-[#EDF2F7] text-[#526D8F]'
          : score < CONFIDENCE_THRESHOLD
            ? 'bg-[#FFE4E8] text-[#A32232]'
            : 'bg-[#D6F5E6] text-[#086445]',
      )}
    >
      {score != null ? <span className="mr-1">AI tin cậy</span> : <span className="sr-only">Độ tin cậy AI </span>}
      {score == null ? (
        <span title="Chưa có dữ liệu về độ tin cậy AI">
          <span
            aria-hidden="true"
            className="inline-block w-5 rounded-full border-t-2 align-middle"
          />
          <span className="sr-only">chưa có dữ liệu</span>
        </span>
      ) : (
        formatConfidence(score ?? null)
      )}
    </span>
  )
}
