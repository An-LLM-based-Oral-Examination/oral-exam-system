import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SlotRulesEditor } from '@/components/official-exams/SlotRulesEditor'
import { RoomStudentsModal } from '@/components/examination-officer/RoomStudentsModal'
import { BatchShiftCreatorModal } from '@/components/examination-officer/BatchShiftCreatorModal'
import { ExamPaperAuthoringDialog } from '@/components/official-exams/ExamPaperAuthoringDialog'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import { examPreparationService } from '@/services/examPreparation.service'
import type { ExamShift } from '@/types/officialExam.types'
import type { CourseClo } from '@/types/courseClo.types'
import type { ExamAuthoringAssignment, ExamBlueprint, ExamPaper } from '@/types/examPreparation.types'
import type { OfficialBlueprintDto } from '@/types/mf04V3.types'

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessionCandidates: vi.fn(),
    assignTicket: vi.fn(),
    updateTicket: vi.fn(),
    deleteTicket: vi.fn(),
    batchOpenShifts: vi.fn(),
    createShift: vi.fn(),
  },
}))

vi.mock('@/services/proctor.service', () => ({
  proctorService: {
    getShiftAttendance: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    createPaper: vi.fn(),
    savePaper: vi.fn(),
    archiveDraftPaper: vi.fn(),
    createQuestion: vi.fn(),
    submitAssignment: vi.fn(),
    duplicates: vi.fn(),
    availableQuestions: vi.fn(),
    history: vi.fn(),
  },
}))

vi.mock('@/services/question.service', () => ({
  questionService: {
    getQuestions: vi.fn(),
    getQuestionById: vi.fn(),
    generateFromClo: vi.fn(),
    uploadQuestionImage: vi.fn(),
  },
}))

