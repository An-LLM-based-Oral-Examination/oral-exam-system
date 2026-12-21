import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OfficialBlueprintEditorPanel } from '../OfficialBlueprintEditorPanel'
import { PaperQuestionFields } from '../PaperQuestionFields'
import { QuestionSubItemsEditor } from '../QuestionSubItemsEditor'
import { SamplePaperCreateDialog } from '../SamplePaperDialogs'
import {
  emptyQuestion,
  placementPlan,
  type QuestionSlot,
} from '@/lib/examPaperAuthoring'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import { questionService } from '@/services/question.service'
import { speechService } from '@/services/speech.service'
import type { CourseQuestionTypeDto, OfficialBlueprintDto } from '@/types/mf04V3.types'

vi.mock('@/components/official-exams/ClozePassagesEditor', () => ({
  ClozePassagesEditor: (props: { total: number; passages: number }) => (
    <div data-testid="cloze-editor" data-total={props.total} data-passages={props.passages}>
      ClozeEditor total={props.total}
    </div>
  ),
}))

afterEach(() => {
  vi.restoreAllMocks()
})

describe('R1 Authoring & Blueprint regression fixes', () => {
  it('SamplePaperCreateDialog accepts legacy 0/0 Cloze bank questions with items and rejects itemCount === 0', async () => {
    const clozeTypeId = 'qt-cloze-1'
    const slotId = 'slot-cloze-1'
    const blueprint: OfficialBlueprintDto = {
      id: 'bp-1',
      courseId: 'course-pen',
      courseCode: 'PEN401',
      academicProgramCode: 'PEN',
      name: 'PEN Blueprint',
      structureKind: 'OFFICIAL',
      version: 1,
      parentStructureId: null,
      totalQuestions: 1,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
      durationMinutes: 20,
      requiredSetCount: 1,
      isActive: true,
      isReferenced: false,
      createdBy: 'head-1',
      createdAt: '2026-12-20T00:00:00Z',
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Part 1',
          description: null,
          durationMinutes: 10,
          hasStrictSlotTimers: false,
          allowSlotCarryOver: false,
          slots: [
            {
              id: slotId,
              sectionId: 'sec-1',
              slotOrderInSection: 1,
              globalOrderIndex: 1,
              questionTypeId: clozeTypeId,
              questionTypeName: 'Đọc từ điền khuyết',
              questionTypeCode: 'READ_ALOUD_CLOZE',
              archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
              gradingMode: 'TRANSCRIPT_RUBRIC',
              cloId: null,
              cloCode: null,
              difficulty: 'medium',
              bloomLevel: 'Understand',
              maxPoints: 2,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
              minSubItems: 0,
              maxSubItems: 0,
              maxReRecordings: 1,
              allowRecordingPlayback: true,
              allowNotepad: false,
              keepStimulusVisible: true,
              itemGroups: [],
            },
          ],
        },
      ],
    }

    vi.spyOn(questionService, 'getQuestions').mockResolvedValueOnce({
      items: [
        {
          id: 'q-cloze-valid',
          courseId: 'course-pen',
          courseCode: 'PEN401',
          title: 'Legacy Cloze Valid',
          difficulty: 'medium',
          bloomLevel: 'Understand',
          source: 'manual',
          approvalStatus: 'APPROVED',
          submittedBy: 'lec-1',
          approvedBy: 'head-1',
          totalRubricScore: 10,
          isActive: true,
          usageScope: 'exam',
          questionTypeId: clozeTypeId,
          questionTypeName: 'Đọc từ điền khuyết',
          archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
          hasAudio: false,
          itemCount: 5,
          createdAt: '2026-12-20T00:00:00Z',
        },
        {
          id: 'q-cloze-empty',
          courseId: 'course-pen',
          courseCode: 'PEN401',
          title: 'Legacy Cloze Empty',
          difficulty: 'medium',
          bloomLevel: 'Understand',
          source: 'manual',
          approvalStatus: 'APPROVED',
          submittedBy: 'lec-1',
          approvedBy: 'head-1',
          totalRubricScore: 10,
          isActive: true,
          usageScope: 'exam',
          questionTypeId: clozeTypeId,
          questionTypeName: 'Đọc từ điền khuyết',
          archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
          hasAudio: false,
          itemCount: 0,
          createdAt: '2026-12-20T00:00:00Z',
        },
      ],
      totalCount: 2,
      pageNumber: 1,
      pageSize: 100,
      totalPages: 1,
    })

    render(
      <SamplePaperCreateDialog
        courseId="course-pen"
        courseCode="PEN401"
        structureId="bp-1"
        blueprint={blueprint}
        clos={[]}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    expect(await screen.findByText('Legacy Cloze Valid')).toBeInTheDocument()
    const validRadio = screen.getByRole('radio', { name: /Legacy Cloze Valid/i })
    expect(validRadio).toBeEnabled()
    expect(screen.queryByRole('radio', { name: /Legacy Cloze Empty/i })).not.toBeInTheDocument()
  })

  it('PaperQuestionFields never passes total={0} to ClozePassagesEditor on legacy 0/0 Cloze slots', () => {
    const clozeSlot: QuestionSlot = {
      difficulty: 'medium',
      step: 1,
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      questionTypeCode: 'READ_ALOUD_CLOZE',
      questionTypeName: 'Đọc từ điền khuyết',
      minSubItems: 0,
      maxSubItems: 0,
      itemGroups: [{ code: 'CLOZE', label: 'Cloze', count: 2, weight: 1, passageCount: 1 }],
      question: {
        ...emptyQuestion('', { isEnglishCourse: true, archetypeCode: 'ORAL_CLOZE_READ_ALOUD' }),
        items: [
          { orderIndex: 1, promptText: 'customs', expectedAnswer: 'customs', scoringNotes: '', internalWeight: 1 },
          { orderIndex: 2, promptText: 'respect', expectedAnswer: 'respect', scoringNotes: '', internalWeight: 1 },
        ],
      },
    }

    render(
      <PaperQuestionFields
        courseId="course-pen"
        courseCode="PEN401"
        academicProgramCode="PEN"
        slot={clozeSlot}
        index={0}
        clos={[]}
        errors={{}}
        busy={false}
        onChange={vi.fn()}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )

    const editor = screen.getByTestId('cloze-editor')
    expect(Number(editor.getAttribute('data-total'))).toBe(2)
    expect(Number(editor.getAttribute('data-total'))).toBeGreaterThan(0)

    const { rerender } = render(
      <PaperQuestionFields
        courseId="course-pen"
        courseCode="PEN401"
        academicProgramCode="PEN"
        slot={{ ...clozeSlot, itemGroups: [] }}
        index={0}
        clos={[]}
        errors={{}}
        busy={false}
        onChange={vi.fn()}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )
    const emptyGroupEditors = screen.getAllByTestId('cloze-editor')
    expect(Number(emptyGroupEditors[emptyGroupEditors.length - 1].getAttribute('data-total'))).toBe(2)
    rerender(
      <PaperQuestionFields
        courseId="course-pen"
        courseCode="PEN401"
        academicProgramCode="PEN"
        slot={{ ...clozeSlot, itemGroups: [] }}
        index={0}
        clos={[]}
        errors={{}}
        busy={false}
        onChange={vi.fn()}
        onStep={vi.fn()}
        onUploading={vi.fn()}
      />,
    )
  })

  it('OfficialBlueprintEditorPanel omits stale sec.rubric when saving a Cloze-only section', async () => {
    const clozeQt: CourseQuestionTypeDto = {
      id: 'qt-cloze',
      courseId: 'course-pen',
      code: 'READ_ALOUD_CLOZE',
      name: 'Đọc từ điền khuyết',
      description: null,
      archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
      displayOrder: 1,
      isActive: true,
      usageCount: 0,
      createdBy: 'head-1',
      createdAt: '2026-12-20T00:00:00Z',
      updatedAt: '2026-12-20T00:00:00Z',
    }
    const existingBlueprint: OfficialBlueprintDto = {
      id: 'bp-existing',
      courseId: 'course-pen',
      courseCode: 'PEN401',
      academicProgramCode: 'PEN',
      name: 'PEN Blueprint',
      structureKind: 'OFFICIAL',
      version: 1,
      parentStructureId: null,
      totalQuestions: 1,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
      durationMinutes: 15,
      requiredSetCount: 1,
      isActive: true,
      isReferenced: false,
      createdBy: 'head-1',
      createdAt: '2026-12-20T00:00:00Z',
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Part 1',
          description: null,
          durationMinutes: 15,
          hasStrictSlotTimers: false,
          allowSlotCarryOver: false,
          rubric: {
            name: 'Stale Incomplete Rubric',
            totalMaxScore: 10,
            criteria: [{ criterionName: 'Only One Criterion', maxScore: 5, weight: 0.5, orderIndex: 1 }],
          },
          slots: [
            {
              id: 'slot-1',
              sectionId: 'sec-1',
              slotOrderInSection: 1,
              globalOrderIndex: 1,
              questionTypeId: 'qt-cloze',
              questionTypeName: 'Đọc từ điền khuyết',
              questionTypeCode: 'READ_ALOUD_CLOZE',
              archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
              gradingMode: 'TRANSCRIPT_RUBRIC',
              cloId: null,
              cloCode: null,
              difficulty: 'medium',
              bloomLevel: 'Understand',
              maxPoints: 10,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
              minSubItems: 0,
              maxSubItems: 0,
              maxReRecordings: 1,
              allowRecordingPlayback: true,
              allowNotepad: false,
              keepStimulusVisible: true,
              itemGroups: [],
            },
          ],
        },
      ],
    }

    vi.spyOn(officialBlueprintService, 'getActive').mockResolvedValueOnce({
      hasBlueprint: true,
      blueprint: existingBlueprint,
    })
    vi.spyOn(officialBlueprintService, 'listVersions').mockResolvedValueOnce([])
    vi.spyOn(courseQuestionTypeService, 'list').mockResolvedValueOnce([clozeQt])
    vi.spyOn(courseCloService, 'list').mockResolvedValueOnce([])
    vi.spyOn(examPreparationService, 'papers').mockResolvedValueOnce([])
    const saveSpy = vi.spyOn(officialBlueprintService, 'save').mockResolvedValueOnce({
      blueprint: existingBlueprint,
      createdNewVersion: false,
      previousStructureId: null,
    })

    render(
      <OfficialBlueprintEditorPanel
        courseId="course-pen"
        courseCode="PEN401"
      />,
    )

    const saveBtn = await screen.findByRole('button', { name: /Lưu khung đề/i })
    fireEvent.click(saveBtn)

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(1)
    })
    const savedPayload = saveSpy.mock.calls[0][1]
    expect(savedPayload.sections[0].rubric).toBeNull()
  })

  it('placementPlan excludes AUDIO_PROMPT_ORAL from AI-eligible slots and officialBlueprintService preserves fallback archetypeCode', async () => {
    const audioPromptSlot: QuestionSlot = {
      difficulty: 'medium',
      step: 1,
      archetypeCode: 'AUDIO_PROMPT_ORAL',
      questionTypeId: 'qt-audio-prompt',
      minSubItems: 2,
      maxSubItems: 2,
      question: emptyQuestion('', { isEnglishCourse: true, archetypeCode: 'AUDIO_PROMPT_ORAL' }),
    }
    const standardSlot: QuestionSlot = {
      difficulty: 'medium',
      step: 1,
      archetypeCode: 'ORAL_STANDARD',
      questionTypeId: 'qt-oral-std',
      minSubItems: 0,
      maxSubItems: 0,
      question: emptyQuestion('', { isEnglishCourse: true, archetypeCode: 'ORAL_STANDARD' }),
    }
    const aiDraft = {
      ...emptyQuestion('', { isEnglishCourse: true }),
      origin: 'ai' as const,
      questionTypeId: null,
      title: 'AI Question',
      content: 'AI content',
      items: [
        { orderIndex: 1, promptText: 'Q1', expectedAnswer: 'A1', scoringNotes: '', internalWeight: 1 },
        { orderIndex: 2, promptText: 'Q2', expectedAnswer: 'A2', scoringNotes: '', internalWeight: 1 },
      ],
    }

    expect(() =>
      placementPlan([audioPromptSlot], [{ difficulty: 'medium', question: aiDraft }]),
    ).toThrow(/vượt phân bổ/i)

    const aiStandardDraft = { ...aiDraft, items: [] }
    const plan = placementPlan([audioPromptSlot, standardSlot], [{ difficulty: 'medium', question: aiStandardDraft }])
    expect(plan).toHaveLength(1)
    expect(plan[0].target).toBe(1)

    const apiClientModule = await import('@/services/api.client')
    vi.spyOn(apiClientModule.default, 'get').mockResolvedValueOnce({
      data: {
        hasBlueprint: true,
        blueprint: {
          id: 'bp-fallback',
          courseId: 'c-1',
          courseCode: 'PEN401',
          academicProgramCode: 'PEN',
          name: 'Fallback BP',
          totalQuestions: 2,
          durationMinutes: 20,
          version: 1,
          isActive: true,
          sections: [
            {
              id: 'sec-1',
              orderIndex: 1,
              title: 'Part 1',
              durationMinutes: 20,
              slots: [
                {
                  id: 'slot-cloze',
                  questionTypeId: 'qt-1',
                  questionTypeCode: 'READ_ALOUD_CLOZE',
                  itemGroups: [{ code: 'CLOZE', label: 'Cloze', count: 3, weight: 1, passageCount: 1 }],
                },
                {
                  id: 'slot-writing',
                  questionTypeId: 'qt-2',
                  gradingMode: 'TEXT_RUBRIC',
                },
              ],
            },
          ],
        },
      },
    })

    const res = await officialBlueprintService.getActive('c-1')
    expect(res.blueprint?.academicProgramCode).toBe('PEN')
    expect(res.blueprint?.sections[0].slots[0].archetypeCode).toBe('ORAL_CLOZE_READ_ALOUD')
    expect(res.blueprint?.sections[0].slots[1].archetypeCode).toBe('TEXT_WRITING')
  })

  it('QuestionSubItemsEditor passes speakOptions when courseCode/academicProgramCode are present and preserves 1-arg speak(text) when omitted', async () => {
    const speakSpy = vi.spyOn(speechService, 'speak').mockResolvedValue(undefined)
    const item = {
      id: 'item-1',
      localId: 'item-1',
      orderIndex: 1,
      promptText: 'Explain dependency injection.',
      expectedAnswer: 'Clear explanation.',
      scoringNotes: '',
      internalWeight: 1,
      internalWeightInput: '1',
      promptTtsAudioKey: null,
    }

    const { rerender } = render(
      <QuestionSubItemsEditor
        items={[item]}
        minItems={1}
        maxItems={3}
        supportsItemAudio
        courseId="course-pen"
        courseCode="PEN401"
        academicProgramCode="PEN"
        onChange={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Nghe thử TTS/i }))
    await waitFor(() => {
      expect(speakSpy).toHaveBeenCalledWith('Explain dependency injection.', {
        courseCode: 'PEN401',
        academicProgramCode: 'PEN',
        stylePrompt: 'ent_natural_stress',
        preferExpressive: true,
      })
    })

    speakSpy.mockClear()
    rerender(
      <QuestionSubItemsEditor
        items={[item]}
        minItems={1}
        maxItems={3}
        supportsItemAudio
        courseId="course-pen"
        onChange={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Nghe thử TTS/i }))
    await waitFor(() => {
      expect(speakSpy).toHaveBeenCalledWith('Explain dependency injection.')
    })
  })
})
