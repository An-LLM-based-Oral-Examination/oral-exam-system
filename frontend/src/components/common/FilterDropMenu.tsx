import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'
import { scheduleUi } from '@/lib/scheduleUi'
import { cn } from '@/lib/utils'

export interface FilterDropMenuOption {
  value: string
  label: string
  disabled?: boolean
  description?: string
}

interface FilterDropMenuProps {
  id?: string
  label: string
  value: string | readonly string[]
  options: FilterDropMenuOption[]
  onChange: (value: string) => void
  className?: string
  descriptionClassName?: string
  buttonClassName?: string
  menuMinWidth?: number
  compact?: boolean
  wrapOptions?: boolean
  /** Kiểu bo góc nút mở: 'rounded' (12px mềm hiện đại) hoặc 'pill' (bo tròn đầy). */
  triggerShape?: 'rounded' | 'pill'
  /** Thông báo khi danh sách trống. */
  emptyText?: string
  /** Viền đỏ khi trường không hợp lệ. */
  invalid?: boolean
  disabled?: boolean
}

interface MenuBox {
  left: number
  width: number
  maxHeight: number
  /** Neo mép trên (mở xuống) hoặc mép dưới (mở lên) — tránh lệch khi nội dung ngắn hơn maxHeight. */
  top?: number
  bottom?: number
}

/**
 * Dropdown bộ lọc dùng chung: menu portal cố định theo nút mở,
 * không bị lệch/cắt bởi overflow của section.
 */
