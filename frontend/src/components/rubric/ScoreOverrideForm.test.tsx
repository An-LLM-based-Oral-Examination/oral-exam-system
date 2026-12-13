import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ScoreOverrideForm } from './ScoreOverrideForm'

it('edits the weighted score but submits the score out of ten and a required reason', () => {
  const save = vi.fn()
  render(
    <>
      <ScoreOverrideForm dialogFormId="audit-score-adjustment" initialScore={7} maxPoints={4}
        isLocked={false} onSaveOverride={save} />
      <button type="submit" form="audit-score-adjustment">Lưu điểm</button>
    </>,
  )
  const input = screen.getByRole('spinbutton', { name: 'Điểm sau hậu kiểm' })
  expect(input).toHaveValue(2.8)
  expect(input).toHaveAttribute('max', '4')
  fireEvent.change(input, { target: { value: '3.4' } })
  const submit = screen.getByRole('button', { name: 'Lưu điểm' })
  fireEvent.click(submit)
  expect(save).not.toHaveBeenCalled()
  const reason = 'Bổ sung điểm lập luận'
  fireEvent.change(screen.getByRole('textbox'), { target: { value: reason } })
  fireEvent.change(input, { target: { value: '4.1' } })
  fireEvent.click(submit)
  expect(save).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: '3.4' } })
  fireEvent.click(submit)
  expect(save).toHaveBeenCalledWith(8.5, reason)
})

it('keeps the original score when the rounded weighted points are unchanged', () => {
  const save = vi.fn()
  render(
    <ScoreOverrideForm dialogFormId="unchanged" initialScore={8.23} weightedScore={2.47}
      maxPoints={3} isLocked={false} onSaveOverride={save} />,
  )
  const input = screen.getByRole('spinbutton')
  expect(input).toHaveValue(2.47)
  const reason = 'Giữ nguyên điểm đã chấm'
  fireEvent.change(screen.getByRole('textbox'), { target: { value: reason } })
  fireEvent.submit(input.closest('form')!)
  expect(save).toHaveBeenCalledWith(8.23, reason)
})
