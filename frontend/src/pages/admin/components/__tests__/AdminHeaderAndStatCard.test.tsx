import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AlertTriangle, LayoutDashboard } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { AdminPageHeader } from '../AdminPageHeader'
import { AdminStatCard } from '../AdminStatCard'

describe('AdminPageHeader & AdminStatCard', () => {
  it('renders AdminPageHeader with top accent bar and solid navy icon container', () => {
    render(
      <AdminPageHeader
        icon={LayoutDashboard}
        title="Tổng quan quản trị"
        description="Mô tả trang quản trị"
        count={12}
      />,
    )

    const accent = screen.getByTestId('admin-page-header-accent')
    expect(accent).toHaveClass('h-1', 'inset-x-0', 'top-0')

    const iconWrap = screen.getByTestId('admin-page-header-icon')
    expect(iconWrap).toHaveClass('bg-[#1C4D8D]', 'text-white')
    expect(screen.getByRole('heading', { name: 'Tổng quan quản trị' })).toBeInTheDocument()
    expect(screen.getByText('12')).toBeInTheDocument()
  })

  it('switches AdminStatCard surface, top border, icon wrap, and value color by tone', () => {
    const { rerender } = render(
      <MemoryRouter>
        <AdminStatCard
          label="DLQ chờ xử lý"
          value="0"
          icon={AlertTriangle}
          tone="default"
          to="/admin/dlq"
          linkLabel="Mở hàng đợi"
        />
      </MemoryRouter>,
    )

    const defaultCard = screen.getByText('DLQ chờ xử lý').closest('article')!
    expect(defaultCard).toHaveClass('border-t-[3px]', 'border-t-[#1C4D8D]', 'bg-white')
    expect(screen.getByText('0')).toHaveClass('text-[#0F2854]')

    rerender(
      <MemoryRouter>
        <AdminStatCard
          label="DLQ chờ xử lý"
          value="3"
          icon={AlertTriangle}
          tone="warning"
          to="/admin/dlq"
          linkLabel="Mở hàng đợi"
        />
      </MemoryRouter>,
    )

    const warningCard = screen.getByText('DLQ chờ xử lý').closest('article')!
    expect(warningCard).toHaveClass('border-amber-400', 'border-t-amber-600', 'bg-[#fffbeb]')
    expect(screen.getByText('3')).toHaveClass('text-amber-900')

    rerender(
      <MemoryRouter>
        <AdminStatCard
          label="DLQ chờ xử lý"
          value="9"
          icon={AlertTriangle}
          tone="danger"
          to="/admin/dlq"
          linkLabel="Mở hàng đợi"
        />
      </MemoryRouter>,
    )

    const dangerCard = screen.getByText('DLQ chờ xử lý').closest('article')!
    expect(dangerCard).toHaveClass('border-rose-400', 'border-t-rose-600', 'bg-rose-50')
    expect(screen.getByText('9')).toHaveClass('text-rose-800')
  })
})