export function FilterDropMenu({
  id,
  label,
  value,
  options,
  onChange,
  className,
  descriptionClassName,
  buttonClassName,
  menuMinWidth = 176,
  compact = false,
  wrapOptions = false,
  triggerShape = 'rounded',
  emptyText = 'Không có dữ liệu',
  invalid = false,
  disabled = false,
}: FilterDropMenuProps) {
  const [open, setOpen] = useState(false)
  const [box, setBox] = useState<MenuBox | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLUListElement>(null)
  const valueId = useId()
  const isEmpty = options.length === 0
  const unavailable = disabled || isEmpty
  const multiple = typeof value !== 'string'
  const selectedValues = typeof value === 'string' ? [value] : value
  const selected = options.filter((option) => selectedValues.includes(option.value)).map((option) => option.label).join(', ') || undefined
  const triggerLabel = selected ?? (isEmpty ? emptyText : label)

  useLayoutEffect(() => {
    if (!open) {
      return scheduleUi(() => setBox(null))
    }

    const place = () => {
      const rect = buttonRef.current?.getBoundingClientRect()
      if (!rect) return

      const gap = 8
      const viewportPad = 8
      const preferredHeight = 256
      const spaceBelow = window.innerHeight - rect.bottom - gap - viewportPad
      const spaceAbove = rect.top - gap - viewportPad
      const openUp = spaceBelow < 160 && spaceAbove > spaceBelow
      const maxHeight = Math.max(120, Math.min(preferredHeight, openUp ? spaceAbove : spaceBelow))
      const width = Math.min(Math.max(rect.width, menuMinWidth), window.innerWidth - 2 * viewportPad)
      const left = Math.min(Math.max(viewportPad, rect.left), window.innerWidth - width - viewportPad)

      if (openUp) {
        setBox({
          bottom: window.innerHeight - rect.top + gap,
          left,
          width,
          maxHeight,
        })
      } else {
        setBox({
          top: rect.bottom + gap,
          left,
          width,
          maxHeight,
        })
      }
    }

    const cancelPlace = scheduleUi(place)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      cancelPlace()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open, options.length, menuMinWidth])

  useEffect(() => {
    if (!unavailable || !open) return
    return scheduleUi(() => setOpen(false))
  }, [unavailable, open])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (rootRef.current?.contains(target) || panelRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab') {
        if (panelRef.current?.contains(document.activeElement)) buttonRef.current?.focus()
        setOpen(false)
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        setOpen(false)
        buttonRef.current?.focus()
        return
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
      const optionButtons = Array.from(
        panelRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [],
      )
      if (optionButtons.length === 0) return
      event.preventDefault()
      const currentIndex = optionButtons.findIndex((el) => el === document.activeElement)
      let nextIndex = 0
      if (event.key === 'ArrowDown') {
        nextIndex = currentIndex >= 0 ? (currentIndex + 1) % optionButtons.length : 0
      } else if (event.key === 'ArrowUp') {
        nextIndex =
          currentIndex >= 0
            ? (currentIndex - 1 + optionButtons.length) % optionButtons.length
            : optionButtons.length - 1
      } else if (event.key === 'End') {
        nextIndex = optionButtons.length - 1
      }
      optionButtons[nextIndex]?.focus()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  return (
    <div
      ref={rootRef}
      data-filter-open={open ? 'true' : undefined}
      className={cn('relative min-w-0 max-w-full', className)}
    >
      <button
        ref={buttonRef}
        id={id}
        type="button"
        aria-label={label}
        aria-describedby={selected ? valueId : undefined}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-disabled={unavailable || undefined}
        disabled={unavailable}
        onClick={() => {
          if (unavailable) return
          setOpen((current) => !current)
        }}
        onKeyDown={(event) => {
          if (unavailable) return
          if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !open) {
            event.preventDefault()
            setOpen(true)
          }
        }}
        aria-invalid={invalid || undefined}
        className={cn(
          'relative inline-flex h-10 w-full items-center border bg-white py-0 pr-10 pl-3.5 text-left text-sm font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.92),0_1px_3px_rgba(15,40,84,0.05)] transition duration-200 ease-out focus-visible:outline-none motion-reduce:transition-none',
          triggerShape === 'pill' ? 'rounded-full pl-4 pr-11' : 'rounded-xl',
          invalid
            ? 'border-[#c2415b] bg-[#fff7f8] focus-visible:border-[#c2415b] focus-visible:ring-3 focus-visible:ring-[#c2415b]/20'
            : 'border-[#4988C4]/45 enabled:hover:border-[#1C4D8D]/70 enabled:hover:bg-[#F8FBFF] focus-visible:border-[#1C4D8D] focus-visible:ring-3 focus-visible:ring-[#1C4D8D]/12',
          unavailable ? 'cursor-default opacity-65 text-[#1E3A5F]' : 'cursor-pointer text-[#0F2854]',
          open && !invalid && 'border-[#1C4D8D] bg-white ring-3 ring-[#1C4D8D]/12',
          open && invalid && 'ring-3 ring-[#c2415b]/20',
          buttonClassName,
        )}
      >
        <span id={valueId} className="min-w-0 flex-1 truncate">{triggerLabel}</span>
        <ChevronDown
          className={cn(
            'pointer-events-none absolute size-4 text-[#1C4D8D] transition-transform duration-200 ease-out motion-reduce:transition-none',
            triggerShape === 'pill' ? 'right-4' : 'right-3.5',
            open && 'rotate-180',
            unavailable && 'opacity-50',
          )}
        />
      </button>
      {open &&
        !unavailable &&
        box &&
        createPortal(
          <ul
            ref={panelRef}
            role="listbox"
            aria-label={label}
            aria-multiselectable={multiple || undefined}
            style={{
              top: box.top,
              bottom: box.bottom,
              left: box.left,
              width: box.width,
              maxHeight: box.maxHeight,
            }}
            className={cn(
              'fixed z-[120] overflow-y-auto border border-[#4988C4]/35 bg-white/98 backdrop-blur-md shadow-[0_18px_40px_-12px_rgba(15,40,84,0.18),0_4px_12px_-4px_rgba(28,77,141,0.10)] animate-in fade-in-0 zoom-in-95 duration-150 motion-reduce:animate-none',
              compact ? 'rounded-xl p-1' : 'rounded-2xl p-1.5',
            )}
          >
            {options.map((option) => {
              const isSelected = selectedValues.includes(option.value)
              const isOptionDisabled = Boolean(option.disabled)
              return (
                <li key={`${option.value}::${option.label}`}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={isOptionDisabled}
                    onClick={() => {
                      if (isOptionDisabled) return
                      onChange(option.value)
                      if (!multiple) {
                        setOpen(false)
                        buttonRef.current?.focus()
                      }
                    }}
                    className={cn(
                      'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm transition-colors duration-150 focus-visible:bg-[#EDF6FE] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1C4D8D]/45 motion-reduce:transition-none',
                      compact && 'min-h-8 gap-0.5 rounded-lg px-1 py-1 text-xs tabular-nums',
                      isOptionDisabled
                        ? 'cursor-not-allowed text-[#526D8F] opacity-50'
                        : isSelected
                          ? 'bg-[#EDF6FE] font-semibold text-[#1C4D8D]'
                          : 'font-medium text-[#0F2854] enabled:hover:bg-[#F3F8FE] enabled:hover:text-[#1C4D8D]',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span
                        className={cn(
                          'block',
                          wrapOptions ? 'whitespace-normal [overflow-wrap:anywhere]' : 'truncate',
                        )}
                      >
                        {option.label}
                      </span>
                      {option.description ? (
                        <span className={cn('mt-0.5 block truncate text-xs font-normal text-[#526D8F]', descriptionClassName)}>
                          {option.description}
                        </span>
                      ) : null}
                    </span>
                    {isSelected && <Check className={cn('shrink-0 text-[#1C4D8D]', compact ? 'size-3' : 'size-4')} />}
                  </button>
                </li>
              )
            })}
          </ul>,
          document.body,
        )}
    </div>
  )
}
