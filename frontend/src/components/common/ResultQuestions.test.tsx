import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { ResultQuestion, ResultQuestions } from './ResultQuestions'
import { readResultSection } from '@/lib/resultSection'

afterEach(cleanup)

it('hides duplicate section numbers and retains descriptive titles', () => {
  render(
    <ResultQuestions
      items={['Phần 1', 'Part 2', 'Phần 3 – Vận dụng'].map((sectionTitle, i) => ({
        sectionTitle, sectionOrderIndex: i + 1,
      }))}
      getKey={item => item.sectionTitle}
      getSection={item => item}
    >
      {() => 'Câu hỏi'}
    </ResultQuestions>,
  )
  expect(screen.queryByRole('heading')).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: 'Phần 2' }))
  expect(screen.queryByRole('heading')).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: 'Phần 3' }))
  expect(screen.getByRole('heading')).toHaveTextContent(/^Vận dụng$/)
})

function Questions({ orders }: { orders: (number | null)[] }) {
  return (
    <ResultQuestions
      items={orders.map((sectionOrderIndex, id) => ({ sectionOrderIndex, id }))}
      getKey={(item) => String(item.id)}
      getSection={(item) => item}
    >
      {(_, index, first) => (
        <ResultQuestion first={first} summary={'Câu ' + (index + 1)}>
          {'Answer ' + (index + 1)}
        </ResultQuestion>
      )}
    </ResultQuestions>
  )
}

it('hides tabs for missing or single sections, allowing independent expansion', () => {
  const { rerender } = render(<Questions orders={[null, null]} />)
  expect(screen.queryByRole('tablist')).toBeNull()
  expect(screen.getByText('Câu 1').closest('details')).toHaveAttribute('open')
  expect(screen.getByText('Câu 2').closest('details')).not.toHaveAttribute('open')
  fireEvent.click(screen.getByText('Câu 2'))
  expect(screen.getByText('Câu 2').closest('details')).toHaveAttribute('open')
  expect(screen.getByText('Câu 1').closest('details')).toHaveAttribute('open')
  rerender(<Questions orders={[1, 1]} />)
  expect(screen.queryByRole('tablist')).toBeNull()
})

it('switches sections by keyboard and opens the first question in each section', () => {
  render(<Questions orders={[1, 1, 2, 2]} />)
  expect(screen.getAllByRole('tab')).toHaveLength(2)
  fireEvent.keyDown(screen.getByRole('tab', { name: 'Phần 1' }), { key: 'ArrowRight' })
  expect(screen.getByRole('tab', { name: 'Phần 2' })).toHaveAttribute('aria-selected', 'true')
  expect(screen.queryByText('Câu 1')).toBeNull()
  expect(screen.getByText('Câu 3').closest('details')).toHaveAttribute('open')
  expect(screen.getByText('Câu 4').closest('details')).not.toHaveAttribute('open')
})

it('reads section metadata without inferring sections from other question fields', () => {
  expect(readResultSection({ SectionOrderIndex: 2, sectionTitle: ' Speaking ' }))
    .toMatchObject({ sectionOrderIndex: 2, sectionTitle: 'Speaking' })
  expect(readResultSection({ orderIndex: 4, cloCode: 'CLO2' }).sectionOrderIndex).toBeUndefined()
})

it('totals section points before rounding and hides pending totals', () => {
  render(
    <ResultQuestions
      items={[{ sectionOrderIndex: 1, score: 8, id: 1 }, { sectionOrderIndex: 1, score: 8, id: 2 }, { sectionOrderIndex: 2, score: null, id: 3 }]}
      getKey={item => String(item.id)}
      getSection={item => item}
      getScore={item => item.score}
    >
      {(_, index, _first, points) => <div>Câu {index + 1}{points}</div>}
    </ResultQuestions>,
  )
  expect(screen.getByRole('tab', { name: /Phần 1/ })).toHaveTextContent('5,33/6,67 đ')
  expect(screen.getByRole('tab', { name: 'Phần 2' })).not.toHaveTextContent('đ')
  expect(screen.getAllByText('2.67/3.33 đ')).toHaveLength(2)
})
