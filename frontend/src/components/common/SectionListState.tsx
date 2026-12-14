import { AlertCircle, LoaderCircle } from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { ds } from '@/design/system'

export function SectionListLoading({ label }: { label: string }) {
  return (
    <div className={ds.listState}>
      <div role="status" className="flex min-h-40 flex-col items-center justify-center gap-3 text-center text-sm text-[#1E3A5F]">
        <LoaderCircle className="size-7 animate-spin text-[#1C4D8D] motion-reduce:animate-none" aria-hidden="true" />
        {label}
      </div>
    </div>
  )
}

export function SectionListError() {
  return (
    <div className={ds.listState}>
      <EmptyState icon={AlertCircle} title="Không tải được dữ liệu" />
    </div>
  )
}
