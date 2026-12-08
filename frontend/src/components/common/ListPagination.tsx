import type { ComponentProps } from 'react'
import { CompactPagination } from './CompactPagination'

export function ListPagination(props: ComponentProps<typeof CompactPagination>) {
  return (
    <div className="border-t border-[#9EB7D2] bg-white p-5">
      <CompactPagination {...props} />
    </div>
  )
}
