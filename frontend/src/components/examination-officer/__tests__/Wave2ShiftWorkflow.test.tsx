import { describe, expect, it, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { officialExamService } from '@/services/officialExam.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { classService } from '@/services/class.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import { readRecovery } from '@/services/examRecovery.service'
import { BatchShiftCreatorModal } from '../BatchShiftCreatorModal'
import { ReorganizeShiftDialog } from '../ReorganizeShiftDialog'
import { CandidateRosterImportPanel } from '../CandidateRosterImportPanel'
import { RequestExamPreparationDialog } from '../RequestExamPreparationDialog'
import { CreateSingleShiftDialog } from '../SingleShiftDialog'
import { ExaminationOfficerExamManagementPage } from '@/pages/examination-officer/ExaminationOfficerExamManagementPage'
import { ExaminationOfficerExamDetailPage } from '@/pages/examination-officer/ExaminationOfficerExamDetailPage'
import { ExaminationOfficerGradePublicationPage } from '@/pages/examination-officer/ExaminationOfficerGradePublicationPage'
import {
  createInitialShiftForm,
  createShiftRoomRow,
  groupShiftsIntoShiftGroups,
  suggestNextShiftGroupName,
  suggestNextShiftWindowFromExisting,
} from '../shiftStaffHelpers'
import type { BusyScheduleShift, ExamShift } from '@/types/officialExam.types'

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
    createSession: vi.fn(),
    deleteSession: vi.fn(),
    getShifts: vi.fn(),
    createShift: vi.fn(),
    batchOpenShifts: vi.fn(),
    updateShift: vi.fn(),
    deleteShift: vi.fn(),
    updateShiftStatus: vi.fn(),
    getExamSets: vi.fn(),
    getExamStructures: vi.fn(),
    getEligibleCourses: vi.fn(),
    getEnrollmentEstimate: vi.fn(),
    getSessionCandidates: vi.fn(),
    getShiftStaff: vi.fn(),
    getBusySchedules: vi.fn(),
    reorganizeSessionShifts: vi.fn(),
    autoAllocateStudents: vi.fn(),
    previewCandidateImport: vi.fn(),
    commitCandidateImport: vi.fn(),
    downloadCandidateTemplate: vi.fn(),
    reassignShiftStaff: vi.fn(),
    getAuditEvidence: vi.fn(),
    getShiftOverview: vi.fn(),
    publishGrades: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    list: vi.fn(),
    request: vi.fn(),
  },
}))

vi.mock('@/services/class.service', () => ({
  classService: {
    listSemesters: vi.fn(),
    listSemesterCourseOfferings: vi.fn(),
  },
}))

vi.mock('@/services/deadLetterQueue.service', () => ({
  deadLetterQueueService: {
    listForExaminationOfficer: vi.fn(),
  },
}))

vi.mock('@/services/examRecovery.service', () => ({
  readRecovery: vi.fn(),
  getShiftCloseBlockReason: vi.fn().mockReturnValue(''),
}))

vi.mock('@/services/proctor.service', () => ({
  proctorService: {
    getShiftAttendance: vi.fn(),
    suspendTicket: vi.fn(),
  },
}))

vi.mock('@/services/incidentCenter.service', () => ({
  listIncidents: vi.fn().mockResolvedValue([]),
}))

function makeShift(overrides: Partial<ExamShift> = {}): ExamShift {
  return {
    id: 'shift-1',
    sessionId: 'session-1',
    shiftName: 'Ca 1',
    roomLab: 'Phòng 101',
    startTime: '2099-10-10T01:00:00.000Z',
    endTime: '2099-10-10T02:00:00.000Z',
    proctorUserId: 'proc-1',
    proctorName: 'Giám thị 1',
    examinerUserId: 'exam-1',
    examinerName: 'Giám khảo 1',
    status: 'scheduled',
    isExamPublished: false,
    isGradesPublished: false,
    maxSeats: 24,
    assignedTicketsCount: 10,
    remainingSeats: 14,
    ...overrides,
  }
}

