import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ClozePassage } from './ClozeWord'

it('marks only the current blank and preserves the paragraph', () => {
  const { rerender } = render(<ClozePassage text="A [1:b___] and [2:p___]" current={2} />)
  expect(screen.getByText('(2) p___')).toHaveAttribute('aria-current', 'step')
  rerender(<ClozePassage text="A [1:b___] and [2:p___]" current={1} />)
  expect(screen.getByText('(1) b___')).toHaveAttribute('aria-current', 'step')
  expect(screen.getByText('(2) p___')).not.toHaveAttribute('aria-current')
})
