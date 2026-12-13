import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import type { ReactNode } from 'react'
import { SearchField } from '@/components/common/SearchField'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'

type ReviewSearchProps = {
  search: string
  onSearch: (value: string) => void
  placeholder: string
  label: string
}

export function ReviewHeaderSearch({ search, onSearch, placeholder, label }: ReviewSearchProps) {
  return (
    <div className={cn(ds.searchControl, 'relative w-full sm:w-60')}>
      <SearchField aria-label={label} placeholder={placeholder} value={search}
        className="w-full border-[#4988C4] bg-white text-sm font-semibold"
        onChange={(event) => onSearch(event.target.value)} />
    </div>
  )
}

export function ReviewHeaderFilters({ options, course, onCourse, search, onSearch, placeholder, label, children }: ReviewSearchProps & {
  options: { value: string; label: string }[]
  course: string
  onCourse: (value: string) => void
  children: ReactNode
}) {
  return (
    <div className="flex max-w-full flex-wrap items-center gap-2">
      <ReviewHeaderSearch search={search} onSearch={onSearch} placeholder={placeholder} label={label} />
      {options.length > 1 && <FilterDropMenu label="Lọc theo môn học" className={cn(ds.filterCourse, 'w-full min-w-0 sm:w-56')}
        menuMinWidth={ds.filterMenuMinWidth} wrapOptions
        value={course} options={[{ value: 'ALL', label: 'Tất cả môn' }, ...options]} onChange={onCourse} />}
      {children}
    </div>
  )
}
