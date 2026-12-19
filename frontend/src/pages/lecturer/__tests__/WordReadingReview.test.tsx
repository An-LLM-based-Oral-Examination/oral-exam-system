import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { AuditEvidenceItem, AuditMainSubmissionItem } from '@/types/officialExam.types'
import { ReviewAnswer } from '../ReviewAnswer'

vi.mock('@/components/audio/WaveformPlayer', () => ({
  WaveformPlayer: ({ submissionId }: { submissionId: string }) => <div>Audio {submissionId}</div>,
}))

describe('Word reading review', () => {
  it('shows each target once, keeps provisional scores distinct and skips blank evidence', () => {
    const words = ['customs', 'respect', 'dentist'].map((word, index) => ({
      submissionId: word, examQuestionId: 'q', questionItemId: word, questionItemPrompt: word,
      questionContent: 'Old cloze passage', archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      aiScore: 10, finalScore: 10, effectiveMaxPoints: 0.5, confidenceScore: 0.92,
      requiresPronunciationReview: index === 0, answerStatus: index === 2 ? 'UNRECORDED' : 'RECORDED',
      cotTrace: 'Old generated comment',
    })) as AuditMainSubmissionItem[]
    const edit = vi.fn()
    const select = vi.fn()
    render(<ReviewAnswer activeCandidate={{ ticketId: 'test' } as AuditEvidenceItem}
      mainSubmissions={words} activeSub={words[0]} activeMaxPoints={0.5}
      onPartChange={select} onEditPart={edit} embedded enableKeyboardShortcuts />)
    expect(screen.getByText('Audio customs')).toBeInTheDocument()
    expect(screen.getByText('Bỏ trống')).toBeInTheDocument()
    expect(screen.queryByText(/Old cloze|Old generated|92%|Cần duyệt/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /điểm dentist/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByText('respect'))
    expect(select).toHaveBeenCalledWith('respect')
    fireEvent.click(screen.getByRole('button', { name: 'Chấm điểm customs' }))
    expect(edit).toHaveBeenCalledWith('customs')
    expect(screen.getByRole('button', { name: 'Sửa điểm respect' })).toBeInTheDocument()
  })
})
