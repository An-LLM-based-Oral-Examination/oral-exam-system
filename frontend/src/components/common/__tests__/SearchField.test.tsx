import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SearchField } from '@/components/common/SearchField'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { adminUi } from '@/pages/admin/components/adminUi'

describe('SearchField', () => {
  it('applies default pl-9 and pr-3 when no className is provided', () => {
    render(<SearchField aria-label="Tìm kiếm mặc định" />)

    const input = screen.getByRole('searchbox', { name: 'Tìm kiếm mặc định' })
    expect(input).toHaveClass('pl-9', 'pr-3', 'h-10', 'rounded-full')
  })

  it('keeps pl-9 when adminUi.input (px-3) is passed so the search icon never overlaps text', () => {
    render(<SearchField aria-label="Tìm người dùng" className={adminUi.input} />)

    const input = screen.getByRole('searchbox', { name: 'Tìm người dùng' })
    expect(input).toHaveClass(
      'pl-9',
      'border-[#6997C6]',
      'bg-white',
      'h-10',
      'min-h-10',
      'rounded-xl',
    )
  })

  it('respects explicit pl-10 or pl-8 overrides without appending pl-9', () => {
    const { rerender } = render(
      <SearchField aria-label="Tìm tùy biến" className={cn(adminUi.input, 'pl-10')} />,
    )

    const input = screen.getByRole('searchbox', { name: 'Tìm tùy biến' })
    expect(input).toHaveClass('pl-10')
    expect(input).not.toHaveClass('pl-9')

    rerender(
      <SearchField aria-label="Tìm tùy biến" className={cn(ds.searchControl, 'pr-3 pl-8')} />,
    )
    expect(input).toHaveClass('pl-8', 'pr-3')
    expect(input).not.toHaveClass('pl-9')
  })

  it('preserves explicit pr-10 alongside default pl-9', () => {
    render(<SearchField aria-label="Tìm lớp" className={cn(ds.field, 'pr-10 pl-9')} />)

    const input = screen.getByRole('searchbox', { name: 'Tìm lớp' })
    expect(input).toHaveClass('pr-10', 'pl-9')
  })
})
