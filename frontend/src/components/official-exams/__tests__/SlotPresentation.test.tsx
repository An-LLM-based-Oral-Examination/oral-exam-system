import { PaperPresentationReview } from '../PaperPresentationReview'
import { QuestionAudioStimulusField } from '../QuestionAudioStimulusField'
import { questionService } from '@/services/question.service'
import { useState } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { rulesError } from '@/lib/paperPresentation'
import { SlotRulesEditor } from '../SlotRulesEditor'
import { PaperPresentationFields } from '../PaperPresentationFields'
import {
  clozeQuestionError,
  mergePresentation,
  paperConfig,
  presentationGroupsError,
  questionPresentationError,
  readPresentation,
  roleError,
} from '@/lib/paperPresentation'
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

  it('requires bounded AI roleplay roles and non-empty cues', () => {
    const emptyRoles = JSON.stringify({ presentation: { studentRole: ' ', examinerRole: 'AI' } })
    expect(roleError(emptyRoles, null, true)).toContain('Điền vai sinh viên')
    const noCues = JSON.stringify({
      presentation: { studentRole: 'Customer', examinerRole: 'Assistant', cues: [] },
    })
    expect(roleError(noCues, { minCues: 0, maxCues: 10 }, true)).toBeUndefined()

    const invalidCues = JSON.stringify({
      presentation: { studentRole: 'Customer', examinerRole: 'Assistant', cues: ['Ask', ' '] },
    })
    expect(roleError(invalidCues, { minCues: 2, maxCues: 2 }, true)).toContain('số gợi ý')

    const validRoleplay = JSON.stringify({
      presentation: { studentRole: 'Customer', examinerRole: 'Assistant', cues: ['Ask', 'Thank'] },
    })
    expect(roleError(validRoleplay, { minCues: 1, maxCues: 2 }, true)).toBeUndefined()
  })

  it('allows incomplete Roleplay presentation in drafts but requires both roles on submission', () => {
    const emptyRoleplay = JSON.stringify({ presentation: { cues: [] } })

    expect(questionPresentationError('AI_ROLEPLAY', emptyRoleplay, '', [], false)).toBeUndefined()
    expect(questionPresentationError('AI_ROLEPLAY', emptyRoleplay, '', [])).toContain(
      'Điền vai sinh viên',
    )
    expect(
      roleError(
        JSON.stringify({
          presentation: {
            studentRole: 'Customer',
            examinerRole: 'Assistant',
            cues: ['Ask about the need', '', 'Confirm the details'],
          },
        }),
        { minCues: 1, maxCues: 2 },
        false,
      ),
    ).toBeUndefined()
    expect(
      mergePresentation(emptyRoleplay, { cues: ['Ask about the need', ' ', 'Confirm the details'] }),
    ).toContain('"cues":["Ask about the need","Confirm the details"]')
  })

  it('checks serialized presentation groups against child item count and order', () => {
    const raw = JSON.stringify({
      presentation: { groups: [{ label: 'Reading', count: 2 }, { label: 'Listening', count: 1 }] },
    })
    const items = [1, 2, 3].map((orderIndex) => ({
      orderIndex,
      promptText: `Question ${orderIndex}`,
      expectedAnswer: `Answer ${orderIndex}`,
      internalWeight: 1,
    }))
    expect(presentationGroupsError(raw, items)).toBeUndefined()
    expect(presentationGroupsError(raw, items.slice(0, 2))).toContain('Tổng số câu con')
    expect(presentationGroupsError(raw, items.slice(0, 2), false)).toBeUndefined()
    expect(
      presentationGroupsError(raw, [items[0], { ...items[1], orderIndex: 3 }, items[2]]),
    ).toContain('Thứ tự câu hỏi con')
    expect(questionPresentationError('STIMULUS_MULTI_ORAL', '{}', '', items)).toBeUndefined()
  })

  it('checks Cloze marker order, paragraph coverage, target words and expected answers', () => {
    const validItems = [
      { orderIndex: 1, promptText: 'reading', expectedAnswer: 'reading', internalWeight: 1 },
      { orderIndex: 2, promptText: 'speaking', expectedAnswer: 'speaking', internalWeight: 1 },
    ]
    const validContent = 'She enjoys [1:rea____].\n\nHe practices [2:spe_____].'
    expect(clozeQuestionError(validContent, validItems)).toBeUndefined()
    expect(clozeQuestionError('She enjoys [2:rea____].', validItems)).toContain('marker')
    expect(
      clozeQuestionError('She enjoys [1:rea____].\n\nHe practices without a marker.', validItems),
    ).toContain('Mỗi đoạn')
    expect(
      clozeQuestionError('She enjoys [1:rea____].', [{ ...validItems[0], expectedAnswer: 'wrong' }]),
    ).toContain('đáp án chuẩn')
    expect(
      clozeQuestionError('She enjoys [1:rea____] and [2:rea____', [validItems[0]]),
    ).toContain('marker')
    expect(
      clozeQuestionError('She enjoys [100:rea____].', [validItems[0]]),
    ).toContain('marker')
    expect(clozeQuestionError(validContent, [{ ...validItems[0], internalWeight: 2 }, validItems[1]])).toContain(
      'đáp án chuẩn',
    )
  })

  it('allows incomplete Cloze passage content in drafts while retaining marker and entered-item checks', () => {
    expect(clozeQuestionError('A passage is still being written.', [], false)).toBeUndefined()
    expect(clozeQuestionError('A passage with [1:rea____] started.', [], false)).toBeUndefined()
    expect(clozeQuestionError('A passage with an unmatched [ bracket.', [], false)).toContain('marker')
    expect(
      clozeQuestionError('A passage with [1:rea____] started.', [
        { orderIndex: 1, promptText: 'reading', expectedAnswer: '', internalWeight: 1 },
      ], false),
    ).toBeUndefined()
    expect(clozeQuestionError('Broken marker [1:reading____', [], false)).toContain('marker')
  })

  it('treats non-object authoring config JSON as empty config', () => {
    expect(readPresentation('null')).toEqual({
      studentRole: undefined,
      examinerRole: undefined,
      textFormat: undefined,
      groups: undefined,
      cues: undefined,
    })
    expect(roleError('true', null, true)).toContain('Điền vai sinh viên')
  })

  it('marks both AI roleplay participant fields as required', () => {
    render(
      <PaperPresentationFields
        archetypeCode="AI_ROLEPLAY"
        disabled={false}
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('Vai sinh viên')).toBeRequired()
    expect(screen.getByLabelText('Vai giám khảo AI')).toBeRequired()
  })

  it('keeps Roleplay fields optional while the question is still a draft', () => {
    render(
      <PaperPresentationFields
        archetypeCode="AI_ROLEPLAY"
        requireComplete={false}
        disabled={false}
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('Vai sinh viên')).not.toBeRequired()
    expect(screen.getByLabelText('Vai giám khảo AI')).not.toBeRequired()
    expect(screen.getByRole('textbox', { name: /Gợi ý hội thoại/ })).not.toBeRequired()
  })
})
