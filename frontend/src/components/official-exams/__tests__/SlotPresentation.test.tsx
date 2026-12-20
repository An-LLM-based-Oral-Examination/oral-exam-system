import { PaperPresentationReview } from '../PaperPresentationReview'
import { QuestionAudioStimulusField } from '../QuestionAudioStimulusField'
import { questionService } from '@/services/question.service'
import { useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { rulesError } from '@/lib/paperPresentation'
import { SlotRulesEditor } from '../SlotRulesEditor'
import { PaperPresentationFields } from '../PaperPresentationFields'
import { paperConfig, readPresentation, roleError } from '@/lib/paperPresentation'
import {
  initialSlotItems,
  emptyQuestion,
  slotRequiresAudio,
  serializeQuestionItems,
} from '@/lib/examPaperAuthoring'
import type { ItemGroupRule } from '@/types/mf04V3.types'

const groups = [
  { code: 'LISTEN', label: 'Listening', count: 3, weight: 1 },
  { code: 'BOTH', label: 'Reading and Listening', count: 2, weight: 2 },
]
describe('PEN blueprint to paper', () => {
  it('shows the role card and keeps sub-item previews bound to the right clip', async () => {
    const preview = vi.spyOn(questionService, 'getQuestionAudioPreviewUrl').mockResolvedValue({
      audioObjectKey: 'part2.wav',
      downloadUrl: 'https://example.org/part2.wav',
      expiresAt: '',
    })
    try {
      const question = {
        questionId: 'paper',
        authoringConfigJson: JSON.stringify({
          presentation: {
            version: 1,
            studentRole: 'Customer',
            examinerRole: 'Assistant',
            cues: ['Ask for price'],
          },
        }),
      }
      const { rerender } = render(<PaperPresentationReview question={question} />)
      expect(screen.getByText('Customer')).toBeTruthy()
      expect(screen.getByText('Assistant')).toBeTruthy()
      expect(screen.getByText('Ask for price')).toBeTruthy()
      const items = [1, 2].map((orderIndex) => ({
        id: 'child' + orderIndex,
        orderIndex,
        internalWeight: 1,
        expectedAnswer: null,
        scoringNotes: null,
        promptText: 'Question',
        promptTtsAudioKey: 'part' + orderIndex + '.wav',
      }))
      rerender(<PaperPresentationReview question={{ questionId: 'paper', items }} />)
      fireEvent.click(screen.getAllByText('Nghe thử âm thanh')[1])
      expect(preview).toHaveBeenCalledWith('paper', 'child2', expect.any(AbortSignal))
      await screen.findByLabelText('Trình phát nghe thử âm thanh câu hỏi')
    } finally {
      preview.mockRestore()
    }
  })
  it('does not mark required individual clips as optional', () => {
    render(<QuestionAudioStimulusField required audioObjectKey={null} onChange={vi.fn()} />)
    expect(screen.getByText('Bắt buộc')).toBeTruthy()
    expect(screen.queryByText('Tùy chọn')).toBeNull()
  })
  it('supports adding groups and catches duplicates', () => {
    function Panel() {
      const [rows, setRows] = useState<ItemGroupRule[]>(groups)
      return (
        <SlotRulesEditor
          code="LISTENING_SPEAKING"
          groups={rows}
          onGroups={setRows}
          onRoles={vi.fn()}
        />
      )
    }
    render(<Panel />)
    fireEvent.click(screen.getByText('+ Thêm nhóm'))
    expect(screen.getAllByLabelText('Tên nhóm')).toHaveLength(3)
    expect(rulesError([groups[0], groups[0]])).toBeTruthy()
    expect(rulesError(groups)).toBeUndefined()
  })
  it('maps 3+2 groups to ordered items and keeps unrelated data', () => {
    const items = initialSlotItems({ minSubItems: 5, itemGroups: groups })
    expect(serializeQuestionItems(items).map((i) => i.internalWeight)).toEqual([1, 1, 1, 2, 2])
    const saved = JSON.parse(
      paperConfig('{"other":true,"presentation":{"layout":"wide"}}', groups)!,
    )
    expect(saved.other).toBe(true)
    expect(saved.presentation.layout).toBe('wide')
    expect(readPresentation(JSON.stringify(saved))).not.toHaveProperty('layout')
    expect(saved.presentation.groups).toEqual(groups.map(({ label, count }) => ({ label, count })))
    expect(slotRequiresAudio({ questionTypeCode: 'AUDIO_QA', maxAudioPlays: 2 })).toBe(false)
  })
  it('keeps roles and ordered cues when the editor reloads', () => {
    const rules = { minCues: 1, maxCues: 3 }
    function Editor() {
      const [raw, setRaw] = useState('')
      return (
        <PaperPresentationFields
          slot={{
            step: 1,
            difficulty: 'easy',
            question: { ...emptyQuestion(''), authoringConfigJson: raw },
            roleplayRules: rules,
          }}
          disabled={false}
          onChange={setRaw}
        />
      )
    }
    render(<Editor />)
    fireEvent.change(screen.getByLabelText('Vai sinh viên'), { target: { value: 'Customer' } })
    fireEvent.change(screen.getByLabelText('Vai giám khảo AI'), { target: { value: 'Assistant' } })
    expect(screen.getByDisplayValue('Customer')).toBeTruthy()
    expect(roleError(null, rules)).toBeTruthy()
    const json = paperConfig(
      JSON.stringify({
        presentation: {
          studentRole: 'Customer',
          examinerRole: 'Assistant',
          cues: ['Ask', 'Thank', ''],
        },
      }),
    )
    expect(roleError(json, rules)).toBeUndefined()
    expect(readPresentation(json).cues).toEqual(['Ask', 'Thank'])
  })
})
