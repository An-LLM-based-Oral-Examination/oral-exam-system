import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

interface AdminStatCardProps {
  label: string
  value: string | number
  meta?: string
  icon: LucideIcon
  to?: string
  linkLabel?: string
  tone?: 'default' | 'warning' | 'danger' | 'success'
  className?: string
  footerExtra?: ReactNode
}

const TONE_CARD_SURFACE = {
  default: 'border-[#9EB7D2] border-t-[#1C4D8D] bg-white hover:border-[#4988C4]',
  warning: 'border-amber-400 border-t-amber-600 bg-[#fffbeb] hover:border-amber-500',
  danger: 'border-rose-400 border-t-rose-600 bg-rose-50 hover:border-rose-500',
  success: 'border-emerald-400 border-t-emerald-600 bg-emerald-50 hover:border-emerald-500',
} as const

const TONE_VALUE_TEXT = {
  default: 'text-[#0F2854]',
  warning: 'text-amber-900',
  danger: 'text-rose-800',
  success: 'text-emerald-900',
} as const

const TONE_ICON_WRAP = {
  default: 'border-[#1C4D8D] bg-[#1C4D8D] text-white',
  warning: 'border-amber-600 bg-amber-600 text-white',
  danger: 'border-rose-600 bg-rose-600 text-white',
  success: 'border-emerald-700 bg-emerald-700 text-white',
} as const

export function AdminStatCard({
  label,
  value,
  meta,
  icon: Icon,
  to,
  linkLabel,
  tone = 'default',
  className,
  footerExtra,
}: AdminStatCardProps) {
  return (
    <article
      className={cn(
        'flex flex-col justify-between rounded-2xl border border-t-[3px] p-5 shadow-[0_1px_3px_rgba(15,40,84,0.06)] transition-colors duration-150 motion-reduce:transition-none',
        TONE_CARD_SURFACE[tone],
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-[#1E3A5F]">{label}</p>
          <p
            className={cn(
              'mt-2 text-3xl leading-none font-bold tracking-tight tabular-nums',
              TONE_VALUE_TEXT[tone],
            )}
          >
            {value}
          </p>
          {meta ? <p className="mt-2 text-xs font-medium text-[#1E3A5F] tabular-nums">{meta}</p> : null}
        </div>
        <span
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-xl border shadow-xs',
            TONE_ICON_WRAP[tone],
          )}
        >
          <Icon className="size-5" strokeWidth={2} aria-hidden="true" />
        </span>
      </div>

      {(to && linkLabel) || footerExtra ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#CBD8E6] pt-3">
          {footerExtra}
          {to && linkLabel ? (
            <Link
              to={to}
              className="inline-flex min-h-11 items-center gap-1.5 text-[13px] font-semibold text-[#1C4D8D] transition-colors duration-150 hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none sm:min-h-8"
            >
              {linkLabel}
              <ArrowRight className="size-4" strokeWidth={2} aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}
