import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import {
  createEmptySubItems,
  emptyQuestion,
  questionErrors,
  serializeQuestionItems,
} from '@/lib/examPaperAuthoring'
import { ReadingWordsEditor } from '../ReadingWordsEditor'

afterEach(cleanup)

function WordForm() {
  const [items, setItems] = useState(createEmptySubItems(1))
  return (
    <>
      <ReadingWordsEditor
        items={items}
        min={1}
        max={2}
        disabled={false}
        onChange={setItems}
        errors={{}}
      />
      <output>{JSON.stringify(serializeQuestionItems(items))}</output>
    </>
  )
}

it('keeps separate ordered recording targets, even for repeated words, within the slot limits', () => {
  render(<WordForm />)
  expect(screen.queryByLabelText('Xóa từ 1')).toBeNull()
  fireEvent.change(screen.getByLabelText('Từ 1'), { target: { value: ' team ' } })
  fireEvent.click(screen.getByText('+ Thêm từ'))
  fireEvent.change(screen.getByLabelText('Từ 2'), { target: { value: 'team' } })
  expect(screen.queryByText('+ Thêm từ')).toBeNull()
  expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual([
    expect.objectContaining({ orderIndex: 1, promptText: 'team', expectedAnswer: 'team' }),
    expect.objectContaining({ orderIndex: 2, promptText: 'team', expectedAnswer: 'team' }),
  ])
  fireEvent.click(screen.getByLabelText('Xóa từ 1'))
  expect(screen.queryByLabelText('Từ 2')).toBeNull()
  expect(screen.getByLabelText('Từ 1')).toHaveValue('team')
})

it('only requires single words for vocabulary items and keeps legacy passages valid', () => {
  const question = emptyQuestion()
  const rules = { archetypeCode: 'ORAL_CLOZE_READ_ALOUD' as const, minSubItems: 1, maxSubItems: 2 }
  expect(questionErrors(question, [], null, null, rules).items).toBeTruthy()
  expect(
    questionErrors(question, [], null, null, { ...rules, minSubItems: 0, maxSubItems: 0 }).items,
  ).toBeUndefined()
  question.items = createEmptySubItems(1)
  question.items[0].promptText = 'two words'
  expect(questionErrors(question, [], null, null, rules)['item-0-prompt']).toBeTruthy()
  expect(
    questionErrors(question, [], null, null, { ...rules, archetypeCode: 'STIMULUS_MULTI_ORAL' })[
      'item-0-prompt'
    ],
  ).toBeUndefined()
})
