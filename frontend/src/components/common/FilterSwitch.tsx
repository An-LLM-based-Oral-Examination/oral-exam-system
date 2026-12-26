import { cn } from '@/lib/utils'

interface FilterSwitchProps {
  checked: boolean
  label: string
  title: string
  plain?: boolean
  formField?: boolean
  onChange: (checked: boolean) => void
}

export function FilterSwitch({
  checked,
  label,
  title,
  plain = false,
  formField = false,
  onChange,
}: FilterSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      title={title}
      onClick={() => onChange(!checked)}
      className={cn(
        formField
          ? 'flex min-h-10 min-w-0 flex-row-reverse items-center justify-between gap-3 rounded-xl border border-[#4988C4] bg-white px-3 py-1 text-left text-sm font-bold text-[#0F2854] transition-colors hover:border-[#1C4D8D] hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-[#1C4D8D]'
          : plain
            ? 'inline-flex min-h-10 max-w-full items-center gap-2.5 rounded-lg text-left text-sm font-medium text-[#1C4D8D] transition-colors hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] hover:[&>span]:ring-4 hover:[&>span]:ring-[#1C4D8D]/10'
            : cn(
                'inline-flex h-10 shrink-0 items-center justify-center gap-2.5 rounded-full border px-3 text-sm font-semibold whitespace-nowrap text-[#1C4D8D] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
                checked
                  ? 'border-[#1C4D8D] bg-[#E7F3FB]'
                  : 'border-[#7290B0] bg-white hover:border-[#1C4D8D]',
              ),
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'relative shrink-0 rounded-full transition-colors',
          formField ? 'h-6 w-11' : 'h-5 w-9',
          checked ? 'bg-[#1C4D8D]' : 'bg-[#64748b]',
        )}
      >
        <span
          className={cn(
            'absolute top-0.5 left-0.5 rounded-full bg-white shadow-sm transition-transform motion-reduce:transition-none',
            formField ? 'size-5' : 'size-4',
            checked && (formField ? 'translate-x-5' : 'translate-x-4'),
          )}
        />
      </span>
      {label}
    </button>
  )
}
