import { ToastHost } from '@/components/common/toast'
import { onTestFinished, describe, expect, it, vi, beforeEach } from 'vitest'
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
  toDateTimeLocalValue,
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
    getRetakeCandidatesFromFe: vi.fn(),
    addSessionCandidates: vi.fn(),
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

  it('suggests Ca N+1, endTime + 30m window, and groups rooms into Shift Group containers cleanly', () => {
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
      Date.parse('2099-10-10T02:30:00.000Z'),
    )
    expect(new Date(suggestedWindow.endTime).getTime()).toBe(
      Date.parse('2099-10-10T03:30:00.000Z'),
    )

    const groups = groupShiftsIntoShiftGroups([ca1Room1, ca1Room2, cancelledCa9])
    expect(groups).toHaveLength(1)
    expect(groups[0].groupName).toBe('Ca 1')
    expect(groups[0].rooms).toHaveLength(2)
    expect(groups[0].assignedStudents).toBe(23)
    expect(groups[0].totalSeats).toBe(48)
  })

  it('BatchShiftCreatorModal auto-suggests Ca N+1 + endTime+30m, shows non-blocking >5 advisory with keep-5 action, skips cross-course busy staff, and exposes assignHandedOverExamSets', async () => {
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
    const firstRoomProctorSelect = screen.getByRole('button', { name: /Giám thị phòng 1/i })
    const firstRoomExaminerSelect = screen.getByRole('button', { name: /Giám khảo phòng 1/i })
    expect(firstRoomProctorSelect).toHaveTextContent('Giám thị Rảnh')
    expect(firstRoomExaminerSelect).toHaveTextContent('Giám khảo Rảnh')
    // Room 2 has no genuinely free staff left -> stays blank with inline hint instead of picking busy staff
    const secondRoomProctorSelect = screen.getByRole('button', { name: /Giám thị phòng 2/i })
    expect(secondRoomProctorSelect).toHaveTextContent('Chọn Giám thị')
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
    vi.mocked(officialExamService.previewCandidateImport).mockResolvedValue({
      sessionId: 'session-fe-existing',
      examAttemptType: 'FE',
      mode: 'APPEND',
      totalRows: 1,
      validCount: 1,
      invalidCount: 0,
      duplicateCount: 0,
      canCommit: true,
      existingCandidateCount: 20,
      projectedTotalCandidates: 21,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 1,
      issues: [],
      rows: [],
    })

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

    const openBtn = await screen.findByRole('button', { name: 'Tạo đợt thi' })
    await waitFor(() => expect(openBtn).toBeEnabled())
    fireEvent.click(openBtn)

    // The wizard must require a valid roster before proceeding to shift configuration.
    const step1Continue = await screen.findByRole('button', {
      name: /Tiếp tục: Cấu hình ca & phòng/i,
    })
    expect(step1Continue).toBeDisabled()

    const candidateFile = new File(['student_code\nSE180001'], 'candidates.csv', {
      type: 'text/csv',
    })
    fireEvent.change(screen.getByLabelText('Chọn tệp Excel danh sách thí sinh'), {
      target: { files: [candidateFile] },
    })
    await waitFor(() =>
      expect(officialExamService.previewCandidateImport).toHaveBeenCalledWith(
        'session-fe-existing',
        candidateFile,
        'APPEND',
      ),
    )
    await waitFor(() => expect(step1Continue).toBeEnabled())

    // Advance from Step 1 -> Step 2 (both FE and RE exist, so openCreateShift defaults to FE).
    fireEvent.click(step1Continue)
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
      if (req.operation === 'MERGE_INTO_SHIFT') {
        const sourceOverride = req.roomOverrides?.find((item) => item.shiftId === ca2.id)
        const conflicts = []
        if (!['Lab 501', 'Phòng 102'].includes(sourceOverride?.roomLab ?? '')) {
          conflicts.push({
            shiftId: ca2.id,
            field: 'roomLab',
            message: 'Phòng 101 đã được dùng ở Ca 1.',
            suggestedRoomLab: 'Phòng 102',
          })
        }
        if (sourceOverride?.proctorUserId !== 'proc-2') {
          conflicts.push({
            shiftId: ca2.id,
            field: 'proctorUserId',
            message: "Giám thị 'Giám thị 1' đang bận ở ca 'Ca 1' tại Phòng 101.",
            suggestedProctorUserId: 'proc-2',
          })
        }
        if (sourceOverride?.examinerUserId !== 'exam-2') {
          conflicts.push({
            shiftId: ca2.id,
            field: 'examinerUserId',
            message: "Giám khảo 'Giám khảo 1' đang bận ở ca 'Ca 1' tại Phòng 101.",
            suggestedExaminerUserId: 'exam-2',
          })
        }
        if (conflicts.length > 0) {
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
            conflicts,
            roomPreviews: [
              {
                shiftId: 'shift-ca2',
                shiftName: 'Ca 1',
                roomLab: sourceOverride?.roomLab ?? 'Phòng 101',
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
    expect(screen.getAllByText('Trùng phòng trong cùng ca thi.')).toHaveLength(1)
    expect(screen.getByText('Trùng giám thị trong cùng ca thi.')).toBeInTheDocument()
    expect(screen.queryByText('Giám khảo đang bận ở ca khác.')).not.toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Còn 3 xung đột cần xử lý')

    const confirmBtn = screen.getByRole('button', { name: /Xác nhận dồn sang ca đích/i })
    expect(confirmBtn).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: /Phòng thi cho Ca 2/ }))
    fireEvent.click(await screen.findByRole('option', { name: /Nhập tên phòng khác/ }))
    fireEvent.change(screen.getByRole('textbox', { name: /Phòng thi cho Ca 2/ }), {
      target: { value: 'Lab 501' },
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('Còn 2 xung đột cần xử lý')
    expect(screen.getByText('Trùng giám thị trong cùng ca thi.')).toBeInTheDocument()
    expect(screen.queryByText('Trùng phòng trong cùng ca thi.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Giám thị cho Ca 2/ }))
    fireEvent.click(await screen.findByRole('option', { name: /Giám thị 2/ }))
    expect(screen.queryByText('Trùng giám thị trong cùng ca thi.')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Giám khảo cho Ca 2/ }))
    fireEvent.click(await screen.findByRole('option', { name: /Giám khảo 2/ }))
    await waitFor(() => expect(confirmBtn).toBeEnabled())
    expect(officialExamService.reorganizeSessionShifts).toHaveBeenLastCalledWith(
      'session-1',
      expect.objectContaining({
        dryRun: true,
        roomOverrides: [
          { shiftId: ca2.id, roomLab: 'Lab 501', proctorUserId: 'proc-2', examinerUserId: 'exam-2' },
        ],
      }),
    )
    fireEvent.click(screen.getByRole('button', { name: /Hoàn tác thay đổi/ }))
    expect(confirmBtn).toBeDisabled()
    expect(await screen.findByText(/Phòng 101 đã được dùng ở Ca 1/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Tự đổi sang phòng & nhân sự rảnh/i }))

    await waitFor(() => expect(confirmBtn).toBeEnabled())
    fireEvent.click(confirmBtn)

    await waitFor(() =>
      expect(officialExamService.reorganizeSessionShifts).toHaveBeenCalledWith(
        'session-1',
        expect.objectContaining({
          operation: 'MERGE_INTO_SHIFT',
          dryRun: false,
          renumberPreOpenShifts: true,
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

  it('blocks the entire roster when one student is outside the class', async () => {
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
      validCount: 1,
      invalidCount: 1,
      duplicateCount: 0,
      canCommit: false,
      existingCandidateCount: 0,
      projectedTotalCandidates: 1,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 1,
      issues: [{ sourceRow: 3, message: 'Ngoài lớp học phần' }],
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
          isValid: false,
          issues: ['Ngoài lớp học phần'],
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

    expect(
      await screen.findByText(/Chỉnh sửa tệp Excel\/CSV và tải lại để tiếp tục/i),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Xác nhận lưu/i })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /Tất cả/i }))
    const inClassRow = screen.getByText('SE180001').closest('tr')
    expect(inClassRow).not.toBeNull()
    expect(within(inClassRow!).getByText('Hợp lệ')).toBeInTheDocument()
    const outOfClassRow = screen.getByText('SE180002').closest('tr')
    expect(outOfClassRow).not.toBeNull()
    expect(within(outOfClassRow!).getByText('Ngoài lớp học phần')).toBeInTheDocument()
  })

  it('loads published FE retake candidates for RE and adds the selected roster through the existing candidate API', async () => {
    vi.mocked(officialExamService.getSessionCandidates).mockResolvedValue({
      sessionId: 'session-re',
      examAttemptType: 'RE',
      totalCount: 0,
      allocatedCount: 0,
      unallocatedCount: 0,
      pageNumber: 1,
      pageSize: 100,
      items: [],
    })
    vi.mocked(officialExamService.getRetakeCandidatesFromFe).mockResolvedValue({
      reSessionId: 'session-re',
      feSessionId: 'session-fe',
      feSessionTitle: 'PRN231 · Thi lần 1',
      candidates: [
        {
          studentId: 'student-absent',
          studentCode: 'SE180010',
          fullName: 'Sinh viên vắng thi',
          email: 'absent@fpt.edu.vn',
          feScore: 0,
          retakeReason: 'ABSENT',
        },
      ],
      unpublishedFeTicketCount: 3,
      warningMessage: null,
    })
    vi.mocked(officialExamService.addSessionCandidates).mockResolvedValue({
      sessionId: 'session-re',
      examAttemptType: 'RE',
      addedCount: 1,
      addedStudentCodes: ['SE180010'],
      alreadyExistsStudentCodes: [],
      notFoundStudentCodes: [],
      totalCandidateCount: 1,
      recommendedTotalRooms: 1,
      addedAt: '2026-12-29T08:00:00.000Z',
    })

    render(<ToastHost />)
    render(
      <CandidateRosterImportPanel
        sessionId="session-re"
        examAttemptType="RE"
        onRosterChanged={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Lấy tự động từ đợt FE' }))
    expect(await screen.findByText(/Đợt FE còn 3 vé chưa công bố điểm/)).toBeInTheDocument()
    expect(await screen.findByText('SE180010 · Sinh viên vắng thi')).toBeInTheDocument()
    expect(screen.getByText('Vắng thi')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Thêm 1 SV đã chọn' }))

    await waitFor(() =>
      expect(officialExamService.addSessionCandidates).toHaveBeenCalledWith('session-re', {
        studentIds: ['student-absent'],
      }),
    )
    expect(await screen.findByText('Đã thêm 1 thí sinh vắng thi/chưa đạt từ đợt FE vào danh sách RE.')).toBeInTheDocument()
    expect(screen.queryByText('SE180010 · Sinh viên vắng thi')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /SV đã chọn/ })).not.toBeInTheDocument()
    vi.mocked(officialExamService.getSessionCandidates).mockResolvedValue({
      sessionId: 'session-re', examAttemptType: 'RE', totalCount: 1, allocatedCount: 0,
      unallocatedCount: 1, pageNumber: 1, pageSize: 100,
      items: [{
        studentId: 'student-absent', studentCode: 'SE180010', fullName: 'Sinh viên vắng thi',
        email: null, importedAt: '2026-12-29T08:00:00.000Z', isAllocated: false,
        ticketId: null, shiftId: null, roomLab: null, seatNumber: null, ticketStatus: null,
      }],
    })
    fireEvent.click(screen.getByRole('button', { name: 'Lấy tự động từ đợt FE' }))
    expect(await screen.findByText('Không còn thí sinh từ đợt FE để thêm vào danh sách thi lại.')).toBeInTheDocument()
    expect(screen.queryByText('SE180010 · Sinh viên vắng thi')).not.toBeInTheDocument()
    expect(officialExamService.addSessionCandidates).toHaveBeenCalledTimes(1)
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

  it.each([
    ['Fall 2026', 'FA26', 'Fall 2026 (FA26)'],
    ['', 'FA26', 'FA26'],
    ['Fall 2026', '', 'Fall 2026'],
    ['', '', 'Chưa xác định học kỳ'],
  ])('uses semester metadata in the shift dialog for name "%s" and code "%s"', async (name, code, expected) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    onTestFinished(() => { vi.useRealTimers() })
    vi.setSystemTime(new Date('2026-10-15T03:00:00Z'))
    const semesterId = '00000000-0000-0000-0000-000000000007'
    vi.mocked(classService.listSemesters).mockResolvedValue([
      { id: semesterId, name, code, startDate: '2026-09-01', endDate: '2026-12-31', isActive: true },
    ])
    vi.mocked(officialExamService.getSessions).mockResolvedValue([
      {
        id: 'session-1',
        courseId: 'course-1',
        courseCode: 'ENT101',
        semesterId,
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
    vi.mocked(officialExamService.getShifts).mockResolvedValue([])
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    render(
      <MemoryRouter initialEntries={['/examination-officer/exams/session-1?step=2']}>
        <Routes>
          <Route path="/examination-officer/exams/:sessionId" element={<ExaminationOfficerExamDetailPage />} />
        </Routes>
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('button', { name: /Thêm ca/ }))
    const dialog = await screen.findByRole('dialog')
    await waitFor(() => expect(dialog).toHaveTextContent(`ENT101 · ${expected} · Thi lần 1 (FE)`))
    expect(dialog).not.toHaveTextContent(semesterId)
    expect(classService.listSemesters).toHaveBeenCalledTimes(1)
  })

  it('ExaminationOfficerExamDetailPage hides the Step 2 distribution badge and shows shift groups, >5 rooms advisory, evictOverflowToWaitingList checkbox, and Step 5 D9.2 banners', async () => {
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

    expect(await screen.findByRole('heading', { name: 'Bước 2 · Ca & Phòng thi' })).toBeInTheDocument()
    expect(
      screen.queryByText('ENT/PEN · Chung 1 đề/ca · Khác đề giữa các ca'),
    ).not.toBeInTheDocument()
    // Shift Group Container header & >5 rooms advisory banner
    expect(await screen.findByText(/Ca 1 · .*6 phòng · 120\/144 ghế/i)).toBeInTheDocument()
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

  it('keeps the selected shared shift group aligned with the refreshed server schedule after extending its end time', async () => {
    const startCa1 = '2099-10-10T01:00:00.000Z'
    const endCa1 = '2099-10-10T02:00:00.000Z'
    const startCa2 = '2099-10-10T03:00:00.000Z'
    const endCa2 = '2099-10-10T04:00:00.000Z'
    const extendedEndCa2 = '2099-10-10T04:30:00.000Z'
    const initialShifts = [
      makeShift({
        id: 'ca1-r1',
        shiftName: 'Ca 1 - Phòng 101',
        roomLab: 'Phòng 101',
        startTime: startCa1,
        endTime: endCa1,
        originalStartTime: startCa1,
        originalEndTime: endCa1,
      }),
      makeShift({
        id: 'ca1-r2',
        shiftName: 'Ca 1 - Phòng 102',
        roomLab: 'Phòng 102',
        startTime: startCa1,
        endTime: endCa1,
        originalStartTime: startCa1,
        originalEndTime: endCa1,
      }),
      makeShift({
        id: 'ca2-r1',
        shiftName: 'Ca 2 - Phòng 201',
        roomLab: 'Phòng 201',
        startTime: startCa2,
        endTime: endCa2,
        originalStartTime: startCa2,
        originalEndTime: endCa2,
        proctorUserId: 'proc-1',
        examinerUserId: 'exam-1',
      }),
      makeShift({
        id: 'ca2-r2',
        shiftName: 'Ca 2 - Phòng 202',
        roomLab: 'Phòng 202',
        startTime: startCa2,
        endTime: endCa2,
        originalStartTime: startCa2,
        originalEndTime: endCa2,
        proctorUserId: 'proc-2',
        examinerUserId: 'exam-2',
      }),
    ]
    const refreshedShifts = initialShifts.map((shift) =>
      shift.id.startsWith('ca2-')
        ? { ...shift, endTime: extendedEndCa2, originalEndTime: extendedEndCa2 }
        : shift,
    )
    let shiftLoadCount = 0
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
        candidateCount: 40,
        allocatedCandidateCount: 40,
      },
    ])
    vi.mocked(officialExamService.getShifts).mockImplementation(async () => {
      shiftLoadCount += 1
      return shiftLoadCount === 1 ? initialShifts : refreshedShifts
    })
    vi.mocked(officialExamService.getExamSets).mockResolvedValue([])
    vi.mocked(officialExamService.getEnrollmentEstimate).mockResolvedValue(null as never)
    vi.mocked(officialExamService.updateShift).mockResolvedValue(undefined)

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

    const groupSelect = await screen.findByLabelText('Ca thi cần xem')
    fireEvent.click(groupSelect)
    fireEvent.click(await screen.findByRole('option', { name: /^Ca 2/ }))
    expect(await screen.findByText(/Ca 2 · 2 phòng/)).toBeInTheDocument()

    const editButtons = await screen.findAllByRole('button', { name: 'Chỉnh sửa phòng và lịch' })
    fireEvent.click(editButtons[0])
    const editDialog = await screen.findByRole('dialog', { name: /Chỉnh sửa phòng và lịch/i })
    fireEvent.change(within(editDialog).getByLabelText(/^Kết thúc/i), {
      target: { value: toDateTimeLocalValue(extendedEndCa2) },
    })
    expect(
      await within(editDialog).findByText(/Gia hạn giờ kết thúc sẽ đồng bộ cho 2 phòng cùng ca/),
    ).toBeInTheDocument()

    fireEvent.click(within(editDialog).getByRole('button', { name: /Lưu cập nhật phòng/i }))

    await waitFor(() => {
      expect(officialExamService.updateShift).toHaveBeenCalledWith(
        'ca2-r1',
        expect.objectContaining({ endTime: extendedEndCa2 }),
      )
      expect(officialExamService.getShifts).toHaveBeenCalledTimes(2)
    })
    expect(await screen.findByText(/Ca 2 · 2 phòng/)).toBeInTheDocument()
    expect(groupSelect).toHaveTextContent('Ca 2')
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
      await screen.findByText('1 bài chấm gặp lỗi'),
    ).toBeInTheDocument()
  })

  it('ExaminationOfficerExamDetailPage enforces 15m pre-start cancel-with-reason cutoff, semester bounds + cross-course 15m turnaround in Edit Room, and shows per-room Kiosk sync & DLQ pills', async () => {
    const soonStart = new Date(Date.now() + 10 * 60_000).toISOString()
    const soonEnd = new Date(Date.now() + 70 * 60_000).toISOString()
    const farStart = '2099-10-10T03:00:00.000Z'
    const farEnd = '2099-10-10T04:00:00.000Z'

    const soonRoom = makeShift({
      id: 'shift-soon-cutoff',
      shiftName: 'Ca 1',
      roomLab: 'Phòng 201',
      startTime: soonStart,
      endTime: soonEnd,
      proctorUserId: 'proc-1',
      examinerUserId: 'exam-1',
      status: 'scheduled',
      assignedTicketsCount: 2,
    })
    const editableRoom = makeShift({
      id: 'shift-editable',
      shiftName: 'Ca 2',
      roomLab: 'Phòng 202',
      startTime: farStart,
      endTime: farEnd,
      proctorUserId: 'proc-1',
      examinerUserId: 'exam-1',
      status: 'scheduled',
      assignedTicketsCount: 1,
    })
    const editableSiblingRoom = makeShift({
      id: 'shift-editable-sibling',
      shiftName: 'Ca 2',
      roomLab: 'Phòng 204',
      startTime: farStart,
      endTime: farEnd,
      proctorUserId: 'proc-2',
      examinerUserId: 'exam-2',
      status: 'scheduled',
      assignedTicketsCount: 1,
    })
    const completedSyncRoom = makeShift({
      id: 'shift-completed-sync',
      shiftName: 'Ca 1',
      roomLab: 'Phòng 203',
      startTime: soonStart,
      endTime: soonEnd,
      proctorUserId: 'proc-2',
      examinerUserId: 'exam-2',
      status: 'completed',
      isExamPublished: true,
      assignedTicketsCount: 1,
    })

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
        candidateCount: 4,
        allocatedCandidateCount: 4,
      },
    ])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([
      soonRoom,
      editableRoom,
      editableSiblingRoom,
      completedSyncRoom,
    ])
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
      importedCandidateCount: 4,
      semesterEnrolledCount: 4,
      eligibleStudentCount: 4,
      allocatedStudentCount: 4,
      unallocatedStudentCount: 0,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 1,
      recommendedAdditionalRooms: 0,
      currentShiftRoomCount: 3,
      currentTotalCapacity: 72,
      currentAvailableSeats: 68,
      handedOverExamSetCount: 0,
    })
    // Cross-course shift ending 10 minutes before editableRoom starts (01:50-02:50 UTC vs 03:00-04:00 UTC)
    vi.mocked(officialExamService.getBusySchedules).mockResolvedValue([
      {
        shiftId: 'cross-course-tight',
        sessionId: 'other-session',
        courseId: 'other-course',
        courseCode: 'PRN231',
        shiftName: 'Ca 1 PRN',
        roomLab: 'Phòng 101',
        startTime: '2099-10-10T01:50:00.000Z',
        endTime: '2099-10-10T02:50:00.000Z',
        proctorUserId: 'proc-2',
        examinerUserId: 'exam-2',
      },
    ])
    vi.mocked(readRecovery).mockImplementation(async (shiftId) =>
      shiftId === 'shift-completed-sync'
        ? [
            {
              ticketId: 'tk-sync-1',
              seatNumber: 1,
              studentId: 'stu-1',
              status: 'IN_PROGRESS',
              pendingCount: 2,
              lastSyncAt: null,
              resumeState: 'SYNC_ONLY',
              incidents: [],
            },
          ]
        : [],
    )
    vi.mocked(deadLetterQueueService.listForExaminationOfficer).mockResolvedValue([
      {
        id: 'dlq-room-1',
        taskType: 'OFFICIAL_GRADING',
        flowType: 'OFFICIAL_EXAM',
        managedByRole: 'examination_officer',
        payloadJson: JSON.stringify({ shiftId: 'shift-soon-cutoff' }),
        errorMessage: 'Whisper timeout',
        retryCount: 2,
        status: 'pending',
        createdAt: '2099-10-10T02:10:00Z',
        resolvedAt: null,
      },
    ])
    vi.mocked(officialExamService.updateShiftStatus).mockResolvedValue({
      id: 'shift-soon-cutoff',
      status: 'cancelled',
    } as never)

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

    // Per-room pending Kiosk sync & DLQ badges appear on Step 2
    expect(await screen.findByText(/1 SV chờ đồng bộ Kiosk/i)).toBeInTheDocument()
    expect(screen.getByText(/1 lỗi chấm DLQ/i)).toBeInTheDocument()

    // Within 15m pre-start cutoff: Xóa phòng thi is disabled and Hủy phòng thi requires reason
    const cutoffRoom = screen.getByText(/1 lỗi chấm DLQ/i).closest('article')
    expect(cutoffRoom).not.toBeNull()
    fireEvent.click(within(cutoffRoom!).getByRole('button', { name: /Thao tác khác tại/ }))
    const deleteBtns = screen.getAllByRole('button', { name: /Xóa phòng thi/i })
    expect(deleteBtns[0]).toBeDisabled()
    const cancelBtn = screen.getByRole('button', { name: /Hủy phòng thi/i })
    fireEvent.click(cancelBtn)
    const cancelDialog = await screen.findByRole('dialog')
    fireEvent.change(within(cancelDialog).getByLabelText(/Lý do hủy phòng/i), {
      target: { value: 'Sự cố điều hòa phòng 201 sát giờ thi' },
    })
    fireEvent.click(within(cancelDialog).getByRole('button', { name: /Xác nhận hủy phòng thi/i }))
    await waitFor(() =>
      expect(officialExamService.updateShiftStatus).toHaveBeenCalledWith(
        'shift-soon-cutoff',
        'cancelled',
        'Sự cố điều hòa phòng 201 sát giờ thi',
      ),
    )

    // Switch group selector to Ca 2 -> Edit Room on editableRoom blocks cross-course < 15m turnaround and out-of-semester date
    fireEvent.click(screen.getByRole('button', { name: 'Ca thi cần xem' }))
    fireEvent.click(await screen.findByRole('option', { name: 'Ca 2' }))
    const editButtons = await screen.findAllByRole('button', { name: 'Chỉnh sửa phòng và lịch' })
    fireEvent.click(editButtons[0])
    const editDialog = await screen.findByRole('dialog', { name: /Chỉnh sửa phòng và lịch/i })
    const currentEndValue = (within(editDialog).getByLabelText(/^Kết thúc/i) as HTMLInputElement).value
    const extendedEndDate = new Date(currentEndValue)
    extendedEndDate.setMinutes(extendedEndDate.getMinutes() + 30)
    const extendedEndValue = toDateTimeLocalValue(extendedEndDate.toISOString())
    fireEvent.change(within(editDialog).getByLabelText(/^Kết thúc/i), {
      target: { value: extendedEndValue },
    })
    expect(
      await within(editDialog).findByText(
        'Gia hạn giờ kết thúc sẽ đồng bộ cho 2 phòng cùng ca (Phòng 202, Phòng 204). Hệ thống sẽ kiểm tra lịch của từng phòng trước khi lưu.',
      ),
    ).toBeInTheDocument()

    fireEvent.click(within(editDialog).getByRole('button', { name: 'Phòng thi' }))
    fireEvent.click(await screen.findByRole('option', { name: /Phòng 101/ }))
    fireEvent.click(within(editDialog).getByRole('button', { name: /Lưu cập nhật phòng/i }))
    expect(
      await within(editDialog).findByText(/chưa đủ 15 phút chuyển ca/i),
    ).toBeInTheDocument()
    expect(officialExamService.updateShift).not.toHaveBeenCalled()

    // Restore valid room, then test semester date bounds guard
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Phòng thi' }))
    fireEvent.click(await screen.findByRole('option', { name: /Phòng 202/ }))
    fireEvent.change(within(editDialog).getByLabelText(/Bắt đầu/i), {
      target: { value: '2100-02-01T08:00' },
    })
    fireEvent.change(within(editDialog).getByLabelText(/^Kết thúc/i), {
      target: { value: '2100-02-01T09:00' },
    })
    fireEvent.click(within(editDialog).getByRole('button', { name: /Lưu cập nhật phòng/i }))
    expect(
      await within(editDialog).findByText(/phải nằm trong thời gian của học kỳ đã chọn/i),
    ).toBeInTheDocument()
    expect(officialExamService.updateShift).not.toHaveBeenCalled()

    // Close Edit Room dialog and verify Step 5 pendingSyncSummary banner
    fireEvent.click(within(editDialog).getByRole('button', { name: /^Hủy$/i }))
    fireEvent.click(screen.getByRole('tab', { name: /Giám sát & Công bố/i }))
    expect(
      await screen.findByText(/đang còn bài thi chưa đồng bộ xong từ Kiosk/i),
    ).toBeInTheDocument()
  })

  it('BatchShiftCreatorModal filters existingShifts by sessionId for group naming and blocks < 15m room/proctor turnaround on submit', async () => {
    const ownSessionCa1 = makeShift({
      id: 'own-ca1',
      sessionId: 'session-1',
      shiftName: 'Ca 1',
      roomLab: 'Phòng 101',
      startTime: '2099-10-10T01:00:00.000Z',
      endTime: '2099-10-10T02:00:00.000Z',
    })
    const otherSessionCa8 = makeShift({
      id: 'other-ca8',
      sessionId: 'session-other',
      shiftName: 'Ca 8',
      roomLab: 'Phòng 808',
      startTime: '2099-10-10T04:00:00.000Z',
      endTime: '2099-10-10T05:00:00.000Z',
    })
    const tightCrossCourse: BusyScheduleShift[] = [
      {
        shiftId: 'tight-1',
        sessionId: 'session-other',
        courseId: 'other-course',
        courseCode: 'PRN231',
        shiftName: 'Ca 2 PRN',
        roomLab: 'Phòng 301',
        startTime: '2099-10-10T01:20:00.000Z',
        endTime: '2099-10-10T02:20:00.000Z',
        proctorUserId: 'proc-1',
        examinerUserId: 'exam-1',
      },
    ]

    render(
      <BatchShiftCreatorModal
        open
        sessionId="session-1"
        recommendedRooms={1}
        blueprintDurationMinutes={60}
        unallocatedStudentCount={15}
        handedOverExamSetCount={0}
        semesterBounds={{ startDate: '2099-09-01', endDate: '2099-12-31', code: 'FA26' }}
        proctors={[
          { userId: 'proc-1', fullName: 'Giám thị 1' },
          { userId: 'proc-2', fullName: 'Giám thị 2' },
        ]}
        examiners={[
          { userId: 'exam-1', fullName: 'Giám khảo 1' },
          { userId: 'exam-2', fullName: 'Giám khảo 2' },
        ]}
        existingShifts={[ownSessionCa1, otherSessionCa8]}
        busySchedules={tightCrossCourse}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    )

    // Ignores otherSessionCa8 -> suggests Ca 2 instead of Ca 9
    expect(screen.getByDisplayValue('Ca 2')).toBeInTheDocument()
    // Auto-pick skips proc-1 (within < 15m turnaround of 02:20 -> 02:30), picks proc-2, while exam-1 is allowed because Examiner is not blocked by turnaround gap
    expect(screen.getByRole('button', { name: /Giám thị phòng 1/i })).toHaveTextContent('Giám thị 2')
    expect(screen.getByRole('button', { name: /Giám khảo phòng 1/i })).toHaveTextContent('Giám khảo 1')

    // Manually enter room Phòng 301 (ends 02:20 vs starts 02:30 -> 10m < 15m) -> blocked on submit
    fireEvent.click(screen.getByRole('button', { name: 'Tên phòng 1' }))
    fireEvent.click(await screen.findByRole('option', { name: /Phòng 301/ }))
    fireEvent.click(screen.getByRole('button', { name: /Tạo Ca 2 và 1 phòng/i }))
    expect(
      await screen.findByText(/chưa đủ 15 phút chuyển ca/i),
    ).toBeInTheDocument()
    expect(officialExamService.batchOpenShifts).not.toHaveBeenCalled()
  })

  it('BatchShiftCreatorModal balances offline examiners round-robin across 3 rooms with 2 lecturers and groupShiftsIntoShiftGroups keeps originalEndTime (P1 #7)', () => {
    render(
      <BatchShiftCreatorModal
        open
        sessionId="session-1"
        recommendedRooms={3}
        blueprintDurationMinutes={60}
        unallocatedStudentCount={60}
        handedOverExamSetCount={0}
        semesterBounds={{ startDate: '2099-09-01', endDate: '2099-12-31', code: 'FA26' }}
        proctors={[
          { userId: 'proc-1', fullName: 'Giám thị 1' },
          { userId: 'proc-2', fullName: 'Giám thị 2' },
          { userId: 'proc-3', fullName: 'Giám thị 3' },
        ]}
        examiners={[
          { userId: 'exam-1', fullName: 'Giám khảo 1' },
          { userId: 'exam-2', fullName: 'Giám khảo 2' },
        ]}
        existingShifts={[]}
        busySchedules={[]}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: /Giám khảo phòng 1/i })).toHaveTextContent('Giám khảo 1')
    expect(screen.getByRole('button', { name: /Giám khảo phòng 2/i })).toHaveTextContent('Giám khảo 2')
    expect(screen.getByRole('button', { name: /Giám khảo phòng 3/i })).toHaveTextContent('Giám khảo 1')

    // P1 #7: groupShiftsIntoShiftGroups keeps canonical originalStartTime/originalEndTime for MERGE_INTO_SHIFT
    const extendedRoom = makeShift({
      id: 'ext-1',
      shiftName: 'Ca 1',
      originalStartTime: '2099-10-10T01:00:00.000Z',
      originalEndTime: '2099-10-10T02:00:00.000Z',
      startTime: '2099-10-10T01:00:00.000Z',
      endTime: '2099-10-10T02:30:00.000Z',
    })
    const groups = groupShiftsIntoShiftGroups([extendedRoom])
    expect(groups).toHaveLength(1)
    expect(groups[0].endTime).toBe('2099-10-10T02:00:00.000Z')
  })
})
