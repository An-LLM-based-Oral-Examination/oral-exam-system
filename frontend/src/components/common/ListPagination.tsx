import type { ComponentProps } from 'react'
import { CompactPagination } from './CompactPagination'

export function ListPagination({ compact = false, ...props }: ComponentProps<typeof CompactPagination> & { compact?: boolean }) {
  return (
    <div className={compact ? 'bg-white px-4 py-3 sm:px-5' : 'border-t border-[#9EB7D2] bg-white p-5'}>
      <CompactPagination {...props} />
    </div>
  )
}
