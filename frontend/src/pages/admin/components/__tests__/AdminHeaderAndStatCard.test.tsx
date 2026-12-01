import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AlertTriangle, LayoutDashboard } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { AdminPageHeader } from '../AdminPageHeader'
import { AdminStatCard } from '../AdminStatCard'

describe('AdminPageHeader & AdminStatCard', () => {
  it('renders AdminPageHeader cleanly without decorative top accent bar and keeps solid navy icon container', () => {
    render(
      <AdminPageHeader
        icon={LayoutDashboard}
        title="Tổng quan quản trị"
        description="Mô tả trang quản trị"
        count={12}
      />,
    )

    expect(screen.queryByTestId('admin-page-header-accent')).not.toBeInTheDocument()

    const iconWrap = screen.getByTestId('admin-page-header-icon')
    expect(iconWrap).toHaveClass('bg-[#1C4D8D]', 'text-white')
    expect(screen.getByRole('heading', { name: 'Tổng quan quản trị' })).toBeInTheDocument()
    expect(screen.getByText('12')).toBeInTheDocument()
  })

  it('switches AdminStatCard surface, border, icon wrap, and value color by tone without top stripe', () => {
    const { rerender } = render(
      <MemoryRouter>
        <AdminStatCard
          label="Bài chấm cần xử lý lại"
          value="0"
          icon={AlertTriangle}
          tone="default"
          to="/admin/dlq"
          linkLabel="Xem bài chấm lỗi"
        />
      </MemoryRouter>,
    )

    const defaultCard = screen.getByText('Bài chấm cần xử lý lại').closest('article')!
    expect(defaultCard).toHaveClass('border-[#9EB7D2]', 'bg-white')
    expect(defaultCard).not.toHaveClass('border-t-[3px]')
    expect(screen.getByText('0')).toHaveClass('text-[#0F2854]')

    rerender(
      <MemoryRouter>
        <AdminStatCard
          label="Bài chấm cần xử lý lại"
          value="3"
          icon={AlertTriangle}
          tone="warning"
          to="/admin/dlq"
          linkLabel="Xem bài chấm lỗi"
        />
      </MemoryRouter>,
    )

    const warningCard = screen.getByText('Bài chấm cần xử lý lại').closest('article')!
    expect(warningCard).toHaveClass('border-amber-400', 'bg-[#fffbeb]')
    expect(screen.getByText('3')).toHaveClass('text-amber-900')

    rerender(
      <MemoryRouter>
        <AdminStatCard
          label="Bài chấm cần xử lý lại"
          value="9"
          icon={AlertTriangle}
          tone="danger"
          to="/admin/dlq"
          linkLabel="Xem bài chấm lỗi"
        />
      </MemoryRouter>,
    )

    const dangerCard = screen.getByText('Bài chấm cần xử lý lại').closest('article')!
    expect(dangerCard).toHaveClass('border-rose-400', 'bg-rose-50')
    expect(screen.getByText('9')).toHaveClass('text-rose-800')
  })
})
