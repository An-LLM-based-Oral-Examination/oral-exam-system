import { cn } from '@/lib/utils'
import { DIFFICULTY_LABELS } from '@/lib/examPreparation'

export function QuestionDifficultyBadge({ difficulty, compact = false }: { difficulty: string; compact?: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-full border leading-none font-bold whitespace-nowrap',
        compact ? 'h-[17px] justify-center px-1.5 text-[11px]' : 'gap-1.5 px-2.5 py-1 text-xs',
        difficulty === 'easy'
          ? 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]'
          : difficulty === 'medium'
            ? 'border-[#eed39a] bg-[#fff4df] text-[#855209]'
            : 'border-[#efbdc6] bg-[#fdf0f2] text-[#b8344b]',
      )}
    >
      {!compact && <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />}
      {DIFFICULTY_LABELS[difficulty] ?? difficulty}
    </span>
  )
}
