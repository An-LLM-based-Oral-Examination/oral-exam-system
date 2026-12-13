import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { ArrowRight, CornerDownLeft, Search, X, type LucideIcon } from 'lucide-react'
import { lockBodyScroll } from '@/design/bodyScrollLock'
import { cn } from '@/lib/utils'
import { stripVietnameseDiacritics } from './eoMotion'

export interface CommandPaletteItem {
  id: string
  label: string
  description: string
  group: string
  to: string
  icon: LucideIcon
  keywords?: readonly string[]
  iconClass?: string
  badgeText?: string
}

interface CommandPaletteTriggerProps {
  onClick: () => void
  label?: string
}

export function CommandPaletteTrigger({
  onClick,
  label = 'Tìm nhanh phân hệ',
}: CommandPaletteTriggerProps) {
  return (
    <>
      <button
        type="button"
        onClick={onClick}
        aria-label={`${label} (Ctrl+K)`}
        title={`${label} (Ctrl+K)`}
        className="hidden h-10 min-w-[208px] shrink-0 items-center justify-between gap-3 rounded-xl border-[1.5px] border-[#6997C6] bg-white px-3 text-xs font-semibold text-[#3A5A80] shadow-[0_1px_2px_rgba(15,40,84,0.05)] transition-[border-color,background-color,color,box-shadow] duration-150 hover:border-[#1C4D8D] hover:bg-[#F3F8FE] hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none lg:inline-flex"
      >
        <span className="inline-flex items-center gap-2">
          <Search className="size-3.5 text-[#1C4D8D]" strokeWidth={2.1} aria-hidden="true" />
          <span>Tìm nhanh…</span>
        </span>
        <kbd className="inline-flex items-center rounded-md border border-[#9ABCE0] bg-[#EDF5FD] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#1C4D8D]">
          Ctrl K
        </kbd>
      </button>
      <button
        type="button"
        onClick={onClick}
        aria-label={`${label} (Ctrl+K)`}
        title={`${label} (Ctrl+K)`}
        className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-[#4988C4] bg-white text-[#1C4D8D] transition-[border-color,background-color,color,transform] duration-150 hover:border-[#1C4D8D] hover:bg-[#EFF6FC] active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none motion-reduce:transition-none lg:hidden"
      >
        <Search className="size-[17px]" strokeWidth={2} aria-hidden="true" />
      </button>
    </>
  )
}

interface PortalCommandPaletteProps {
  open: boolean
  onOpenChange: (nextOpen: boolean) => void
  portalTitle: string
  items: readonly CommandPaletteItem[]
}

export function PortalCommandPalette({
  open,
  onOpenChange,
  portalTitle,
  items,
}: PortalCommandPaletteProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  const handleClose = useCallback(() => {
    setQuery('')
    setActiveIndex(0)
    onOpenChange(false)
  }, [onOpenChange])

  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        if (open) {
          handleClose()
        } else {
          setQuery('')
          setActiveIndex(0)
          onOpenChange(true)
        }
      }
    }
    window.addEventListener('keydown', onGlobalKeyDown)
    return () => window.removeEventListener('keydown', onGlobalKeyDown)
  }, [open, onOpenChange, handleClose])

  useEffect(() => {
    if (!open) return
    const unlock = lockBodyScroll()
    const timer = window.setTimeout(() => {
      inputRef.current?.focus()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      unlock()
    }
  }, [open])

  const filteredItems = useMemo(() => {
    const normalizedQuery = stripVietnameseDiacritics(query)
    if (!normalizedQuery) return items
    const terms = normalizedQuery.split(/\s+/).filter(Boolean)
    return items.filter((item) => {
      const haystack = stripVietnameseDiacritics(
        [item.label, item.description, item.group, ...(item.keywords ?? [])].join(' '),
      )
      return terms.every((term) => haystack.includes(term))
    })
  }, [items, query])

  const groupedItems = useMemo(() => {
    const groups = new Map<string, Array<{ item: CommandPaletteItem; flatIndex: number }>>()
    filteredItems.forEach((item, flatIndex) => {
      const existing = groups.get(item.group)
      if (existing) {
        existing.push({ item, flatIndex })
      } else {
        groups.set(item.group, [{ item, flatIndex }])
      }
    })
    return Array.from(groups.entries())
  }, [filteredItems])

  const safeActiveIndex =
    filteredItems.length === 0 ? -1 : Math.min(activeIndex, filteredItems.length - 1)

  const handleSelectItem = useCallback(
    (item: CommandPaletteItem) => {
      handleClose()
      if (location.pathname !== item.to) {
        navigate(item.to)
      }
    },
    [handleClose, location.pathname, navigate],
  )

  useEffect(() => {
    if (!open) return
    const onDialogKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        handleClose()
        return
      }
      if (filteredItems.length === 0) return
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setActiveIndex((prev) => (prev + 1) % filteredItems.length)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        setActiveIndex((prev) => (prev - 1 + filteredItems.length) % filteredItems.length)
      } else if (event.key === 'Home') {
        event.preventDefault()
        setActiveIndex(0)
      } else if (event.key === 'End') {
        event.preventDefault()
        setActiveIndex(filteredItems.length - 1)
      } else if (event.key === 'Enter' && safeActiveIndex >= 0) {
        event.preventDefault()
        const picked = filteredItems[safeActiveIndex]
        if (picked) handleSelectItem(picked)
      }
    }
    window.addEventListener('keydown', onDialogKeyDown, true)
    return () => window.removeEventListener('keydown', onDialogKeyDown, true)
  }, [open, filteredItems, safeActiveIndex, handleClose, handleSelectItem])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div
      className="fixed inset-0 z-[130] flex items-start justify-center bg-[#0F2854]/45 px-4 pt-[10vh] pb-6 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Điều hướng nhanh ${portalTitle}`}
        className="eo-step-enter flex max-h-[72dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border-[1.5px] border-[#6392C4] bg-white shadow-[0_28px_70px_-14px_rgba(15,40,84,0.36),0_6px_18px_-4px_rgba(28,77,141,0.18)]"
      >
        <div className="flex items-center gap-2.5 border-b-[1.5px] border-[#78A5D4] bg-[#F4F9FD] px-4 py-3">
          <Search className="size-4.5 shrink-0 text-[#1C4D8D]" strokeWidth={2.1} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setActiveIndex(0)
            }}
            placeholder={`Tìm nhanh trong ${portalTitle} (gõ không dấu vẫn khớp)…`}
            aria-label={`Tìm nhanh trong ${portalTitle}`}
            className="h-9 min-w-0 flex-1 bg-transparent text-sm font-medium text-[#0F2854] placeholder:font-normal placeholder:text-[#526D8F] outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                setActiveIndex(0)
                inputRef.current?.focus()
              }}
              aria-label="Xóa từ khóa tìm nhanh"
              className="flex size-7 shrink-0 items-center justify-center rounded-lg text-[#526D8F] transition-colors hover:bg-[#DFEEFC] hover:text-[#0F2854]"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          ) : null}
          <button
            type="button"
            onClick={handleClose}
            aria-label="Đóng bảng lệnh nhanh"
            className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-[#8AB4DC] bg-white text-[#1E3A5F] transition-colors hover:border-[#1C4D8D] hover:bg-[#E4F2FC] hover:text-[#0F2854]"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-2">
          {filteredItems.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <p className="text-sm font-semibold text-[#0F2854]">
                Không tìm thấy mục nào khớp &ldquo;{query.trim()}&rdquo;
              </p>
              <p className="mt-1 text-xs text-[#526D8F]">
                Thử gõ tên phân hệ như tổng quan, người dùng, học kỳ, phúc khảo hoặc đổi mật khẩu.
              </p>
            </div>
          ) : (
            <div role="listbox" aria-label="Danh sách phân hệ" className="space-y-2.5">
              {groupedItems.map(([groupName, groupEntries]) => (
                <div key={groupName}>
                  <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-bold tracking-[0.06em] text-[#416084] uppercase">
                    {groupName}
                  </p>
                  <div className="space-y-1">
                    {groupEntries.map(({ item, flatIndex }) => {
                      const Icon = item.icon
                      const isActive = flatIndex === safeActiveIndex
                      const isCurrentRoute = location.pathname === item.to
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          onMouseEnter={() => setActiveIndex(flatIndex)}
                          onClick={() => handleSelectItem(item)}
                          className={cn(
                            'group flex w-full items-center justify-between gap-3 rounded-xl border-[1.5px] px-3 py-2.5 text-left transition-all duration-150',
                            isActive
                              ? 'border-[#1C4D8D] bg-[#E5F2FD] shadow-[0_3px_10px_-3px_rgba(28,77,141,0.2)]'
                              : 'border-transparent bg-white hover:bg-[#F3F8FE]',
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-3">
                            <span
                              className={cn(
                                'flex size-9 shrink-0 items-center justify-center rounded-xl transition-transform duration-150',
                                isActive
                                  ? item.iconClass ??
                                    'bg-[linear-gradient(135deg,#1C4D8D_0%,#2563EB_100%)] text-white shadow-[0_4px_10px_-2px_rgba(37,99,235,0.42)]'
                                  : 'border border-[#9ABCE0] bg-[#EDF5FD] text-[#1C4D8D]',
                              )}
                            >
                              <Icon className="size-4" strokeWidth={2} aria-hidden="true" />
                            </span>
                            <span className="min-w-0">
                              <span className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold text-[#0F2854]">
                                  {item.label}
                                </span>
                                {isCurrentRoute ? (
                                  <span className="rounded-full border border-[#6DA3DC] bg-[#D8ECFD] px-2 py-0.5 text-[10px] font-semibold text-[#113D75]">
                                    Đang mở
                                  </span>
                                ) : null}
                                {item.badgeText ? (
                                  <span className="rounded-full border border-[#E3A93E] bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 tabular-nums">
                                    {item.badgeText}
                                  </span>
                                ) : null}
                              </span>
                              <span className="mt-0.5 block truncate text-xs text-[#3A5A80]">
                                {item.description}
                              </span>
                            </span>
                          </span>
                          <span className="shrink-0 text-[#1C4D8D]">
                            {isActive ? (
                              <CornerDownLeft className="size-4" aria-hidden="true" />
                            ) : (
                              <ArrowRight className="size-3.5 opacity-45" aria-hidden="true" />
                            )}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t-[1.5px] border-[#8AB4DC] bg-[#EDF5FD] px-4 py-2 text-[11px] font-medium text-[#3A5A80]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-[#8AB4DC] bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0F2854]">
                ↑↓
              </kbd>
              Di chuyển
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-[#8AB4DC] bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0F2854]">
                Enter
              </kbd>
              Mở trang
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="rounded border border-[#8AB4DC] bg-white px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0F2854]">
                Esc
              </kbd>
              Đóng
            </span>
          </div>
          <span className="font-semibold text-[#1C4D8D]">{portalTitle}</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
