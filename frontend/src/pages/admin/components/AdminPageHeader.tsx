import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'

interface AdminPageHeaderProps {
  icon: LucideIcon
  title: string
  description?: string
  count?: number | string
  meta?: ReactNode
  actions?: ReactNode
  className?: string
}

export function AdminPageHeader({
  icon: Icon,
  title,
  description,
  count,
  meta,
  actions,
  className,
}: AdminPageHeaderProps) {
  return (
    <header
      className={cn(
        ds.banner,
        'flex flex-col gap-3 px-5 py-4 text-white sm:px-6 sm:py-5 lg:flex-row lg:items-center lg:justify-between',
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        <span
          data-testid="admin-page-header-icon"
          className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-[#1C4D8D] text-white shadow-[0_6px_14px_rgba(15,40,84,0.28)]"
        >
          <Icon className="size-5" strokeWidth={2} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg leading-snug font-bold tracking-[-0.02em] text-white sm:text-xl">
              {title}
            </h1>
            {count != null ? (
              <span className="inline-flex items-center rounded-full border border-white/40 bg-white/12 px-2.5 py-0.5 text-xs font-semibold text-white tabular-nums">
                {typeof count === 'number' ? count.toLocaleString('vi-VN') : count}
              </span>
            ) : null}
          </div>
          {description ? (
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#E2F1FA] sm:text-sm">
              {description}
            </p>
          ) : null}
          {meta ? <div className="mt-2 flex flex-wrap items-center gap-2">{meta}</div> : null}
        </div>
      </div>

      {actions ? (
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 lg:justify-end">
          {actions}
        </div>
      ) : null}
    </header>
  )
}
