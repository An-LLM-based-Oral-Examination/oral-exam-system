import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'

describe('FilterDropMenu', () => {
  it('renders [role="option"] buttons with min-h-11 touch target and preserves keyboard navigation', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()

    render(
      <FilterDropMenu
        label="Vai trò"
        value=""
        onChange={onChange}
        options={[
          { value: '', label: 'Tất cả vai trò' },
          { value: 'Student', label: 'Sinh viên' },
          { value: 'Admin', label: 'Quản trị viên' },
        ]}
      />,
    )

    const trigger = screen.getByRole('button', { name: 'Vai trò' })
    await user.click(trigger)

    const listbox = await screen.findByRole('listbox', { name: 'Vai trò' })
    expect(listbox).toBeInTheDocument()

    const options = screen.getAllByRole('option')
    expect(options).toHaveLength(3)
    for (const option of options) {
      expect(option).toHaveClass('min-h-11')
    }

    await user.keyboard('{ArrowDown}')
    expect(options[0]).toHaveFocus()

    await user.keyboard('{ArrowDown}')
    expect(options[1]).toHaveFocus()

    await user.click(options[1])
    expect(onChange).toHaveBeenCalledWith('Student')
    expect(screen.queryByRole('listbox', { name: 'Vai trò' })).not.toBeInTheDocument()
  })

  it('keeps focus-visible ring on closed trigger and active option, and supports triggerShape pill vs rounded default', async () => {
    const user = userEvent.setup()

    const { rerender } = render(
      <FilterDropMenu
        label="Học kỳ"
        value="FA26"
        onChange={vi.fn()}
        options={[
          { value: 'FA26', label: 'Fall 2026' },
          { value: 'SP27', label: 'Spring 2027' },
        ]}
      />,
    )

    const defaultTrigger = screen.getByRole('button', { name: 'Học kỳ' })
    expect(defaultTrigger).toHaveAttribute('aria-expanded', 'false')
    expect(defaultTrigger).toHaveClass('focus-visible:ring-3', 'rounded-xl')
    expect(defaultTrigger).not.toHaveClass('rounded-full')

    await user.click(defaultTrigger)
    const activeOption = await screen.findByRole('option', { name: 'Fall 2026' })
    expect(activeOption).toHaveAttribute('aria-selected', 'true')
    expect(activeOption).toHaveClass('focus-visible:ring-2')

    await user.keyboard('{ArrowDown}')
    expect(activeOption).toHaveFocus()
    expect(activeOption).toHaveClass('focus-visible:ring-2')

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox', { name: 'Học kỳ' })).not.toBeInTheDocument()

    rerender(
      <FilterDropMenu
        label="Học kỳ"
        value="FA26"
        triggerShape="pill"
        onChange={vi.fn()}
        options={[
          { value: 'FA26', label: 'Fall 2026' },
          { value: 'SP27', label: 'Spring 2027' },
        ]}
      />,
    )

    const pillTrigger = screen.getByRole('button', { name: 'Học kỳ' })
    expect(pillTrigger).toHaveClass('rounded-full', 'focus-visible:ring-3')
    expect(pillTrigger).not.toHaveClass('rounded-xl')
  })

  it('keeps an open dialog menu aligned with its trigger while scrolling', async () => {
    const user = userEvent.setup()
    render(
      <div role="dialog" aria-label="Tạo đợt thi">
        <FilterDropMenu
          label="Học kỳ"
          value="FA26"
          options={[{ value: 'FA26', label: 'Fall 2026' }]}
          onChange={vi.fn()}
          matchTriggerWidth
          followTrigger
        />
      </div>,
    )

    const trigger = screen.getByRole('button', { name: 'Học kỳ' })
    let triggerRect = { left: 40, right: 240, top: 80, bottom: 120, width: 200, height: 40 } as DOMRect
    vi.spyOn(trigger, 'getBoundingClientRect').mockImplementation(() => triggerRect)
    await user.click(trigger)

    const menu = screen.getByRole('listbox', { name: 'Học kỳ' })
    expect(screen.getByRole('dialog').contains(menu)).toBe(true)
    expect(menu).toHaveClass('fixed')
    expect(menu).toHaveStyle({ left: '40px', top: '128px', width: '200px' })

    triggerRect = { left: 60, right: 260, top: 180, bottom: 220, width: 200, height: 40 } as DOMRect
    fireEvent.scroll(window)
    expect(menu).toHaveStyle({ left: '60px', top: '228px', width: '200px' })
  })

  it('renders a page filter beside its trigger so normal page scrolling carries them together', async () => {
    const user = userEvent.setup()
    render(
      <FilterDropMenu
        label="Học kỳ"
        value="FA26"
        options={[{ value: 'FA26', label: 'Fall 2026' }]}
        onChange={vi.fn()}
      />,
    )

    const trigger = screen.getByRole('button', { name: 'Học kỳ' })
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      left: 40,
      right: 240,
      top: 80,
      bottom: 120,
      width: 200,
      height: 40,
    } as DOMRect)
    await user.click(trigger)

    const menu = screen.getByRole('listbox', { name: 'Học kỳ' })
    const filter = menu.closest('[data-filter-open="true"]')
    expect(filter?.contains(menu)).toBe(true)
    expect(menu).toHaveClass('absolute', 'top-[calc(100%+8px)]')
    expect(menu).not.toHaveClass('fixed')
    expect(menu).toHaveStyle({ width: '100%', maxHeight: '256px' })
  })

  it('keeps an explicitly requested menu minimum width while anchoring page filters', async () => {
    const user = userEvent.setup()
    render(
      <FilterDropMenu
        label="Môn học"
        value="SE101"
        options={[{ value: 'SE101', label: 'Nhập môn kỹ thuật phần mềm' }]}
        onChange={vi.fn()}
        menuMinWidth={240}
      />,
    )

    const trigger = screen.getByRole('button', { name: 'Môn học' })
    await user.click(trigger)

    const menu = screen.getByRole('listbox', { name: 'Môn học' })
    expect(menu).toHaveClass('absolute')
    expect(menu).toHaveStyle({ width: '100%', minWidth: '240px' })
  })

  it('uses viewport anchoring when a page filter is inside an overflow-clipped section', async () => {
    const user = userEvent.setup()
    render(
      <section className="overflow-clip">
        <FilterDropMenu
          label="Loại câu hỏi"
          value="oral"
          options={[{ value: 'oral', label: 'Vấn đáp chuẩn' }]}
          onChange={vi.fn()}
        />
      </section>,
    )

    const trigger = screen.getByRole('button', { name: 'Loại câu hỏi' })
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      left: 40,
      right: 240,
      top: 80,
      bottom: 120,
      width: 200,
      height: 40,
    } as DOMRect)
    await user.click(trigger)

    const menu = screen.getByRole('listbox', { name: 'Loại câu hỏi' })
    expect(menu.closest('section')).toBeNull()
    expect(menu).toHaveClass('fixed')
    expect(menu).toHaveStyle({ left: '40px', top: '128px', width: '200px' })
  })
})