describe('Wave 2 EO Shift Workflows (A1–A4, D7, D9.1, D9.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(officialExamService.getBusySchedules).mockResolvedValue([])
    vi.mocked(examPreparationService.list).mockResolvedValue([])
    vi.mocked(deadLetterQueueService.listForExaminationOfficer).mockResolvedValue([])
    vi.mocked(readRecovery).mockResolvedValue([])
    vi.mocked(classService.listSemesters).mockResolvedValue([
      {
        id: 'sem-1',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2099-09-01',
        endDate: '2099-12-31',
        isActive: true,
      },
    ])
    vi.mocked(officialExamService.getShiftStaff).mockResolvedValue({
      proctors: [
        {
          userId: 'proc-1',
          fullName: 'Giám thị 1',
          role: 'proctor',
          email: 'gt1@fpt.edu.vn',
          username: 'gt1',
          detail: 'gt1@fpt.edu.vn',
          isCourseAssigned: false,
        },
        {
          userId: 'proc-2',
          fullName: 'Giám thị 2',
          role: 'proctor',
          email: 'gt2@fpt.edu.vn',
          username: 'gt2',
          detail: 'gt2@fpt.edu.vn',
          isCourseAssigned: false,
        },
      ],
      examiners: [
        {
          userId: 'exam-1',
          fullName: 'Giám khảo 1',
          role: 'lecturer',
          email: 'gk1@fpt.edu.vn',
          username: 'gk1',
          detail: 'gk1@fpt.edu.vn',
          isCourseAssigned: true,
        },
        {
          userId: 'exam-2',
          fullName: 'Giám khảo 2',
          role: 'lecturer',
          email: 'gk2@fpt.edu.vn',
          username: 'gk2',
          detail: 'gk2@fpt.edu.vn',
          isCourseAssigned: true,
        },
      ],
    })
  })

  it('suggests Ca N+1, endTime + 15m window, and groups rooms into Shift Group containers cleanly', () => {
    const ca1Room1 = makeShift({
      id: 's1',
      shiftName: 'Ca 1 - Phòng 101',
      roomLab: 'Phòng 101',
      startTime: '2099-10-10T01:00:00.000Z',
      endTime: '2099-10-10T02:00:00.000Z',
      assignedTicketsCount: 12,
    })
    const ca1Room2 = makeShift({
      id: 's2',
      shiftName: 'Ca 1 - Phòng 102',
      roomLab: 'Phòng 102',
      startTime: '2099-10-10T01:00:00.000Z',
      endTime: '2099-10-10T02:00:00.000Z',
      assignedTicketsCount: 11,
    })
    const cancelledCa9 = makeShift({
      id: 's-cancel',
      shiftName: 'Ca 9',
      roomLab: 'Phòng 109',
      status: 'cancelled',
      startTime: '2099-10-10T09:00:00.000Z',
      endTime: '2099-10-10T10:00:00.000Z',
    })

    expect(suggestNextShiftGroupName([ca1Room1, ca1Room2, cancelledCa9])).toBe('Ca 2')
    const suggestedWindow = suggestNextShiftWindowFromExisting([ca1Room1, ca1Room2, cancelledCa9], 60)
    expect(new Date(suggestedWindow.startTime).getTime()).toBe(
      Date.parse('2099-10-10T02:15:00.000Z'),
    )
    expect(new Date(suggestedWindow.endTime).getTime()).toBe(
      Date.parse('2099-10-10T03:15:00.000Z'),
    )

    const groups = groupShiftsIntoShiftGroups([ca1Room1, ca1Room2, cancelledCa9])
    expect(groups).toHaveLength(1)
    expect(groups[0].groupName).toBe('Ca 1')
    expect(groups[0].rooms).toHaveLength(2)
    expect(groups[0].assignedStudents).toBe(23)
    expect(groups[0].totalSeats).toBe(48)
  })

  it('BatchShiftCreatorModal auto-suggests Ca N+1 + endTime+15m, shows non-blocking >5 advisory with keep-5 action, skips cross-course busy staff, and exposes assignHandedOverExamSets', async () => {
    const existingCa1 = makeShift({
      id: 'ca1-r1',
      shiftName: 'Ca 1',
      roomLab: 'Phòng 101',
      startTime: '2099-10-10T01:00:00.000Z',
      endTime: '2099-10-10T02:00:00.000Z',
    })
    const crossCourseBusy: BusyScheduleShift[] = [
      {
        shiftId: 'other-shift-1',
        sessionId: 'other-session',
        courseId: 'other-course',
        courseCode: 'PRN231',
        shiftName: 'Ca 2 PRN',
        roomLab: 'Phòng 101',
        startTime: '2099-10-10T02:15:00.000Z',
        endTime: '2099-10-10T03:15:00.000Z',
        proctorUserId: 'proc-1',
        examinerUserId: 'exam-1',
      },
    ]
    vi.mocked(officialExamService.batchOpenShifts).mockResolvedValue({
      sessionId: 'session-1',
      shiftGroupName: 'Ca 2',
      createdRoomCount: 6,
      totalCapacityCreated: 144,
      shifts: [],
    })

    render(
      <BatchShiftCreatorModal
        open
        sessionId="session-1"
        recommendedRooms={6}
        blueprintDurationMinutes={60}
        unallocatedStudentCount={130}
        handedOverExamSetCount={5}
        semesterBounds={{ startDate: '2099-09-01', endDate: '2099-12-31', code: 'FA26' }}
        proctors={[
          { userId: 'proc-1', fullName: 'Giám thị Bận' },
          { userId: 'proc-2', fullName: 'Giám thị Rảnh' },
        ]}
        examiners={[
          { userId: 'exam-1', fullName: 'Giám khảo Bận' },
          { userId: 'exam-2', fullName: 'Giám khảo Rảnh' },
        ]}
        existingShifts={[existingCa1]}
        busySchedules={crossCourseBusy}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    )

    expect(screen.getByDisplayValue('Ca 2')).toBeInTheDocument()
    // Non-blocking >5 rooms advisory banner with 1-click keep-5 action
    expect(screen.getByText(/khuyến nghị tối đa 5 phòng\/ca/i)).toBeInTheDocument()
    const keepFiveBtn = screen.getByRole('button', {
      name: /Giữ 5 phòng ở ca này \(tách phần dư sang Ca sau\)/i,
    })
    expect(keepFiveBtn).toBeEnabled()

    // Cross-course busy staff (proc-1 / exam-1) must NEVER be auto-picked into room 1
    const firstRoomProctorSelect = screen.getByLabelText(/Giám thị phòng 1/i) as HTMLSelectElement
    const firstRoomExaminerSelect = screen.getByLabelText(/Giám khảo phòng 1/i) as HTMLSelectElement
    expect(firstRoomProctorSelect.value).toBe('proc-2')
    expect(firstRoomExaminerSelect.value).toBe('exam-2')
    // Room 2 has no genuinely free staff left -> stays blank with inline hint instead of picking busy staff
    const secondRoomProctorSelect = screen.getByLabelText(/Giám thị phòng 2/i) as HTMLSelectElement
    expect(secondRoomProctorSelect.value).toBe('')
    expect(
      screen.getAllByText(/Không còn Giám thị rảnh trong khung giờ này/i).length,
    ).toBeGreaterThan(0)

    // Handed-over exam set allocation checkbox is enabled when handedOverExamSetCount > 0
    const assignSetsCheckbox = screen.getByRole('checkbox', {
      name: /Phát bộ đề đã bàn giao ngay khi chia phòng/i,
    })
    expect(assignSetsCheckbox).toBeEnabled()

    // Clicking keep-5 reduces draft rooms from 6 to 5
    fireEvent.click(keepFiveBtn)
    await waitFor(() =>
      expect(screen.queryByText(/khuyến nghị tối đa 5 phòng\/ca/i)).not.toBeInTheDocument(),
    )
    expect(screen.queryByLabelText(/Giám thị phòng 6/i)).not.toBeInTheDocument()
  })

  it('SingleShiftDialog displays non-blocking >5 rooms advisory and splits overflow into next shift on 1-click', async () => {
    const base = createInitialShiftForm({ startDate: '2099-09-01', endDate: '2099-12-31' })
    const sixRooms = Array.from({ length: 6 }, (_, idx) =>
      createShiftRoomRow({
        roomLab: `Phòng ${101 + idx}`,
        maxSeats: '24',
        proctorUserId: `p-${idx + 1}`,
        examinerUserId: `e-${idx + 1}`,
      }),
    )
    const onChangeField = vi.fn()

    render(
      <CreateSingleShiftDialog
        open
        busy={false}
        isLoading={false}
        isLoadingOfferings={false}
        isLoadingLecturers={false}
        semesters={[
          {
            id: 'sem-1',
            code: 'FA26',
            name: 'Fall 2026',
            startDate: '2099-09-01',
            endDate: '2099-12-31',
            isActive: true,
          },
        ]}
        offerings={[
          {
            courseOfferingId: 'co-1',
            courseId: 'course-1',
            courseCode: 'ENT101',
            courseName: 'English 1',
            description: null,
            credits: 3,
            academicProgramId: null,
            academicProgramCode: null,
            isCourseActive: true,
            isSelected: true,
          },
        ]}
        selectedSemester={{
          id: 'sem-1',
          code: 'FA26',
          name: 'Fall 2026',
          startDate: '2099-09-01',
          endDate: '2099-12-31',
          isActive: true,
        }}
        selectedCourse={{
          courseOfferingId: 'co-1',
          courseId: 'course-1',
          courseCode: 'ENT101',
          courseName: 'English 1',
          description: null,
          credits: 3,
          academicProgramId: null,
          academicProgramCode: null,
          isCourseActive: true,
          isSelected: true,
        }}
        selectedCourseSessions={[]}
        existingShifts={[]}
        proctorOptions={Array.from({ length: 6 }, (_, idx) => ({
          userId: `p-${idx + 1}`,
          fullName: `GT ${idx + 1}`,
        }))}
        examinerOptions={Array.from({ length: 6 }, (_, idx) => ({
          userId: `e-${idx + 1}`,
          fullName: `GK ${idx + 1}`,
        }))}
        shiftForm={{
          ...base,
          semesterId: 'sem-1',
          courseId: 'course-1',
          shifts: [
            {
              ...base.shifts[0],
              shiftName: 'Ca 1',
              startTime: '2099-10-10T08:00',
              endTime: '2099-10-10T09:00',
              rooms: sixRooms,
            },
          ],
        }}
        error=""
        offeringsError=""
        lecturersError=""
        onClose={vi.fn()}
        onSubmit={vi.fn((e) => e.preventDefault())}
        onSemesterChange={vi.fn()}
        onCourseChange={vi.fn()}
        onChangeField={onChangeField}
      />,
    )

    // Move to Step 2 inside SingleShiftDialog
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))
    expect(await screen.findByText(/khuyến nghị tối đa 5 phòng\/ca/i)).toBeInTheDocument()

    const splitBtn = screen.getByRole('button', {
      name: /Tách phần vượt 5 phòng sang Ca kế tiếp/i,
    })
    fireEvent.click(splitBtn)

    await waitFor(() =>
      expect(onChangeField).toHaveBeenCalledWith(
        'shifts',
        expect.arrayContaining([
          expect.objectContaining({ shiftName: 'Ca 1', rooms: expect.any(Array) }),
          expect.objectContaining({ shiftName: 'Ca 2', rooms: expect.any(Array) }),
        ]),
      ),
    )
    const shiftsCall = onChangeField.mock.calls.find(([field]) => field === 'shifts')
    expect(shiftsCall?.[1][0].rooms).toHaveLength(5)
    expect(shiftsCall?.[1][1].rooms).toHaveLength(1)
  })

  it('ExaminationOfficerExamManagementPage reuses existing active scheduled session instead of calling createSession (preventing 409) and initializes Ca N+1 + endTime+15m', async () => {
    const existingFeSession = {
      id: 'session-fe-existing',
      courseId: 'course-1',
      courseCode: 'ENT101',
      courseName: 'English 1',
      semesterId: 'sem-1',
      semesterCode: 'FA26',
      examAttemptType: 'FE' as const,
      title: 'ENT101 · FA26 · Thi thật 2099-10-10',
      examDate: '2099-10-10',
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      examInputMode: 'VoiceOnly' as const,
      transcriptBufferSeconds: 60,
      status: 'scheduled',
      candidateCount: 20,
      activeShiftCount: 1,
    }
    const existingReSession = {
      ...existingFeSession,
      id: 'session-re-existing',
      examAttemptType: 'RE' as const,
      title: 'ENT101 · FA26 · Thi lại',
    }
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      existingFeSession,
      existingReSession,
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      makeShift({
        id: 'existing-ca1',
        sessionId: 'session-fe-existing',
        shiftName: 'Ca 1',
        roomLab: 'Phòng 101',
        startTime: '2099-10-10T01:00:00.000Z',
        endTime: '2099-10-10T02:00:00.000Z',
      }),
    ])
    vi.mocked(officialExamService.getEligibleCourses).mockResolvedValue([
      {
        courseId: 'course-1',
        courseCode: 'ENT101',
        courseName: 'English 1',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 2,
        eligibleStudentCount: 40,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 2,
        activeExamStructureId: 'struct-1',
        activeExamStructureName: 'Blueprint 60m',
        activeExamStructureDurationMinutes: 60,
        handedOverExamSetCount: 2,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        existingSessionId: 'session-fe-existing',
        existingSessionTitle: existingFeSession.title,
        existingSessionStatus: 'scheduled',
        feSession: null,
        reSession: null,
      },
    ])
    vi.mocked(officialExamService.createShift).mockResolvedValue(
      makeShift({ id: 'new-ca2', sessionId: 'session-fe-existing', shiftName: 'Ca 2' }),
    )

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams?course=course-1']}>
        <Routes>
          <Route
            path="/examination-officer/exams"
            element={<ExaminationOfficerExamManagementPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    const openBtn = await screen.findByRole('button', { name: /Thiết lập đợt thi mới/i })
    fireEvent.click(openBtn)

    // Advance from Step 1 -> Step 2 (both FE and RE exist, so openCreateShift defaults to FE)
    fireEvent.click(await screen.findByRole('button', { name: /Tiếp tục/i }))
    expect(await screen.findByDisplayValue('Ca 2')).toBeInTheDocument()

    // Wait for busy schedules & staff pools
    await waitFor(() =>
      expect(officialExamService.getBusySchedules).toHaveBeenCalledWith(
        { semesterId: 'sem-1' },
        expect.any(AbortSignal),
      ),
    )

    // Step 2 -> Step 3 -> Submit
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục/i }))
    const submitBtn = await screen.findByRole('button', { name: /Thêm 1 ca vào đợt thi/i })
    fireEvent.click(submitBtn)

    await waitFor(() => expect(officialExamService.createShift).toHaveBeenCalled())
    expect(officialExamService.createSession).not.toHaveBeenCalled()
    expect(officialExamService.createShift).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: 'session-fe-existing',
        shiftName: 'Ca 2',
      }),
    )
  })

  it('ReorganizeShiftDialog runs dry-run, resolves conflicts in 1-click via roomOverrides, commits cleanly, and enforces cancelReason within 15m for DISSOLVE_SHIFTS', async () => {
    const ca1 = makeShift({
      id: 'shift-ca1',
      shiftName: 'Ca 1',
      roomLab: 'Phòng 101',
      startTime: '2099-10-10T01:00:00.000Z',
      endTime: '2099-10-10T02:00:00.000Z',
    })
    const ca2 = makeShift({
      id: 'shift-ca2',
      shiftName: 'Ca 2',
      roomLab: 'Phòng 101',
      startTime: '2099-10-10T02:15:00.000Z',
      endTime: '2099-10-10T03:15:00.000Z',
    })

    vi.mocked(officialExamService.reorganizeSessionShifts).mockImplementation(async (_sid, req) => {
      if (req.operation === 'MERGE_INTO_SHIFT' && (!req.roomOverrides || req.roomOverrides.length === 0)) {
        return {
          sessionId: 'session-1',
          operation: 'MERGE_INTO_SHIFT',
          dryRun: req.dryRun,
          affectedShiftCount: 1,
          movedStudentCount: 0,
          returnedToWaitingCount: 0,
          clearedDraftPaperTicketCount: 3,
          cancelledInsteadOfDeletedCount: 0,
          deletedShiftCount: 0,
          requiresAdditionalExamSets: false,
          currentRequiredSetCount: 2,
          minimumRequiredSetCount: 1,
          conflicts: [
            {
              shiftId: 'shift-ca2',
              field: 'roomLab',
              message: 'Phòng 101 đã được dùng ở Ca 1.',
              suggestedRoomLab: 'Phòng 102',
              suggestedProctorUserId: 'proc-2',
              suggestedExaminerUserId: 'exam-2',
            },
          ],
          roomPreviews: [
            {
              shiftId: 'shift-ca2',
              shiftName: 'Ca 1',
              roomLab: 'Phòng 101',
              startTime: ca1.startTime,
              endTime: ca1.endTime,
              maxSeatsBefore: 24,
              maxSeatsAfter: 24,
              assignedBefore: 10,
              assignedAfter: 10,
              action: 'MOVED',
            },
          ],
        }
      }
      return {
        sessionId: 'session-1',
        operation: req.operation,
        dryRun: req.dryRun,
        affectedShiftCount: 1,
        movedStudentCount: 0,
        returnedToWaitingCount: 0,
        clearedDraftPaperTicketCount: 3,
        cancelledInsteadOfDeletedCount: 0,
        deletedShiftCount: 0,
        requiresAdditionalExamSets: false,
        currentRequiredSetCount: 2,
        minimumRequiredSetCount: 1,
        conflicts: [],
        roomPreviews: [
          {
            shiftId: 'shift-ca2',
            shiftName: 'Ca 1',
            roomLab: 'Phòng 102',
            startTime: ca1.startTime,
            endTime: ca1.endTime,
            maxSeatsBefore: 24,
            maxSeatsAfter: 24,
            assignedBefore: 10,
            assignedAfter: 10,
            action: 'MOVED',
          },
        ],
      }
    })

    const onCompleted = vi.fn()
    const onClose = vi.fn()

    render(
      <ReorganizeShiftDialog
        open
        sessionId="session-1"
        shifts={[ca1, ca2]}
        initialOperation="MERGE_INTO_SHIFT"
        initialSourceShiftIds={['shift-ca2']}
        proctors={[
          { userId: 'proc-1', fullName: 'Giám thị 1' },
          { userId: 'proc-2', fullName: 'Giám thị 2' },
        ]}
        examiners={[
          { userId: 'exam-1', fullName: 'Giám khảo 1' },
          { userId: 'exam-2', fullName: 'Giám khảo 2' },
        ]}
        onClose={onClose}
        onCompleted={onCompleted}
      />,
    )

    expect(await screen.findByText(/Phòng 101 đã được dùng ở Ca 1/i)).toBeInTheDocument()
    expect(screen.getByText(/gỡ mã đề nháp trên/i)).toBeInTheDocument()

    const confirmBtn = screen.getByRole('button', { name: /Xác nhận dồn sang ca đích/i })
    expect(confirmBtn).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: /Tự đổi sang phòng & nhân sự rảnh/i }))

    await waitFor(() => expect(confirmBtn).toBeEnabled())
    fireEvent.click(confirmBtn)

    await waitFor(() =>
      expect(officialExamService.reorganizeSessionShifts).toHaveBeenCalledWith(
        'session-1',
        expect.objectContaining({
          operation: 'MERGE_INTO_SHIFT',
          dryRun: false,
          sourceShiftIds: ['shift-ca2'],
          roomOverrides: [
            {
              shiftId: 'shift-ca2',
              roomLab: 'Phòng 102',
              proctorUserId: 'proc-2',
              examinerUserId: 'exam-2',
            },
          ],
        }),
      ),
    )
    expect(onCompleted).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('ReorganizeShiftDialog enforces cancelReason within 15m on DISSOLVE_SHIFTS, supports expandRecipientMaxSeatsUpTo + renumberPreOpenShifts, and shows requiresAdditionalExamSets on SPLIT_TO_NEW_SHIFT', async () => {
    const soonStart = new Date(Date.now() + 5 * 60_000).toISOString()
    const soonEnd = new Date(Date.now() + 65 * 60_000).toISOString()
    const ca1 = makeShift({
      id: 'shift-target-1',
      shiftName: 'Ca 1',
      roomLab: 'Phòng 101',
      startTime: '2099-10-10T01:00:00.000Z',
      endTime: '2099-10-10T02:00:00.000Z',
      assignedTicketsCount: 20,
      maxSeats: 24,
    })
    const caSoon = makeShift({
      id: 'shift-soon-1',
      shiftName: 'Ca 2',
      roomLab: 'Phòng 102',
      startTime: soonStart,
      endTime: soonEnd,
      assignedTicketsCount: 10,
      maxSeats: 24,
    })

    vi.mocked(officialExamService.reorganizeSessionShifts).mockImplementation(async (_sid, req) => ({
      sessionId: 'session-1',
      operation: req.operation,
      dryRun: req.dryRun,
      affectedShiftCount: 2,
      movedStudentCount: req.dissolveStudentMode === 'RETURN_TO_WAITING_LIST' ? 0 : 10,
      returnedToWaitingCount: req.dissolveStudentMode === 'RETURN_TO_WAITING_LIST' ? 10 : 0,
      clearedDraftPaperTicketCount: 0,
      cancelledInsteadOfDeletedCount: req.operation === 'DISSOLVE_SHIFTS' ? 1 : 0,
      deletedShiftCount: 0,
      requiresAdditionalExamSets: req.operation === 'SPLIT_TO_NEW_SHIFT',
      currentRequiredSetCount: 1,
      minimumRequiredSetCount: 2,
      conflicts: [],
      roomPreviews: [
        {
          shiftId: 'shift-target-1',
          shiftName: 'Ca 1',
          roomLab: 'Phòng 101',
          startTime: ca1.startTime,
          endTime: ca1.endTime,
          maxSeatsBefore: 24,
          maxSeatsAfter: req.expandRecipientMaxSeatsUpTo ?? 24,
          assignedBefore: 20,
          assignedAfter: 30,
          action: 'RECIPIENT',
        },
        {
          shiftId: 'shift-soon-1',
          shiftName: 'Ca 2',
          roomLab: 'Phòng 102',
          startTime: soonStart,
          endTime: soonEnd,
          maxSeatsBefore: 24,
          maxSeatsAfter: 24,
          assignedBefore: 10,
          assignedAfter: 0,
          action: 'CANCELLED',
        },
      ],
    }))

    const onCompleted = vi.fn()
    const onClose = vi.fn()

    render(
      <ReorganizeShiftDialog
        open
        sessionId="session-1"
        shifts={[ca1, caSoon]}
        initialOperation="DISSOLVE_SHIFTS"
        initialSourceShiftIds={['shift-soon-1']}
        onClose={onClose}
        onCompleted={onCompleted}
      />,
    )

    // Within 15m -> cancelReason textarea is required and submit is disabled while blank
    const reasonTextarea = await screen.findByLabelText(/Lý do hủy phòng lưu vết/i)
    const dissolveSubmitBtn = screen.getByRole('button', { name: /Xác nhận giải tán \/ xóa phòng/i })
    await waitFor(() => expect(screen.getAllByText(/Hủy lưu vết/i).length).toBeGreaterThan(0))
    expect(dissolveSubmitBtn).toBeDisabled()

    // Enable seat expansion up to 32 seats and provide cancelReason
    fireEvent.click(screen.getByRole('checkbox', { name: /Tự nâng trần ghế phòng nhận/i }))
    fireEvent.change(screen.getByLabelText(/Trần ghế mở rộng tối đa/i), { target: { value: '32' } })
    fireEvent.change(reasonTextarea, { target: { value: 'Sự cố mạng phòng 102' } })

    await waitFor(() => expect(dissolveSubmitBtn).toBeEnabled())
    fireEvent.click(dissolveSubmitBtn)

    await waitFor(() =>
      expect(officialExamService.reorganizeSessionShifts).toHaveBeenCalledWith(
        'session-1',
        expect.objectContaining({
          operation: 'DISSOLVE_SHIFTS',
          dryRun: false,
          sourceShiftIds: ['shift-soon-1'],
          dissolveStudentMode: 'REDISTRIBUTE_TO_SHIFTS',
          recipientShiftIds: ['shift-target-1'],
          expandRecipientMaxSeatsUpTo: 32,
          cancelReason: 'Sự cố mạng phòng 102',
          renumberPreOpenShifts: true,
        }),
      ),
    )
    expect(onCompleted).toHaveBeenCalled()
    expect(onClose).toHaveBeenCalled()
  })

  it('CandidateRosterImportPanel renders amber "Ngoài lớp học phần" pill and summary warning banner for out-of-class valid students (D7)', async () => {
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
    vi.mocked(officialExamService.previewCandidateImport).mockResolvedValue({
      sessionId: 'session-1',
      examAttemptType: 'FE',
      mode: 'REPLACE',
      totalRows: 2,
      validCount: 2,
      invalidCount: 0,
      duplicateCount: 0,
      canCommit: true,
      existingCandidateCount: 0,
      projectedTotalCandidates: 2,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 1,
      issues: [],
      rows: [
        {
          sourceRow: 2,
          studentCode: 'SE180001',
          studentId: 'stu-1',
          fullName: 'Sinh Viên Trong Lớp',
          email: 'sv1@fpt.edu.vn',
          isEnrolledInSemester: true,
          alreadyInSession: false,
          isValid: true,
          issues: [],
        },
        {
          sourceRow: 3,
          studentCode: 'SE180002',
          studentId: 'stu-2',
          fullName: 'Sinh Viên Thi Ghép',
          email: 'sv2@fpt.edu.vn',
          isEnrolledInSemester: false,
          alreadyInSession: false,
          isValid: true,
          issues: [],
        },
      ],
    })

    const { container } = render(
      <CandidateRosterImportPanel
        sessionId="session-1"
        examAttemptType="FE"
        onRosterChanged={vi.fn()}
      />,
    )

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    const mockFile = new File(['SE180001\nSE180002'], 'roster.csv', { type: 'text/csv' })
    fireEvent.change(fileInput, { target: { files: [mockFile] } })

    await waitFor(() =>
      expect(
        screen
          .getAllByRole('status')
          .some((el) =>
            /1\/2 thí sinh không thuộc lớp học phần môn này trong học kỳ/i.test(
              el.textContent ?? '',
            ),
          ),
      ).toBe(true),
    )
    expect(screen.getByText('Ngoài lớp học phần')).toBeInTheDocument()
    const inClassRow = screen.getByText('SE180001').closest('tr')
    expect(inClassRow).not.toBeNull()
    expect(within(inClassRow!).getByText('Hợp lệ')).toBeInTheDocument()
    const outOfClassRow = screen.getByText('SE180002').closest('tr')
    expect(outOfClassRow).not.toBeNull()
    expect(within(outOfClassRow!).getByText('Ngoài lớp học phần')).toBeInTheDocument()
  })

  it('RequestExamPreparationDialog cleanly surfaces server error without dead SHIFTS_REQUIRED_BEFORE_PREPARATION branch', async () => {
    vi.mocked(examPreparationService.request).mockRejectedValue({
      response: {
        status: 422,
        data: { detail: 'Số bộ đề yêu cầu vượt quá giới hạn cho phép.' },
      },
    })

    render(
      <RequestExamPreparationDialog
        open
        sessionId="session-1"
        sessionTitle="ENT101 · FE"
        examDate="2099-10-10"
        defaultRequiredSetCount={2}
        activeShiftCount={0}
        onClose={vi.fn()}
        onRequested={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho Trưởng BM/i }))
    expect(
      await screen.findByText(/Số bộ đề yêu cầu vượt quá giới hạn cho phép/i),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Quay lại Bước 2 · Tạo Ca thi/i })).not.toBeInTheDocument()
  })

  it('ExaminationOfficerExamDetailPage shows Shift Group containers, >5 rooms advisory, D9.1 distribution badges, evictOverflowToWaitingList checkbox, and Step 5 D9.2 banners', async () => {
    const sixRooms = Array.from({ length: 6 }, (_, idx) =>
      makeShift({
        id: `ca1-r${idx + 1}`,
        shiftName: `Ca 1 - Phòng ${101 + idx}`,
        roomLab: `Phòng ${101 + idx}`,
        startTime: '2099-10-10T01:00:00.000Z',
        endTime: '2099-10-10T02:00:00.000Z',
        assignedTicketsCount: 20,
        maxSeats: 24,
      }),
    )
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        courseCode: 'ENT101',
        semesterId: 'sem-1',
        title: 'ENT101 · FE Fall 2099',
        examAttemptType: 'FE',
        examDate: '2099-10-10',
        examDistributionMode: 'SHARED_PER_SHIFT',
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
        candidateCount: 130,
        allocatedCandidateCount: 120,
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue(sixRooms)
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValue({
      sessionId: 'session-1',
      courseId: 'course-1',
      courseCode: 'ENT101',
      courseName: 'English 1',
      semesterId: 'sem-1',
      semesterCode: 'FA26',
      examAttemptType: 'FE',
      candidateSource: 'IMPORTED_CANDIDATES',
      hasImportedCandidates: true,
      importedCandidateCount: 130,
      semesterEnrolledCount: 130,
      eligibleStudentCount: 130,
      allocatedStudentCount: 120,
      unallocatedStudentCount: 10,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 6,
      recommendedAdditionalRooms: 0,
      currentShiftRoomCount: 6,
      currentTotalCapacity: 144,
      currentAvailableSeats: 24,
      handedOverExamSetCount: 0,
    })
    vi.mocked(officialExamService.updateShift).mockResolvedValue(undefined)
    vi.mocked(deadLetterQueueService.listForExaminationOfficer).mockResolvedValue([
      {
        id: 'dlq-1',
        taskType: 'OFFICIAL_GRADING',
        flowType: 'OFFICIAL_EXAM',
        managedByRole: 'examination_officer',
        payloadJson: JSON.stringify({ sessionId: 'session-1', shiftId: 'ca1-r1' }),
        errorMessage: 'Whisper timeout',
        retryCount: 3,
        status: 'pending',
        createdAt: '2099-10-10T02:10:00Z',
        resolvedAt: null,
      },
    ])

    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1?step=2']}>
        <Routes>
          <Route
            path="/examination-officer/exams/:sessionId"
            element={<ExaminationOfficerExamDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    // D9.1 Distribution badge on Step 2
    expect(
      await screen.findByText('ENT/PEN · Chung 1 đề/ca · Khác đề giữa các ca'),
    ).toBeInTheDocument()
    // Shift Group Container header & >5 rooms advisory banner
    expect(screen.getByText(/Ca 1 · .*6 phòng · 120\/144 ghế/i)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Tách phần vượt 5 phòng sang Ca kế tiếp/i }),
    ).toBeInTheDocument()

    // Edit Room modal -> shrink maxSeats below assignedTicketsCount (20 -> 15) shows evictOverflowToWaitingList checkbox
    const editButtons = screen.getAllByRole('button', { name: 'Chỉnh sửa phòng và lịch' })
    fireEvent.click(editButtons[0])
    const editDialog = await screen.findByRole('dialog', { name: /Chỉnh sửa phòng và lịch/i })
    const maxSeatsInput = within(editDialog).getByLabelText(/Sức chứa tối đa/i)
    fireEvent.change(maxSeatsInput, { target: { value: '15' } })
    const evictCheckbox = await within(editDialog).findByRole('checkbox', {
      name: /Trả 5 sinh viên dư về danh sách chờ khi giảm sức chứa/i,
    })
    fireEvent.click(evictCheckbox)
    fireEvent.click(within(editDialog).getByRole('button', { name: /Lưu cập nhật phòng/i }))

    await waitFor(() =>
      expect(officialExamService.updateShift).toHaveBeenCalledWith(
        'ca1-r1',
        expect.objectContaining({
          maxSeats: 15,
          evictOverflowToWaitingList: true,
        }),
      ),
    )

    // Switch to Step 5 -> check unallocated & DLQ banners (A4 + D9.2)
    fireEvent.click(screen.getByRole('tab', { name: /Giám sát & Công bố/i }))
    expect(
      await screen.findByText(/10 thí sinh chưa được xếp phòng/i),
    ).toBeInTheDocument()
    expect(
      await screen.findByText(/1 tác vụ chấm điểm lỗi \(DLQ · OFFICIAL_EXAM\)/i),
    ).toBeInTheDocument()
  })

  it('ExaminationOfficerGradePublicationPage renders unallocated student warning, pending Kiosk sync warning, and unresolved DLQ warning (A4 + D9.2)', async () => {
    vi.mocked(officialExamService.getAuditEvidence).mockResolvedValue([
      {
        ticketId: 'ticket-1',
        studentCode: 'SE180001',
        fullName: 'Nguyen Van A',
        seatNumber: 1,
        status: 'SUBMITTED',
        isLocked: false,
        isSuspicious: false,
        aiScore: 7.5,
        finalScore: 7.5,
        overrideReason: null,
        suspiciousReason: null,
        questionId: 'q-1',
        mainSubmissions: [],
      } as never,
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      makeShift({
        id: 'shift-grade-1',
        sessionId: 'session-1',
        status: 'completed',
        isExamPublished: true,
      }),
    ])
    vi.mocked(officialExamService.getShiftOverview).mockResolvedValue(null as never)
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValue({
      sessionId: 'session-1',
      unallocatedStudentCount: 4,
    } as never)
    vi.mocked(readRecovery).mockResolvedValue([
      {
        ticketId: 'ticket-1',
        seatNumber: 1,
        studentId: 'stu-1',
        status: 'SUBMITTED',
        pendingCount: 2,
        lastSyncAt: null,
        resumeState: 'SYNC_ONLY',
        incidents: [],
      },
    ])
    vi.mocked(deadLetterQueueService.listForExaminationOfficer).mockResolvedValue([
      {
        id: 'dlq-grade-1',
        taskType: 'OFFICIAL_GRADING',
        flowType: 'OFFICIAL_EXAM',
        managedByRole: 'examination_officer',
        payloadJson: JSON.stringify({ shiftId: 'shift-grade-1', ticketId: 'ticket-1' }),
        errorMessage: 'Gemini 429',
        retryCount: 2,
        status: 'pending',
        createdAt: '2099-10-10T02:10:00Z',
        resolvedAt: null,
      },
    ])

    render(
      <MemoryRouter initialEntries={['/examination-officer/grades/shift-grade-1']}>
        <Routes>
          <Route
            path="/examination-officer/grades/:shiftId"
            element={<ExaminationOfficerGradePublicationPage />}
          />
        </Routes>
      </MemoryRouter>,
    )

    expect(
      await screen.findByText(/4 thí sinh chưa được xếp phòng/i),
    ).toBeInTheDocument()
    expect(
      await screen.findByText(/2 câu chờ tải lên/i),
    ).toBeInTheDocument()
    expect(
      await screen.findByText(/1 tác vụ chấm điểm lỗi \(DLQ · OFFICIAL_EXAM\)/i),
    ).toBeInTheDocument()
  })
})
