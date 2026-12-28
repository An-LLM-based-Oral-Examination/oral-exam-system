import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { RoleplayPrompt } from '@/components/question/RoleplayPrompt'

it('separates the scenario, roles and tasks without repeating the original cues', () => {
  const config = JSON.stringify({
    presentation: {
      studentRole: 'Guest',
      examinerRole: 'Receptionist',
      cues: ['Confirm your booking', 'Ask about breakfast'],
    },
  })
  render(
    <RoleplayPrompt
      studentView
      config={config}
      text={'Situation: Hotel\nYour role: Guest\n- Confirm your booking'}
    />,
  )
  expect(screen.getByText('Hotel')).toBeVisible()
  expect(screen.getByText('Guest')).toBeVisible()
  expect(screen.getByText('Receptionist')).toBeVisible()
  expect(screen.getAllByText(/Confirm your booking/)).toHaveLength(1)
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
})

it('preserves plain instructions without inventing roles', () => {
  render(<RoleplayPrompt studentView text="Ask for help." config="invalid" />)
  expect(screen.getByText('Ask for help.')).toBeVisible()
  expect(screen.queryByText('Vai của AI')).toBeNull()
})
