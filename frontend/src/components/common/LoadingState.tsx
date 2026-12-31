import { LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

export function LoadingState({
  label = 'Đang tải dữ liệu…',
  className,
}: {
  label?: string
  className?: string
}) {
  return (
    <div
      role="status"
      className={cn(
        'flex min-h-32 items-center justify-center gap-2 px-4 text-center text-sm text-[#1E3A5F]',
        className,
      )}
    >
      <LoaderCircle
        className="size-5 animate-spin text-[#1C4D8D] motion-reduce:animate-none"
        aria-hidden="true"
      />
      {label}
    </div>
  )
}
