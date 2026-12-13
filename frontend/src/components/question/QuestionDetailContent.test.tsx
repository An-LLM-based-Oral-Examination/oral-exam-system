import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { QuestionDetailContent } from './QuestionDetailContent'

const question = {
  content: 'Đọc sơ đồ',
  imageUrl: 'https://example.org/question.png',
  imageDescription: 'Sơ đồ minh họa',
  rubric: { totalMaxScore: 10, criteria: [] },
}

it('opens the image on demand and keeps the question visible after dismissing the popup', () => {
  render(<QuestionDetailContent question={question} imageInPopup />)
  expect(screen.queryByRole('img')).toBeNull()
  const trigger = screen.getByRole('button', { name: 'Xem ảnh' })
  trigger.focus()
  fireEvent.click(trigger)
  expect(screen.getByRole('img')).toHaveAttribute('src', question.imageUrl)
  expect(screen.getByText(question.imageDescription)).toBeInTheDocument()
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(trigger).toHaveFocus()
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole('button', { name: 'Đóng hình phóng to' }))
  expect(screen.queryByRole('img')).toBeNull()
  expect(screen.getByText(question.content)).toBeInTheDocument()
})

it('omits the trigger when the question has no image', () => {
  render(<QuestionDetailContent question={{ ...question, imageUrl: null }} imageInPopup />)
  expect(screen.queryByRole('button', { name: 'Xem ảnh' })).toBeNull()
})
