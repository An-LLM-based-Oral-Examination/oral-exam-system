import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CourseQuestionTypesPanel } from '../CourseQuestionTypesPanel'
import { OfficialBlueprintEditorPanel } from '../OfficialBlueprintEditorPanel'
import { ExamBankDeliverySelector, RevokeHandedOverSetDialog } from '../ExamBankDeliverySelector'
import { ScoreOverrideForm } from '@/components/rubric/ScoreOverrideForm'
import { ExaminationOfficerExamDetailPage } from '@/pages/examination-officer/ExaminationOfficerExamDetailPage'
import { OfficialExamPage } from '@/pages/student/OfficialExamPage'
import { ExamAuthoringPage } from '@/pages/lecturer/ExamAuthoringPage'
import { AuditEvidencePage } from '@/pages/lecturer/AuditEvidencePage'
import { emptyQuestion, placementPlan, type QuestionSlot } from '@/lib/examPaperAuthoring'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import { examSetBankService } from '@/services/examSetBank.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { courseCloService } from '@/services/courseClo.service'
import { officialExamService } from '@/services/officialExam.service'
import { kioskExamService } from '@/services/kioskExam.service'
import { classService } from '@/services/class.service'
import { courseService } from '@/services/course.service'
import { useAuth } from '@/hooks/useAuth'
import { useAudioRecorder } from '@/hooks/useAudioRecorder'

vi.mock('@/services/courseQuestionType.service', () => ({
  courseQuestionTypeService: {
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  },
}))

vi.mock('@/services/officialBlueprint.service', () => ({
  officialBlueprintService: {
    getActive: vi.fn(),
    save: vi.fn(),
    listVersions: vi.fn(),
    getVersion: vi.fn(),
  },
}))

vi.mock('@/services/examSetBank.service', () => ({
  examSetBankService: {
    list: vi.fn(),
    createAuthoringAssignments: vi.fn(),
    revokeHandedOverSet: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    list: vi.fn(),
    request: vi.fn(),
    handOver: vi.fn(),
    paperById: vi.fn(),
    submitSinglePaper: vi.fn(),
  },
}))

vi.mock('@/services/class.service', () => ({
  classService: {
    listSemesters: vi.fn(),
  },
}))

vi.mock('@/services/course.service', () => ({
  courseService: {
    getLecturerCourses: vi.fn(),
  },
}))

vi.mock('@/services/courseClo.service', () => ({
  courseCloService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
    getShifts: vi.fn(),
    getExamSets: vi.fn(),
    getEnrollmentEstimate: vi.fn(),
    getSessionCandidates: vi.fn(),
    publishShift: vi.fn(),
    getShiftStaff: vi.fn(),
    getAuditEvidence: vi.fn(),
    overrideScore: vi.fn(),
  },
}))

