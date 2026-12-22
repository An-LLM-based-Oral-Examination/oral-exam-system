import { similarityTone } from '@/lib/examPreparation'
import { cn } from '@/lib/utils'

export function SimilarityBadge({ percent, label, compact = false }: { percent: number; label?: string; compact?: boolean }) {
  if (!Number.isFinite(percent)) return <span className="text-xs text-[#49698C]">Chưa có dữ liệu</span>
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-sm font-bold tabular-nums',
        similarityTone(percent),
        compact && 'min-w-10 justify-center border-0 px-2 leading-4',
      )}
    >
      {label && label + ' · '}{percent}%
    </span>
  )
}
