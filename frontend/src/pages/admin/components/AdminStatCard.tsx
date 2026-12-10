import '@/styles/eoPortal.css'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, type LucideIcon } from 'lucide-react'
import { eoSpotlightHandlers } from '@/components/examination-officer/eoMotion'
import { cn } from '@/lib/utils'
import { adminUi } from '@/pages/admin/components/adminUi'

interface AdminStatCardProps {
  label: string
  value: ReactNode
  meta?: string
  icon: LucideIcon
  to?: string
  linkLabel?: string
  tone?: 'default' | 'warning' | 'danger' | 'success'
  iconTone?: 'brand' | 'cyan' | 'emerald' | 'amber' | 'rose'
  signal?: 'live' | 'alert'
  className?: string
  footerExtra?: ReactNode
}

const TONE_CARD_SURFACE = {
  default: 'border-[#9EB7D2] bg-white hover:border-[#1C4D8D]',
  warning: 'border-amber-400 bg-[#fffbeb] hover:border-amber-500',
  danger: 'border-rose-400 bg-rose-50 hover:border-rose-500',
  success: 'border-emerald-400 bg-emerald-50 hover:border-emerald-500',
} as const

const TONE_VALUE_TEXT = {
  default: 'text-[#0F2854]',
  warning: 'text-amber-900',
  danger: 'text-rose-800',
  success: 'text-emerald-900',
} as const

const ICON_TONE_CLASSES = {
  brand:
    'bg-[linear-gradient(135deg,#1C4D8D_0%,#2563EB_100%)] text-white shadow-[0_6px_14px_-4px_rgba(37,99,235,0.45)]',
  cyan: 'bg-[linear-gradient(135deg,#0E7490_0%,#06B6D4_100%)] text-white shadow-[0_6px_14px_-4px_rgba(14,116,144,0.42)]',
  emerald:
    'bg-[linear-gradient(135deg,#059669_0%,#10B981_100%)] text-white shadow-[0_6px_14px_-4px_rgba(5,150,105,0.42)]',
  amber:
    'bg-[linear-gradient(135deg,#D97706_0%,#F59E0B_100%)] text-white shadow-[0_6px_14px_-4px_rgba(217,119,6,0.42)]',
  rose: 'bg-[linear-gradient(135deg,#BE123C_0%,#F43F5E_100%)] text-white shadow-[0_6px_14px_-4px_rgba(190,18,60,0.42)]',
} as const

function resolveIconTone(
  tone: NonNullable<AdminStatCardProps['tone']>,
  iconTone?: AdminStatCardProps['iconTone'],
): keyof typeof ICON_TONE_CLASSES {
  if (tone === 'warning') return 'amber'
  if (tone === 'danger') return 'rose'
  if (tone === 'success') return 'emerald'
  return iconTone ?? 'brand'
}

export function AdminStatCard({
  label,
  value,
  meta,
  icon: Icon,
  to,
  linkLabel,
  tone = 'default',
  iconTone,
  signal,
  className,
  footerExtra,
}: AdminStatCardProps) {
  const effectiveIconTone = resolveIconTone(tone, iconTone)

  return (
    <article
      {...eoSpotlightHandlers}
      className={cn(
        'eo-spotlight group flex flex-col justify-between rounded-xl border-[1.5px] p-4 shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_5px_16px_-6px_rgba(15,40,84,0.12)] transition-[border-color,box-shadow,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-1 hover:ring-2 hover:ring-[#1C4D8D]/20 hover:shadow-[0_16px_30px_-10px_rgba(15,40,84,0.22)] motion-reduce:transform-none motion-reduce:transition-none',
        TONE_CARD_SURFACE[tone],
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-xs font-semibold text-[#3A5A80]">{label}</p>
            {signal ? (
              <span
                aria-hidden="true"
                className={cn(
                  'size-2 shrink-0 rounded-full',
                  signal === 'live' && 'eo-live-ring bg-emerald-600 text-emerald-600 ring-3 ring-emerald-500/20',
                  signal === 'alert' && 'bg-[#B8344B] ring-3 ring-rose-500/20',
                )}
              />
            ) : null}
          </div>
          <p
            className={cn(
              'mt-1.5 text-[26px] leading-none font-bold tracking-tight tabular-nums',
              TONE_VALUE_TEXT[tone],
            )}
          >
            {value}
          </p>
          {meta ? (
            <p className="mt-1.5 text-xs font-medium text-[#3A5A80] tabular-nums">{meta}</p>
          ) : null}
        </div>
        <span
          className={cn(
            'eo-icon-spring flex size-10 shrink-0 items-center justify-center rounded-xl',
            ICON_TONE_CLASSES[effectiveIconTone],
          )}
        >
          <Icon className="size-4.5" strokeWidth={2} aria-hidden="true" />
        </span>
      </div>

      {(to && linkLabel) || footerExtra ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#8BB5DC] pt-2.5">
          {footerExtra}
          {to && linkLabel ? (
            <Link
              to={to}
              className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-[#1C4D8D] transition-colors duration-150 hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none sm:min-h-7"
            >
              {linkLabel}
              <ArrowRight
                className={cn('size-3.5', adminUi.arrowGlide)}
                strokeWidth={2}
                aria-hidden="true"
              />
            </Link>
          ) : null}
        </div>
      ) : null}
    </article>
  )
}
