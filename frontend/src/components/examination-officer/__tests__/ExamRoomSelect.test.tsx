import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { ExamRoomSelect } from '../ExamRoomSelect'
import { normalizeRoomKey } from '../shiftStaffHelpers'

describe('ExamRoomSelect', () => {
  it('renders grouped standard rooms, merges existing rooms, and emits room selection', () => {
    const onChange = vi.fn()
    render(
      <ExamRoomSelect
        ariaLabel="Phòng thi"
        value="Phòng 101"
        onChange={onChange}
        existingRooms={['AL-R302', 'Phòng 101']}
      />,
    )

    const select = screen.getByRole('button', { name: 'Phòng thi' })
    expect(select).toHaveTextContent('Phòng 101')
    fireEvent.click(select)
    expect(screen.getByRole('option', { name: /AL-R302/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Lab 401/ })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('option', { name: /Phòng 202/ }))
    expect(onChange).toHaveBeenCalledWith('Phòng 202')
  })

  it('shows conflict warnings for same-shift duplicates and busy other shifts', () => {
    const busyKeys = new Set([normalizeRoomKey('Phòng 102')])
    const busyLabels = new Map([[normalizeRoomKey('Phòng 102'), 'SWD392 · Ca 1']])

    const { rerender } = render(
      <ExamRoomSelect
        ariaLabel="Phòng thi"
        value="Phòng 102"
        onChange={vi.fn()}
        busyRoomKeys={busyKeys}
        busyRoomLabels={busyLabels}
      />,
    )

    expect(screen.getByText(/Đang bận cùng khung giờ/i)).toBeInTheDocument()
    expect(screen.getByText(/SWD392 · Ca 1/i)).toBeInTheDocument()

    rerender(
      <ExamRoomSelect
        ariaLabel="Phòng thi"
        value="Phòng 101"
        onChange={vi.fn()}
        sameShiftRooms={['Phòng 101']}
      />,
    )

    expect(screen.getByText(/Trùng phòng trong cùng ca thi/i)).toBeInTheDocument()
  })

  it('switches to custom text input mode when selecting "+ Nhập tên phòng khác…"', () => {
    const onChange = vi.fn()
    render(<ExamRoomSelect ariaLabel="Phòng thi" value="" onChange={onChange} />)

    const select = screen.getByRole('button', { name: 'Phòng thi' })
    fireEvent.click(select)
    fireEvent.click(screen.getByRole('option', { name: /Nhập tên phòng khác/ }))

    const input = screen.getByLabelText('Phòng thi')
    expect(input.tagName).toBe('INPUT')
    fireEvent.change(input, { target: { value: 'Hội trường B' } })
    expect(onChange).toHaveBeenCalledWith('Hội trường B')

    fireEvent.click(screen.getByRole('button', { name: /Danh sách/i }))
    expect(screen.getByLabelText('Phòng thi').tagName).toBe('BUTTON')
  })
})
