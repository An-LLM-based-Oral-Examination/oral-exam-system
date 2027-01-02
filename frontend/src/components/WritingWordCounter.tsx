import { writingWordLimit } from '@/lib/writingWordLimit'

export function WritingWordCounter({ text, config }: { text: string; config?: string | null }) {
  const { count, target, warning } = writingWordLimit(text, config)
  return (
    <span
      role="status"
      data-testid="writing-word-counter"
      className={`whitespace-nowrap rounded-full border px-2.5 py-0.5 text-sm font-semibold tabular-nums ${
        warning ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-emerald-200 bg-emerald-50 text-emerald-800'
      }`}
    >
      {target ? `${count}/${target}` : count} từ
    </span>
  )
}
