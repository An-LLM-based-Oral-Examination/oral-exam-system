import { useId } from 'react'
import { LoaderCircle, Mic } from 'lucide-react'
import { cn } from '@/lib/utils'

const RECORDING_MIC_BARS = Array.from({ length: 36 }, (_, index) => ({
  angle: index * 10,
  length: 10 + 7 * Math.sin((index * Math.PI) / 7) ** 4,
}))

function RecordingMicRing({ level, spectrum }: { level: number; spectrum: readonly number[] }) {
  const gradientId = useId()
  const amplitude = Math.sqrt(Math.max(0, Math.min(1, level)))

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 192 192"
      className="pointer-events-none absolute top-1/2 left-1/2 size-44 -translate-x-1/2 -translate-y-1/2 overflow-visible"
      fill="none"
    >
      <defs>
        <linearGradient id={gradientId} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="-34">
          <stop offset="0%" stopColor="#1C4D8D" />
          <stop offset="55%" stopColor="#287FC2" />
          <stop offset="100%" stopColor="#47B8E7" />
        </linearGradient>
      </defs>
      <circle cx="96" cy="96" r="61" stroke="#4988C4" strokeWidth="2.5" />
      <g stroke={`url(#${gradientId})`} strokeWidth="2.5" strokeLinecap="round">
        {RECORDING_MIC_BARS.map(({ angle, length }, index) => {
          const band = spectrum[index] ?? 0
          const height = 0.15 + amplitude * (0.24 + 0.61 * band)
          return (
            <g key={angle} transform={`rotate(${angle} 96 96) translate(96 32)`}>
              <line
                y1="0"
                y2={-length}
                className="origin-top-left motion-safe:transition-[transform,opacity] motion-safe:duration-100 motion-safe:ease-out"
                style={{ transform: `scaleY(${height})`, opacity: 0.3 + height * 0.7 }}
              />
            </g>
          )
        })}
      </g>
    </svg>
  )
}

export function RecordingMicButton({
  recording,
  processing,
  elapsedLabel,
  startLabel,
  level = 0,
  spectrum = [],
  disabled,
  onClick,
}: {
  recording: boolean
  processing: boolean
  elapsedLabel: string
  startLabel?: string
  level?: number
  spectrum?: readonly number[]
  disabled?: boolean
  onClick: () => void
}) {
  const label = processing ? 'Đang nhận diện giọng nói' : recording ? 'Dừng ghi âm' : startLabel ?? 'Bắt đầu ghi âm'

  return (
    <button
      type="button"
      data-space-ignore="true"
      aria-label={label}
      aria-pressed={recording}
      aria-busy={processing || undefined}
      disabled={disabled || processing}
      onClick={onClick}
      className={cn(
        'mx-auto my-5 size-27 [@media(max-height:700px)]:my-2.5 [@media(max-height:700px)]:scale-[0.86]',
        'relative flex shrink-0 flex-col items-center justify-center gap-1 rounded-full border text-sm font-bold shadow-[0_12px_28px_rgba(28,77,141,0.16)] transition select-none disabled:cursor-not-allowed disabled:opacity-60',
        recording
          ? 'border-[#0F2854] bg-[#1C4D8D] text-white shadow-[0_12px_28px_rgba(28,77,141,0.26)]'
          : 'border-[#7290B0] bg-[#F4FBFD] text-[#0F2854] enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#BDE8F5]',
      )}
    >
      {recording && <RecordingMicRing level={level} spectrum={spectrum} />}
      {processing
        ? <LoaderCircle className="size-7 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        : <Mic className="size-7" aria-hidden="true" />}
      <span className="text-xs font-bold">
        {processing ? 'Đang xử lý…' : recording ? elapsedLabel : startLabel ?? 'Ghi âm'}
      </span>
    </button>
  )
}
