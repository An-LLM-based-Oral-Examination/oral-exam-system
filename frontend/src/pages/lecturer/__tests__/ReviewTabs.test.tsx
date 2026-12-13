import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { AuditEvidenceItem, AuditMainSubmissionItem } from '@/types/officialExam.types'
import { ReviewAnswer, ReviewTabs } from '../ReviewAnswer'

function question(id: string, section: number, order: number, flagged = false) {
  return {
    submissionId: id, sectionId: String(section), sectionOrderIndex: section,
    sectionTitle: 'Phần ' + section + ': Kiến thức', orderIndex: order,
    isSuspicious: flagged, confidenceScore: flagged ? 0.6 : 0.9,
    effectiveMaxPoints: 2, weightedAiScore: 1.5, weightedFinalScore: null,
  } as AuditMainSubmissionItem
}

const items = [question('a', 1, 1), question('b', 1, 2), question('c', 2, 3), question('d', 2, 4, true)]

it('keeps the section selector hidden for a single section', () => {
  render(<ReviewTabs mainSubmissions={items.slice(0, 2)} activeSub={items[0]} onChange={vi.fn()} />)
  expect(screen.queryByRole('button', { name: 'Phần thi' })).toBeNull()
  expect(screen.getAllByRole('tab')).toHaveLength(2)
})

it.each([[undefined, 'd'], ['c', 'c']] as const)('opens the right question for appeal target %s', async (targetId, expected) => {
  const onChange = vi.fn()
  const props = { mainSubmissions: items, targetId, onChange }
  const { rerender } = render(<ReviewTabs {...props} activeSub={items[0]} />)
  expect(screen.getByText('3.00 / 4.00 đ')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Phần thi' }))
  fireEvent.click(await screen.findByRole('option', { name: /Phần 2: Kiến thức/ }))
  expect(onChange).toHaveBeenCalledWith(expected)
  rerender(<ReviewTabs {...props} activeSub={items.find(q => q.submissionId === expected)!} />)
  expect(screen.queryByRole('tab', { name: /Câu 1/ })).toBeNull()
  expect(screen.getAllByRole('tab')).toHaveLength(2)
  expect(screen.getByRole('tab', { name: /Câu 4/ })).toBeInTheDocument()
})

it('groups sub-items and selects the appealed one when opening the question', () => {
  const parts = [1, 2].map(n => ({
    ...question('part-' + n, 1, 2), confidenceScore: n === 1 ? 0.64 : 0.91, examQuestionId: 'shared', questionItemOrderIndex: n,
  }))
  const onChange = vi.fn()
  const props = { mainSubmissions: [items[0], ...parts], targetId: 'part-2', onChange }
  const { rerender } = render(<ReviewTabs {...props} activeSub={items[0]} />)
  expect(screen.getAllByRole('tab')).toHaveLength(2)
  fireEvent.click(screen.getByRole('tab', { name: /Câu 2/ }))
  expect(onChange).toHaveBeenCalledWith('part-2')
  rerender(<ReviewTabs {...props} activeSub={parts[1]} />)
  expect(screen.getByRole('tab', { name: /Câu 2/ })).toHaveTextContent('64%')
  expect(screen.queryByRole('button', { name: /Ý 2/ })).toBeNull()
})

it('switches parts with a single prompt and image and edits the intended answer', () => {
  const onEditPart = vi.fn()
  const parts = [1, 2].map(n => ({
    ...question('part-' + n, 1, 2), examQuestionId: 'same', questionItemOrderIndex: n,
    questionContent: 'Đề chung', questionImageUrl: '/image.png', questionItemPrompt: 'Nội dung ' + n,
    questionItemScoringNotes: 'Ghi chú ' + n, transcriptWhisper: 'Trả lời ' + n,
    criterionDetails: [], timelineMarkers: [], audioR2Url: null, cotTrace: null,
  }))
  const onPartChange = vi.fn()
  const view = (index: number) => <ReviewAnswer onPartChange={onPartChange} activeSub={parts[index]} activeCandidate={{ ticketId: 't' } as AuditEvidenceItem}
    mainSubmissions={parts} activeMaxPoints={2} embedded enableKeyboardShortcuts={false} onEditPart={onEditPart} />
  const { rerender } = render(view(0))
  expect(screen.getAllByText('Đề chung')).toHaveLength(1)
  expect(screen.getAllByRole('button', { name: 'Xem ảnh' })).toHaveLength(1)
  expect(screen.getByRole('tab', { name: /Ý 1/ })).toHaveTextContent('90%')
  expect(screen.getByText(/Tổng điểm AI/)).toHaveTextContent('3.00 / 4.00 đ')
  for (const n of [1, 2]) {
    if (n === 2) {
      fireEvent.click(screen.getByRole('tab', { name: /Ý 2/ }))
      expect(onPartChange).toHaveBeenCalledWith('part-2')
      rerender(view(1))
    }
    expect(screen.queryByText('Nội dung ' + (3 - n))).toBeNull()
    expect(screen.getByText('Nội dung ' + n)).toBeInTheDocument()
    expect(screen.getByText('Ghi chú ' + n)).toBeInTheDocument()
    expect(screen.getByText('Trả lời ' + n)).toBeInTheDocument()
  }
  fireEvent.click(screen.getByRole('button', { name: 'Chỉnh điểm ý 2' }))
  expect(onEditPart).toHaveBeenCalledWith('part-2')
})

it('limits an item appeal to the requested answer and keeps the shared prompt', () => {
  const parts = [1, 2].map(n => ({
    ...question('part-' + n, 1, 2), examQuestionId: 'same', questionItemOrderIndex: n,
    questionContent: 'Đề chung', questionItemPrompt: 'Nội dung ' + n,
    transcriptWhisper: 'Trả lời ' + n, criterionDetails: [], timelineMarkers: [],
  }))
  render(<ReviewAnswer onPartChange={vi.fn()} targetId="part-2" activeSub={parts[1]}
    activeCandidate={{ ticketId: 't' } as AuditEvidenceItem} mainSubmissions={parts}
    activeMaxPoints={2} embedded enableKeyboardShortcuts={false} />)
  expect(screen.getByText('Đề chung')).toBeInTheDocument()
  expect(screen.getByText('Trả lời 2')).toBeInTheDocument()
  expect(screen.queryByRole('tab')).toBeNull()
  expect(screen.queryByText('Trả lời 1')).toBeNull()
})
