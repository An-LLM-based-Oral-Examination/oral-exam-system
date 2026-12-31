import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import apiClient from '@/services/api.client'
import { SlotRulesEditor } from '@/components/official-exams/SlotRulesEditor'
import { RoomStudentsModal } from '@/components/examination-officer/RoomStudentsModal'
import { BatchShiftCreatorModal } from '@/components/examination-officer/BatchShiftCreatorModal'
import { ExamPaperAuthoringDialog } from '@/components/official-exams/ExamPaperAuthoringDialog'
import { ClozePassagesEditor } from '@/components/official-exams/ClozePassagesEditor'
import { computeDefaultRequiredExamSets } from '@/components/examination-officer/eoFormatters'
import { createEmptySubItems, emptyQuestion, questionErrors } from '@/lib/examPaperAuthoring'
import { clarifyToastText, userMessage } from '@/lib/userMessage'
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
    expect(screen.getByText(/Bắt buộc phân vai/i)).toBeInTheDocument()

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

  it('#217-🟡5: RoomStudentsModal locks the roster once startTime has passed and never offers past rooms as targets', async () => {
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
    const validRoom3: ExamShift = { ...validRoom2, id: 'shift-valid-3', shiftName: 'Ca 3', roomLab: 'Lab 304' }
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
        shift={validRoom2}
        shifts={[delayedShift, validRoom2, validRoom3, endedShift]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )

    expect(await screen.findByText('SE181001')).toBeInTheDocument()
    const editBtn = screen.getByRole('button', { name: /^Sửa$/i })
    expect(editBtn).toBeEnabled()
    expect(screen.getByRole('button', { name: /^Gỡ$/i })).toBeEnabled()

    // Rooms past their start time must be excluded from transfer target options
    fireEvent.click(editBtn)
    fireEvent.click(
      screen.getByRole('button', { name: 'Chuyển phòng cho sinh viên SE181001' }),
    )
    expect(await screen.findByRole('option', { name: /Lab 304 · Ca 3/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Lab 301 · Ca trễ/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Lab 302 · Ca đã hết giờ/ })).not.toBeInTheDocument()

    // Switching to a delayed unopened shift hides Edit & Remove
    rerender(
      <RoomStudentsModal
        open
        sessionId="session-1"
        shift={delayedShift}
        shifts={[delayedShift, endedShift]}
        onClose={vi.fn()}
        onChanged={vi.fn()}
      />,
    )
    expect(await screen.findByText('SE181001')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Sửa$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Gỡ$/i })).not.toBeInTheDocument()
  })

  it('shows Vietnamese room errors inline and blocks invalid capacity without browser tooltips', () => {
    render(
      <BatchShiftCreatorModal open sessionId="session-1" defaultExamDate="2099-11-20"
        recommendedRooms={1} proctors={[]} examiners={[]} onClose={vi.fn()} onCreated={vi.fn()} />,
    )
    const seats = screen.getByLabelText('Sức chứa phòng 1')
    expect(seats.closest('form')).toHaveAttribute('novalidate')
    for (const value of ['0', '1.5', '41']) {
      fireEvent.change(seats, { target: { value } })
      expect(seats).toHaveAccessibleDescription('Nhập số ghế nguyên từ 1 đến 40.')
    }
    fireEvent.click(screen.getByRole('button', { name: /Tạo Ca \d+ và \d+ phòng/i }))
    expect(screen.getByText('Vui lòng chọn giám thị.')).toBeVisible()
    expect(screen.getByText('Vui lòng chọn giám khảo.')).toBeVisible()
    fireEvent.change(seats, { target: { value: '40' } })
    expect(screen.queryByText(/Nhập số ghế nguyên/)).not.toBeInTheDocument()
    expect(officialExamService.batchOpenShifts).not.toHaveBeenCalled()
  })

  it('shows only the inline time warning and prevents submission until the end follows the start', () => {
    render(
      <BatchShiftCreatorModal
        open
        sessionId="session-1"
        defaultExamDate="2099-11-20"
        recommendedRooms={1}
        proctors={[]}
        examiners={[]}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    )
    const start = screen.getByLabelText(/Giờ bắt đầu nhóm ca/i)
    const end = screen.getByLabelText(/Giờ kết thúc nhóm ca/i)
    const submit = screen.getByRole('button', { name: /Tạo Ca \d+ và \d+ phòng/i })
    fireEvent.change(start, { target: { value: '2099-11-20T10:00' } })
    for (const time of ['09:00', '10:00']) {
      fireEvent.change(end, { target: { value: `2099-11-20T${time}` } })
      expect(submit).toBeDisabled()
      fireEvent.submit(start.closest('form')!)
      expect(screen.getByText('Giờ kết thúc phải sau giờ bắt đầu.')).toBeVisible()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(officialExamService.batchOpenShifts).not.toHaveBeenCalled()
    }
    fireEvent.change(end, { target: { value: '2099-11-20T11:00' } })
    expect(submit).toBeEnabled()
    expect(screen.queryByText('Giờ kết thúc phải sau giờ bắt đầu.')).not.toBeInTheDocument()
  })

  it('#217-🟡7: BatchShiftCreatorModal blocks submitting under 45 minutes and shows advisory warning when shorter than blueprintDurationMinutes', async () => {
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
    expect(preset30Btn).toBeDisabled()

    const preset45Btn = screen.getByRole('button', { name: /45\s*phút|45p/i })
    fireEvent.click(preset45Btn)
    expect(
      screen.getByText(/ngắn hơn khung đề tham chiếu 60 phút/i),
    ).toBeInTheDocument()

    const endTimeInput = screen.getByLabelText(/Giờ kết thúc nhóm ca/i)
    fireEvent.change(endTimeInput, { target: { value: '2099-11-20T08:30' } })

    const submitButton = screen.getByRole('button', { name: /Tạo Ca \d+ và \d+ phòng/i })
    fireEvent.click(submitButton)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /tối thiểu 45 phút/i,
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

  it('P2-B17: BatchShiftCreatorModal clamps initial duration to at least 45 minutes when blueprintDurationMinutes < 45', () => {
    render(
      <BatchShiftCreatorModal
        open
        sessionId="session-1"
        defaultExamDate="2099-11-20"
        recommendedRooms={1}
        blueprintDurationMinutes={30}
        proctors={[{ userId: 'p-1', fullName: 'Giám thị 1' }]}
        examiners={[{ userId: 'e-1', fullName: 'Giám khảo 1' }]}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    )

    const startInput = screen.getByLabelText(/Giờ bắt đầu nhóm ca/i) as HTMLInputElement
    const endInput = screen.getByLabelText(/Giờ kết thúc nhóm ca/i) as HTMLInputElement
    const diffMinutes = (Date.parse(endInput.value) - Date.parse(startInput.value)) / 60_000
    expect(diffMinutes).toBe(45)
    expect(screen.queryByText(/phải tối thiểu 45 phút/i)).not.toBeInTheDocument()
  })

  it('P2-B16: normalizeEligibleCourse maps activeExamStructureDurationMinutes', async () => {
    const actual = await vi.importActual<typeof import('@/services/officialExam.service')>(
      '@/services/officialExam.service',
    )
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: [
        {
          courseId: 'c-1',
          courseCode: 'PEN401',
          courseName: 'Tiếng Anh',
          semesterId: 'sem-1',
          semesterCode: 'FA26',
          activeClassCount: 2,
          eligibleStudentCount: 40,
          maxStudentsPerRoom: 24,
          recommendedRoomCount: 2,
          activeExamStructureId: 'bp-1',
          activeExamStructureName: 'PEN401 Blueprint',
          activeExamStructureDurationMinutes: 35,
          handedOverExamSetCount: 0,
          hasFollowUp: false,
          maxFollowUpQuestions: 0,
          existingSessionId: null,
          existingSessionTitle: null,
          existingSessionStatus: null,
          feSession: null,
          reSession: null,
        },
      ],
    })
    const courses = await actual.officialExamService.getEligibleCourses('sem-1')
    expect(courses[0].activeExamStructureDurationMinutes).toBe(35)
    getSpy.mockRestore()
  })

  it('P2-C09: computeDefaultRequiredExamSets matches BE SetDemand when rooms have pre-assigned tickets', () => {
    const slot1 = {
      startTime: '2027-01-12T08:00:00Z',
      endTime: '2027-01-12T09:00:00Z',
      status: 'scheduled',
    }
    const slot2 = {
      startTime: '2027-01-12T10:00:00Z',
      endTime: '2027-01-12T11:00:00Z',
      status: 'scheduled',
    }
    // 10 candidates total, 6 already assigned in slot1 (room1=6/24, room2=0/24), remaining 4 fill room2 -> peak=6
    expect(
      computeDefaultRequiredExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts: [
          { ...slot1, maxSeats: 24, assignedTicketsCount: 6 },
          { ...slot1, maxSeats: 24, assignedTicketsCount: 0 },
        ],
        eligibleStudentCount: 10,
      }),
    ).toBe(6)
    // 30 candidates, 20 assigned in slot1 (1 room x 24), remaining 10 fill slot2 (1 room x 24) -> 20 + 10 = 30
    expect(
      computeDefaultRequiredExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts: [
          { ...slot1, maxSeats: 24, assignedTicketsCount: 20 },
          { ...slot2, maxSeats: 24, assignedTicketsCount: 0 },
        ],
        eligibleStudentCount: 30,
      }),
    ).toBe(30)
  })

  it.each([
    ['INCIDENT_NOT_OPEN', 'Sự cố này đã được xử lý'],
    ['SYNC_WINDOW_ACTIVE', 'trong thời gian đồng bộ hợp lệ'],
    ['SESSION_RESUME_REQUIRED', 'chờ xác nhận vào lại'],
    ['SESSION_SYNC_ONLY', 'chế độ chỉ đồng bộ bài đã làm'],
    ['EXAM_ENDED', 'Thời gian làm bài'],
    ['SECTION_CLOSED', 'Phần thi này đã kết thúc'],
    ['RESUME_NOT_APPROVED', 'chưa được Khảo thí phê duyệt'],
    ['PENDING_ANSWER_SYNC', 'chưa đồng bộ xong về máy chủ'],
    ['UNRESOLVED_EXAM_INCIDENT', 'còn sự cố phiên thi hoặc đồng bộ'],
  ])('P2-C06: userMessage maps %s cleanly to Vietnamese', (code, expectedSnippet) => {
    expect(userMessage({ detail: code }, 'Lỗi mặc định.')).toContain(expectedSnippet)
    expect(userMessage({ code }, 'Lỗi mặc định.')).toContain(expectedSnippet)
    expect(clarifyToastText(code)).toContain(expectedSnippet)
  })

  it('P2-C08: ClozePassagesEditor removes blanks by index and questionErrors rejects invalid markers', () => {
    function Harness() {
      const [content, setContent] = useState('First [1:_____] and [2:____].')
      const [items, setItems] = useState([
        { ...createEmptySubItems(1)[0], orderIndex: 1, promptText: 'local', expectedAnswer: 'local' },
        { ...createEmptySubItems(1)[0], orderIndex: 2, promptText: 'norm', expectedAnswer: 'norm' },
      ])
      return (
        <>
          <ClozePassagesEditor
            passages={1}
            total={2}
            content={content}
            items={items}
            disabled={false}
            onChange={(nextContent, nextItems) => {
              setContent(nextContent)
              setItems(nextItems)
            }}
          />
          <output data-testid="cloze-out">{content}</output>
        </>
      )
    }

    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ chỗ khuyết 2' }))
    expect(screen.getByTestId('cloze-out')).toHaveTextContent('First [1:_____] and norm.')

    const q = {
      ...emptyQuestion('clo-1', { isEnglishCourse: true, archetypeCode: 'ORAL_CLOZE_READ_ALOUD' }),
      title: 'Cloze',
      content: 'Bad [0:word]',
      sampleAnswer: 'A'.repeat(60),
      items: [
        { ...createEmptySubItems(1)[0], orderIndex: 1, promptText: 'word', expectedAnswer: 'word' },
      ],
    }
    const errors = questionErrors(
      q,
      [],
      null,
      null,
      {
        archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
        itemGroups: [{ code: 'CLOZE', label: 'Đọc từ khuyết', passageCount: 1, count: 1, weight: 1 }],
      },
      { isEnglishCourse: true },
    )
    expect(errors.content).toBeTruthy()
  })
})
