import { EmptyState } from './EmptyState'
import { useSectionRetry } from './usePageRefresh'
import { CircleAlert, RefreshCw } from 'lucide-react'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'

interface ErrorStateProps {
  title?: string
  disabled?: boolean
  onRetry: () => void
  hasRefresh?: boolean
  compact?: boolean
  className?: string
}

export function ErrorState({
  title = 'Không tải được dữ liệu',
  disabled,
  onRetry,
  hasRefresh,
  compact,
  className,
}: ErrorStateProps) {
  const { element, local } = useSectionRetry(onRetry, disabled, hasRefresh)
  return (
    <div ref={element} className={className} role={local ? 'alert' : undefined}>
      <EmptyState
        compact={compact}
        icon={CircleAlert}
        className="border-solid border-[#FFB8C1] bg-[#FFF7F8] [&>svg]:size-8 [&>svg]:text-[#D43855]"
        title={local ? title : 'Chưa thể hiển thị dữ liệu'}
        action={local && (
          <button type="button" className={cn(ds.outlineButton, ds.listRowAction)} disabled={disabled} onClick={onRetry}>
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Thử lại
          </button>
        )}
      />
    </div>
  )
}

export function SectionLoadError({ heading, ...props }: ErrorStateProps & { heading: string }) {
  return (
    <section aria-label={heading} className={ds.section}>
      <h2 className={cn(ds.sectionTitle, 'px-5 pt-4')}>{heading}</h2>
      <ErrorState {...props} compact className="m-4" />
    </section>
  )
}
