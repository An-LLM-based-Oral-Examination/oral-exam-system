import { afterEach, describe, expect, it, vi } from 'vitest'
import { handleInteractiveRowKeyDown, shouldIgnoreRowClick } from '../interactiveRow'

describe('interactiveRow helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  it('activates clicks on plain row cells and ignores interactive descendants', () => {
    const row = document.createElement('tr')
    row.innerHTML = `
      <td><span id="plain-text">CLO1</span></td>
      <td><button type="button" id="action-btn"><span id="btn-icon">Xóa</span></button></td>
      <td><a href="/detail" id="detail-link">Chi tiết</a></td>
      <td><input type="checkbox" id="row-check" /></td>
      <td><select id="row-select"><option>A</option></select></td>
      <td><textarea id="row-textarea"></textarea></td>
      <td><label id="row-label"><span id="label-span">Nhãn</span></label></td>
      <td><div role="button" id="role-btn"><span id="role-btn-inner">Custom</span></div></td>
      <td><div role="link" id="role-link">Link</div></td>
      <td><div role="checkbox" id="role-check">Check</div></td>
      <td><div role="switch" id="role-switch"><span id="switch-thumb">On</span></div></td>
      <td><div role="tab" id="role-tab">Tab</div></td>
      <td><div role="menuitem" id="role-menuitem">Menu</div></td>
      <td><div role="option" id="role-option">Opt</div></td>
      <td><div role="combobox" id="role-combobox"><span id="combobox-label">Combo</span></div></td>
      <td><details><summary id="row-summary">Chi tiết</summary></details></td>
      <td><div contenteditable="true" id="row-editable"><span id="editable-inner">Sửa</span></div></td>
      <td><div data-row-click-ignore="true"><button type="button" disabled id="disabled-btn">Khóa</button><span id="ignored-span">Bỏ qua</span></div></td>
    `
    document.body.appendChild(row)

    const plainText = row.querySelector('#plain-text')
    expect(shouldIgnoreRowClick({ target: plainText, currentTarget: row })).toBe(false)

    const ignoredIds = [
      '#action-btn',
      '#btn-icon',
      '#detail-link',
      '#row-check',
      '#row-select',
      '#row-textarea',
      '#row-label',
      '#label-span',
      '#role-btn',
      '#role-btn-inner',
      '#role-link',
      '#role-check',
      '#role-switch',
      '#switch-thumb',
      '#role-tab',
      '#role-menuitem',
      '#role-option',
      '#role-combobox',
      '#combobox-label',
      '#row-summary',
      '#row-editable',
      '#editable-inner',
      '#disabled-btn',
      '#ignored-span',
    ]

    for (const selector of ignoredIds) {
      const target = row.querySelector(selector)
      expect(shouldIgnoreRowClick({ target, currentTarget: row }), selector).toBe(true)
    }
  })

  it('stops traversal before currentTarget even when the row itself has role="button"', () => {
    const row = document.createElement('div')
    row.setAttribute('role', 'button')
    const cell = document.createElement('span')
    cell.textContent = 'Nội dung hàng'
    row.appendChild(cell)
    document.body.appendChild(row)

    expect(shouldIgnoreRowClick({ target: cell, currentTarget: row })).toBe(false)
    expect(shouldIgnoreRowClick({ target: cell.firstChild, currentTarget: row })).toBe(false)
  })

  it('ignores row clicks when the user has a non-empty text selection', () => {
    const row = document.createElement('tr')
    const cell = document.createElement('td')
    cell.textContent = 'PRN231'
    row.appendChild(cell)
    document.body.appendChild(row)

    vi.spyOn(window, 'getSelection').mockReturnValue({
      toString: () => 'PRN231',
    } as Selection)
    expect(shouldIgnoreRowClick({ target: cell, currentTarget: row })).toBe(true)

    vi.spyOn(window, 'getSelection').mockReturnValue({
      toString: () => '   ',
    } as Selection)
    expect(shouldIgnoreRowClick({ target: cell, currentTarget: row })).toBe(false)
  })

  it('handles Enter and Space keydown only when the row itself is the target', () => {
    const row = document.createElement('tr')
    const button = document.createElement('button')
    row.appendChild(button)
    document.body.appendChild(row)

    const onActivate = vi.fn()
    const preventEnter = vi.fn()
    handleInteractiveRowKeyDown(
      { key: 'Enter', target: row, currentTarget: row, preventDefault: preventEnter },
      onActivate,
    )
    expect(preventEnter).toHaveBeenCalledTimes(1)
    expect(onActivate).toHaveBeenCalledTimes(1)

    const preventSpace = vi.fn()
    handleInteractiveRowKeyDown(
      { key: ' ', target: row, currentTarget: row, preventDefault: preventSpace },
      onActivate,
    )
    expect(preventSpace).toHaveBeenCalledTimes(1)
    expect(onActivate).toHaveBeenCalledTimes(2)

    const preventChild = vi.fn()
    handleInteractiveRowKeyDown(
      { key: 'Enter', target: button, currentTarget: row, preventDefault: preventChild },
      onActivate,
    )
    expect(preventChild).not.toHaveBeenCalled()
    expect(onActivate).toHaveBeenCalledTimes(2)

    const preventOther = vi.fn()
    handleInteractiveRowKeyDown(
      { key: 'Escape', target: row, currentTarget: row, preventDefault: preventOther },
      onActivate,
    )
    expect(preventOther).not.toHaveBeenCalled()
    expect(onActivate).toHaveBeenCalledTimes(2)
  })
})
