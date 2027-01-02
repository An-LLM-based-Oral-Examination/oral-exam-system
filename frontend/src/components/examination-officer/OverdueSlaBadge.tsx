import { AlertTriangle } from 'lucide-react'
import { cn } from '@/lib/utils'
import { eoUi } from './eoUi'

/** Huy hiệu đỏ khi ca thi, đợt thi hoặc đơn phúc khảo chờ xử lý quá 48 giờ (backend tính sẵn). */
export function OverdueSlaBadge({
  isOverdue,
  pendingHours,
  className,
}: {
  isOverdue?: boolean | null
  pendingHours?: number | null
  className?: string
}) {
  if (!isOverdue) return null
  const hours =
    pendingHours != null
      ? pendingHours.toLocaleString('vi-VN', { maximumFractionDigits: 1 })
      : null
  return (
    <span
      className={cn(eoUi.pillDanger, 'inline-flex shrink-0 items-center gap-1 whitespace-nowrap', className)}
      title={hours ? `Đã chờ xử lý ${hours} giờ` : undefined}
    >
      <AlertTriangle className="size-3" aria-hidden="true" />
      Quá hạn xử lý (&gt; 48h)
    </span>
  )
}
