import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass } from '@/components/common/formFieldClasses'
import { eoUi } from '@/components/examination-officer/eoUi'
import { cn } from '@/lib/utils'

interface ReviewScoreFieldsProps {
  inputId: string
  maximum?: number
  originalLabel: string
  originalScore?: number | null
  scoreLabel: string
  score: string
  scoreError: string
  busy: boolean
  onChange: (value: string) => void
}

export function ReviewScoreFields({
  maximum = 10, inputId, originalLabel, originalScore, scoreLabel, score, scoreError, busy, onChange,
}: ReviewScoreFieldsProps) {
  return (
    <div className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-2.5">
      <div className="rounded-xl border border-[#ADCDEE] bg-[#EFF7FF] px-3 py-2.5">
        <p className="text-sm font-bold text-[#1E3A5F]">{originalLabel}</p>
        <p className="mt-1 flex h-10 items-center text-xl font-black text-[#174785] tabular-nums">
          {originalScore == null ? '—' : originalScore.toFixed(2)}
          {originalScore != null && <span className="ml-1 text-sm font-semibold opacity-80">/ {maximum} đ</span>}
        </p>
      </div>
      <div className="rounded-xl border border-[#A6DCCD] bg-[#EFFBF6] px-3 py-2.5">
        <label htmlFor={inputId} className="block text-sm font-bold text-[#155F51]">{scoreLabel}</label>
        <div className="relative mt-1">
          <input id={inputId} type="number" min="0" max={maximum} step="0.01" inputMode="decimal"
            className={cn(eoUi.inputField, 'h-10 pr-12 text-lg font-bold text-[#076552] tabular-nums', scoreError && fieldInvalidClass)}
            disabled={busy} value={score} aria-invalid={Boolean(scoreError)}
            onChange={event => onChange(event.target.value)} />
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm font-semibold text-[#155F51]">/ {maximum}</span>
        </div>
        <FieldError message={scoreError} />
      </div>
    </div>
  )
}
