import { RefreshCw } from 'lucide-react'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'

export function RefreshButton({
  onClick,
  label = 'Làm mới',
  busy = false,
  disabled = false,
  className,
}: {
  onClick: () => void
  label?: string
  busy?: boolean
  disabled?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-busy={busy}
      disabled={busy || disabled}
      onClick={onClick}
      className={cn(ds.outlineButton, 'size-10 min-h-0 shrink-0 rounded-full p-0', className)}
    >
      <RefreshCw className={cn('size-4', busy && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
    </button>
  )
}
