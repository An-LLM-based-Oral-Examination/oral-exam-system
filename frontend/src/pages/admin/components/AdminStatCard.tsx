import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, type LucideIcon } from 'lucide-react'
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
  default: 'border-[#9EB7D2] bg-white hover:border-[#4988C4]',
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
  brand: 'bg-[#E7F3FB] text-[#1C4D8D]',
  cyan: 'bg-[#E7F3FB] text-[#1C4D8D]',
  emerald: 'bg-[#e8f8f1] text-[#14765e]',
  amber: 'bg-[#FFF5DE] text-[#885008]',
  rose: 'bg-[#fdecec] text-[#b8344b]',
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
      className={cn(
        'group flex flex-col justify-between rounded-2xl border p-4 shadow-[0_1px_0_#fff_inset,0_4px_12px_rgba(15,40,84,0.08)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_24px_rgba(15,40,84,0.14)] motion-reduce:transform-none motion-reduce:transition-none',
        TONE_CARD_SURFACE[tone],
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <p className="text-xs leading-snug font-semibold text-[#1E3A5F]">{label}</p>
            {signal ? (
              <span
                aria-hidden="true"
                className={cn(
                  'size-2 shrink-0 rounded-full',
                  signal === 'live' && 'bg-[#14765e] ring-2 ring-[#b7e4cf]',
                  signal === 'alert' && 'bg-[#b8344b] ring-2 ring-[#f3c2c8]',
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
            <p className="mt-1.5 text-xs font-medium text-[#1E3A5F] tabular-nums">{meta}</p>
          ) : null}
        </div>
        <span
          className={cn(
            'flex size-10 shrink-0 items-center justify-center rounded-xl',
            ICON_TONE_CLASSES[effectiveIconTone],
          )}
        >
          <Icon className="size-4.5" strokeWidth={2} aria-hidden="true" />
        </span>
      </div>

      {(to && linkLabel) || footerExtra ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#9BBBE0] pt-2.5">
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
