import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CompactPagination } from '../CompactPagination'
import { ListPagination, RowListPagination } from '../ListPagination'

for (const Pagination of [CompactPagination, ListPagination]) {
  describe(Pagination.name, () => {
    it('lets dashboard cards display a single page', () => {
      const props = { label: 'Phân trang', page: 1, onPageChange: vi.fn() }
      const { container, rerender } = render(<Pagination {...props} pageCount={2} />)
      fireEvent.click(screen.getByRole('button', { name: 'Trang 2' }))
      expect(props.onPageChange).toHaveBeenCalledWith(2)
      rerender(<Pagination {...props} pageCount={1} />)
      expect(container.querySelector('nav')).toBeVisible()
    })
  })
}

it('hides row list pagination when there is only one page', () => {
  const { container } = render(
    <RowListPagination label="Phân trang" page={1} pageCount={1} onPageChange={vi.fn()} />,
  )
  expect(container).toBeEmptyDOMElement()
})
