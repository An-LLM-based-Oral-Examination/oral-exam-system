import { cn } from '@/lib/utils'
import { useAnimatedNumber } from './eoMotion'

export function AnimatedNumber({
  value,
  formatLocale = false,
}: {
  value: number
  formatLocale?: boolean
}) {
  const animated = useAnimatedNumber(value)
  return <>{formatLocale ? animated.toLocaleString('vi-VN') : animated}</>
}

export function ExamCardsSkeleton({
  count = 4,
  label = 'Đang tải dữ liệu…',
}: {
  count?: number
  label?: string
}) {
  return (
    <div role="status" aria-live="polite" className="grid gap-3.5 md:grid-cols-2">
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }).map((_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="overflow-hidden rounded-xl border-[1.5px] border-[#7EAAD6] bg-white shadow-[0_2px_8px_rgba(15,40,84,0.06)]"
        >
          <div className="space-y-3 px-4 pt-3.5 pb-3">
            <div className="flex items-start gap-3">
              <div className="eo-shimmer size-9 shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex items-center gap-2">
                  <div className="eo-shimmer h-5 w-20 rounded-full" />
                  <div className="eo-shimmer h-4 w-24 rounded-md" />
                </div>
                <div className="eo-shimmer h-5 w-3/4 rounded-lg" />
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <div className="eo-shimmer h-5 w-20 rounded-full" />
              <div className="eo-shimmer h-5 w-28 rounded-full" />
              <div className="eo-shimmer h-5 w-16 rounded-full" />
            </div>
            <div className="eo-shimmer h-2 w-full rounded-full" />
          </div>
          <div className="flex items-center justify-between gap-3 border-t-[1.5px] border-[#8AB4DC] bg-[#ECF4FD] px-4 py-2.5">
            <div className="eo-shimmer h-4 w-36 rounded-md" />
            <div className="eo-shimmer h-8 w-20 rounded-lg" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function UrgentListSkeleton({
  label = 'Đang kiểm tra đầu việc cần xử lý…',
}: {
  label?: string
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="grid gap-3.5 bg-[#DFECF9]/75 p-4 sm:p-5 lg:grid-cols-2"
    >
      <span className="sr-only">{label}</span>
      {[0, 1].map((col) => (
        <div key={col} aria-hidden="true" className="space-y-2.5">
          <div className="eo-shimmer h-4 w-40 rounded-md" />
          {[0, 1].map((row) => (
            <div
              key={row}
              className="flex items-center justify-between gap-3 rounded-xl border-[1.5px] border-[#7EAAD6] bg-white px-3.5 py-3"
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="eo-shimmer h-4 w-2/3 rounded-md" />
                <div className="eo-shimmer h-3.5 w-1/2 rounded-md" />
              </div>
              <div className="eo-shimmer h-8 w-24 shrink-0 rounded-lg" />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

export function TableRowsSkeleton({
  rows = 5,
  label = 'Đang tải danh sách…',
}: {
  rows?: number
  label?: string
}) {
  return (
    <div role="status" aria-live="polite" className="divide-y divide-[#B5D0EA] bg-white">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, index) => (
        <div
          key={index}
          aria-hidden="true"
          className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
        >
          <div className="min-w-0 flex-1 space-y-2">
            <div className="eo-shimmer h-4 w-48 rounded-md" />
            <div className="eo-shimmer h-3.5 w-72 max-w-full rounded-md" />
          </div>
          <div className="flex items-center gap-2">
            <div className="eo-shimmer h-6 w-20 rounded-full" />
            <div className="eo-shimmer h-8 w-24 rounded-lg" />
          </div>
        </div>
      ))}
    </div>
  )
}

interface SessionFiveStepProgressProps {
  hasCandidates: boolean
  hasShifts: boolean
  isPrepHandedOver: boolean
  hasAllocatedTickets: boolean
  isGradesPublished: boolean
}

const FIVE_STEP_LABELS = ['DSSV', 'Ca thi', 'Bộ đề', 'Xếp vé', 'Công bố'] as const

export function SessionFiveStepProgress({
  hasCandidates,
  hasShifts,
  isPrepHandedOver,
  hasAllocatedTickets,
  isGradesPublished,
}: SessionFiveStepProgressProps) {
  const flags = [
    hasCandidates,
    hasShifts,
    isPrepHandedOver,
    hasAllocatedTickets,
    isGradesPublished,
  ]
  const completedCount = flags.filter(Boolean).length
  const nextPendingIndex = flags.findIndex((done) => !done)

  return (
    <div
      className="space-y-1.5 rounded-xl border border-[#C6DCF1] bg-[#F3F8FE] px-3 py-2"
      title={`Tiến độ 5 bước tổ chức thi: ${completedCount}/5 bước hoàn tất`}
    >
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-[#3A5A80]">Tiến độ tổ chức</span>
        <span
          className={cn(
            'font-bold tabular-nums',
            completedCount === 5 ? 'text-[#0A5E44]' : 'text-[#1C4D8D]',
          )}
        >
          {completedCount}/5 bước
        </span>
      </div>
      <div className="grid grid-cols-5 gap-1.5" aria-hidden="true">
        {FIVE_STEP_LABELS.map((stepLabel, idx) => {
          const isDone = flags[idx]
          const isNext = idx === nextPendingIndex
          return (
            <div key={stepLabel} className="min-w-0 space-y-1">
              <div
                className={cn(
                  'h-1.5 rounded-full transition-colors duration-200',
                  isDone
                    ? 'bg-emerald-500'
                    : isNext
                      ? 'bg-[#2463C9]'
                      : 'bg-[#CBDDF0]',
                )}
              />
              <span
                className={cn(
                  'block truncate text-center text-[10px] font-semibold',
                  isDone
                    ? 'text-[#0A5E44]'
                    : isNext
                      ? 'text-[#1C4D8D]'
                      : 'text-[#607D9E]',
                )}
              >
                {stepLabel}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

const ROLE_AVATAR_STYLES: Record<string, string> = {
  admin:
    'bg-[linear-gradient(135deg,#0F2854_0%,#1C4D8D_100%)] text-white shadow-[0_4px_10px_-3px_rgba(15,40,84,0.45)]',
  department_head:
    'bg-[linear-gradient(135deg,#5B21B6_0%,#7C3AED_100%)] text-white shadow-[0_4px_10px_-3px_rgba(109,40,217,0.42)]',
  departmenthead:
    'bg-[linear-gradient(135deg,#5B21B6_0%,#7C3AED_100%)] text-white shadow-[0_4px_10px_-3px_rgba(109,40,217,0.42)]',
  lecturer:
    'bg-[linear-gradient(135deg,#1C4D8D_0%,#2563EB_100%)] text-white shadow-[0_4px_10px_-3px_rgba(37,99,235,0.42)]',
  instructor:
    'bg-[linear-gradient(135deg,#1C4D8D_0%,#2563EB_100%)] text-white shadow-[0_4px_10px_-3px_rgba(37,99,235,0.42)]',
  examination_officer:
    'bg-[linear-gradient(135deg,#0E7490_0%,#06B6D4_100%)] text-white shadow-[0_4px_10px_-3px_rgba(14,116,144,0.42)]',
  examinationofficer:
    'bg-[linear-gradient(135deg,#0E7490_0%,#06B6D4_100%)] text-white shadow-[0_4px_10px_-3px_rgba(14,116,144,0.42)]',
  proctor:
    'bg-[linear-gradient(135deg,#B45309_0%,#F59E0B_100%)] text-white shadow-[0_4px_10px_-3px_rgba(180,83,9,0.4)]',
  student:
    'bg-[linear-gradient(135deg,#047857_0%,#10B981_100%)] text-white shadow-[0_4px_10px_-3px_rgba(4,120,87,0.4)]',
}

function extractInitials(fullName: string): string {
  const words = fullName
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (words.length === 0) return 'HT'
  if (words.length === 1) return words[0].slice(0, 2).toLocaleUpperCase('vi-VN')
  return words
    .slice(-2)
    .map((word) => word.charAt(0).toLocaleUpperCase('vi-VN'))
    .join('')
}

export function RoleAvatar({
  fullName,
  role,
  size = 'md',
}: {
  fullName: string
  role?: string | null
  size?: 'sm' | 'md'
}) {
  const normalizedRole = (role ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  const toneClass =
    ROLE_AVATAR_STYLES[normalizedRole] ??
    'bg-[linear-gradient(135deg,#334E68_0%,#486581_100%)] text-white shadow-[0_4px_10px_-3px_rgba(51,78,104,0.38)]'

  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-xl font-bold tracking-tight select-none',
        size === 'sm' ? 'size-7 text-[11px]' : 'size-9 text-xs',
        toneClass,
      )}
    >
      {extractInitials(fullName)}
    </span>
  )
}
