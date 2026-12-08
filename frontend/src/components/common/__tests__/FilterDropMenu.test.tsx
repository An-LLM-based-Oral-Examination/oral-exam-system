import { render, screen } from '@testing-library/react'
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
})
