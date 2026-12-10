import '@/styles/eoPortal.css'
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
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
        'eo-header-strip group relative isolate flex flex-col gap-3 overflow-hidden rounded-xl border-[1.5px] border-[#5E8EC2] px-4 py-3 text-[#0F2854] shadow-[0_1px_0_rgba(255,255,255,0.85)_inset,0_6px_18px_-10px_rgba(15,40,84,0.2)] sm:px-5 sm:py-3.5 lg:flex-row lg:items-center lg:justify-between',
        className,
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        <span
          data-testid="admin-page-header-icon"
          className="eo-icon-spring mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#1C4D8D] bg-[linear-gradient(135deg,#1C4D8D_0%,#2563EB_100%)] text-white shadow-[0_6px_14px_-4px_rgba(37,99,235,0.45)]"
        >
          <Icon className="size-5" strokeWidth={2} aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-base leading-snug font-bold tracking-[-0.015em] text-[#0F2854] sm:text-lg">
              {title}
            </h1>
            {count != null ? (
              <span className="inline-flex items-center rounded-full border border-[#6DA2DA] bg-[#D4E9FC] px-2.5 py-0.5 text-xs font-semibold text-[#113D75] tabular-nums">
                {typeof count === 'number' ? count.toLocaleString('vi-VN') : count}
              </span>
            ) : null}
          </div>
          {description ? (
            <p className="mt-0.5 max-w-2xl text-xs leading-relaxed text-[#3A5A80] sm:text-[13px]">
              {description}
            </p>
          ) : null}
          {meta ? <div className="mt-2 flex flex-wrap items-center gap-2">{meta}</div> : null}
        </div>
      </div>

      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </header>
  )
}
