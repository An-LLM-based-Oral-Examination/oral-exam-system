import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { useGlidingPill } from '@/components/examination-officer/useGlidingPill'

interface StatusOption<T extends string> {
  value: T
  label: ReactNode
  count?: number
  dotClass?: string
  countIdleClass?: string
}

function PillStatusTabs<T extends string>({
  label,
  value,
  options,
  onChange,
  onMove,
  className,
}: {
  label: string
  value: T
  options: readonly StatusOption<T>[]
  onChange: (value: T) => void
  onMove: (event: KeyboardEvent<HTMLButtonElement>, index: number) => void
  className?: string
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const activeKey = `${value}|${options.map((o) => `${o.value}:${o.count ?? ''}`).join(',')}`
  const {
    activePillRef,
    hoverPillRef,
    handleItemPointerEnter,
    handleContainerPointerLeave,
  } = useGlidingPill({
    containerRef,
    activeKey,
    activeSelector: 'button[role="tab"][aria-selected="true"]',
    activeDurationMs: 260,
    hoverDurationMs: 180,
  })

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={label}
      onPointerLeave={handleContainerPointerLeave}
      className={cn(
        'group/glide relative inline-flex min-w-0 flex-wrap items-center gap-1 rounded-xl border-[1.5px] border-[#6D9CC9] bg-[#DFEEFC] p-1',
        className,
      )}
    >
      <span
        ref={hoverPillRef}
        aria-hidden="true"
        style={{ opacity: 0, transformOrigin: '0 0' }}
        className="pointer-events-none absolute top-0 left-0 z-0 rounded-lg bg-white/95 shadow-[0_2px_6px_rgba(15,40,84,0.09)] transition-opacity duration-150 ease-out will-change-transform motion-reduce:transition-none"
      />
      <span
        ref={activePillRef}
        aria-hidden="true"
        style={{ opacity: 0, transformOrigin: '0 0' }}
        className="pointer-events-none absolute top-0 left-0 z-[1] rounded-lg bg-[linear-gradient(180deg,#235BA3_0%,#1C4D8D_100%)] shadow-[0_3px_10px_-2px_rgba(28,77,141,0.42)] transition-opacity duration-150 ease-out will-change-transform motion-reduce:transition-none"
      />
      {options.map((option, index) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={
              active || (index === 0 && !options.some((item) => item.value === value)) ? 0 : -1
            }
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onMove(event, index)}
            onPointerEnter={handleItemPointerEnter}
            className={cn(
              'relative z-10 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium whitespace-nowrap transition-[color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none motion-reduce:transition-none',
              active
                ? 'eo-nav-pill-active bg-[linear-gradient(180deg,#235BA3_0%,#1C4D8D_100%)] font-semibold text-white shadow-[0_2px_8px_-2px_rgba(28,77,141,0.34)] group-data-[gliding-ready=true]/glide:bg-transparent group-data-[gliding-ready=true]/glide:bg-none group-data-[gliding-ready=true]/glide:shadow-none'
                : 'text-[#28476E] hover:bg-white/90 hover:text-[#0F2854] group-data-[gliding-ready=true]/glide:hover:bg-transparent',
            )}
          >
            {option.dotClass && (
              <span
                className={cn(
                  'size-1.5 rounded-full transition-colors duration-200',
                  active ? 'bg-white/90' : option.dotClass,
                )}
                aria-hidden="true"
              />
            )}
            {option.label}
            {option.count !== undefined && (
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums transition-colors duration-200',
                  active
                    ? 'bg-white/20 text-white'
                    : (option.countIdleClass ?? 'border border-[#A5C6E4] bg-white text-[#154580]'),
                )}
              >
                {option.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function StatusTabs<T extends string>({
  label,
  value,
  options,
  onChange,
  variant = 'tabs',
  className,
}: {
  label: string
  value: T
  options: readonly StatusOption<T>[]
  onChange: (value: T) => void
  variant?: 'tabs' | 'pills'
  className?: string
}) {
  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const length = options.length
    if (length === 0) return
    let next: number
    switch (event.key) {
      case 'ArrowRight':
        next = (index + 1) % length
        break
      case 'ArrowLeft':
        next = (index - 1 + length) % length
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = length - 1
        break
      default:
        return
    }
    event.preventDefault()
    const buttons = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('button')
    buttons?.[next]?.focus()
    onChange(options[next].value)
  }

  if (variant === 'pills') {
    return (
      <PillStatusTabs
        label={label}
        value={value}
        options={options}
        onChange={onChange}
        onMove={move}
        className={className}
      />
    )
  }

  return (
    <div
      role="tablist"
      aria-label={label}
      className={cn('flex min-w-0 flex-wrap items-end border-b-2 border-[#1C4D8D]', className)}
    >
      {options.map((option, index) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={
              active || (index === 0 && !options.some((item) => item.value === value)) ? 0 : -1
            }
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => move(event, index)}
            className={cn(
              'relative inline-flex items-center gap-1.5 border px-3.5 py-2.5 text-sm font-bold whitespace-nowrap transition sm:px-4',
              active
                ? '-mb-0.5 rounded-t-xl border-[#1C4D8D] border-b-white bg-[linear-gradient(165deg,#BDE8F5_0%,#EAF6FB_42%,#ffffff_100%)] text-[#1C4D8D]'
                : 'border-transparent text-[#1E3A5F] hover:bg-[#F4FBFD] hover:text-[#1C4D8D]',
            )}
          >
            {option.dotClass && (
              <span
                className={cn('size-1.5 rounded-full', active ? 'bg-[#1C4D8D]' : option.dotClass)}
                aria-hidden="true"
              />
            )}
            {option.label}
            {option.count !== undefined && (
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-xs font-bold tabular-nums',
                  active
                    ? 'bg-[#1C4D8D]/12 text-[#1C4D8D]'
                    : (option.countIdleClass ?? 'bg-[#E7F3FB] text-[#1C4D8D]'),
                )}
              >
                {option.count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