describe('MF-04 Prep & Setup Audit Regressions (FE)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
  })

  it('#217-🟡6: SlotRulesEditor checks archetypeCode for custom AI_ROLEPLAY and STIMULUS_MULTI_ORAL question types', () => {
    const { rerender, container } = render(
      <SlotRulesEditor
        code="CUSTOM_RP"
        archetypeCode="AI_ROLEPLAY"
        groups={[]}
        roles={null}
        onGroups={vi.fn()}
        onRoles={vi.fn()}
      />,
    )
    expect(screen.getByText(/Bắt buộc vai sinh viên và vai giám khảo AI/i)).toBeInTheDocument()

    rerender(
      <SlotRulesEditor
        code="CUSTOM_MULTI"
        archetypeCode="STIMULUS_MULTI_ORAL"
        groups={[]}
        roles={null}
        onGroups={vi.fn()}
        onRoles={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: /\+ Thêm nhóm/i })).toBeInTheDocument()

    rerender(
      <SlotRulesEditor
        code="CUSTOM_STD"
        archetypeCode="ORAL_STANDARD"
        groups={[]}
        roles={null}
        onGroups={vi.fn()}
        onRoles={vi.fn()}
      />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('#217-🟡5: RoomStudentsModal allows edit/remove on delayed unopened shift before endTime and locks once ended', async () => {
    const delayedShift: ExamShift = {
      id: 'shift-delayed',
      sessionId: 'session-1',
      shiftName: 'Ca trễ',
      roomLab: 'Lab 301',
      startTime: '2020-01-01T08:00:00Z',
      endTime: '2099-11-20T10:00:00Z',
      proctorUserId: 'p-1',
      examinerUserId: 'e-1',
      examinerName: 'GV 1',
      proctorName: 'GT 1',
      status: 'scheduled',
      isExamPublished: false,
      maxSeats: 24,
      assignedTicketsCount: 1,
      remainingSeats: 23,
    }
    const validRoom2: ExamShift = {
      ...delayedShift,
      id: 'shift-valid-2',
      shiftName: 'Ca 2',
      roomLab: 'Lab 303',
      startTime: '2099-11-20T08:00:00Z',
      endTime: '2099-11-20T10:00:00Z',
    }
    const endedShift: ExamShift = {
      ...delayedShift,
      id: 'shift-ended',
      shiftName: 'Ca đã hết giờ',
      roomLab: 'Lab 302',
      endTime: '2020-01-01T10:00:00Z',
    }

    vi.mocked(proctorService.getShiftAttendance).mockResolvedValue({
      shiftId: 'shift-delayed',
      shiftName: 'Ca trễ',
      roomLab: 'Lab 301',
      shiftStatus: 'scheduled',
      startTime: delayedShift.startTime,
      endTime: delayedShift.endTime,
      totalSeats: 24,
      assignedTicketsCount: 1,
      checkedInCount: 0,
      inProgressCount: 0,
      submittedCount: 0,
      suspendedCount: 0,
      seats: [
        {
          seatNumber: 1,
          isOccupied: true,
          ticketId: 'ticket-delayed',
          studentId: 'stu-1',
          studentCode: 'SE181001',
          fullName: 'Nguyễn Văn A',
          ipAddress: null,
          status: 'SCHEDULED',
          deviceId: null,
          examSetId: null,
          setCode: null,
          examCode: null,
          isCheckedIn: false,
          isSuspended: false,
          suspensionReason: null,
          checkedInAt: null,
          submittedAt: null,
          violationCount: 0,
        },
      ],
    })
    vi.mocked(officialExamService.getSessionCandidates).mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      totalCount: 1,
      allocatedCount: 1,
      unallocatedCount: 0,
      pageNumber: 1,
      pageSize: 50,
      items: [],
    })

    const { rerender } = render(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={delayedShift}
        shifts={[delayedShift, validRoom2, endedShift]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )

    expect(await screen.findByText('SE181001')).toBeInTheDocument()
    const editBtn = screen.getByRole('button', { name: /^Sửa$/i })
    expect(editBtn).toBeEnabled()
    expect(screen.getByRole('button', { name: /^Gỡ$/i })).toBeEnabled()

    // Ended shift must be excluded from transfer target options
    fireEvent.click(editBtn)
    const select = screen.getByLabelText(/Chuyển phòng/i)
    const optionValues = Array.from(select.querySelectorAll('option')).map((opt) => opt.value)
    expect(optionValues).toEqual(['shift-delayed', 'shift-valid-2'])

    // Switching to an ended unopened shift hides Edit & Remove
    rerender(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={endedShift}
        shifts={[delayedShift, endedShift]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )
    expect(await screen.findByText('SE181001')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Sửa$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Gỡ$/i })).not.toBeInTheDocument()
  })

  it('#217-🟡7: BatchShiftCreatorModal blocks submitting when shift duration is shorter than blueprintDurationMinutes', async () => {
    render(
      <BatchShiftCreatorModal
        open
        sessionId="session-1"
        defaultExamDate="2099-11-20"
        recommendedRooms={1}
        blueprintDurationMinutes={60}
        proctors={[{ userId: 'p-1', fullName: 'Giám thị 1' }]}
        examiners={[{ userId: 'e-1', fullName: 'Giám khảo 1' }]}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    )

    const preset30Btn = screen.getByRole('button', { name: /30\s*phút|30p/i })
    fireEvent.click(preset30Btn)

    const submitButton = screen.getByRole('button', { name: /Mở \d+ phòng thi/i })
    fireEvent.click(submitButton)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /ngắn hơn thời lượng Khung đề thi \(60 phút\)/i,
    )
    expect(officialExamService.batchOpenShifts).not.toHaveBeenCalled()
    expect(officialExamService.createShift).not.toHaveBeenCalled()
  })

  it('#217-🔴1: ExamPaperAuthoringDialog does not demand parent audioObjectKey for custom AUDIO_PROMPT_ORAL slot', async () => {
    const clos: CourseClo[] = [
      {
        id: 'clo-1',
        courseId: 'course-1',
        cloCode: 'CLO1',
        description: 'Listening response',
        bloomLevel: 'Apply',
        orderIndex: 1,
        isActive: true,
        createdAt: '2026-01-01',
      },
    ]
    const blueprint: ExamBlueprint = {
      id: 'struct-1',
      name: 'Khung đề nghe',
      totalQuestions: 1,
      durationMinutes: 30,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
      cloIds: ['clo-1'],
    }
    const officialBlueprint: OfficialBlueprintDto = {
      id: 'struct-1',
      courseId: 'course-1',
      courseCode: 'ENW492',
      name: 'Khung đề nghe',
      structureKind: 'OFFICIAL',
      version: 1,
      parentStructureId: null,
      totalQuestions: 1,
      easyCount: 0,
      mediumCount: 1,
      hardCount: 0,
      durationMinutes: 30,
      requiredSetCount: 1,
      isActive: true,
      isReferenced: false,
      createdBy: 'head-1',
      createdAt: '2026-01-01',
      sections: [
        {
          id: 'sec-1',
          orderIndex: 1,
          title: 'Phần 1',
          description: null,
          durationMinutes: 30,
          hasStrictSlotTimers: false,
          allowSlotCarryOver: false,
          slots: [
            {
              id: 'slot-1',
              sectionId: 'sec-1',
              slotOrderInSection: 1,
              globalOrderIndex: 1,
              questionTypeId: 'qt-custom-audio',
              questionTypeCode: 'LISTEN_CUSTOM',
              questionTypeName: 'Nghe hỏi đáp tùy biến',
              archetypeCode: 'AUDIO_PROMPT_ORAL',
              cloId: 'clo-1',
              cloCode: 'CLO1',
              difficulty: 'medium',
              bloomLevel: 'Apply',
              maxPoints: 10,
              inputMode: 'VoiceOnly',
              transcriptBufferSeconds: null,
              hasFollowUp: false,
              maxFollowUpQuestions: 0,
              durationSeconds: null,
              prepSeconds: null,
              minSubItems: 1,
              maxSubItems: 2,
              contextSourceSlotId: null,
              contextSourceGlobalOrderIndex: null,
              gradingMode: 'TRANSCRIPT_RUBRIC',
              maxAudioPlays: 2,
              allowNotepad: false,
              keepStimulusVisible: true,
              itemGroups: null,
              roleplayRules: null,
            },
          ],
        },
      ],
    }
    const assignment: ExamAuthoringAssignment = {
      id: 'assign-1',
      lecturerId: 'lec-1',
      lecturerName: 'GV 1',
      structureId: 'struct-1',
      setCount: 1,
      deadline: '2099-12-31T10:00:00Z',
      notes: '',
      assignedAt: '2026-10-01',
      blueprint,
      draft: 1,
      pending: 0,
      needsRevision: 0,
      rejected: 0,
      approved: 0,
      handedOver: 0,
    }
    const paper: ExamPaper = {
      id: 'paper-1',
      assignmentId: 'assign-1',
      structureId: 'struct-1',
      courseId: 'course-1',
      sessionId: 'sess-1',
      createdBy: 'lec-1',
      setCode: 'ENW492-SET-01',
      status: 'DRAFT',
      reviewNotes: null,
      submittedAt: null,
      approvedAt: null,
      handedOverAt: null,
      generatedAt: '2026-10-01',
      isSampleSet: false,
      isActive: true,
      questions: [
        {
          questionId: 'q-1',
          sourceQuestionId: null,
          orderIndex: 1,
          structureSlotId: 'slot-1',
          title: 'Nghe và trả lời câu hỏi ngắn',
          content: 'Nghe từng đoạn âm thanh và trả lời ngắn gọn.',
          sampleAnswer:
            'Đáp án mẫu chi tiết cho câu hỏi nghe hỏi đáp nhằm đảm bảo vượt qua ngưỡng tối thiểu năm mươi ký tự.',
          difficulty: 'medium',
          bloomLevel: 'Apply',
          cloId: 'clo-1',
          questionTypeId: 'qt-custom-audio',
          archetypeCode: 'AUDIO_PROMPT_ORAL',
          imageUrl: null,
          imageDescription: null,
          audioObjectKey: null,
          hasAudio: false,
          source: 'manual',
          rubricName: 'Rubric Audio',
          totalMaxScore: 10,
          criteria: [
            {
              name: 'Nội dung',
              maxScore: 5,
              weight: 0.5,
              bloomLevel: 'Apply',
              orderIndex: 1,
              description: 'Đầy đủ ý chính',
            },
            {
              name: 'Phát âm và diễn đạt',
              maxScore: 5,
              weight: 0.5,
              bloomLevel: 'Apply',
              orderIndex: 2,
              description: 'Trình bày rõ ràng, tự nhiên',
            },
          ],
          items: [
            {
              id: 'item-1',
              orderIndex: 1,
              promptText: 'Câu hỏi nghe 1',
              expectedAnswer: 'Ý trả lời mẫu cho câu 1',
              scoringNotes: null,
              internalWeight: 1,
              promptTtsAudioKey: 'tts/custom-item-1.mp3',
            },
          ],
        },
      ],
    }

    vi.mocked(examPreparationService.availableQuestions).mockResolvedValue([])
    vi.mocked(examPreparationService.savePaper).mockResolvedValue({ id: paper.id })

    const onSaved = vi.fn()
    render(
      <ExamPaperAuthoringDialog
        preparation={{ courseId: 'course-1', courseCode: 'ENW492', title: 'FE ENW492', sessionId: 'sess-1' }}
        assignment={assignment}
        blueprint={blueprint}
        officialBlueprint={officialBlueprint}
        clos={clos}
        paper={paper}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Lưu bản nháp/i }))

    await waitFor(() => {
      expect(examPreparationService.savePaper).toHaveBeenCalledTimes(1)
    })
    expect(
      screen.queryByText(/Vị trí này yêu cầu đính kèm tệp âm thanh bài nghe \(Audio R2\)\./i),
    ).not.toBeInTheDocument()
  })
})