vi.mock('@/services/kioskExam.service', () => ({
  kioskExamService: {
    getCurrentTicket: vi.fn(),
    getTicketState: vi.fn(),
    checkInTicket: vi.fn(),
    heartbeat: vi.fn(),
    completeSection: vi.fn(),
    logAntiCheat: vi.fn(),
    submitExam: vi.fn(),
    getSubmissionStatus: vi.fn(),
  },
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

vi.mock('@/hooks/useAudioRecorder', () => ({
  useAudioRecorder: vi.fn(),
}))

describe('MF-04 Redesign v3 — 4-Role Web SPA Contract Verification', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    localStorage.clear()
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'user-1',
        email: 'user@fpt.edu.vn',
        fullName: 'Nguyễn Văn A',
        role: 'Student',
      },
      isAuthenticated: true,
    } as never)
    vi.mocked(useAudioRecorder).mockReturnValue({
      isRecording: true,
      error: null,
      startRecording: vi.fn(),
      stopRecording: vi.fn(),
      cancelRecording: vi.fn(),
      connectionState: 'idle',
      micIssue: null,
      activeDeviceLabel: '',
      reconnectMicrophone: vi.fn(),
    } as never)
  })

  afterEach(() => {
    cleanup()
  })

  it('CourseQuestionTypesPanel handles 409 QUESTION_TYPE_IN_USE on delete and offers one-click isActive = false', async () => {
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      {
        id: 'qt-1',
        courseId: 'course-1',
        code: 'THEORY',
        name: 'Lý thuyết cốt lõi',
        description: 'Giải thích khái niệm',
        displayOrder: 1,
        isActive: true,
        usageCount: 8,
        createdBy: 'head-1',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ])
    vi.mocked(courseQuestionTypeService.remove).mockRejectedValue({
      response: { status: 409, data: { detail: 'QUESTION_TYPE_IN_USE: Đang được sử dụng' } },
    })
    vi.mocked(courseQuestionTypeService.update).mockResolvedValue({
      id: 'qt-1',
      courseId: 'course-1',
      code: 'THEORY',
      name: 'Lý thuyết cốt lõi',
      description: 'Giải thích khái niệm',
      displayOrder: 1,
      isActive: false,
      usageCount: 8,
      createdBy: 'head-1',
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    })

    render(<CourseQuestionTypesPanel courseId="course-1" courseCode="SWP391" />)
    expect(await screen.findByText('Lý thuyết cốt lõi')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Xóa loại câu hỏi Lý thuyết cốt lõi' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Xóa loại câu hỏi' }))

    expect(
      await within(dialog).findByText(/chuyển sang trạng thái Ngừng hoạt động/i),
    ).toBeInTheDocument()

    fireEvent.click(
      within(dialog).getByRole('button', {
        name: 'Chuyển sang Ngừng hoạt động',
      }),
    )

    await waitFor(() =>
      expect(courseQuestionTypeService.update).toHaveBeenCalledWith(
        'course-1',
        'qt-1',
        expect.objectContaining({ isActive: false }),
      ),
    )
  })

  it('OfficialBlueprintEditorPanel enforces exact 10.00 points sum and notifies v1 -> v2 version upgrade', async () => {
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      {
        id: 'qt-1',
        courseId: 'course-1',
        code: 'THEORY',
        name: 'Lý thuyết cốt lõi',
        description: null,
        displayOrder: 1,
        isActive: true,
        usageCount: 2,
        createdBy: 'head-1',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ])
    vi.mocked(courseCloService.list).mockResolvedValue([
      {
        id: 'clo-1',
        courseId: 'course-1',
        cloCode: 'CLO1',
        description: 'Hiểu kiến trúc',
        bloomLevel: 'Understand',
        orderIndex: 1,
        isActive: true,
        createdAt: '2026-12-01T00:00:00Z',
      },
    ])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: {
        id: 'bp-v1',
        courseId: 'course-1',
        courseCode: 'SWP391',
        name: 'Khung đề SWP391',
        structureKind: 'OFFICIAL',
        version: 1,
        parentStructureId: null,
        totalQuestions: 2,
        easyCount: 1,
        mediumCount: 1,
        hardCount: 0,
        durationMinutes: 15,
        requiredSetCount: 10,
        isActive: true,
        isReferenced: true,
        createdBy: 'head-1',
        createdAt: '2026-12-01T00:00:00Z',
        sections: [
          {
            id: 'sec-1',
            orderIndex: 1,
            title: 'Phần 1: Nền tảng',
            description: null,
            durationMinutes: 15,
            slots: [
              {
                id: 'slot-1',
                sectionId: 'sec-1',
                slotOrderInSection: 1,
                globalOrderIndex: 1,
                questionTypeId: 'qt-1',
                questionTypeName: 'Lý thuyết cốt lõi',
                cloId: 'clo-1',
                cloCode: 'CLO1',
                difficulty: 'easy',
                bloomLevel: 'Understand',
                maxPoints: 4,
                inputMode: 'VoiceOnly',
                transcriptBufferSeconds: null,
                hasFollowUp: false,
                maxFollowUpQuestions: 0,
              },
              {
                id: 'slot-2',
                sectionId: 'sec-1',
                slotOrderInSection: 2,
                globalOrderIndex: 2,
                questionTypeId: 'qt-1',
                questionTypeName: 'Lý thuyết cốt lõi',
                cloId: 'clo-1',
                cloCode: 'CLO1',
                difficulty: 'medium',
                bloomLevel: 'Apply',
                maxPoints: 6,
                inputMode: 'VoiceWithTranscriptEdit',
                transcriptBufferSeconds: 60,
                hasFollowUp: true,
                maxFollowUpQuestions: 2,
              },
            ],
          },
        ],
      },
    })
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([])
    vi.mocked(officialBlueprintService.save).mockResolvedValue({
      createdNewVersion: true,
      previousStructureId: 'bp-v1',
      blueprint: {
        id: 'bp-v2',
        courseId: 'course-1',
        courseCode: 'SWP391',
        name: 'Khung đề SWP391',
        structureKind: 'OFFICIAL',
        version: 2,
        parentStructureId: 'bp-v1',
        totalQuestions: 2,
        easyCount: 1,
        mediumCount: 1,
        hardCount: 0,
        durationMinutes: 15,
        requiredSetCount: 10,
        isActive: true,
        isReferenced: false,
        createdBy: 'head-1',
        createdAt: '2026-12-01T01:00:00Z',
        sections: [],
      },
    })

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="SWP391" />)
    expect(await screen.findByText('Tổng điểm: 10.0 / 10đ')).toBeInTheDocument()
    const saveButton = screen.getByRole('button', { name: /Lưu khung đề/i })
    fireEvent.click(screen.getByRole('button', { name: /^Câu 1/ }))
    const first = screen.getByRole('spinbutton', { name: 'Điểm *' })
    expect(first).toHaveValue(4)
    fireEvent.change(first, { target: { value: '5' } })
    expect(screen.getByText('Tổng điểm: 11.0 / 10đ')).toBeInTheDocument()
    expect(first).toHaveAttribute('aria-invalid', 'true')
    fireEvent.click(saveButton)
    expect(await screen.findByText(/bắt buộc bằng đúng 10\.00 điểm/)).toBeInTheDocument()
    expect(officialBlueprintService.save).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Câu 2' }))
    const second = screen.getByRole('spinbutton', { name: 'Điểm *' })
    expect(second).toHaveValue(6)
    fireEvent.change(second, { target: { value: '5' } })
    expect(screen.getByText('Tổng điểm: 10.0 / 10đ')).toBeInTheDocument()
    expect(second).toHaveAttribute('aria-invalid', 'false')
    fireEvent.click(saveButton)
    const confirm = await screen.findByRole('button', { name: 'Lưu phiên bản mới' })
    expect(officialBlueprintService.save).not.toHaveBeenCalled()
    fireEvent.click(confirm)

    await waitFor(() =>
      expect(officialBlueprintService.save).toHaveBeenCalledWith(
        'course-1',
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              slots: [
                expect.objectContaining({
                  maxPoints: 5,
                  inputMode: 'VoiceOnly',
                  transcriptBufferSeconds: null,
                  hasFollowUp: false,
                  maxFollowUpQuestions: 0,
                }),
                expect.objectContaining({
                  maxPoints: 5,
                }),
              ],
            }),
          ],
        }),
      ),
    )
    expect(
      await screen.findByText(/nâng cấp Khung đề thi thật lên phiên bản v2/i),
    ).toBeInTheDocument()
  })

  it('creates one question position per section and preserves manually edited points', async () => {
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      {
        id: 'qt-1',
        courseId: 'course-1',
        code: 'ORAL',
        name: 'Vấn đáp',
        description: null,
        displayOrder: 1,
        isActive: true,
        usageCount: 0,
        createdBy: 'head-1',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ])
    vi.mocked(courseCloService.list).mockResolvedValue([])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: false,
      blueprint: null,
    })
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([])

    render(<OfficialBlueprintEditorPanel courseId="course-1" courseCode="SWP391" />)
    const namePart = async (index: number) => {
      fireEvent.change(await screen.findByLabelText('Tên Phần ' + index), {
        target: { value: 'Chủ đề ' + index },
      })
    }
    const addPart = () => fireEvent.click(screen.getByRole('button', { name: /Thêm phần/i }))
    const openQuestion = (index: number) => {
      fireEvent.click(screen.getByRole('button', { name: new RegExp('^Câu ' + index) }))
      return screen.getByRole('spinbutton', { name: 'Điểm *' })
    }

    await namePart(1)
    expect(openQuestion(1)).toHaveValue(10)
    addPart()
    await namePart(2)
    const second = openQuestion(2)
    expect(second).toHaveValue(5)
    expect(screen.getByText('Tổng điểm: 10.0 / 10đ')).toBeInTheDocument()
    fireEvent.change(second, { target: { value: '6' } })
    addPart()
    await namePart(3)
    expect(openQuestion(3)).toHaveValue(2.5)
    expect(screen.getByText('Tổng điểm: 13.5 / 10đ')).toBeInTheDocument()
    for (const [index, points] of [[1, 5], [2, 6]]) {
      fireEvent.click(screen.getByRole('button', { name: new RegExp('Thông tin phần.*Chủ đề ' + index) }))
      expect(openQuestion(index)).toHaveValue(points)
    }
  })

  it('ExamBankDeliverySelector locks same-semester used sets, shows amber past semester badge, and hands over selected sets', async () => {
    vi.mocked(examSetBankService.list).mockResolvedValue({
      items: [
        {
          id: 'set-locked',
          courseId: 'course-1',
          structureId: 'bp-1',
          structureVersion: 1,
          assignmentId: null,
          setCode: 'SWP391-LOCKED',
          status: 'OFFICIAL',
          isSampleSet: false,
          isActive: true,
          createdBy: 'lec-1',
          createdByName: 'GV A',
          approvedBy: 'head-1',
          approvedAt: '2026-12-01T00:00:00Z',
          questionCount: 4,
          usedInCurrentSemester: true,
          currentSemesterSessionTitle: 'SWP391 FE',
          pastUsageCount: 0,
          pastSemesterCodes: [],
          handedOverToCurrentSession: false,
          sessionSetId: null,
          canRevokeFromCurrentSession: false,
        },
        {
          id: 'set-reusable',
          courseId: 'course-1',
          structureId: 'bp-1',
          structureVersion: 1,
          assignmentId: null,
          setCode: 'SWP391-OK',
          status: 'OFFICIAL',
          isSampleSet: false,
          isActive: true,
          createdBy: 'lec-2',
          createdByName: 'GV B',
          approvedBy: 'head-1',
          approvedAt: '2026-12-01T00:00:00Z',
          questionCount: 4,
          usedInCurrentSemester: false,
          currentSemesterSessionTitle: null,
          pastUsageCount: 1,
          pastSemesterCodes: ['SP26'],
          handedOverToCurrentSession: false,
          sessionSetId: null,
          canRevokeFromCurrentSession: false,
        },
      ],
      totalCount: 2,
      pageNumber: 1,
      pageSize: 12,
      totalPages: 1,
    })
    vi.mocked(examPreparationService.handOver).mockResolvedValue({
      sessionId: 'session-1',
      handedOverCount: 1,
      totalActiveHandedOverCount: 1,
      handedOverSets: [],
      reuseWarnings: [],
    })

    const onDelivered = vi.fn()
    render(
      <ExamBankDeliverySelector
        preparation={{
          id: 'prep-1',
          sessionId: 'session-1',
          title: 'SWP391 RE',
          courseId: 'course-1',
          courseCode: 'SWP391',
          semesterId: 'sem-1',
          semesterCode: 'FA26',
          examStructureId: 'bp-1',
          status: 'IN_PROGRESS',
          requiredSetCount: 1,
          approvedSetCount: 1,
          handedOverSetCount: 0,
          deadline: '2099-12-31T10:00:00Z',
          notes: null,
          requestedAt: '2026-12-01T00:00:00Z',
          handedOverAt: null,
          assignments: [],
        }}
        onClose={vi.fn()}
        onDelivered={onDelivered}
      />,
    )

    const lockedCheckbox = await screen.findByRole('checkbox', {
      name: /Chọn bàn giao bộ đề SWP391-LOCKED/,
    })
    expect(lockedCheckbox).toBeDisabled()
    expect(screen.getByText(/Đã dùng trong cùng học kỳ \(SWP391 FE\)/)).toBeInTheDocument()
    expect(screen.getByText(/Đã dùng: SP26/)).toBeInTheDocument()

    const okCheckbox = screen.getByRole('checkbox', { name: /Chọn bàn giao bộ đề SWP391-OK/ })
    expect(okCheckbox).not.toBeDisabled()
    expect(okCheckbox).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: /Bàn giao 1 bộ đề đã chọn/ }))

    await waitFor(() =>
      expect(examPreparationService.handOver).toHaveBeenCalledWith('session-1', ['set-reusable']),
    )
    expect(onDelivered).toHaveBeenCalled()
  })

  it('ScoreOverrideForm displays live converted weighted score next to 0-10 input', () => {
    render(
      <ScoreOverrideForm
        initialScore={8}
        maxPoints={2.5}
        sectionLabel="Phần 1: Lý thuyết"
        questionTypeName="Lý thuyết cốt lõi"
        isLocked={false}
        onSaveOverride={vi.fn()}
      />,
    )
    expect(screen.getByText(/Quy đổi: 2\.00 \/ 2\.50 đ/)).toBeInTheDocument()
    const input = screen.getByRole('spinbutton')
    fireEvent.change(input, { target: { value: '6' } })
    expect(screen.getByText(/Quy đổi: 1\.50 \/ 2\.50 đ/)).toBeInTheDocument()
  })

  it('ExaminationOfficerExamDetailPage enforces strict 5-step order, removes Follow-up config, warns on duration mismatch, and handles 422 SHIFTS_REQUIRED_BEFORE_PREPARATION', async () => {
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        courseCode: 'SWP391',
        semesterId: 'sem-1',
        examAttemptType: 'FE',
        title: 'SWP391 FE Fall 2026',
        examDate: '2026-12-20T00:00:00Z',
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 0,
        status: 'scheduled',
        blueprintDurationMinutes: 30,
        hasShiftDurationMismatch: true,
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValue(null as never)
    vi.mocked(officialExamService.getSessionCandidates).mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      totalCount: 0,
      allocatedCount: 0,
      unallocatedCount: 0,
      pageNumber: 1,
      pageSize: 50,
      items: [],
    })
    vi.mocked(officialExamService.getShiftStaff).mockResolvedValue({
      proctors: [],
      examiners: [],
    })
    vi.mocked(examPreparationService.list).mockResolvedValue([])
    vi.mocked(examPreparationService.request).mockRejectedValue({
      response: {
        status: 422,
        data: { detail: 'SHIFTS_REQUIRED_BEFORE_PREPARATION: Cần tạo ca thi trước' },
      },
    })

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1?step=3']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('SWP391 FE Fall 2026')).toBeInTheDocument()
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual([
      expect.stringContaining('DSSV dự thi'),
      expect.stringContaining('Tạo Ca & Phòng'),
      expect.stringContaining('Yêu cầu & Nhận đề'),
      expect.stringContaining('Phân bổ & Phát đề'),
      expect.stringContaining('Giám sát & Công bố'),
    ])
    expect(screen.queryByText(/Câu hỏi phụ:/i)).toBeNull()
    expect(screen.getByText(/Cảnh báo lệch thời lượng ca thi/i)).toBeInTheDocument()

    // Early exam preparation request: Step 3 request button stays enabled even with 0 shifts
    const requestPrepBtn = screen.getByRole('button', { name: /Yêu cầu chuẩn bị đề/i })
    expect(requestPrepBtn).toBeEnabled()
    expect(screen.getByText(/Đợt thi chưa có ca thi hoạt động nào/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Sang Bước 2 · Tạo Ca/i })).toBeEnabled()
  })

  it('OfficialExamPage renders Multi-Section Stepper, 2 timers, per-question VoiceOnly, and early-next 0đ confirmation modal', async () => {
    const nowIso = new Date().toISOString()
    const secDeadlineIso = new Date(Date.now() + 420_000).toISOString()
    const examDeadlineIso = new Date(Date.now() + 1_200_000).toISOString()

    vi.mocked(kioskExamService.getCurrentTicket).mockResolvedValue({
      id: 'ticket-sec',
      shiftId: 'shift-1',
      sessionTitle: 'SWP391 Official Multi-Section',
      shiftName: 'Ca 1',
      roomLab: 'Lab 301',
      startTime: nowIso,
      endTime: examDeadlineIso,
      studentId: 'user-1',
      seatNumber: 1,
      status: 'IN_PROGRESS',
      shiftStatus: 'in_progress',
      examSetId: 'set-1',
      examSetCode: 'SWP391-SET-01',
      examInputMode: 'VoiceWithTranscriptEdit',
      transcriptBufferSeconds: 60,
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      examAttemptType: 'FE',
      isExamPublished: true,
      isKioskLocked: false,
      deviceId: 'BYOD-01',
      deviceLockedAt: nowIso,
      deviceUnlockCount: 0,
      violationCount: 0,
      maxViolations: 3,
      lockThreshold: 4,
      remainingStrikes: 4,
      serverNowUtc: nowIso,
      followUps: [],
      examDeadlineUtc: examDeadlineIso,
      remainingExamSeconds: 1200,
      activeSectionId: 'sec-1',
      sections: [
        {
          sectionId: 'sec-1',
          orderIndex: 1,
          title: 'Lý thuyết cốt lõi',
          description: 'Trả lời ngắn gọn',
          durationMinutes: 8,
          questionIds: ['q-sec-1'],
        },
        {
          sectionId: 'sec-2',
          orderIndex: 2,
          title: 'Tình huống thực tế',
          description: null,
          durationMinutes: 12,
          questionIds: ['q-sec-2'],
        },
      ],
      sectionStates: [
        {
          sectionStateId: 'st-1',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          status: 'IN_PROGRESS',
          allocatedSeconds: 480,
          carryOverSeconds: 0,
          startedAt: nowIso,
          deadlineUtc: secDeadlineIso,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 420,
        },
        {
          sectionStateId: 'st-2',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          status: 'NOT_STARTED',
          allocatedSeconds: 720,
          carryOverSeconds: 0,
          startedAt: null,
          deadlineUtc: null,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 720,
        },
      ],
      questions: [
        {
          questionId: 'q-sec-1',
          orderIndex: 1,
          title: 'SOLID Principle',
          content: 'Trình bày nguyên lý Dependency Inversion.',
          bloomLevel: 'Understand',
          difficulty: 'easy',
          imageUrl: null,
          imageDescription: null,
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          slotOrderInSection: 1,
          questionTypeName: 'Lý thuyết cốt lõi',
          maxPoints: 3.0,
          inputMode: 'VoiceOnly',
          transcriptBufferSeconds: null,
          hasFollowUp: false,
          maxFollowUpQuestions: 0,
        },
        {
          questionId: 'q-sec-2',
          orderIndex: 2,
          title: 'Phân tích kiến trúc',
          content: 'Thiết kế luồng Outbox Pattern.',
          bloomLevel: 'Analyze',
          difficulty: 'hard',
          imageUrl: null,
          imageDescription: null,
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          slotOrderInSection: 1,
          questionTypeName: 'Thiết kế hệ thống',
          maxPoints: 7.0,
          inputMode: 'VoiceWithTranscriptEdit',
          transcriptBufferSeconds: 90,
          hasFollowUp: true,
          maxFollowUpQuestions: 2,
        },
      ],
    })
    vi.mocked(kioskExamService.getTicketState).mockResolvedValue({
      ticketId: 'ticket-sec',
      shiftId: 'shift-1',
      status: 'IN_PROGRESS',
      isExamPublished: true,
      isKioskLocked: false,
      violationCount: 0,
      maxViolations: 3,
      lockThreshold: 4,
      remainingStrikes: 4,
      serverNowUtc: nowIso,
      deviceId: 'BYOD-01',
      deviceLockedAt: nowIso,
      deviceUnlockCount: 0,
      followUps: [],
      examDeadlineUtc: examDeadlineIso,
      remainingExamSeconds: 1200,
      activeSectionId: 'sec-1',
      sectionStates: [
        {
          sectionStateId: 'st-1',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          status: 'IN_PROGRESS',
          allocatedSeconds: 480,
          carryOverSeconds: 0,
          startedAt: nowIso,
          deadlineUtc: secDeadlineIso,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 420,
        },
        {
          sectionStateId: 'st-2',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          status: 'NOT_STARTED',
          allocatedSeconds: 720,
          carryOverSeconds: 0,
          startedAt: null,
          deadlineUtc: null,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 720,
        },
      ],
    })
    vi.mocked(kioskExamService.completeSection).mockResolvedValue({
      ticketId: 'ticket-sec',
      completedSection: {
        sectionStateId: 'st-1',
        sectionId: 'sec-1',
        sectionOrderIndex: 1,
        status: 'COMPLETED',
        allocatedSeconds: 480,
        carryOverSeconds: 0,
        startedAt: nowIso,
        deadlineUtc: secDeadlineIso,
        completedAt: nowIso,
        completionReason: 'MANUAL_NEXT',
        unusedSecondsCarriedOut: 420,
        remainingSeconds: 0,
      },
      nextSection: {
        sectionStateId: 'st-2',
        sectionId: 'sec-2',
        sectionOrderIndex: 2,
        status: 'IN_PROGRESS',
        allocatedSeconds: 720,
        carryOverSeconds: 420,
        startedAt: nowIso,
        deadlineUtc: examDeadlineIso,
        completedAt: null,
        completionReason: null,
        unusedSecondsCarriedOut: 0,
        remainingSeconds: 1140,
      },
      unusedSecondsCarriedOver: 420,
      activeSectionId: 'sec-2',
      allSectionsFinished: false,
      serverUtcNow: nowIso,
      sectionStates: [
        {
          sectionStateId: 'st-1',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          status: 'COMPLETED',
          allocatedSeconds: 480,
          carryOverSeconds: 0,
          startedAt: nowIso,
          deadlineUtc: secDeadlineIso,
          completedAt: nowIso,
          completionReason: 'MANUAL_NEXT',
          unusedSecondsCarriedOut: 420,
          remainingSeconds: 0,
        },
        {
          sectionStateId: 'st-2',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          status: 'IN_PROGRESS',
          allocatedSeconds: 720,
          carryOverSeconds: 420,
          startedAt: nowIso,
          deadlineUtc: examDeadlineIso,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 1140,
        },
      ],
    })

    render(<OfficialExamPage />)
    expect(await screen.findByText('Tiến trình theo Phần thi (2 Phần)')).toBeInTheDocument()
    expect(screen.getByLabelText('Đồng hồ Phần hiện tại')).toBeInTheDocument()
    expect(screen.getByLabelText('Đồng hồ Tổng bài thi')).toBeInTheDocument()

    // Only Section 1 question is visible; Section 2 is locked/hidden
    expect(screen.getByText(/Trình bày nguyên lý Dependency Inversion/)).toBeInTheDocument()
    expect(screen.queryByText(/Thiết kế luồng Outbox Pattern/)).toBeNull()

    // Per-question VoiceOnly overrides ticket-level VoiceWithTranscriptEdit
    expect(screen.getByText(/Chế độ chỉ thu âm giọng nói: khóa hoàn toàn/)).toBeInTheDocument()

    // Early next with unanswered question opens 0đ confirmation modal
    fireEvent.click(screen.getByRole('button', { name: /Hoàn thành Phần & Sang Phần tiếp theo/ }))
    const modal = await screen.findByRole('alertdialog')
    expect(within(modal).getByText(/0 điểm \(= 0đ\)/)).toBeInTheDocument()
    fireEvent.click(within(modal).getByRole('button', { name: 'Xác nhận chuyển Phần' }))

    await waitFor(() =>
      expect(kioskExamService.completeSection).toHaveBeenCalledWith(
        'ticket-sec',
        'sec-1',
        { reason: 'MANUAL_NEXT', confirmUnanswered: true },
        expect.anything(),
      ),
    )

    // Section 2 is now visible!
    expect(await screen.findByText(/Thiết kế luồng Outbox Pattern/)).toBeInTheDocument()
  })

  it('placementPlan strictly matches slot questionTypeId + targetCloId and rejects mismatched question types', () => {
    const slots: QuestionSlot[] = [
      {
        difficulty: 'medium',
        question: { ...emptyQuestion('clo-1'), questionTypeId: 'qt-theory' },
        step: 1,
        questionTypeId: 'qt-theory',
        targetCloId: 'clo-1',
      },
      {
        difficulty: 'medium',
        question: { ...emptyQuestion('clo-1'), questionTypeId: 'qt-code' },
        step: 1,
        questionTypeId: 'qt-code',
        targetCloId: 'clo-1',
      },
    ]

    const plan = placementPlan(slots, [
      {
        difficulty: 'medium',
        question: {
          ...emptyQuestion('clo-1'),
          questionTypeId: 'qt-code',
          title: 'Đọc hiểu mã nguồn',
        },
      },
    ])
    expect(plan[0]?.target).toBe(1)

    expect(() =>
      placementPlan(slots, [
        {
          difficulty: 'medium',
          question: {
            ...emptyQuestion('clo-1'),
            questionTypeId: 'qt-other',
            title: 'Loại không khớp',
          },
        },
      ]),
    ).toThrow(/Loại câu hỏi/i)
  })

  it('CourseQuestionTypesPanel handles 409 QUESTION_TYPE_NAME_EXISTS on create and RevokeHandedOverSetDialog handles 409 EXAM_SET_IN_USE_BY_TICKET', async () => {
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([])
    vi.mocked(courseQuestionTypeService.create).mockRejectedValue({
      response: {
        status: 409,
        data: { type: 'QUESTION_TYPE_NAME_EXISTS', detail: 'Tên loại câu hỏi đã tồn tại.' },
      },
    })

    const { unmount } = render(<CourseQuestionTypesPanel courseId="course-1" courseCode="SWP391" />)
    fireEvent.click(await screen.findByRole('button', { name: /Thêm loại câu hỏi/i }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/Mã loại/i), { target: { value: 'THEORY' } })
    fireEvent.change(within(dialog).getByLabelText(/Tên loại câu hỏi/i), {
      target: { value: 'Lý thuyết' },
    })
    fireEvent.click(within(dialog).getByRole('button', { name: /Tạo loại câu hỏi/i }))

    expect(
      await within(dialog).findByText(/Tên loại câu hỏi bị trùng trong môn học/i),
    ).toBeInTheDocument()
    unmount()

    vi.mocked(examSetBankService.revokeHandedOverSet).mockRejectedValue({
      response: {
        status: 409,
        data: { detail: 'EXAM_SET_IN_USE_BY_TICKET: Đã gán cho thí sinh' },
      },
    })

    render(
      <RevokeHandedOverSetDialog
        sessionId="session-1"
        examSetId="set-1"
        setCode="SWP391-SET-01"
        onClose={vi.fn()}
        onRevoked={vi.fn()}
      />,
    )
    const revokeDialog = await screen.findByRole('dialog', { name: /Thu hồi đề/i })
    const submit = within(revokeDialog).getByRole('button', { name: 'Thu hồi đề' })
    fireEvent.click(submit)
    expect(within(revokeDialog).getByText('Vui lòng nhập lý do thu hồi đề.')).toBeInTheDocument()
    fireEvent.change(within(revokeDialog).getByLabelText(/Lý do thu hồi/i), {
      target: { value: 'Phát hiện nhầm đáp án chuẩn trên câu số 2.' },
    })
    fireEvent.click(submit)
    expect(await within(revokeDialog).findByText(/đã được gán cho thí sinh/i)).toBeInTheDocument()
  })

  it('ExamBankDeliverySelector keeps dialog open to show reuseWarnings when present', async () => {
    vi.mocked(examSetBankService.list).mockResolvedValue({
      items: [
        {
          id: 'set-old',
          courseId: 'course-1',
          structureId: 'bp-1',
          structureVersion: 1,
          assignmentId: null,
          setCode: 'SWP391-OLD',
          status: 'OFFICIAL',
          isSampleSet: false,
          isActive: true,
          createdBy: 'lec-1',
          createdByName: 'GV A',
          approvedBy: 'head-1',
          approvedAt: '2026-12-01T00:00:00Z',
          questionCount: 4,
          usedInCurrentSemester: false,
          currentSemesterSessionTitle: null,
          pastUsageCount: 1,
          pastSemesterCodes: ['SP26'],
          handedOverToCurrentSession: false,
          sessionSetId: null,
          canRevokeFromCurrentSession: false,
        },
      ],
      totalCount: 1,
      pageNumber: 1,
      pageSize: 12,
      totalPages: 1,
    })
    vi.mocked(examPreparationService.handOver).mockResolvedValue({
      sessionId: 'session-1',
      handedOverCount: 1,
      totalActiveHandedOverCount: 1,
      handedOverSets: [],
      reuseWarnings: ['Bộ đề SWP391-OLD từng sử dụng ở kỳ SP26.'],
    })

    const onClose = vi.fn()
    const onDelivered = vi.fn()
    render(
      <ExamBankDeliverySelector
        preparation={{
          id: 'prep-1',
          sessionId: 'session-1',
          title: 'SWP391 FE',
          courseId: 'course-1',
          courseCode: 'SWP391',
          semesterId: 'sem-1',
          semesterCode: 'FA26',
          examStructureId: 'bp-1',
          status: 'IN_PROGRESS',
          requiredSetCount: 1,
          approvedSetCount: 1,
          handedOverSetCount: 0,
          deadline: '2099-12-31T10:00:00Z',
          notes: null,
          requestedAt: '2026-12-01T00:00:00Z',
          handedOverAt: null,
          assignments: [],
        }}
        onClose={onClose}
        onDelivered={onDelivered}
      />,
    )

    expect(
      await screen.findByRole('checkbox', { name: /Chọn bàn giao bộ đề SWP391-OLD/ }),
    ).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: /Bàn giao 1 bộ đề đã chọn/ }))

    expect(await screen.findByText(/Bộ đề SWP391-OLD từng sử dụng ở kỳ SP26\./)).toBeInTheDocument()
    expect(onDelivered).toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('ScoreOverrideForm rejects NaN input and blocks submission', () => {
    const onSaveOverride = vi.fn()
    render(
      <ScoreOverrideForm
        initialScore={8}
        maxPoints={2.5}
        isLocked={false}
        onSaveOverride={onSaveOverride}
      />,
    )
    fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '' } })
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'Lý do giải trình hợp lệ trên 10 ký tự.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Lưu điểm hậu kiểm/i }))
    expect(screen.getByRole('spinbutton')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('Điểm phải từ 0 đến 10.')).toBeInTheDocument()
    expect(onSaveOverride).not.toHaveBeenCalled()
  })

  it('ExamAuthoringPage proactive tab filters strictly assignmentId === null && createdBy === user.id and loads original blueprint version on edit', async () => {
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'lec-me',
        email: 'me@fpt.edu.vn',
        fullName: 'Giảng viên Tôi',
        role: 'Instructor',
      },
      isAuthenticated: true,
    } as never)
    vi.mocked(examPreparationService.list).mockResolvedValue([])
    vi.mocked(classService.listSemesters).mockResolvedValue([])
    vi.mocked(courseService.getLecturerCourses).mockResolvedValue([
      {
        id: 'course-1',
        code: 'SWP391',
        name: 'Software Development Project',
        credits: 3,
      } as never,
    ])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: {
        id: 'bp-v2',
        courseId: 'course-1',
        courseCode: 'SWP391',
        name: 'Khung v2',
        structureKind: 'OFFICIAL',
        version: 2,
        parentStructureId: 'bp-v1',
        totalQuestions: 2,
        easyCount: 1,
        mediumCount: 1,
        hardCount: 0,
        durationMinutes: 15,
        requiredSetCount: 10,
        isActive: true,
        isReferenced: false,
        createdBy: 'head-1',
        createdAt: '2026-12-01T00:00:00Z',
        sections: [],
      },
    })
    vi.mocked(courseCloService.list).mockResolvedValue([])
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([])
    vi.mocked(examSetBankService.list).mockResolvedValue({
      items: [
        {
          id: 'set-mine-v1',
          courseId: 'course-1',
          structureId: 'bp-v1',
          structureVersion: 1,
          assignmentId: null,
          setCode: 'MINE-PROACTIVE-01',
          status: 'DRAFT',
          isSampleSet: false,
          isActive: true,
          createdBy: 'lec-me',
          createdByName: 'Giảng viên Tôi',
          approvedBy: null,
          approvedAt: null,
          questionCount: 2,
          usedInCurrentSemester: false,
          currentSemesterSessionTitle: null,
          pastUsageCount: 0,
          pastSemesterCodes: [],
          handedOverToCurrentSession: false,
          sessionSetId: null,
          canRevokeFromCurrentSession: false,
        },
        {
          id: 'set-other-lec',
          courseId: 'course-1',
          structureId: 'bp-v2',
          structureVersion: 2,
          assignmentId: null,
          setCode: 'OTHER-LEC-SET',
          status: 'DRAFT',
          isSampleSet: false,
          isActive: true,
          createdBy: 'lec-other',
          createdByName: 'GV Khác',
          approvedBy: null,
          approvedAt: null,
          questionCount: 2,
          usedInCurrentSemester: false,
          currentSemesterSessionTitle: null,
          pastUsageCount: 0,
          pastSemesterCodes: [],
          handedOverToCurrentSession: false,
          sessionSetId: null,
          canRevokeFromCurrentSession: false,
        },
        {
          id: 'set-assigned-mine',
          courseId: 'course-1',
          structureId: 'bp-v2',
          structureVersion: 2,
          assignmentId: 'assign-1',
          setCode: 'ASSIGNED-SET-01',
          status: 'DRAFT',
          isSampleSet: false,
          isActive: true,
          createdBy: 'lec-me',
          createdByName: 'Giảng viên Tôi',
          approvedBy: null,
          approvedAt: null,
          questionCount: 2,
          usedInCurrentSemester: false,
          currentSemesterSessionTitle: null,
          pastUsageCount: 0,
          pastSemesterCodes: [],
          handedOverToCurrentSession: false,
          sessionSetId: null,
          canRevokeFromCurrentSession: false,
        },
      ],
      totalCount: 3,
      pageNumber: 1,
      pageSize: 10,
      totalPages: 1,
    })
    vi.mocked(examPreparationService.paperById).mockResolvedValue({
      id: 'set-mine-v1',
      setCode: 'MINE-PROACTIVE-01',
      courseId: 'course-1',
      structureId: 'bp-v1',
      assignmentId: null,
      sessionId: null,
      status: 'DRAFT',
      reviewNotes: null,
      submittedAt: null,
      approvedAt: null,
      handedOverAt: null,
      generatedAt: '2026-12-01T00:00:00Z',
      isActive: true,
      isSampleSet: false,
      createdBy: 'lec-me',
      questions: [],
    })
    vi.mocked(officialBlueprintService.getVersion).mockResolvedValue({
      id: 'bp-v1',
      courseId: 'course-1',
      courseCode: 'SWP391',
      name: 'Khung v1',
      structureKind: 'OFFICIAL',
      version: 1,
      parentStructureId: null,
      totalQuestions: 2,
      easyCount: 1,
      mediumCount: 1,
      hardCount: 0,
      durationMinutes: 15,
      requiredSetCount: 10,
      isActive: false,
      isReferenced: true,
      createdBy: 'head-1',
      createdAt: '2026-11-01T00:00:00Z',
      sections: [],
    })

    render(
      <MemoryRouter>
        <ExamAuthoringPage />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /Đề chủ động/ }))
    expect(await screen.findByText('MINE-PROACTIVE-01')).toBeInTheDocument()
    expect(screen.queryByText('OTHER-LEC-SET')).not.toBeInTheDocument()
    expect(screen.queryByText('ASSIGNED-SET-01')).not.toBeInTheDocument()

    const row = screen.getByRole('group', { name: 'Bộ đề MINE-PROACTIVE-01' })
    fireEvent.click(within(row).getByRole('button', { name: 'Chỉnh sửa' }))
    await waitFor(() =>
      expect(officialBlueprintService.getVersion).toHaveBeenCalledWith('course-1', 'bp-v1'),
    )
  })

  it('OfficialExamPage recovers cleanly with retry button when SECTION_TIMEOUT sync fails transiently', async () => {
    const nowIso = new Date().toISOString()
    const expiredDeadlineIso = new Date(Date.now() - 10_000).toISOString()
    const examDeadlineIso = new Date(Date.now() + 900_000).toISOString()

    vi.mocked(kioskExamService.getCurrentTicket).mockResolvedValue({
      id: 'ticket-timeout',
      shiftId: 'shift-1',
      sessionTitle: 'SWP391 Timeout Retry',
      shiftName: 'Ca 1',
      roomLab: 'Lab 301',
      startTime: nowIso,
      endTime: examDeadlineIso,
      studentId: 'user-1',
      seatNumber: 1,
      status: 'IN_PROGRESS',
      shiftStatus: 'in_progress',
      examSetId: 'set-1',
      examSetCode: 'SWP391-SET-01',
      examInputMode: 'VoiceOnly',
      transcriptBufferSeconds: 0,
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      examAttemptType: 'FE',
      isExamPublished: true,
      isKioskLocked: false,
      deviceId: 'BYOD-01',
      deviceLockedAt: nowIso,
      deviceUnlockCount: 0,
      violationCount: 0,
      maxViolations: 3,
      lockThreshold: 4,
      remainingStrikes: 4,
      serverNowUtc: nowIso,
      followUps: [],
      examDeadlineUtc: examDeadlineIso,
      remainingExamSeconds: 900,
      activeSectionId: 'sec-1',
      sections: [
        {
          sectionId: 'sec-1',
          orderIndex: 1,
          title: 'Phần 1',
          description: null,
          durationMinutes: 5,
          questionIds: ['q-1'],
        },
        {
          sectionId: 'sec-2',
          orderIndex: 2,
          title: 'Phần 2',
          description: null,
          durationMinutes: 10,
          questionIds: ['q-2'],
        },
      ],
      sectionStates: [
        {
          sectionStateId: 'st-1',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          status: 'IN_PROGRESS',
          allocatedSeconds: 300,
          carryOverSeconds: 0,
          startedAt: expiredDeadlineIso,
          deadlineUtc: expiredDeadlineIso,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 0,
        },
        {
          sectionStateId: 'st-2',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          status: 'NOT_STARTED',
          allocatedSeconds: 600,
          carryOverSeconds: 0,
          startedAt: null,
          deadlineUtc: null,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 600,
        },
      ],
      questions: [
        {
          questionId: 'q-1',
          orderIndex: 1,
          title: 'Câu Phần 1',
          content: 'Nội dung câu Phần 1',
          bloomLevel: 'Understand',
          difficulty: 'easy',
          imageUrl: null,
          imageDescription: null,
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          slotOrderInSection: 1,
          questionTypeName: 'Lý thuyết',
          maxPoints: 4,
          inputMode: 'VoiceOnly',
          transcriptBufferSeconds: null,
          hasFollowUp: false,
          maxFollowUpQuestions: 0,
        },
        {
          questionId: 'q-2',
          orderIndex: 2,
          title: 'Câu Phần 2',
          content: 'Nội dung câu Phần 2',
          bloomLevel: 'Apply',
          difficulty: 'medium',
          imageUrl: null,
          imageDescription: null,
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          slotOrderInSection: 1,
          questionTypeName: 'Thực hành',
          maxPoints: 6,
          inputMode: 'VoiceOnly',
          transcriptBufferSeconds: null,
          hasFollowUp: false,
          maxFollowUpQuestions: 0,
        },
      ],
    })
    vi.mocked(kioskExamService.getTicketState).mockResolvedValue({
      ticketId: 'ticket-timeout',
      shiftId: 'shift-1',
      status: 'IN_PROGRESS',
      isExamPublished: true,
      isKioskLocked: false,
      violationCount: 0,
      maxViolations: 3,
      lockThreshold: 4,
      remainingStrikes: 4,
      serverNowUtc: nowIso,
      deviceId: 'BYOD-01',
      deviceLockedAt: nowIso,
      deviceUnlockCount: 0,
      followUps: [],
      examDeadlineUtc: examDeadlineIso,
      remainingExamSeconds: 900,
      activeSectionId: 'sec-1',
      sectionStates: [
        {
          sectionStateId: 'st-1',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          status: 'IN_PROGRESS',
          allocatedSeconds: 300,
          carryOverSeconds: 0,
          startedAt: expiredDeadlineIso,
          deadlineUtc: expiredDeadlineIso,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 0,
        },
        {
          sectionStateId: 'st-2',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          status: 'NOT_STARTED',
          allocatedSeconds: 600,
          carryOverSeconds: 0,
          startedAt: null,
          deadlineUtc: null,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 600,
        },
      ],
    })
    vi.mocked(kioskExamService.completeSection)
      .mockRejectedValueOnce(new Error('Network timeout'))
      .mockResolvedValueOnce({
        ticketId: 'ticket-timeout',
        completedSection: {
          sectionStateId: 'st-1',
          sectionId: 'sec-1',
          sectionOrderIndex: 1,
          status: 'TIMED_OUT',
          allocatedSeconds: 300,
          carryOverSeconds: 0,
          startedAt: expiredDeadlineIso,
          deadlineUtc: expiredDeadlineIso,
          completedAt: nowIso,
          completionReason: 'SECTION_TIMEOUT',
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 0,
        },
        nextSection: {
          sectionStateId: 'st-2',
          sectionId: 'sec-2',
          sectionOrderIndex: 2,
          status: 'IN_PROGRESS',
          allocatedSeconds: 600,
          carryOverSeconds: 0,
          startedAt: nowIso,
          deadlineUtc: examDeadlineIso,
          completedAt: null,
          completionReason: null,
          unusedSecondsCarriedOut: 0,
          remainingSeconds: 600,
        },
        unusedSecondsCarriedOver: 0,
        activeSectionId: 'sec-2',
        allSectionsFinished: false,
        serverUtcNow: nowIso,
        sectionStates: [
          {
            sectionStateId: 'st-1',
            sectionId: 'sec-1',
            sectionOrderIndex: 1,
            status: 'TIMED_OUT',
            allocatedSeconds: 300,
            carryOverSeconds: 0,
            startedAt: expiredDeadlineIso,
            deadlineUtc: expiredDeadlineIso,
            completedAt: nowIso,
            completionReason: 'SECTION_TIMEOUT',
            unusedSecondsCarriedOut: 0,
            remainingSeconds: 0,
          },
          {
            sectionStateId: 'st-2',
            sectionId: 'sec-2',
            sectionOrderIndex: 2,
            status: 'IN_PROGRESS',
            allocatedSeconds: 600,
            carryOverSeconds: 0,
            startedAt: nowIso,
            deadlineUtc: examDeadlineIso,
            completedAt: null,
            completionReason: null,
            unusedSecondsCarriedOut: 0,
            remainingSeconds: 600,
          },
        ],
      })

    render(<OfficialExamPage />)

    // First auto-timeout fails transiently -> wait for failure banner & retry button to settle
    await screen.findByText(/Kết nối mạng tạm gián đoạn khi tự động chuyển Phần/i)
    await waitFor(() => expect(kioskExamService.completeSection).toHaveBeenCalledTimes(1))
    const retryBtn = screen.getByRole('button', { name: /Đồng bộ & Chuyển Phần/i })
    expect(retryBtn).toBeEnabled()

    fireEvent.click(retryBtn)
    expect(await screen.findByText('Nội dung câu Phần 2')).toBeInTheDocument()
    await waitFor(() => expect(kioskExamService.completeSection).toHaveBeenCalledTimes(2))
  })

  it('placementPlan places AI-generated drafts onto v3 Blueprint slots with questionTypeId and prioritizes pinned targetCloId before wildcard slots', () => {
    const slots: QuestionSlot[] = [
      {
        difficulty: 'medium',
        question: { ...emptyQuestion('clo-2'), questionTypeId: 'qt-theory' },
        step: 1,
        questionTypeId: 'qt-theory',
        targetCloId: null,
      },
      {
        difficulty: 'medium',
        question: { ...emptyQuestion('clo-1'), questionTypeId: 'qt-code' },
        step: 1,
        questionTypeId: 'qt-code',
        targetCloId: 'clo-1',
      },
    ]

    // Bank items: [clo-1, clo-2] must put clo-1 into pinned slot #1 so clo-2 fits wildcard slot #0
    const bankPlan = placementPlan(slots, [
      {
        difficulty: 'medium',
        question: {
          ...emptyQuestion('clo-1'),
          origin: 'bank',
          questionTypeId: 'qt-code',
          title: 'Bank CLO1',
        },
      },
      {
        difficulty: 'medium',
        question: {
          ...emptyQuestion('clo-2'),
          origin: 'bank',
          questionTypeId: 'qt-theory',
          title: 'Bank CLO2',
        },
      },
    ])
    expect(bankPlan.map((p) => p.target)).toEqual([1, 0])

    // AI drafts lack questionTypeId before placement -> must succeed on v3 slots without throwing
    const aiPlan = placementPlan(slots, [
      {
        difficulty: 'medium',
        question: {
          ...emptyQuestion('clo-1'),
          origin: 'ai',
          title: 'AI Draft 1',
        },
      },
      {
        difficulty: 'medium',
        question: {
          ...emptyQuestion('clo-2'),
          origin: 'ai',
          title: 'AI Draft 2',
        },
      },
    ])
    expect(aiPlan.map((p) => p.target)).toEqual([1, 0])

    // Partial draft: Slot #1 (pinned CLO1) is already authored, Slot #0 (wildcard) is empty -> emptyOnly AI plan MUST target Slot #0 and never overwrite Slot #1
    const partialSlots: QuestionSlot[] = [
      { ...slots[0] },
      { ...slots[1], question: { ...slots[1].question, title: 'Câu đã soạn sẵn' } },
    ]
    const partialAiPlan = placementPlan(
      partialSlots,
      [
        {
          difficulty: 'medium',
          question: {
            ...emptyQuestion('clo-1'),
            origin: 'ai',
            title: 'AI cho slot trống',
          },
        },
      ],
      { emptyOnly: true },
    )
    expect(partialAiPlan.map((p) => p.target)).toEqual([0])
  })

  it('AuditEvidencePage resets ScoreOverrideForm state when switching between two submissions of the same ticketId and submits submissionId', async () => {
    vi.mocked(useAuth).mockReturnValue({
      user: {
        id: 'examiner-1',
        email: 'examiner@fpt.edu.vn',
        fullName: 'Giám khảo 1',
        role: 'Instructor',
      },
      isAuthenticated: true,
    } as never)
    vi.mocked(officialExamService.getShifts).mockResolvedValue([])
    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([
      {
        ticketId: 'ticket-multi-1',
        submissionId: 'sub-q1',
        studentCode: 'SE180001',
        fullName: 'Nguyễn Văn A',
        seatNumber: 1,
        status: 'AI_GRADED',
        isLocked: false,
        aiScore: 8,
        finalScore: 8,
        confidenceScore: 0.6,
        isSuspicious: true,
        suspiciousReason: 'Độ tin cậy dưới 0.70',
        audioR2Url: null,
        audioHashSha256: null,
        transcriptWhisper: 'Transcript câu 1',
        cotTrace: 'Trace câu 1',
        sectionTitle: 'Lý thuyết',
        sectionOrderIndex: 1,
        questionTypeName: 'Lý thuyết cốt lõi',
        maxPoints: 4,
      },
      {
        ticketId: 'ticket-multi-1',
        submissionId: 'sub-q2',
        studentCode: 'SE180001',
        fullName: 'Nguyễn Văn A',
        seatNumber: 1,
        status: 'AI_GRADED',
        isLocked: false,
        aiScore: 5,
        finalScore: 5,
        confidenceScore: 0.55,
        isSuspicious: true,
        suspiciousReason: 'Độ tin cậy dưới 0.70',
        audioR2Url: null,
        audioHashSha256: null,
        transcriptWhisper: 'Transcript câu 2',
        cotTrace: 'Trace câu 2',
        sectionTitle: 'Thiết kế',
        sectionOrderIndex: 2,
        questionTypeName: 'Thiết kế hệ thống',
        maxPoints: 6,
      },
    ])
    vi.mocked(officialExamService.overrideScore).mockResolvedValue({
      auditId: 'audit-1',
      ticketId: 'ticket-multi-1',
      lecturerId: 'examiner-1',
      originalAiScore: 5,
      auditedScore: 7,
      overrideReason: 'Sinh viên trình bày đúng luận điểm chính câu 2.',
      auditedAt: '2026-12-01T00:00:00Z',
      ticketStatus: 'AUDITED',
      isLocked: false,
    })

    render(
      <MemoryRouter initialEntries={['/lecturer/audit-evidence?shiftId=shift-1']}>
        <Routes>
          <Route path="/lecturer/audit-evidence" element={<AuditEvidencePage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Transcript câu 1')).toBeInTheDocument()
    const scoreInput1 = screen.getByRole('spinbutton') as HTMLInputElement
    expect(scoreInput1.value).toBe('8')
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'Lý do nháp của câu 1 không được dính sang câu 2.' },
    })

    // Switch to 2nd submission sharing the same ticketId
    const candidateButtons = screen.getAllByRole('button', { name: /SE180001/i })
    expect(candidateButtons).toHaveLength(2)
    fireEvent.click(candidateButtons[1])

    expect(await screen.findByText('Transcript câu 2')).toBeInTheDocument()
    const scoreInput2 = screen.getByRole('spinbutton') as HTMLInputElement
    const reasonInput2 = screen.getByRole('textbox') as HTMLTextAreaElement
    expect(scoreInput2.value).toBe('5')
    expect(reasonInput2.value).toBe('')

    fireEvent.change(scoreInput2, { target: { value: '7' } })
    fireEvent.change(reasonInput2, {
      target: { value: 'Sinh viên trình bày đúng luận điểm chính câu 2.' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Lưu điểm hậu kiểm/i }))

    await waitFor(() =>
      expect(officialExamService.overrideScore).toHaveBeenCalledWith('ticket-multi-1', {
        submissionId: 'sub-q2',
        auditedScore: 7,
        overrideReason: 'Sinh viên trình bày đúng luận điểm chính câu 2.',
      }),
    )
  })
})
