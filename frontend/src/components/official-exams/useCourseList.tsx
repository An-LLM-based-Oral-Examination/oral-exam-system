import { useState } from 'react'
import { SearchField } from '@/components/common/SearchField'
import { FilterSwitch } from '@/components/common/FilterSwitch'
import { ListPagination } from '@/components/common/ListPagination'

const pageSize = 5

export function useCourseList<T>(
  items: readonly T[],
  placeholder: string,
  searchable: (item: T) => string,
  active?: (item: T) => boolean,
  onFilterChange?: () => void,
) {
  const [query, setQuery] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const [page, setPage] = useState(1)
  const keyword = query.trim().toLocaleLowerCase('vi')
  const matches = items.filter((item) => searchable(item).toLocaleLowerCase('vi').includes(keyword))
  const filtered = active && !showInactive ? matches.filter(active) : matches
  const pageCount = Math.ceil(filtered.length / pageSize)
  const current = Math.min(page, Math.max(1, pageCount))

  return {
    filtered,
    hasQuery: Boolean(keyword),
    showInactive,
    goToItem: (index: number) => setPage(Math.floor(index / pageSize) + 1),
    rows: filtered.slice((current - 1) * pageSize, current * pageSize),
    search: (
      <div className="relative w-full sm:w-60">
        <SearchField
          aria-label={placeholder}
          placeholder={placeholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setPage(1)
            onFilterChange?.()
          }}
        />
      </div>
    ),
    visibilitySwitch: active && (
      <FilterSwitch
        checked={showInactive}
        label="Hiện mục đã ngừng"
        title="Hiển thị cả các mục đã ngừng sử dụng"
        onChange={(checked) => {
          setShowInactive(checked)
          setPage(1)
          onFilterChange?.()
        }}
      />
    ),
    pagination: pageCount > 1 && (
      <ListPagination
        compact
        label="Phân trang danh sách"
        page={current}
        pageCount={pageCount}
        onPageChange={setPage}
      />
    ),
  }
}
