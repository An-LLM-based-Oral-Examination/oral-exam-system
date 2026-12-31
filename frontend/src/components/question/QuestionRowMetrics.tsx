import { cn } from '@/lib/utils'

export function QuestionRowMetrics({
  bloom,
  hideBloom = false,
  score,
  className,
}: {
  hideBloom?: boolean
  bloom?: string
  score?: number
  className?: string
}) {
  const metricClass = cn('flex items-center gap-2 lg:block', className)
  return (
    <>
      {!hideBloom && (
        <div className={metricClass}>
          <span className="text-xs font-semibold text-[#1E3A5F] lg:block">Bloom</span>
          <span className="mt-0.5 inline-flex rounded-lg border border-[#9EB7D2] bg-[#4988C4]/16 px-2 py-1 text-xs font-bold text-[#1C4D8D]">
            {bloom ?? '—'}
          </span>
        </div>
      )}
      <div className={cn(metricClass, hideBloom && 'lg:col-span-2')}>
        <span className="text-xs font-semibold text-[#1E3A5F] lg:block">Barem</span>
        <span
          className={cn(
            'mt-0.5 text-sm font-black',
            score === undefined
              ? 'text-[#1E3A5F]'
              : score === 10
                ? 'text-[#0f765b]'
                : 'text-[#9f1239]',
          )}
        >
          {score === undefined ? '—' : `${score.toFixed(1)} / 10`}
        </span>
      </div>
    </>
  )
}
