import { AlertCircle, RefreshCw } from 'lucide-react'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'

interface ErrorStateProps {
  title?: string
  description?: string
  onRetry: () => void
  compact?: boolean
  className?: string
}

export function ErrorState({
  title = 'Không tải được dữ liệu',
  description,
  onRetry,
  compact,
  className,
}: ErrorStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center rounded-2xl border border-[#F3C2C8] bg-[#FFF7F8] px-5 text-center',
        compact ? 'py-4' : 'py-6',
        className,
      )}
    >
      <AlertCircle className="size-7 text-[#C2415B]" aria-hidden="true" />
      <div role="alert" className="mt-2 max-w-md wrap-anywhere">
        <h3 className="text-base font-bold text-[#0F2854]">{title}</h3>
        {description && description !== title && (
          <p className="mt-1 text-sm text-[#49698C]">{description}</p>
        )}
      </div>
      <button type="button" className={cn(ds.outlineButton, ds.listRowAction, 'mt-3')} onClick={onRetry}>
        <RefreshCw className="size-3.5" aria-hidden="true" />
        Thử lại
      </button>
    </div>
  )
}
