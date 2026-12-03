import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as bodyScrollLockModule from '../bodyScrollLock'
import { ConfirmDialog } from '../ConfirmDialog'
import { BareDialog, FormDialog, SideDrawer } from '../overlays'
import { ds, overlay } from '../system'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { BufferScreen } from '@/components/practice/BufferScreen'
import { ScorecardModal } from '@/components/practice/ScorecardModal'
import type { ScorecardPayload } from '@/types/practice.types'

const sampleScorecard: ScorecardPayload = {
  submissionId: 'sub-1',
  totalScore: 8.5,
  criteriaScores: [
    {
      criterionId: 'crit-1',
      criterionName: 'Độ chính xác kiến thức',
      score: 8.5,
      maxScore: 10,
      comment: 'Trình bày rõ ràng và đúng trọng tâm.',
    },
  ],
  feedback: 'Trình bày rõ ràng và đúng trọng tâm.',
}

describe('OverlayBackdropDismiss', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    bodyScrollLockModule.resetBodyScrollLock()
  })

  afterEach(() => {
    cleanup()
  })

  it('allows dismissing SideDrawer by clicking the scrim on desktop without lg:pointer-events-none', () => {
    const onClose = vi.fn()
    render(
      <SideDrawer open onClose={onClose} title="Chi tiết câu hỏi">
        <p>Nội dung drawer</p>
      </SideDrawer>,
    )

    expect(overlay.scrimDrawer).not.toContain('lg:pointer-events-none')
    const scrim = screen.getByRole('button', { name: 'Đóng bảng chi tiết' })
    const drawer = screen.getByRole('dialog', { name: 'Chi tiết câu hỏi' })
    expect(scrim).not.toHaveClass('lg:pointer-events-none')
    expect(scrim).toHaveClass('z-[55]')
    expect(drawer).toHaveClass('z-[60]')

    fireEvent.click(drawer)
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.click(scrim)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('locks SideDrawer scrim, Escape, and close button while busy=true and unlocks when busy=false', () => {
    const onClose = vi.fn()
    const { rerender } = render(
      <SideDrawer open busy={true} onClose={onClose} title="Đang duyệt bộ đề">
        <p>Nội dung đang gửi</p>
      </SideDrawer>,
    )

    const scrim = screen.getByRole('button', { name: 'Đóng bảng chi tiết' })
    const closeBtn = screen.getByRole('button', { name: 'Đóng' })
    expect(scrim).toBeDisabled()
    expect(closeBtn).toBeDisabled()

    fireEvent.click(scrim)
    fireEvent.click(closeBtn)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()

    rerender(
      <SideDrawer open busy={false} onClose={onClose} title="Đang duyệt bộ đề">
        <p>Đã xử lý xong</p>
      </SideDrawer>,
    )

    expect(scrim).toBeEnabled()
    expect(closeBtn).toBeEnabled()

    fireEvent.click(scrim)
    expect(onClose).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('prevents closing FormDialog, BareDialog, and ConfirmDialog when drag-selecting from inside out to the scrim', () => {
    const onFormClose = vi.fn()
    render(
      <FormDialog open onClose={onFormClose} title="Biểu mẫu thử nghiệm">
        <input aria-label="Ô nhập mẫu" defaultValue="Nội dung chọn" />
      </FormDialog>,
    )
    const formDialog = screen.getByRole('dialog', { name: 'Biểu mẫu thử nghiệm' })
    const formScrim = formDialog.parentElement!
    const formInput = screen.getByLabelText('Ô nhập mẫu')

    fireEvent.mouseDown(formInput)
    fireEvent.click(formScrim)
    expect(onFormClose).not.toHaveBeenCalled()

    fireEvent.mouseDown(formScrim)
    fireEvent.click(formScrim)
    expect(onFormClose).toHaveBeenCalledTimes(1)
    cleanup()

    const onBareClose = vi.fn()
    render(
      <BareDialog open onClose={onBareClose} label="Khung tùy chỉnh">
        <p>Văn bản bên trong BareDialog</p>
      </BareDialog>,
    )
    const bareDialog = screen.getByRole('dialog', { name: 'Khung tùy chỉnh' })
    const bareScrim = bareDialog.parentElement!

    fireEvent.mouseDown(screen.getByText('Văn bản bên trong BareDialog'))
    fireEvent.click(bareScrim)
    expect(onBareClose).not.toHaveBeenCalled()

    fireEvent.click(bareScrim)
    expect(onBareClose).toHaveBeenCalledTimes(1)
    cleanup()

    const onConfirmCancel = vi.fn()
    render(
      <ConfirmDialog
        title="Xác nhận thao tác"
        message="Nội dung cảnh báo"
        confirmLabel="Xác nhận"
        cancelLabel="Hủy"
        onConfirm={vi.fn()}
        onCancel={onConfirmCancel}
      />,
    )
    const alertDialog = screen.getByRole('alertdialog', { name: 'Xác nhận thao tác' })
    const confirmScrim = alertDialog.parentElement!

    fireEvent.mouseDown(screen.getByText('Nội dung cảnh báo'))
    fireEvent.click(confirmScrim)
    expect(onConfirmCancel).not.toHaveBeenCalled()

    fireEvent.click(confirmScrim)
    expect(onConfirmCancel).toHaveBeenCalledTimes(1)
  })

  it('never closes ScorecardModal via backdrop click or Escape to avoid accidental question advance or session exit', () => {
    const onClose = vi.fn()
    render(
      <ScorecardModal scorecard={sampleScorecard} onClose={onClose} isActionPending={false} />,
    )

    const backdrop = screen.getByRole('dialog', { name: 'Bảng điểm đánh giá' })

    fireEvent.click(backdrop)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).not.toHaveBeenCalled()

    const closeButtons = screen.getAllByRole('button', { name: 'Đóng bảng điểm' })
    expect(closeButtons.length).toBeGreaterThanOrEqual(1)
    fireEvent.click(closeButtons[0])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('never cancels BufferScreen via backdrop click so voice transcripts are not lost', () => {
    const onCancel = vi.fn()
    const onConfirmSubmit = vi.fn()
    render(
      <BufferScreen
        initialTranscript="Clean architecture separates domain from infrastructure."
        onConfirmSubmit={onConfirmSubmit}
        onCancel={onCancel}
        isSubmitting={false}
      />,
    )

    const dialog = screen.getByRole('dialog', { name: 'Hiệu đính bản trả lời' })
    const backdrop = dialog.parentElement!

    fireEvent.click(backdrop)
    expect(onCancel).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Quay lại câu hỏi' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('does not trigger row click when clicking a disabled ds.primaryButton or ds.outlineButton inside an interactive row', () => {
    const onRowActivate = vi.fn()
    render(
      <article
        onClick={(event) => {
          if (shouldIgnoreRowClick(event)) return
          onRowActivate()
        }}
      >
        <h3>Phòng Lab 101</h3>
        <div data-row-click-ignore="true">
          <button type="button" disabled className={ds.primaryButton}>
            Đã mở đề
          </button>
          <button type="button" disabled className={ds.outlineButton}>
            Phát bộ đề
          </button>
        </div>
      </article>,
    )

    const primaryBtn = screen.getByRole('button', { name: 'Đã mở đề' })
    const outlineBtn = screen.getByRole('button', { name: 'Phát bộ đề' })

    expect(primaryBtn).not.toHaveClass('disabled:pointer-events-none')
    expect(primaryBtn).toHaveClass('disabled:cursor-not-allowed')
    expect(outlineBtn).not.toHaveClass('disabled:pointer-events-none')
    expect(outlineBtn).toHaveClass('disabled:cursor-not-allowed', 'disabled:opacity-45')

    fireEvent.click(primaryBtn)
    fireEvent.click(outlineBtn)
    fireEvent.click(primaryBtn.parentElement!)
    expect(onRowActivate).not.toHaveBeenCalled()

    fireEvent.click(screen.getByText('Phòng Lab 101'))
    expect(onRowActivate).toHaveBeenCalledTimes(1)
  })
})
