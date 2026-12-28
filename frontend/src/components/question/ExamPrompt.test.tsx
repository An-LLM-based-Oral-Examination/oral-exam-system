import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ExamPrompt } from './ExamPrompt'

describe('ExamPrompt', () => {
  it('highlights authoring markers and legacy cloze hints without altering ordinary code', () => {
    const { rerender } = render(<ExamPrompt text="Fill [1:a__]" />)
    expect(screen.getByText('(1) a__')).toBeVisible()
    rerender(<ExamPrompt type="ORAL_CLOZE_READ_ALOUD" text="Fill (2) b _ _" />)
    expect(screen.getByText('(2) b _ _')).toBeVisible()
    rerender(<ExamPrompt type="TEXT_WRITING" text="__init__" config="invalid" />)
    expect(screen.getByText('__init__')).toBeVisible()
  })

  it('shows supplied roles and cues without inventing dialogue', () => {
    const config = JSON.stringify({ presentation: { studentRole: 'Guest', examinerRole: 'Host', cues: ['Ask for help'] } })
    render(<ExamPrompt type="AI_ROLEPLAY" text={'Situation: Airport\nVai sinh viên: Guest'} config={config} />)
    expect(screen.getByText('Tình huống')).toBeVisible()
    expect(screen.getByText('Airport')).toBeVisible()
    expect(screen.getByText('Vai sinh viên')).toBeVisible()
    expect(screen.getByText('Vai của AI')).toBeVisible()
    expect(screen.getByText('Nhiệm vụ của sinh viên')).toBeVisible()
    expect(screen.getByText('Guest')).toBeVisible()
    expect(screen.getByText('Host')).toBeVisible()
    expect(screen.getByText(/Ask for help/)).toBeVisible()
  })
})
