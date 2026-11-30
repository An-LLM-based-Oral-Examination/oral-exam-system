import { render, screen } from '@testing-library/react'
import { Info, Save } from 'lucide-react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as bodyScrollLockModule from '../bodyScrollLock'
import { ConfirmDialog } from '../ConfirmDialog'
import { DialogFooter, FormDialog } from '../overlays'
import { ds, palette } from '../system'
import { SectionHeader } from '../ui'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'

describe('DesignContrastAndCalmModal regression checks', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    bodyScrollLockModule.resetBodyScrollLock()
  })

  it('uses #EFF4F9 canvas and high-contrast ink muted token #1E3A5F in design system palette', () => {
    expect(palette.canvas).toBe('#EFF4F9')
    expect(palette.muted).toBe('#1E3A5F')
  })

  it('uses disabled:cursor-not-allowed and enabled:hover on ds buttons without disabled:pointer-events-none', () => {
    for (const token of [ds.primaryButton, ds.outlineButton]) {
      expect(token).not.toContain('disabled:pointer-events-none')
      expect(token).toContain('disabled:cursor-not-allowed')
      expect(token).toContain('disabled:opacity-45')
      expect(token).toContain('enabled:hover:')
    }
  })

  it('renders FormDialog variant="calm" with solid borders, preserved spacing selectors, and 1.9 stroke icons', () => {
    render(
      <FormDialog
        title="Kiểm tra modal calm"
        eyebrow="Ngữ cảnh kiểm thử"
        icon={Info}
        variant="calm"
        onClose={() => {}}
        footer={
          <SubmitDialogFooter
            form="calm-form"
            label="Lưu thay đổi"
            busyLabel="Đang lưu…"
            icon={Save}
            variant="calm"
            onCancel={() => {}}
          />
        }
      >
        <form id="calm-form">
          <input aria-label="Trường nhập" />
        </form>
      </FormDialog>,
    )

    const dialog = screen.getByRole('dialog', { name: 'Kiểm tra modal calm' })
    expect(dialog).toHaveClass('border-[#94A3B8]')
    expect(dialog.querySelector('header')).toHaveClass('p-3.5', 'border-[#CBD8E6]')
    expect(dialog.querySelector('[data-dialog-spacing="default"]')).toHaveClass(
      'p-3.5',
      'dialog-fields',
    )
    expect(screen.getByText('Ngữ cảnh kiểm thử')).toHaveClass('text-[#1E3A5F]')

    expect(dialog.querySelector('header svg')).toHaveAttribute('stroke-width', '1.9')

    const closeButton = screen.getByRole('button', { name: 'Đóng' })
    expect(closeButton).toHaveClass('border-[#7290B0]')
    expect(closeButton.querySelector('svg')).not.toHaveAttribute('stroke-width', '1.5')

    const cancelButton = screen.getByRole('button', { name: 'Hủy' })
    expect(cancelButton).toHaveClass('text-sm', 'font-semibold', 'border-[#7290B0]')

    const submitButton = screen.getByRole('button', { name: 'Lưu thay đổi' })
    expect(submitButton).toHaveClass('text-sm', 'font-semibold')
    expect(submitButton.querySelector('svg')).toHaveAttribute('stroke-width', '1.9')
  })

  it('renders ConfirmDialog variant="calm" with text-sm font-semibold actions and solid borders', () => {
    render(
      <ConfirmDialog
        variant="calm"
        tone="info"
        title="Xác nhận thao tác"
        message="Kiểm tra nút modal calm."
        confirmLabel="Xác nhận"
        cancelLabel="Hủy"
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    )

    const alertDialog = screen.getByRole('alertdialog')
    expect(alertDialog).toHaveClass('border-[#94A3B8]')
    expect(screen.getByRole('button', { name: 'Hủy' })).toHaveClass(
      'text-sm',
      'font-semibold',
      'border-[#7290B0]',
    )
    expect(screen.getByRole('button', { name: 'Xác nhận' })).toHaveClass('text-sm', 'font-semibold')
    expect(screen.getByRole('button', { name: 'Đóng' }).querySelector('svg')).not.toHaveAttribute(
      'stroke-width',
      '1.5',
    )
  })

  it('renders SectionHeader and DialogFooter with solid borders and high-contrast ink hint text', () => {
    const { container } = render(
      <div>
        <SectionHeader icon={Info} title="Tiêu đề phần" hint="Mô tả phụ đạt chuẩn AA" />
        <DialogFooter variant="calm">
          <span>Footer calm</span>
        </DialogFooter>
      </div>,
    )

    expect(screen.getByText('Mô tả phụ đạt chuẩn AA')).toHaveClass('text-[#1E3A5F]')
    expect(container.querySelector('svg')).toHaveAttribute('stroke-width', '1.9')
    expect(screen.getByText('Footer calm').parentElement).toHaveClass('border-[#CBD8E6]', 'bg-white')
  })
})
