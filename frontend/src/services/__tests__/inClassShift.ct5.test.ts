import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiClient } from '@/services/api.client'
import { inClassShiftService } from '@/services/inClassShift.service'

vi.mock('@/services/api.client', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}))

describe('inClassShiftService CT-5 English In-Class Shift contract', () => {
  afterEach(() => {
    vi.resetAllMocks()
  })

  it('parses isEnglishCourse and questionTypes (camelCase & PascalCase) in getPoolStats', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        ClassId: 'cls-ent-1',
        CourseId: 'course-ent-1',
        CourseCode: 'ENT104',
        IsEnglishCourse: true,
        CourseBankCounts: { Easy: 2, Medium: 3, Hard: 1, Total: 6 },
        Clos: [],
        QuestionTypes: [
          {
            QuestionTypeId: 'qt-1',
            Code: 'READ_ALOUD_CLOZE',
            Name: 'Part 1: Reading & Cloze',
            ArchetypeCode: 'ORAL_CLOZE_READ_ALOUD',
            Counts: { Easy: 2, Medium: 1, Hard: 0, Total: 3 },
          },
        ],
      },
    } as never)

    const stats = await inClassShiftService.getPoolStats('cls-ent-1', 'course-ent-1')
    expect(stats.isEnglishCourse).toBe(true)
    expect(stats.questionTypes).toEqual([
      {
        questionTypeId: 'qt-1',
        code: 'READ_ALOUD_CLOZE',
        name: 'Part 1: Reading & Cloze',
        archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
        counts: { easy: 2, medium: 1, hard: 0, total: 3 },
      },
    ])
  })

  it('fetches approved practice questions by type and excludes Part 4 / inactive items', async () => {
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        items: [
          {
            id: 'q-ok-1',
            title: 'Listening Unit 4',
            difficulty: 'medium',
            questionTypeId: 'qt-listen',
            questionTypeName: 'Part 2.2: Listening',
            archetypeCode: 'STIMULUS_MULTI_ORAL',
            approvalStatus: 'APPROVED',
            isActive: true,
            hasAudio: true,
            itemCount: 5,
          },
          {
            id: 'q-part4-leak',
            title: 'Roleplay Leaked',
            difficulty: 'easy',
            questionTypeId: 'qt-listen',
            archetypeCode: 'AI_ROLEPLAY',
            approvalStatus: 'APPROVED',
            isActive: true,
          },
          {
            id: 'q-inactive',
            title: 'Archived Question',
            difficulty: 'easy',
            questionTypeId: 'qt-listen',
            archetypeCode: 'STIMULUS_MULTI_ORAL',
            approvalStatus: 'APPROVED',
            isActive: false,
          },
        ],
        totalPages: 1,
      },
    } as never)

    const questions = await inClassShiftService.listApprovedPracticeQuestionsByType(
      'course-ent-1',
      'qt-listen',
    )

    expect(apiClient.get).toHaveBeenCalledWith('/questions', {
      params: {
        usageScope: 'practice',
        approvalStatus: 'APPROVED',
        courseId: 'course-ent-1',
        questionTypeId: 'qt-listen',
        pageNumber: 1,
        pageSize: 100,
      },
    })
    expect(questions).toEqual([
      {
        id: 'q-ok-1',
        title: 'Listening Unit 4',
        difficulty: 'medium',
        questionTypeId: 'qt-listen',
        questionTypeName: 'Part 2.2: Listening',
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        hasAudio: true,
        itemCount: 5,
      },
    ])
  })

  it('sends typeAllocations & selectedQuestionIds for QUESTION_TYPES and hydrates them from shift response', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        id: 'shift-ent-1',
        classId: 'cls-ent-1',
        className: 'ENT104 - SE1801',
        courseCode: 'ENT104',
        shiftName: 'English Progress Test 1',
        startTime: '2026-12-30T08:00:00Z',
        endTime: '2026-12-30T09:00:00Z',
        status: 'SCHEDULED',
        isLocked: false,
        questionPoolMode: 'QUESTION_TYPES',
        totalQuestionsPerStudent: 2,
        selectedDifficulties: ['easy', 'medium'],
        TypeAllocations: [
          {
            QuestionTypeId: 'qt-cloze',
            QuestionTypeCode: 'READ_ALOUD_CLOZE',
            QuestionTypeName: 'Part 1: Reading & Cloze',
            ArchetypeCode: 'ORAL_CLOZE_READ_ALOUD',
            QuestionCount: 1,
          },
          {
            QuestionTypeId: 'qt-writing',
            QuestionTypeCode: 'ENGLISH_WRITING',
            QuestionTypeName: 'Part 3: Writing',
            ArchetypeCode: 'TEXT_WRITING',
            QuestionCount: 1,
          },
        ],
        SelectedQuestionIds: ['q-c1', 'q-w1'],
      },
    } as never)

    const created = await inClassShiftService.createShift({
      classId: 'cls-ent-1',
      shiftName: 'English Progress Test 1',
      startTime: '2026-12-30T08:00:00+07:00',
      endTime: '2026-12-30T09:00:00+07:00',
      questionPoolMode: 'QUESTION_TYPES',
      totalQuestionsPerStudent: 2,
      selectedDifficulties: ['easy', 'medium'],
      typeAllocations: [
        { questionTypeId: 'qt-cloze', questionCount: 1 },
        { questionTypeId: 'qt-writing', questionCount: 1 },
      ],
      selectedQuestionIds: ['q-c1', 'q-w1'],
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      isAutoPublishGrades: false,
      examDurationMinutes: 25,
    })

    const [, body] = vi.mocked(apiClient.post).mock.calls[0] as [string, Record<string, unknown>]
    expect(body.questionPoolMode).toBe('QUESTION_TYPES')
    expect(body.typeAllocations).toEqual([
      { questionTypeId: 'qt-cloze', questionCount: 1 },
      { questionTypeId: 'qt-writing', questionCount: 1 },
    ])
    expect(body.selectedQuestionIds).toEqual(['q-c1', 'q-w1'])
    expect(created.questionPoolMode).toBe('QUESTION_TYPES')
    expect(created.typeAllocations).toHaveLength(2)
    expect(created.selectedQuestionIds).toEqual(['q-c1', 'q-w1'])
  })

  it('hydrates assigned question items, audioPreviewUrl, authoringConfigJson, and submits with questionItemId + inputModality', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        JoinedAt: '2026-12-30T08:05:00Z',
        ExamEndsAt: '2026-12-30T08:30:00Z',
        RemainingSeconds: 1500,
        TimedOut: false,
        Status: 'IN_PROGRESS',
        AssignedQuestions: [
          {
            QuestionId: 'q-listen-1',
            Title: 'Part 2.2 Listening Track',
            Content: 'Listen to the conversation and answer the questions.',
            QuestionTypeId: 'qt-listen',
            QuestionTypeCode: 'LISTENING_SPEAKING',
            QuestionTypeName: 'Part 2.2: Listening',
            ArchetypeCode: 'STIMULUS_MULTI_ORAL',
            AudioPreviewUrl: 'https://r2.private.example/signed?X-Amz-Signature=abc',
            AuthoringConfigJson: '{"maxAudioPlays":2}',
            Items: [
              {
                Id: 'item-2',
                OrderIndex: 2,
                PromptText: 'Why did the speaker reschedule?',
                InternalWeight: 1,
                ExpectedAnswer: 'SHOULD_BE_IGNORED',
              },
              {
                Id: 'item-1',
                OrderIndex: 1,
                PromptText: 'Where does the meeting take place?',
                InternalWeight: 1,
              },
            ],
          },
        ],
      },
    } as never)

    const entered = await inClassShiftService.enterStudentShift('shift-ent-1', '123456')
    expect(entered.questions).toEqual([
      {
        questionId: 'q-listen-1',
        title: 'Part 2.2 Listening Track',
        content: 'Listen to the conversation and answer the questions.',
        imageUrl: null,
        imageDescription: null,
        questionTypeId: 'qt-listen',
        questionTypeCode: 'LISTENING_SPEAKING',
        questionTypeName: 'Part 2.2: Listening',
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        audioPreviewUrl: 'https://r2.private.example/signed?X-Amz-Signature=abc',
        authoringConfigJson: '{"maxAudioPlays":2}',
        items: [
          {
            id: 'item-1',
            orderIndex: 1,
            promptText: 'Where does the meeting take place?',
            internalWeight: 1,
          },
          {
            id: 'item-2',
            orderIndex: 2,
            promptText: 'Why did the speaker reschedule?',
            internalWeight: 1,
          },
        ],
      },
    ])

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        submissionId: 'sub-item-1',
        shiftId: 'shift-ent-1',
        questionId: 'q-listen-1',
        questionItemId: 'item-1',
        inputModality: 'VOICE',
        status: 'SUBMITTED',
        isFollowUp: false,
        parentSubmissionId: null,
        followUpIndex: 0,
      },
    } as never)

    const submitted = await inClassShiftService.submitStudentAnswer(
      'shift-ent-1',
      'q-listen-1',
      'In Room 302.',
      { questionItemId: 'item-1', inputModality: 'VOICE' },
    )
    expect(apiClient.post).toHaveBeenLastCalledWith(
      '/student/in-class-shifts/shift-ent-1/submit-answer',
      {
        questionId: 'q-listen-1',
        transcriptText: 'In Room 302.',
        isFollowUp: false,
        parentSubmissionId: null,
        followUpIndex: 0,
        questionItemId: 'item-1',
        inputModality: 'VOICE',
      },
    )
    expect(submitted.questionItemId).toBe('item-1')
    expect(submitted.inputModality).toBe('VOICE')
  })

  it('groups multi-item submissions in listSubmissions and averages item scores per main question', async () => {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.endsWith('/submissions')) {
        return {
          data: [
            {
              id: 'sub-i2',
              shiftId: 'shift-ent-1',
              studentId: 'stu-1',
              studentCode: 'SE180001',
              studentName: 'Nguyễn Văn Anh',
              questionId: 'q-listen-1',
              questionItemId: 'item-2',
              questionItemOrderIndex: 2,
              questionItemPromptText: 'Why did the speaker reschedule?',
              inputModality: 'VOICE',
              questionTypeName: 'Part 2.2: Listening',
              archetypeCode: 'STIMULUS_MULTI_ORAL',
              transcript: 'Flight delay.',
              aiScore: 9.0,
              finalScore: 9.0,
              status: 'AI_GRADED',
              isFollowUp: false,
              followUpIndex: 0,
            },
            {
              id: 'sub-i1',
              shiftId: 'shift-ent-1',
              studentId: 'stu-1',
              studentCode: 'SE180001',
              studentName: 'Nguyễn Văn Anh',
              questionId: 'q-listen-1',
              questionItemId: 'item-1',
              questionItemOrderIndex: 1,
              questionItemPromptText: 'Where does the meeting take place?',
              inputModality: 'VOICE',
              questionTypeName: 'Part 2.2: Listening',
              archetypeCode: 'STIMULUS_MULTI_ORAL',
              transcript: 'Room 302.',
              aiScore: 7.0,
              finalScore: 7.0,
              status: 'AI_GRADED',
              isFollowUp: false,
              followUpIndex: 0,
            },
          ],
        } as never
      }
      return {
        data: {
          id: 'shift-ent-1',
          status: 'CLOSED',
          isLocked: false,
          participants: [
            {
              studentId: 'stu-1',
              studentCode: 'SE180001',
              studentName: 'Nguyễn Văn Anh',
              status: 'GRADED',
              joinedAt: '2026-12-30T08:05:00Z',
            },
          ],
        },
      } as never
    })

    const rows = await inClassShiftService.listSubmissions('shift-ent-1')
    expect(rows).toHaveLength(1)
    expect(rows[0].answers.map((a) => a.questionItemOrderIndex)).toEqual([1, 2])
    expect(rows[0].aiScore).toBe(8.0)
    expect(rows[0].finalScore).toBe(8.0)
  })

  it('respects backend participant.totalAiScore / totalFinalScore and item internalWeight on non-uniform STIMULUS_MULTI_ORAL items', async () => {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.endsWith('/submissions')) {
        return {
          data: [
            {
              id: 'sub-w1',
              shiftId: 'shift-ent-1',
              studentId: 'stu-1',
              studentCode: 'SE180001',
              studentName: 'Nguyễn Văn Anh',
              questionId: 'q-listen-1',
              questionItemId: 'item-1',
              questionItemOrderIndex: 1,
              questionItemPromptText: 'Item 1',
              inputModality: 'VOICE',
              questionTypeName: 'Part 2.2: Listening',
              archetypeCode: 'STIMULUS_MULTI_ORAL',
              transcript: 'Answer 1.',
              aiScore: 6.0,
              finalScore: 6.0,
              status: 'AI_GRADED',
              isFollowUp: false,
              followUpIndex: 0,
            },
            {
              id: 'sub-w2',
              shiftId: 'shift-ent-1',
              studentId: 'stu-1',
              studentCode: 'SE180001',
              studentName: 'Nguyễn Văn Anh',
              questionId: 'q-listen-1',
              questionItemId: 'item-2',
              questionItemOrderIndex: 2,
              questionItemPromptText: 'Item 2',
              inputModality: 'VOICE',
              questionTypeName: 'Part 2.2: Listening',
              archetypeCode: 'STIMULUS_MULTI_ORAL',
              transcript: 'Answer 2.',
              aiScore: 10.0,
              finalScore: 10.0,
              status: 'AI_GRADED',
              isFollowUp: false,
              followUpIndex: 0,
            },
          ],
        } as never
      }
      return {
        data: {
          id: 'shift-ent-1',
          status: 'CLOSED',
          isLocked: false,
          participants: [
            {
              studentId: 'stu-1',
              studentCode: 'SE180001',
              studentName: 'Nguyễn Văn Anh',
              status: 'GRADED',
              joinedAt: '2026-12-30T08:05:00Z',
              totalAiScore: 9.0,
              totalFinalScore: 9.0,
              assignedQuestions: [
                {
                  questionId: 'q-listen-1',
                  title: 'Part 2.2 Listening Track',
                  content: 'Listen and answer.',
                  archetypeCode: 'STIMULUS_MULTI_ORAL',
                  items: [
                    { id: 'item-1', orderIndex: 1, promptText: 'Item 1', internalWeight: 1.0 },
                    { id: 'item-2', orderIndex: 2, promptText: 'Item 2', internalWeight: 3.0 },
                  ],
                },
              ],
            },
          ],
        },
      } as never
    })

    const rows = await inClassShiftService.listSubmissions('shift-ent-1')
    expect(rows).toHaveLength(1)
    expect(rows[0].aiScore).toBe(9)
    expect(rows[0].finalScore).toBe(9)
  })
  it('keeps the next main question number and review context after multiple oral items', async () => {
    const config = '{"minWords":150}'
    const audio = '/audio/listening.mp3'
    const questions = [
      { questionId: 'q1', archetypeCode: 'STIMULUS_MULTI_ORAL', audioPreviewUrl: audio,
        items: [1, 2].map(n => ({ id: 'item-' + n, orderIndex: n, promptText: 'Item ' + n })) },
      { questionId: 'q2', archetypeCode: 'TEXT_WRITING', authoringConfigJson: config },
    ]
    const participant = { studentId: 'stu', status: 'GRADED', assignedQuestions: questions }
    const blueprint = ['Listening', 'Writing'].map(title => ({ title, minutes: 5, questionTypeIds: [title] }))
    const submissions = ['q1', 'q1', 'q2'].map((questionId, idx) => ({
      id: 'answer-' + idx, studentId: 'stu', questionId, status: 'AI_GRADED', aiScore: 7,
      ...(idx < 2 ? { questionItemId: 'item-' + (idx + 1), questionItemOrderIndex: idx + 1 } : {}),
    }))
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => ({
      data: url.endsWith('/submissions') ? submissions : { participants: [participant], blueprint },
    }) as never)
    const [student] = await inClassShiftService.listSubmissions('shift')
    expect(student.answers.map(a => a.mainOrderIndex)).toEqual([1, 1, 2])
    expect(student.answers.map(a => a.partTitle)).toEqual(['Listening', 'Listening', 'Writing'])
    expect(student.answers[2].authoringConfigJson).toBe(config)
  })
})
