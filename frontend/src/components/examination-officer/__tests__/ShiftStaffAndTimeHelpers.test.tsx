import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { onTestFinished, describe, expect, it, vi } from 'vitest'
import { ShiftTimeRangePicker } from '../ShiftTimeRangePicker'
import { CreateSingleShiftDialog } from '../SingleShiftDialog'
import { RequestExamPreparationDialog } from '../RequestExamPreparationDialog'
import { computeDefaultRequiredExamSets, computeMaxAllowedExamSets } from '../eoFormatters'
import { examPreparationService } from '@/services/examPreparation.service'
import {
  collectBusyScheduleForWindow,
  createInitialShiftForm,
  createShiftRoomRow,
  DEFAULT_SUGGESTED_SHIFT_GAP_MINUTES,
  findShiftGapConflicts,
  formatShiftTimeSummaryVi,
  getBlueprintDurationError,
  getDefaultShiftWindow,
  getLocalTodayDate,
  isWithinTurnaroundGap,
  mergeBusyScheduleSources,
  MIN_SHIFT_GAP_MINUTES,
  pickRoundRobinExaminer,
  resolveShiftStaffPools,
  shiftEndPreservingDuration,
  suggestNextShiftTimes,
  toVietnamDateYmd,
} from '../shiftStaffHelpers'
import { officialExamService } from '@/services/officialExam.service'

describe('EO Shift Staff & Time UX Helpers', () => {
  it('requires an attached blueprint duration without turning an advisory duration into a blocker', () => {
    expect(
      getBlueprintDurationError('2026-12-20T08:00', '2026-12-20T08:59', 60),
    ).toContain('ngắn hơn Khung đề đã gắn')
    expect(getBlueprintDurationError('2026-12-20T08:00', '2026-12-20T09:00', 60)).toBeNull()
    expect(
      getBlueprintDurationError('2026-12-20T08:00:30', '2026-12-20T09:00:00', 60),
    ).toContain('59 phút')
    expect(getBlueprintDurationError('2026-12-20T08:00', '2026-12-20T08:45', null)).toBeNull()
  })

  it('computes local today date and clamps default shift window to semester bounds', () => {
    const morningLocal = new Date(2026, 10, 28, 0, 15, 0)
    expect(getLocalTodayDate(morningLocal)).toBe('2026-11-28')

    const inside = getDefaultShiftWindow(
      { startDate: '2026-09-01', endDate: '2026-12-31' },
      60,
      new Date(2026, 10, 28, 12, 51, 0),
    )
    expect(inside).toEqual({
      startTime: '2026-11-28T13:00',
      endTime: '2026-11-28T14:00',
    })

    const beforeSemester = getDefaultShiftWindow(
      { startDate: '2027-01-10', endDate: '2027-04-30' },
      60,
      new Date(2026, 10, 28, 12, 51, 0),
    )
    expect(beforeSemester).toEqual({
      startTime: '2027-01-10T08:00',
      endTime: '2027-01-10T09:00',
    })

    const afterSemester = getDefaultShiftWindow(
      { startDate: '2026-01-01', endDate: '2026-04-30' },
      60,
      new Date(2026, 10, 28, 12, 51, 0),
    )
    expect(afterSemester).toEqual({
      startTime: '2026-04-30T08:00',
      endTime: '2026-04-30T09:00',
    })
  })

  it('auto-preserves shift duration when startTime changes and renders 24h Vietnamese summary', () => {
    expect(
      shiftEndPreservingDuration('2026-11-28T08:00', '2026-11-28T09:30', '2026-11-28T13:30'),
    ).toBe('2026-11-28T15:00')

    const summary = formatShiftTimeSummaryVi('2026-11-28T13:30', '2026-11-28T15:00')
    expect(summary).toContain('28/11/2026')
    expect(summary).toContain('13:30 → 15:00')
    expect(summary).toContain('(90 phút)')
  })

  it('resolves staff pools strictly from officialExamService.getShiftStaff and filters out non-proctor/department_head roles', async () => {
    const spy = vi.spyOn(officialExamService, 'getShiftStaff').mockResolvedValueOnce({
      proctors: [
        {
          userId: 'proctor-real-1',
          fullName: 'Giám thị Hải',
          email: 'haind@fpt.edu.vn',
          username: 'haind',
          role: 'proctor',
          detail: 'haind@fpt.edu.vn',
          isCourseAssigned: false,
        },
        {
          userId: 'head-leaked',
          fullName: 'Trưởng BM SE',
          email: 'headse@fpt.edu.vn',
          username: 'headse',
          role: 'department_head',
          detail: 'Trưởng BM SE',
          isCourseAssigned: false,
        },
        {
          userId: 'missing-role-proctor',
          fullName: 'Thiếu vai trò',
          email: 'norole@fpt.edu.vn',
          username: 'norole',
          role: '',
          detail: '',
          isCourseAssigned: false,
        },
      ],
      examiners: [
        {
          userId: 'lec-swd-1',
          fullName: 'Nguyễn Trọng Tốt',
          email: 'totnt@fpt.edu.vn',
          username: 'totnt',
          role: 'lecturer',
          detail: 'GV môn SWD392 · totnt@fpt.edu.vn',
          isCourseAssigned: true,
        },
        {
          userId: 'head-leaked',
          fullName: 'Trưởng BM SE',
          email: 'headse@fpt.edu.vn',
          username: 'headse',
          role: 'department_head',
          detail: 'Trưởng BM SE',
          isCourseAssigned: true,
        },
        {
          userId: 'missing-role-examiner',
          fullName: 'Thiếu vai trò GK',
          email: 'norole.gk@fpt.edu.vn',
          username: 'norole_gk',
          role: '',
          detail: '',
          isCourseAssigned: false,
        },
      ],
    })

    const pools = await resolveShiftStaffPools('course-swd', 'sem-fa26', [])
    expect(spy).toHaveBeenCalledWith({ courseId: 'course-swd', semesterId: 'sem-fa26' })
    expect(pools.proctors).toEqual([
      {
        userId: 'proctor-real-1',
        fullName: 'Giám thị Hải',
        detail: 'haind@fpt.edu.vn',
        teachingClassOverlapCount: 0,
        hasTeachingClassOverlap: false,
      },
      {
        userId: 'lec-swd-1',
        fullName: 'Nguyễn Trọng Tốt',
        detail: 'GV môn SWD392 · totnt@fpt.edu.vn',
        teachingClassOverlapCount: 0,
        hasTeachingClassOverlap: false,
      },
    ])
    expect(pools.examiners).toEqual([
      {
        userId: 'lec-swd-1',
        fullName: 'Nguyễn Trọng Tốt',
        detail: 'GV môn SWD392 · totnt@fpt.edu.vn',
        teachingClassOverlapCount: 0,
        hasTeachingClassOverlap: false,
      },
    ])
    spy.mockRestore()
  })

  it('ShiftTimeRangePicker supports quick presets, duration pills, and auto-shifts endTime', () => {
    const onChange = vi.fn()
    render(
      <ShiftTimeRangePicker
        startId="test-start"
        endId="test-end"
        startTime="2026-11-28T08:00"
        endTime="2026-11-28T09:00"
        mode="create"
        onChange={onChange}
      />,
    )

    // Đổi giờ bắt đầu -> tự giữ thời lượng 60p
    fireEvent.change(screen.getByLabelText('Bắt đầu *'), {
      target: { value: '2026-11-28T14:00' },
    })
    expect(onChange).toHaveBeenLastCalledWith('2026-11-28T14:00', '2026-11-28T15:00')

    // Chọn nhanh khung giờ 09:30 -> giữ ngày & thời lượng
    fireEvent.click(screen.getByRole('button', { name: '09:30' }))
    expect(onChange).toHaveBeenLastCalledWith('2026-11-28T09:30', '2026-11-28T10:30')

    // Chọn nhanh thời lượng 90p
    fireEvent.click(screen.getByRole('button', { name: '90p' }))
    expect(onChange).toHaveBeenLastCalledWith('2026-11-28T08:00', '2026-11-28T09:30')

    // Chọn nhanh "Thi ngay"
    fireEvent.click(screen.getByRole('button', { name: /Thi ngay/i }))
    const [nowStart, nowEnd] = onChange.mock.calls.at(-1) as [string, string]
    expect(new Date(nowEnd).getTime() - new Date(nowStart).getTime()).toBe(60 * 60_000)
  })

  it('ShiftTimeRangePicker edit mode jumps stale multi-day past dates to a future slot and warns on semester/end overflow', () => {
    const onChange = vi.fn()
    render(
      <ShiftTimeRangePicker
        startId="edit-start"
        endId="edit-end"
        startTime="2020-01-01T08:00"
        endTime="2020-01-01T09:00"
        mode="edit"
        semesterBounds={{ startDate: '2026-09-01', endDate: '2026-12-31', code: 'FA26' }}
        onChange={onChange}
      />,
    )

    expect(
      screen.getByText(/Khi cập nhật ca đã lên lịch, giờ bắt đầu mới cần ở trong tương lai/i),
    ).toBeInTheDocument()
    expect(screen.getByText(/đang nằm ngoài học kỳ FA26/i)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '09:30' }))
    const [nextStart, nextEnd] = onChange.mock.calls.at(-1) as [string, string]
    expect(new Date(nextStart).getTime()).toBeGreaterThan(Date.now())
    expect(new Date(nextEnd).getTime() - new Date(nextStart).getTime()).toBe(60 * 60_000)
  })

  it('ShiftTimeRangePicker edit mode hides <45m danger warning only while keeping exact original start and end times', () => {
    const originalStartLocal = '2099-11-28T08:00'
    const originalEndLocal = '2099-11-28T08:30'
    const originalStartIso = new Date(originalStartLocal).toISOString()
    const originalEndIso = new Date(originalEndLocal).toISOString()

    const { rerender } = render(
      <ShiftTimeRangePicker
        startId="edit-legacy-start"
        endId="edit-legacy-end"
        startTime={originalStartLocal}
        endTime={originalEndLocal}
        originalStartTime={originalStartIso}
        originalEndTime={originalEndIso}
        mode="edit"
        minDurationMinutes={45}
        onChange={vi.fn()}
      />,
    )

    expect(
      screen.queryByText(/Độ dài ca thi \(30 phút\) phải tối thiểu 45 phút\./i),
    ).not.toBeInTheDocument()

    // Editing endTime while remaining < 45m surfaces the red danger warning
    rerender(
      <ShiftTimeRangePicker
        startId="edit-legacy-start"
        endId="edit-legacy-end"
        startTime={originalStartLocal}
        endTime="2099-11-28T08:25"
        originalStartTime={originalStartIso}
        originalEndTime={originalEndIso}
        mode="edit"
        minDurationMinutes={45}
        onChange={vi.fn()}
      />,
    )

    const endChangedWarning = screen.getByText(
      'Độ dài ca thi (25 phút) phải tối thiểu 45 phút.',
    )
    expect(endChangedWarning).toBeInTheDocument()
    expect(endChangedWarning.closest('[role="status"]')).toHaveClass('border-rose-200')

    // Editing startTime while keeping original endTime (< 45m) also surfaces the danger warning
    rerender(
      <ShiftTimeRangePicker
        startId="edit-legacy-start"
        endId="edit-legacy-end"
        startTime="2099-11-28T08:05"
        endTime={originalEndLocal}
        originalStartTime={originalStartIso}
        originalEndTime={originalEndIso}
        mode="edit"
        minDurationMinutes={45}
        onChange={vi.fn()}
      />,
    )

    const startChangedWarning = screen.getByText(
      'Độ dài ca thi (25 phút) phải tối thiểu 45 phút.',
    )
    expect(startChangedWarning).toBeInTheDocument()
    expect(startChangedWarning.closest('[role="status"]')).toHaveClass('border-rose-200')
  })

  it('SingleShiftDialog allows shared examiner across parallel rooms while blocking duplicate proctor', () => {
    const baseForm = createInitialShiftForm({ startDate: '2026-09-01', endDate: '2026-12-31' })
    baseForm.semesterId = 'sem-1'
    baseForm.courseId = 'course-1'
    baseForm.shifts[0].shiftName = 'Ca 1'
    baseForm.shifts[0].startTime = '2026-11-29T09:30'
    baseForm.shifts[0].endTime = '2026-11-29T10:30'
    baseForm.shifts[0].rooms = [
      createShiftRoomRow({
        roomLab: 'A1',
        maxSeats: '24',
        proctorUserId: 'p1',
        examinerUserId: 'e1',
      }),
      createShiftRoomRow({
        roomLab: 'A2',
        maxSeats: '24',
        proctorUserId: 'p2',
        examinerUserId: 'e1',
      }),
    ]

    const commonProps = {
      open: true,
      busy: false,
      isLoading: false,
      isLoadingOfferings: false,
      isLoadingLecturers: false,
      semesters: [
        {
          id: 'sem-1',
          code: 'FA26',
          name: 'Fall 2026',
          startDate: '2026-09-01',
          endDate: '2026-12-31',
          isActive: true,
        },
      ],
      offerings: [
        {
          courseOfferingId: 'off-1',
          courseId: 'course-1',
          courseCode: 'SWD392',
          courseName: 'Software Architecture',
          description: null,
          credits: 3,
          academicProgramId: null,
          academicProgramCode: null,
          isCourseActive: true,
          isSelected: true,
        },
      ],
      selectedSemester: {
        id: 'sem-1',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-09-01',
        endDate: '2026-12-31',
        isActive: true,
      },
      selectedCourse: {
        courseOfferingId: 'off-1',
        courseId: 'course-1',
        courseCode: 'SWD392',
        courseName: 'Software Architecture',
        description: null,
        credits: 3,
        academicProgramId: null,
        academicProgramCode: null,
        isCourseActive: true,
        isSelected: true,
      },
      selectedCourseSessions: [],
      proctorOptions: [
        { userId: 'p1', fullName: 'Giám thị 1' },
        { userId: 'p2', fullName: 'Giám thị 2' },
      ],
      examinerOptions: [
        { userId: 'e1', fullName: 'Giám khảo 1' },
        { userId: 'e2', fullName: 'Giám khảo 2' },
      ],
      error: '',
      offeringsError: '',
      lecturersError: '',
      onClose: vi.fn(),
      onSubmit: vi.fn(),
      onSemesterChange: vi.fn(),
      onCourseChange: vi.fn(),
      onChangeField: vi.fn(),
    }

    const { rerender } = render(<CreateSingleShiftDialog {...commonProps} shiftForm={baseForm} />)

    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i }))

    expect(
      screen.queryByText(/Một Giám khảo không thể chấm đồng thời 2 phòng trong cùng khung giờ/i),
    ).not.toBeInTheDocument()
    expect(screen.queryByText('Giám khảo trùng phòng khác')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Tiếp tục: Xem lại/i })).toBeEnabled()

    const duplicateProctorForm = {
      ...baseForm,
      shifts: [
        {
          ...baseForm.shifts[0],
          rooms: [
            createShiftRoomRow({
              roomLab: 'A1',
              maxSeats: '24',
              proctorUserId: 'p1',
              examinerUserId: 'e1',
            }),
            createShiftRoomRow({
              roomLab: 'A2',
              maxSeats: '24',
              proctorUserId: 'p1',
              examinerUserId: 'e2',
            }),
          ],
        },
      ],
    }

    rerender(<CreateSingleShiftDialog {...commonProps} shiftForm={duplicateProctorForm} />)
    expect(screen.getByRole('button', { name: /Tiếp tục: Xem lại/i })).toBeDisabled()
  })

  it('SingleShiftDialog disables recommendation Apply buttons while candidate file is loading or invalid', () => {
    const baseForm = createInitialShiftForm({ startDate: '2026-09-01', endDate: '2026-12-31' })
    baseForm.semesterId = 'sem-1'
    baseForm.courseId = 'course-1'
    const invalidFile = new File(['bad'], 'bad.xlsx', {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })

    const commonProps = {
      open: true,
      busy: false,
      isLoading: false,
      isLoadingOfferings: false,
      isLoadingLecturers: false,
      semesters: [
        {
          id: 'sem-1',
          code: 'FA26',
          name: 'Fall 2026',
          startDate: '2026-09-01',
          endDate: '2026-12-31',
          isActive: true,
        },
      ],
      offerings: [
        {
          courseOfferingId: 'off-1',
          courseId: 'course-1',
          courseCode: 'SWD392',
          courseName: 'Software Architecture',
          description: null,
          credits: 3,
          academicProgramId: null,
          academicProgramCode: null,
          isCourseActive: true,
          isSelected: true,
        },
      ],
      selectedSemester: {
        id: 'sem-1',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-09-01',
        endDate: '2026-12-31',
        isActive: true,
      },
      selectedCourse: {
        courseOfferingId: 'off-1',
        courseId: 'course-1',
        courseCode: 'SWD392',
        courseName: 'Software Architecture',
        description: null,
        credits: 3,
        academicProgramId: null,
        academicProgramCode: null,
        isCourseActive: true,
        isSelected: true,
      },
      selectedEligibleCourse: {
        courseId: 'course-1',
        courseCode: 'SWD392',
        courseName: 'Software Architecture',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 2,
        eligibleStudentCount: 48,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 2,
        activeExamStructureId: 'struct-1',
        activeExamStructureName: 'Final',
        handedOverExamSetCount: 24,
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        existingSessionId: null,
        existingSessionTitle: null,
        existingSessionStatus: null,
        feSession: null,
        reSession: null,
      },
      selectedCourseSessions: [],
      proctorOptions: [],
      examinerOptions: [],
      shiftForm: baseForm,
      error: '',
      offeringsError: '',
      lecturersError: '',
      onSelectCandidateFile: vi.fn(),
      onClose: vi.fn(),
      onSubmit: vi.fn(),
      onSemesterChange: vi.fn(),
      onCourseChange: vi.fn(),
      onChangeField: vi.fn(),
    }

    const { rerender } = render(
      <CreateSingleShiftDialog
        {...commonProps}
        candidateFile={invalidFile}
        candidateImportBusy
        candidatePreview={null}
      />,
    )

    expect(screen.queryByText(/Sinh viên dự kiến/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Áp dụng đề xuất & sang Bước 2/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeDisabled()

    rerender(
      <CreateSingleShiftDialog
        {...commonProps}
        candidateFile={invalidFile}
        candidateImportBusy={false}
        candidatePreview={{
          sessionId: 'sess-1',
          examAttemptType: 'FE',
          mode: 'REPLACE',
          totalRows: 2,
          validCount: 0,
          invalidCount: 2,
          duplicateCount: 0,
          canCommit: false,
          existingCandidateCount: 0,
          projectedTotalCandidates: 0,
          maxStudentsPerRoom: 24,
          recommendedTotalRooms: 0,
          issues: [{ sourceRow: 2, message: 'MSSV không hợp lệ' }],
          rows: [],
        }}
      />,
    )

    expect(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeDisabled()

    // Removing the broken file still blocks Step 1 progression until a valid file is uploaded
    rerender(
      <CreateSingleShiftDialog
        {...commonProps}
        candidateFile={null}
        candidateImportBusy={false}
        candidatePreview={null}
      />,
    )

    expect(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeDisabled()

    const validFile = new File(['student_code\nSE180001'], 'valid.csv', { type: 'text/csv' })
    rerender(
      <CreateSingleShiftDialog
        {...commonProps}
        candidateFile={validFile}
        candidateImportBusy={false}
        candidatePreview={{
          sessionId: 'sess-1',
          examAttemptType: 'FE',
          mode: 'REPLACE',
          totalRows: 1,
          validCount: 1,
          invalidCount: 0,
          duplicateCount: 0,
          canCommit: true,
          existingCandidateCount: 0,
          projectedTotalCandidates: 1,
          maxStudentsPerRoom: 24,
          recommendedTotalRooms: 1,
          issues: [],
          rows: [],
        }}
      />,
    )

    expect(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeEnabled()
  })

  it('enforces Step 1 required candidates across Excel/CSV and Manual entry modes', () => {
    const baseForm = createInitialShiftForm()
    baseForm.semesterId = 'sem-1'
    baseForm.courseId = 'course-1'
    const sharedProps = {
      open: true,
      busy: false,
      isLoading: false,
      isLoadingOfferings: false,
      isLoadingLecturers: false,
      semesters: [
        {
          id: 'sem-1',
          code: 'FA26',
          name: 'Fall 2026',
          startDate: '2026-09-01',
          endDate: '2026-12-31',
          isActive: true,
        },
      ],
      offerings: [
        {
          courseOfferingId: 'offering-1',
          courseId: 'course-1',
          courseCode: 'PRN231',
          courseName: 'Back-End .NET',
          description: null,
          credits: 3,
          isCourseActive: true,
          isSelected: true,
          semesterId: 'sem-1',
          academicProgramId: 'prog-se',
          academicProgramCode: 'SE',
        },
      ],
      selectedSemester: {
        id: 'sem-1',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-09-01',
        endDate: '2026-12-31',
        isActive: true,
      },
      selectedCourse: {
        courseOfferingId: 'offering-1',
        courseId: 'course-1',
        courseCode: 'PRN231',
        courseName: 'Back-End .NET',
        description: null,
        credits: 3,
        isCourseActive: true,
        isSelected: true,
        semesterId: 'sem-1',
        academicProgramId: 'prog-se',
        academicProgramCode: 'SE',
      },
      selectedCourseSessions: [],
      proctorOptions: [],
      examinerOptions: [],
      shiftForm: baseForm,
      error: '',
      offeringsError: '',
      lecturersError: '',
      onSelectCandidateFile: vi.fn(),
      onToggleManualStudent: vi.fn(),
      onChangeManualCodesInput: vi.fn(),
      onClose: vi.fn(),
      onSubmit: vi.fn(),
      onSemesterChange: vi.fn(),
      onCourseChange: vi.fn(),
      onChangeField: vi.fn(),
    }

    const { rerender } = render(
      <CreateSingleShiftDialog
        {...sharedProps}
        candidateFile={null}
        candidatePreview={null}
        manualSelectedStudents={[]}
        manualCodesInput=""
      />,
    )

    // 1) File mode with no file -> required label (no "(tùy chọn)"), Next button disabled
    expect(screen.queryByText(/\(tùy chọn\)/i)).not.toBeInTheDocument()
    expect(screen.getByText(/Bắt buộc tải lên tệp Excel\/CSV/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeDisabled()

    // 2) File mode with valid file -> enabled and advances to Step 2
    const validFile = new File(['student_code\nSE180001'], 'list.csv', { type: 'text/csv' })
    rerender(
      <CreateSingleShiftDialog
        {...sharedProps}
        candidateFile={validFile}
        candidatePreview={{
          sessionId: 'sess-1',
          examAttemptType: 'FE',
          mode: 'REPLACE',
          totalRows: 1,
          validCount: 1,
          invalidCount: 0,
          duplicateCount: 0,
          canCommit: true,
          existingCandidateCount: 0,
          projectedTotalCandidates: 1,
          maxStudentsPerRoom: 24,
          recommendedTotalRooms: 1,
          issues: [],
          rows: [],
        }}
        manualSelectedStudents={[]}
        manualCodesInput=""
      />,
    )
    expect(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeEnabled()

    // 3) Switch to Manual mode with 0 students -> disabled even if file tab had data
    rerender(
      <CreateSingleShiftDialog
        {...sharedProps}
        candidateFile={null}
        candidatePreview={null}
        manualSelectedStudents={[]}
        manualCodesInput=""
      />,
    )
    fireEvent.click(screen.getByRole('tab', { name: /Thêm thủ công/i }))
    expect(screen.getByText(/Bắt buộc thêm ít nhất 1 thí sinh/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeDisabled()

    // 4) Whitespace/commas only in manualCodesInput -> still 0 students -> disabled
    rerender(
      <CreateSingleShiftDialog
        {...sharedProps}
        candidateFile={null}
        candidatePreview={null}
        manualSelectedStudents={[]}
        manualCodesInput={' , , \n '}
      />,
    )
    expect(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeDisabled()

    // 5) Over MAX_MANUAL_CANDIDATES -> disabled
    const tooManyCodes = Array.from({ length: 201 }, (_, i) => `SE${180000 + i}`).join(',')
    rerender(
      <CreateSingleShiftDialog
        {...sharedProps}
        candidateFile={null}
        candidatePreview={null}
        manualSelectedStudents={[]}
        manualCodesInput={tooManyCodes}
      />,
    )
    expect(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })).toBeDisabled()

    // 6) Exactly 1 manual student -> enabled and transitions to Step 2 without any file
    rerender(
      <CreateSingleShiftDialog
        {...sharedProps}
        candidateFile={null}
        candidatePreview={null}
        manualSelectedStudents={[]}
        manualCodesInput="SE180001"
      />,
    )
    const nextBtn = screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i })
    expect(nextBtn).toBeEnabled()
    fireEvent.click(nextBtn)
    expect(screen.getByRole('button', { name: /Tiếp tục: Xem lại/i })).toBeInTheDocument()
  })

  it('offers inline TBM exam request on Step 3 of CreateSingleShiftDialog defaulting to max students per room when exam sets are insufficient', async () => {
    const onRequestPreparation = vi.fn().mockResolvedValue(undefined)
    const baseForm = createInitialShiftForm()
    baseForm.semesterId = 'sem-1'
    baseForm.courseId = 'course-1'
    baseForm.shifts[0].startTime = '2099-12-10T08:00'
    baseForm.shifts[0].endTime = '2099-12-10T09:00'
    baseForm.shifts[0].rooms = [
      { id: 'room-1', roomLab: 'Phòng 101', maxSeats: '14', proctorUserId: 'p1', examinerUserId: 'e1' },
      { id: 'room-2', roomLab: 'Phòng 102', maxSeats: '13', proctorUserId: 'p2', examinerUserId: 'e2' },
    ]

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
            code: 'FALL-TEST',
            name: 'Fall Test',
            startDate: '2099-12-01',
            endDate: '2099-12-31',
            isActive: true,
          },
        ]}
        offerings={[
          {
            courseOfferingId: 'off-1',
            courseId: 'course-1',
            courseCode: 'CSD201',
            courseName: 'Data Structures',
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
          code: 'FALL-TEST',
          name: 'Fall Test',
          startDate: '2099-12-01',
          endDate: '2099-12-31',
          isActive: true,
        }}
        selectedCourse={{
          courseOfferingId: 'off-1',
          courseId: 'course-1',
          courseCode: 'CSD201',
          courseName: 'Data Structures',
          description: null,
          credits: 3,
          academicProgramId: null,
          academicProgramCode: null,
          isCourseActive: true,
          isSelected: true,
        }}
        selectedEligibleCourse={{
          courseId: 'course-1',
          courseCode: 'CSD201',
          courseName: 'Data Structures',
          semesterId: 'sem-1',
          semesterCode: 'FALL-TEST',
          activeClassCount: 1,
          eligibleStudentCount: 27,
          maxStudentsPerRoom: 24,
          recommendedRoomCount: 2,
          activeExamStructureId: null,
          activeExamStructureName: null,
          handedOverExamSetCount: 0,
          hasFollowUp: false,
          maxFollowUpQuestions: 2,
          existingSessionId: null,
          existingSessionTitle: null,
          existingSessionStatus: null,
          feSession: null,
          reSession: null,
        }}
        selectedCourseSessions={[]}
        existingAttemptActiveShiftCount={0}
        existingPreparation={null}
        proctorOptions={[
          { userId: 'p1', fullName: 'Giám thị 1' },
          { userId: 'p2', fullName: 'Giám thị 2' },
        ]}
        examinerOptions={[
          { userId: 'e1', fullName: 'Giám khảo 1' },
          { userId: 'e2', fullName: 'Giám khảo 2' },
        ]}
        shiftForm={baseForm}
        error=""
        offeringsError=""
        lecturersError=""
        onRequestPreparation={onRequestPreparation}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        onSemesterChange={vi.fn()}
        onCourseChange={vi.fn()}
        onChangeField={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Tiếp tục: Xem lại/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Yêu cầu TBM làm đề/i }))
    const inlineDialog = await screen.findByRole('dialog', { name: 'Yêu cầu Trưởng Bộ môn làm đề' })
    const setsInput = inlineDialog.querySelector('#inline-prep-sets') as HTMLInputElement
    // 27 students split across 2 rooms -> max 14 students per room!
    expect(setsInput.value).toBe('14')

    fireEvent.change(inlineDialog.querySelector('#inline-prep-deadline') as HTMLInputElement, {
      target: { value: '2099-12-08T17:00' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho Trưởng BM/i }))

    await waitFor(() =>
      expect(onRequestPreparation).toHaveBeenCalledWith(
        expect.objectContaining({
          requiredSetCount: 14,
          notes: null,
        }),
      ),
    )
  })

  it('validates boundary counts/deadlines and surfaces RFC 7807 errors in inline TBM request dialog without closing it', async () => {
    const onRequestPreparation = vi
      .fn()
      .mockRejectedValueOnce({ detail: 'Kỳ thi đã có yêu cầu chuẩn bị đề.' })
    const baseForm = createInitialShiftForm()
    baseForm.semesterId = 'sem-1'
    baseForm.courseId = 'course-1'
    baseForm.shifts[0].startTime = '2099-12-10T08:00'
    baseForm.shifts[0].endTime = '2099-12-10T09:00'
    baseForm.shifts[0].rooms = [
      { id: 'room-1', roomLab: 'Phòng 101', maxSeats: '24', proctorUserId: 'p1', examinerUserId: 'e1' },
    ]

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
            startDate: '2099-12-01',
            endDate: '2099-12-31',
            isActive: true,
          },
        ]}
        offerings={[
          {
            courseOfferingId: 'off-1',
            courseId: 'course-1',
            courseCode: 'CSD201',
            courseName: 'Data Structures',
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
          startDate: '2099-12-01',
          endDate: '2099-12-31',
          isActive: true,
        }}
        selectedCourse={{
          courseOfferingId: 'off-1',
          courseId: 'course-1',
          courseCode: 'CSD201',
          courseName: 'Data Structures',
          description: null,
          credits: 3,
          academicProgramId: null,
          academicProgramCode: null,
          isCourseActive: true,
          isSelected: true,
        }}
        selectedEligibleCourse={{
          courseId: 'course-1',
          courseCode: 'CSD201',
          courseName: 'Data Structures',
          semesterId: 'sem-1',
          semesterCode: 'FA26',
          activeClassCount: 1,
          eligibleStudentCount: 73,
          maxStudentsPerRoom: 24,
          recommendedRoomCount: 4,
          activeExamStructureId: null,
          activeExamStructureName: null,
          handedOverExamSetCount: 0,
          hasFollowUp: false,
          maxFollowUpQuestions: 2,
          existingSessionId: null,
          existingSessionTitle: null,
          existingSessionStatus: null,
          feSession: null,
          reSession: null,
        }}
        selectedCourseSessions={[]}
        existingAttemptActiveShiftCount={0}
        existingPreparation={null}
        proctorOptions={[{ userId: 'p1', fullName: 'Giám thị 1' }]}
        examinerOptions={[{ userId: 'e1', fullName: 'Giám khảo 1' }]}
        shiftForm={baseForm}
        error=""
        offeringsError=""
        lecturersError=""
        onRequestPreparation={onRequestPreparation}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        onSemesterChange={vi.fn()}
        onCourseChange={vi.fn()}
        onChangeField={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Tiếp tục: Xem lại/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Yêu cầu TBM làm đề/i }))
    const inlineDialog = await screen.findByRole('dialog', { name: 'Yêu cầu Trưởng Bộ môn làm đề' })
    const setsInput = inlineDialog.querySelector('#inline-prep-sets') as HTMLInputElement
    const deadlineInput = inlineDialog.querySelector('#inline-prep-deadline') as HTMLInputElement
    expect(setsInput.value).toBe('24')

    // Boundary 0 rejected client-side
    fireEvent.change(setsInput, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho Trưởng BM/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/dương/)
    expect(onRequestPreparation).not.toHaveBeenCalled()

    // Past deadline rejected client-side
    fireEvent.change(setsInput, { target: { value: '24' } })
    fireEvent.change(deadlineInput, { target: { value: '2020-01-01T10:00' } })
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho Trưởng BM/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/thời điểm tương lai/)
    expect(onRequestPreparation).not.toHaveBeenCalled()

    // RFC 7807 failure keeps nested dialog open with server detail
    fireEvent.change(deadlineInput, { target: { value: '2099-12-08T17:00' } })
    fireEvent.click(screen.getByRole('button', { name: /Gửi yêu cầu cho Trưởng BM/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Kỳ thi đã có yêu cầu chuẩn bị đề.')
    expect(screen.getByRole('dialog', { name: 'Yêu cầu Trưởng Bộ môn làm đề' })).toBeInTheDocument()
  })

  it('allows early inline TBM request on Step 3 when no session exists and blocks Step 1 when matching attempt is already completed', async () => {
    const onRequestPreparation = vi.fn().mockResolvedValue(undefined)
    const baseForm = createInitialShiftForm()
    baseForm.semesterId = 'sem-1'
    baseForm.courseId = 'course-1'
    baseForm.shifts[0].startTime = '2099-12-10T08:00'
    baseForm.shifts[0].endTime = '2099-12-10T09:00'
    baseForm.shifts[0].rooms = [
      { id: 'room-1', roomLab: 'Phòng 101', maxSeats: '24', proctorUserId: 'p1', examinerUserId: 'e1' },
    ]

    const commonProps = {
      open: true,
      busy: false,
      isLoading: false,
      isLoadingOfferings: false,
      isLoadingLecturers: false,
      semesters: [
        {
          id: 'sem-1',
          code: 'FA26',
          name: 'Fall 2026',
          startDate: '2099-12-01',
          endDate: '2099-12-31',
          isActive: true,
        },
      ],
      offerings: [
        {
          courseOfferingId: 'off-1',
          courseId: 'course-1',
          courseCode: 'CSD201',
          courseName: 'Data Structures',
          description: null,
          credits: 3,
          academicProgramId: null,
          academicProgramCode: null,
          isCourseActive: true,
          isSelected: true,
        },
      ],
      selectedSemester: {
        id: 'sem-1',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2099-12-01',
        endDate: '2099-12-31',
        isActive: true,
      },
      selectedCourse: {
        courseOfferingId: 'off-1',
        courseId: 'course-1',
        courseCode: 'CSD201',
        courseName: 'Data Structures',
        description: null,
        credits: 3,
        academicProgramId: null,
        academicProgramCode: null,
        isCourseActive: true,
        isSelected: true,
      },
      selectedEligibleCourse: {
        courseId: 'course-1',
        courseCode: 'CSD201',
        courseName: 'Data Structures',
        semesterId: 'sem-1',
        semesterCode: 'FA26',
        activeClassCount: 1,
        eligibleStudentCount: 24,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 1,
        activeExamStructureId: null,
        activeExamStructureName: null,
        handedOverExamSetCount: 0,
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        existingSessionId: null,
        existingSessionTitle: null,
        existingSessionStatus: null,
        feSession: null,
        reSession: null,
      },
      existingPreparation: null,
      proctorOptions: [{ userId: 'p1', fullName: 'Giám thị 1' }],
      examinerOptions: [{ userId: 'e1', fullName: 'Giám khảo 1' }],
      shiftForm: baseForm,
      error: '',
      offeringsError: '',
      lecturersError: '',
      onRequestPreparation,
      onClose: vi.fn(),
      onSubmit: vi.fn(),
      onSemesterChange: vi.fn(),
      onCourseChange: vi.fn(),
      onChangeField: vi.fn(),
    }

    const { rerender } = render(
      <CreateSingleShiftDialog {...commonProps} selectedCourseSessions={[]} />,
    )

    // Allows early inline request on Step 3 even when no session/shift has been created yet
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i }))
    fireEvent.click(await screen.findByRole('button', { name: /Tiếp tục: Xem lại/i }))
    const requestBtnNoSession = await screen.findByRole('button', { name: /Yêu cầu TBM làm đề/i })
    expect(requestBtnNoSession).toBeEnabled()
    fireEvent.click(requestBtnNoSession)
    expect(
      screen.getByRole('dialog', { name: 'Yêu cầu Trưởng Bộ môn làm đề' }),
    ).toBeInTheDocument()

    // Still allows inline request even when an earlier attempt session is completed/cancelled (unlimited sessions)
    rerender(
      <CreateSingleShiftDialog
        {...commonProps}
        selectedCourseSessions={[
          {
            id: 'session-completed',
            courseId: 'course-1',
            semesterId: 'sem-1',
            examAttemptType: 'FE',
            title: 'CSD201 · FA26 · Thi lần 1',
            examDate: '2099-12-10',
            hasFollowUp: false,
            maxFollowUpQuestions: 2,
            examInputMode: 'VoiceOnly',
            transcriptBufferSeconds: 60,
            status: 'completed',
            activeShiftCount: 0,
          },
        ]}
        existingAttemptActiveShiftCount={0}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Hủy' }))
    const requestBtnCompleted = screen.getByRole('button', { name: /Yêu cầu TBM làm đề/i })
    expect(requestBtnCompleted).toBeEnabled()
    expect(onRequestPreparation).not.toHaveBeenCalled()
  })

  it('computes slot-grouped sets for SHARED_PER_SHIFT, UNIQUE_PER_STUDENT, and LEGACY', () => {
    const shifts = [20, 15, 12, 10].map((maxSeats, i) => ({
      maxSeats,
      startTime: '2027-01-12T09:00:00Z',
      endTime: '2027-01-12T11:00:00Z',
      originalEndTime: i < 2 ? '2027-01-12T10:00:00Z' : null,
    }))
    expect(computeDefaultRequiredExamSets({ shifts, mode: 'SHARED_PER_SHIFT' })).toBe(2)
    expect(computeDefaultRequiredExamSets({ shifts, mode: 'UNIQUE_PER_STUDENT' })).toBe(32)
    expect(computeDefaultRequiredExamSets({ shifts, mode: 'LEGACY' })).toBe(20)
    expect(computeDefaultRequiredExamSets({
      shifts: shifts.map(room => ({ ...room, maxSeats: 30 })),
      mode: 'UNIQUE_PER_STUDENT',
    })).toBe(60)
  })

  it('computes balanced default required exam sets across single-shift, multi-shift, cancelled shifts, and 0-student boundaries', () => {
    // 73 students -> 4 rooms (<= 5 rooms/shift = single shift) balanced 19+18+18+18 -> suggests 19 sets
    expect(
      computeDefaultRequiredExamSets({
        eligibleStudentCount: 73,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 4,
      }),
    ).toBe(19)
    // 121 students -> 6 rooms (> 5 rooms/shift = multi-shift) packs up to 24 per room -> suggests 24 sets
    expect(
      computeDefaultRequiredExamSets({
        eligibleStudentCount: 121,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 6,
      }),
    ).toBe(24)
    // 27 students -> 2 rooms balanced -> 14 + 13 -> suggests 14 sets
    expect(
      computeDefaultRequiredExamSets({
        eligibleStudentCount: 27,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 2,
      }),
    ).toBe(14)
    // 0 students -> defaults to room capacity (24)
    expect(
      computeDefaultRequiredExamSets({
        eligibleStudentCount: 0,
        maxStudentsPerRoom: 24,
        recommendedRoomCount: 0,
      }),
    ).toBe(24)
    // Ignores cancelled shifts and takes maxSeats of active shifts
    expect(
      computeDefaultRequiredExamSets({
        shifts: [
          { maxSeats: 40, status: 'cancelled' },
          { maxSeats: 16, status: 'scheduled' },
          { maxSeats: 15, status: 'scheduled' },
        ],
        eligibleStudentCount: 31,
      }),
    ).toBe(16)
  })

  it('balances UNIQUE_PER_STUDENT demand across active shifts when eligibleStudentCount is known (matching BE SetDemand)', () => {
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
    // 2 rooms x 24 seats in 1 slot with 10 students -> balanced 5 + 5 -> 5 sets
    expect(
      computeDefaultRequiredExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts: [
          { ...slot1, maxSeats: 24 },
          { ...slot1, maxSeats: 24 },
        ],
        eligibleStudentCount: 10,
      }),
    ).toBe(5)
    // 1 room x 24 seats with 10 students -> 10 sets
    expect(
      computeDefaultRequiredExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts: [{ ...slot1, maxSeats: 24 }],
        eligibleStudentCount: 10,
      }),
    ).toBe(10)
    // 1 room x 25 seats with 25 students -> 25 sets
    expect(
      computeDefaultRequiredExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts: [{ ...slot1, maxSeats: 25 }],
        eligibleStudentCount: 25,
      }),
    ).toBe(25)
    // 2 separate slots (24 + 24 seats) with 30 students -> slot1 fills 24 + slot2 fills 6 -> 30 sets
    expect(
      computeDefaultRequiredExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts: [
          { ...slot2, maxSeats: 24 },
          { ...slot1, maxSeats: 24 },
        ],
        eligibleStudentCount: 30,
      }),
    ).toBe(30)
  })

  it('computes upper-bound exam set caps matching BE MaxAllowedSets', () => {
    const slot1 = { startTime: '2027-01-12T08:00:00Z', endTime: '2027-01-12T09:00:00Z', status: 'scheduled' }
    const slot2 = { startTime: '2027-01-12T10:00:00Z', endTime: '2027-01-12T11:00:00Z', status: 'scheduled' }
    expect(
      computeMaxAllowedExamSets({
        mode: 'SHARED_PER_SHIFT',
        shifts: [
          { ...slot1, maxSeats: 24 },
          { ...slot1, maxSeats: 24 },
        ],
      }),
    ).toBe(1)
    expect(
      computeMaxAllowedExamSets({
        mode: 'SHARED_PER_SHIFT',
        shifts: [
          { ...slot1, maxSeats: 24 },
          { ...slot2, maxSeats: 24 },
        ],
      }),
    ).toBe(2)
    expect(
      computeMaxAllowedExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts: [
          { ...slot1, maxSeats: 24 },
          { ...slot1, maxSeats: 24 },
        ],
        eligibleStudentCount: 30,
      }),
    ).toBe(24)
    expect(
      computeMaxAllowedExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts: [
          { ...slot1, maxSeats: 24 },
          { ...slot2, maxSeats: 24 },
        ],
        eligibleStudentCount: 30,
      }),
    ).toBe(48)
  })

  it('ShiftTimeRangePicker enforces minDurationMinutes=45 and shows advisory warning for longer blueprint duration', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <ShiftTimeRangePicker
        startId="bp-start"
        endId="bp-end"
        startTime="2026-12-20T08:00"
        endTime="2026-12-20T08:30"
        mode="create"
        minDurationMinutes={45}
        recommendedDurationMinutes={60}
        onChange={onChange}
      />,
    )

    expect(screen.getByRole('button', { name: '30p' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '45p' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '60p' })).toBeEnabled()
    expect(
      screen.getByText(/Độ dài ca thi \(30 phút\) phải tối thiểu 45 phút/i),
    ).toBeInTheDocument()

    rerender(
      <ShiftTimeRangePicker
        startId="bp-start"
        endId="bp-end"
        startTime="2026-12-20T08:00"
        endTime="2026-12-20T08:45"
        mode="create"
        minDurationMinutes={45}
        recommendedDurationMinutes={60}
        onChange={onChange}
      />,
    )

    expect(
      screen.getByText(/Ca thi hiện có 45 phút, ngắn hơn khung đề tham chiếu 60 phút/i),
    ).toBeInTheDocument()
  })

  it('blocks duration presets below the attached blueprint while retaining the advisory warning mode', () => {
    render(
      <ShiftTimeRangePicker
        startId="attached-start"
        endId="attached-end"
        startTime="2026-12-20T08:00"
        endTime="2026-12-20T08:45"
        mode="create"
        minDurationMinutes={45}
        recommendedDurationMinutes={60}
        requiredDurationMinutes={60}
        onChange={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: '45p' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '60p' })).toBeEnabled()
    expect(screen.getByText(/ngắn hơn Khung đề đã gắn/i)).toBeInTheDocument()
  })

  it('ShiftTimeRangePicker warns when a shift meets blueprint duration but lacks the recommended 15-minute buffer', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <ShiftTimeRangePicker
        startId="buffer-start"
        endId="buffer-end"
        startTime="2026-12-20T08:00"
        endTime="2026-12-20T09:10"
        minDurationMinutes={45}
        recommendedDurationMinutes={60}
        onChange={onChange}
      />,
    )

    expect(screen.getByText(/chỉ còn 10 phút đệm/i)).toBeInTheDocument()

    rerender(
      <ShiftTimeRangePicker
        startId="buffer-start"
        endId="buffer-end"
        startTime="2026-12-20T08:00"
        endTime="2026-12-20T09:15"
        minDurationMinutes={45}
        recommendedDurationMinutes={60}
        onChange={onChange}
      />,
    )

    expect(screen.queryByText(/chỉ còn .* phút đệm/i)).not.toBeInTheDocument()
  })

  it('RequestExamPreparationDialog locks SHARED_PER_SHIFT set count to shift count and submits exact value', async () => {
    const updateSpy = vi.spyOn(examPreparationService, 'updateCount').mockResolvedValueOnce({} as never)
    const onRequested = vi.fn()
    const onClose = vi.fn()

    render(
      <RequestExamPreparationDialog
        open
        sessionId="sess-ent104"
        sessionTitle="ENT104 · FA26 · Thi thật 2026-12-19"
        existing={{
          sessionId: 'sess-ent104',
          requiredSetCount: 25,
          deadline: '2026-12-25T10:00:00Z',
          notes: null,
        }}
        suggestedRequiredSetCount={1}
        maxRequiredSetCount={1}
        distributionMode="SHARED_PER_SHIFT"
        activeShiftCount={1}
        onClose={onClose}
        onRequested={onRequested}
      />,
    )

    const input = screen.getByLabelText(/Số bộ đề cần chuẩn bị/i) as HTMLInputElement
    expect(input.value).toBe('1')
    expect(input).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: /Lưu số bộ đề/i }))
    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'sess-ent104' }), 1)
    })
    updateSpy.mockRestore()
  })

  it('RequestExamPreparationDialog allows increasing the requested set count after handover when unique distribution has room', async () => {
    const updateSpy = vi.spyOn(examPreparationService, 'updateCount').mockResolvedValueOnce({} as never)
    const onRequested = vi.fn()

    render(
      <RequestExamPreparationDialog
        open
        sessionId="sess-swt301"
        sessionTitle="SWT301 · FA26 · Thi thật"
        existing={{
          sessionId: 'sess-swt301',
          requiredSetCount: 2,
          deadline: '2026-12-25T10:00:00Z',
          notes: null,
        }}
        suggestedRequiredSetCount={3}
        minRequiredSetCount={2}
        maxRequiredSetCount={4}
        distributionMode="UNIQUE_PER_STUDENT"
        activeShiftCount={2}
        onClose={vi.fn()}
        onRequested={onRequested}
      />,
    )

    const input = screen.getByLabelText(/Số bộ đề cần chuẩn bị/i) as HTMLInputElement
    expect(input).toHaveValue(2)
    fireEvent.change(input, { target: { value: '3' } })
    fireEvent.click(screen.getByRole('button', { name: /Lưu số bộ đề/i }))

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'sess-swt301' }), 3)
      expect(onRequested).toHaveBeenCalledTimes(1)
    })
    updateSpy.mockRestore()
  })

  it('Package D + E1 + E5: SingleShiftDialog sorts semesters newest-first, auto-selects first offering, uses ExamRoomSelect, and auto-fills non-busy staff', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    onTestFinished(() => { vi.useRealTimers() })
    vi.setSystemTime(new Date('2026-10-15T03:00:00Z'))
    const onCourseChange = vi.fn()
    const baseForm = createInitialShiftForm({ startDate: '2026-09-01', endDate: '2026-12-31' })
    baseForm.semesterId = 'sem-new'
    baseForm.courseId = ''
    baseForm.shifts[0].startTime = '2026-11-29T08:00'
    baseForm.shifts[0].endTime = '2026-11-29T09:30'
    baseForm.shifts[0].rooms = [
      createShiftRoomRow({
        roomLab: 'Phòng 101',
        maxSeats: '24',
        proctorUserId: '',
        examinerUserId: '',
      }),
    ]

    const semesters = [
      {
        id: 'sem-old',
        code: 'SP26',
        name: 'Spring 2026',
        startDate: '2026-01-01',
        endDate: '2026-04-30',
        isActive: false,
      },
      {
        id: 'sem-new',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-09-01',
        endDate: '2026-12-31',
        isActive: true,
      },
    ]

    const offerings = [
      {
        courseOfferingId: 'off-1',
        courseId: 'course-1',
        courseCode: 'SWD392',
        courseName: 'Software Architecture',
        description: null,
        credits: 3,
        academicProgramId: null,
        academicProgramCode: null,
        isCourseActive: true,
        isSelected: true,
      },
    ]

    const onChangeField = vi.fn()
    const { rerender } = render(
      <CreateSingleShiftDialog
        open
        busy={false}
        isLoading={false}
        isLoadingOfferings={false}
        isLoadingLecturers={false}
        semesters={semesters}
        offerings={offerings}
        selectedSemester={semesters[1]}
        selectedCourse={undefined}
        selectedCourseSessions={[]}
        existingShifts={[
          {
            id: 'busy-shift-1',
            sessionId: 'sess-other',
            shiftName: 'Ca trùng giờ',
            roomLab: 'Phòng 101',
            startTime: new Date('2026-11-29T08:00').toISOString(),
            endTime: new Date('2026-11-29T09:30').toISOString(),
            proctorUserId: 'p-busy',
            examinerUserId: 'e-busy',
            proctorName: 'Giám thị Bận',
            examinerName: 'Giám khảo Bận',
            status: 'scheduled',
          },
        ]}
        proctorOptions={[
          { userId: 'p-busy', fullName: 'Giám thị Bận' },
          { userId: 'p-free', fullName: 'Giám thị Rảnh' },
        ]}
        examinerOptions={[
          { userId: 'e-busy', fullName: 'Giám khảo Bận' },
          { userId: 'e-free', fullName: 'Giám khảo Rảnh' },
        ]}
        shiftForm={baseForm}
        error=""
        offeringsError=""
        lecturersError=""
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        onSemesterChange={vi.fn()}
        onCourseChange={onCourseChange}
        onChangeField={onChangeField}
      />,
    )

    // E5: Semesters sorted newest first & auto-selects first offering
    fireEvent.click(screen.getByRole('button', { name: 'Học kỳ *' }))
    const semesterListbox = screen.getByRole('listbox', { name: 'Học kỳ *' })
    const semesterLabels = within(semesterListbox)
      .getAllByRole('option')
      .map((option) => option.textContent?.replace(/\s+/g, ' ').trim())
    expect(semesterLabels).toEqual(['Chọn học kỳ đang mở', 'Fall 2026 · FA26'])
    expect(within(semesterListbox).getByRole('option', { name: /Fall 2026 · FA26/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await waitFor(() => expect(onCourseChange).toHaveBeenCalledWith('course-1'))

    // E1: Auto-fill picks non-busy staff (p-free, e-free)
    await waitFor(() =>
      expect(onChangeField).toHaveBeenCalledWith(
        'shifts',
        expect.arrayContaining([
          expect.objectContaining({
            rooms: expect.arrayContaining([
              expect.objectContaining({
                proctorUserId: 'p-free',
                examinerUserId: 'e-free',
              }),
            ]),
          }),
        ]),
      ),
    )

    // Rerender with course selected and staff populated as busy to verify Step 2 ExamRoomSelect & busy warnings
    const step2Form = {
      ...baseForm,
      courseId: 'course-1',
      shifts: [
        {
          ...baseForm.shifts[0],
          rooms: [
            {
              ...baseForm.shifts[0].rooms[0],
              proctorUserId: 'p-busy',
              examinerUserId: 'e-free',
            },
          ],
        },
      ],
    }
    rerender(
      <CreateSingleShiftDialog
        open
        busy={false}
        isLoading={false}
        isLoadingOfferings={false}
        isLoadingLecturers={false}
        semesters={semesters}
        offerings={offerings}
        selectedSemester={semesters[1]}
        selectedCourse={offerings[0]}
        selectedCourseSessions={[]}
        existingShifts={[
          {
            id: 'busy-shift-1',
            sessionId: 'sess-other',
            shiftName: 'Ca trùng giờ',
            roomLab: 'Phòng 101',
            startTime: new Date('2026-11-29T08:00').toISOString(),
            endTime: new Date('2026-11-29T09:30').toISOString(),
            proctorUserId: 'p-busy',
            examinerUserId: 'e-busy',
            proctorName: 'Giám thị Bận',
            examinerName: 'Giám khảo Bận',
            status: 'scheduled',
          },
        ]}
        proctorOptions={[
          { userId: 'p-busy', fullName: 'Giám thị Bận' },
          { userId: 'p-free', fullName: 'Giám thị Rảnh' },
        ]}
        examinerOptions={[
          { userId: 'e-busy', fullName: 'Giám khảo Bận' },
          { userId: 'e-free', fullName: 'Giám khảo Rảnh' },
        ]}
        shiftForm={step2Form}
        error=""
        offeringsError=""
        lecturersError=""
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        onSemesterChange={vi.fn()}
        onCourseChange={onCourseChange}
        onChangeField={onChangeField}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i }))
    const roomSelect = screen.getByLabelText(/Tên phòng/)
    expect(roomSelect.tagName).toBe('BUTTON')
    expect(screen.getByText(/Đang bận cùng khung giờ.*Ca trùng giờ/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Giám thị phòng 1/i }))
    expect(
      screen.getByRole('option', { name: /Giám thị Bận.*Bận ca khác cùng giờ/i }),
    ).toBeEnabled()
    expect(
      screen.getByText(/Đang bận ca khác cùng giờ \(Ca trùng giờ \(Phòng 101\)\)/i),
    ).toBeInTheDocument()
  })

  it('Step 3 hides assignHandedOverExamSets checkbox and shows deferred exam-set text when sets are insufficient, and shows checked checkbox when sufficient', () => {
    const baseForm = createInitialShiftForm({ startDate: '2026-09-01', endDate: '2026-12-31' })
    baseForm.semesterId = 'sem-1'
    baseForm.courseId = 'course-1'
    baseForm.assignHandedOverExamSets = true
    baseForm.shifts[0].shiftName = 'Ca 1'
    baseForm.shifts[0].startTime = '2026-11-29T08:00'
    baseForm.shifts[0].endTime = '2026-11-29T09:00'
    baseForm.shifts[0].rooms = [
      createShiftRoomRow({
        roomLab: 'Phòng 101',
        maxSeats: '3',
        proctorUserId: 'p1',
        examinerUserId: 'e1',
      }),
    ]
    const csvFile = new File(['student_code\nSE1\nSE2\nSE3'], 'dssv_test_3_sv.csv', {
      type: 'text/csv',
    })
    const preview = {
      sessionId: 'sess-1',
      examAttemptType: 'FE' as const,
      mode: 'REPLACE' as const,
      totalRows: 3,
      validCount: 3,
      invalidCount: 0,
      duplicateCount: 0,
      canCommit: true,
      existingCandidateCount: 0,
      projectedTotalCandidates: 3,
      maxStudentsPerRoom: 24,
      recommendedTotalRooms: 1,
      issues: [],
      rows: [],
    }
    const baseEligible = {
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'Web API',
      semesterId: 'sem-1',
      semesterCode: 'FA26',
      activeClassCount: 1,
      eligibleStudentCount: 3,
      maxStudentsPerRoom: 24,
      recommendedRoomCount: 1,
      activeExamStructureId: 'struct-1',
      activeExamStructureName: 'Official',
      handedOverExamSetCount: 0,
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      existingSessionId: null,
      existingSessionTitle: null,
      existingSessionStatus: null,
      feSession: null,
      reSession: null,
    }
    const sharedProps = {
      open: true,
      busy: false,
      isLoading: false,
      isLoadingOfferings: false,
      isLoadingLecturers: false,
      semesters: [
        {
          id: 'sem-1',
          code: 'FA26',
          name: 'Fall 2026',
          startDate: '2026-09-01',
          endDate: '2026-12-31',
          isActive: true,
        },
      ],
      offerings: [
        {
          courseOfferingId: 'off-1',
          courseId: 'course-1',
          courseCode: 'PRN231',
          courseName: 'Web API',
          description: null,
          credits: 3,
          academicProgramId: null,
          academicProgramCode: null,
          isCourseActive: true,
          isSelected: true,
        },
      ],
      selectedSemester: {
        id: 'sem-1',
        code: 'FA26',
        name: 'Fall 2026',
        startDate: '2026-09-01',
        endDate: '2026-12-31',
        isActive: true,
      },
      selectedCourse: {
        courseOfferingId: 'off-1',
        courseId: 'course-1',
        courseCode: 'PRN231',
        courseName: 'Web API',
        description: null,
        credits: 3,
        academicProgramId: null,
        academicProgramCode: null,
        isCourseActive: true,
        isSelected: true,
      },
      selectedCourseSessions: [],
      proctorOptions: [{ userId: 'p1', fullName: 'Giám thị 1' }],
      examinerOptions: [{ userId: 'e1', fullName: 'Giám khảo 1' }],
      shiftForm: baseForm,
      candidateFile: csvFile,
      candidatePreview: preview,
      error: '',
      offeringsError: '',
      lecturersError: '',
      onRequestPreparation: vi.fn().mockResolvedValue(undefined),
      onClose: vi.fn(),
      onSubmit: vi.fn(),
      onSemesterChange: vi.fn(),
      onCourseChange: vi.fn(),
      onChangeField: vi.fn(),
    }

    const { rerender } = render(
      <CreateSingleShiftDialog {...sharedProps} selectedEligibleCourse={baseEligible} />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục: Cấu hình ca & phòng/i }))
    fireEvent.click(screen.getByRole('button', { name: /Tiếp tục: Xem lại/i }))

    expect(
      screen.getByText(/Đã bàn giao 0 bộ đề. Dự kiến cần 3 bộ cho đợt thi/),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Yêu cầu TBM làm đề/i })).toBeInTheDocument()
    expect(
      screen.queryByRole('checkbox', {
        name: /Phát bộ đề đã bàn giao ngay khi chia phòng/i,
      }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(/Tự chia phòng · Phát đề sau khi Trưởng Bộ môn bàn giao/),
    ).toBeInTheDocument()

    // Once TBM hands over >= 3 sets, the checkbox reappears enabled & checked by default
    rerender(
      <CreateSingleShiftDialog
        {...sharedProps}
        selectedEligibleCourse={{ ...baseEligible, handedOverExamSetCount: 3 }}
      />,
    )

    const checkbox = screen.getByRole('checkbox', {
      name: /Phát bộ đề đã bàn giao ngay khi chia phòng/i,
    })
    expect(checkbox).toBeEnabled()
    expect(checkbox).toBeChecked()
    expect(screen.getByText(/Tự chia phòng · Phát bộ đề đã bàn giao/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Yêu cầu TBM làm đề/i })).not.toBeInTheDocument()
  })

  it('suggests 30-minute default gap and blocks manual shift gaps shorter than MIN_SHIFT_GAP_MINUTES (15m)', () => {
    expect(DEFAULT_SUGGESTED_SHIFT_GAP_MINUTES).toBe(30)
    expect(MIN_SHIFT_GAP_MINUTES).toBe(15)
    expect(suggestNextShiftTimes('2026-11-20T08:00', '2026-11-20T09:00')).toEqual({
      startTime: '2026-11-20T09:30',
      endTime: '2026-11-20T10:30',
    })
    expect(suggestNextShiftTimes('2026-11-20T08:00', '2026-11-20T09:00', 15)).toEqual({
      startTime: '2026-11-20T09:15',
      endTime: '2026-11-20T10:15',
    })

    // 10-minute gap -> blocked
    const tooClose = findShiftGapConflicts([
      { id: 's1', shiftName: 'Ca 1', startTime: '2026-11-20T08:00', endTime: '2026-11-20T09:00' },
      { id: 's2', shiftName: 'Ca 2', startTime: '2026-11-20T09:10', endTime: '2026-11-20T10:10' },
    ])
    expect(tooClose).toHaveLength(1)
    expect(tooClose[0].actualGapMinutes).toBe(10)
    expect(tooClose[0].isOverlapping).toBe(false)

    // Overlapping -> blocked
    const overlap = findShiftGapConflicts([
      { id: 's1', shiftName: 'Ca 1', startTime: '2026-11-20T08:00', endTime: '2026-11-20T09:00' },
      { id: 's2', shiftName: 'Ca 2', startTime: '2026-11-20T08:30', endTime: '2026-11-20T09:30' },
    ])
    expect(overlap).toHaveLength(1)
    expect(overlap[0].isOverlapping).toBe(true)

    // Exactly 15 minutes and > 15 minutes -> allowed
    expect(
      findShiftGapConflicts([
        { id: 's1', shiftName: 'Ca 1', startTime: '2026-11-20T08:00', endTime: '2026-11-20T09:00' },
        { id: 's2', shiftName: 'Ca 2', startTime: '2026-11-20T09:15', endTime: '2026-11-20T10:15' },
      ]),
    ).toHaveLength(0)
    expect(
      findShiftGapConflicts([
        { id: 's1', shiftName: 'Ca 1', startTime: '2026-11-20T08:00', endTime: '2026-11-20T09:00' },
        { id: 's2', shiftName: 'Ca 2', startTime: '2026-11-20T09:30', endTime: '2026-11-20T10:30' },
      ]),
    ).toHaveLength(0)
  })

  it('enforces 15-minute turnaround gap for Room and Proctor without blocking offline Examiner', () => {
    expect(
      isWithinTurnaroundGap(
        '2026-11-20T09:10',
        '2026-11-20T10:10',
        '2026-11-20T08:00',
        '2026-11-20T09:00',
      ),
    ).toBe(true)
    expect(
      isWithinTurnaroundGap(
        '2026-11-20T09:15',
        '2026-11-20T10:15',
        '2026-11-20T08:00',
        '2026-11-20T09:00',
      ),
    ).toBe(false)
    expect(
      isWithinTurnaroundGap(
        '2026-11-20T08:30',
        '2026-11-20T09:30',
        '2026-11-20T08:00',
        '2026-11-20T09:00',
      ),
    ).toBe(false)

    const existing = [
      {
        id: 'shift-ca1',
        status: 'scheduled',
        shiftName: 'Ca 1',
        roomLab: 'Phòng 101',
        startTime: '2026-11-20T08:00',
        endTime: '2026-11-20T09:00',
        proctorUserId: 'proc-1',
        examinerUserId: 'exam-1',
        courseCode: 'ENT101',
      },
    ]

    const tight = collectBusyScheduleForWindow(existing, '2026-11-20T09:10', '2026-11-20T10:10')
    expect(tight.busyRoomKeys.has('phòng 101')).toBe(true)
    expect(tight.busyRoomLabels.get('phòng 101')).toContain('cách < 15p')
    expect(tight.busyProctorIds.has('proc-1')).toBe(true)
    expect(tight.busyProctorLabels.get('proc-1')).toContain('cách < 15p')
    expect(tight.busyStaffIds.has('exam-1')).toBe(false)
    expect(tight.busyProctorIds.has('exam-1')).toBe(false)

    const exact15m = collectBusyScheduleForWindow(existing, '2026-11-20T09:15', '2026-11-20T10:15')
    expect(exact15m.busyRoomKeys.size).toBe(0)
    expect(exact15m.busyProctorIds.size).toBe(0)
    expect(exact15m.busyStaffIds.size).toBe(0)

    const directOverlap = collectBusyScheduleForWindow(
      existing,
      '2026-11-20T08:30',
      '2026-11-20T09:30',
    )
    expect(directOverlap.busyRoomKeys.has('phòng 101')).toBe(true)
    expect(directOverlap.busyProctorIds.has('proc-1')).toBe(true)
    // Offline Examiner is NOT marked physically busy even on direct overlap, only counted in examinerLoadByUserId for round-robin balancing
    expect(directOverlap.busyStaffIds.has('exam-1')).toBe(false)
    expect(directOverlap.busyProctorIds.has('exam-1')).toBe(false)
    expect(directOverlap.examinerLoadByUserId.get('exam-1')).toBe(1)

    // P1 #8: Vietnam UTC+7 date extraction handles UTC ISO strings crossing midnight
    expect(toVietnamDateYmd('2026-12-31T18:00:00.000Z')).toBe('2027-01-01')
    expect(toVietnamDateYmd('2026-12-31')).toBe('2026-12-31')

    // Round-robin examiner picker balances across 3 rooms with 2 lecturers and skips same-room proctor
    const loads = new Map<string, number>()
    const pool = [
      { userId: 'gv-1', fullName: 'GV 1' },
      { userId: 'gv-2', fullName: 'GV 2' },
    ]
    const first = pickRoundRobinExaminer(pool, loads, 'proc-1')
    expect(first?.userId).toBe('gv-1')
    loads.set('gv-1', 1)
    const second = pickRoundRobinExaminer(pool, loads, 'proc-2')
    expect(second?.userId).toBe('gv-2')
    loads.set('gv-2', 1)
    const third = pickRoundRobinExaminer(pool, loads, 'gv-1')
    expect(third?.userId).toBe('gv-2')

    // Red-Team P1 #5: mergeBusyScheduleSources preserves compensated endTime (+2m grace) from both local extendedEndTime and /busy-schedules
    const mergedCompensated = mergeBusyScheduleSources(
      [
        {
          id: 'shift-comp-1',
          sessionId: 'sess-1',
          shiftName: 'Ca 1',
          roomLab: 'Phòng 101',
          startTime: '2026-11-20T01:00:00.000Z',
          endTime: '2026-11-20T02:00:00.000Z',
          extendedEndTime: '2026-11-20T02:20:00.000Z',
          proctorUserId: 'proc-1',
          examinerUserId: 'exam-1',
          proctorName: 'GT 1',
          examinerName: 'GK 1',
          status: 'in_progress',
        },
        {
          id: 'shift-comp-2',
          sessionId: 'sess-1',
          shiftName: 'Ca 2',
          roomLab: 'Phòng 102',
          startTime: '2026-11-20T01:00:00.000Z',
          endTime: '2026-11-20T02:00:00.000Z',
          extendedEndTime: null,
          proctorUserId: 'proc-2',
          examinerUserId: 'exam-1',
          proctorName: 'GT 2',
          examinerName: 'GK 1',
          status: 'in_progress',
        },
      ],
      [
        {
          shiftId: 'shift-comp-2',
          sessionId: 'sess-1',
          courseId: 'course-1',
          courseCode: 'ENT101',
          shiftName: 'Ca 2',
          roomLab: 'Phòng 102',
          startTime: '2026-11-20T01:00:00.000Z',
          endTime: '2026-11-20T02:18:00.000Z',
          proctorUserId: 'proc-2',
          examinerUserId: 'exam-1',
        },
      ],
    )
    expect(mergedCompensated.find((s) => s.id === 'shift-comp-1')?.endTime).toBe(
      '2026-11-20T02:22:00.000Z',
    )
    expect(mergedCompensated.find((s) => s.id === 'shift-comp-2')?.endTime).toBe(
      '2026-11-20T02:18:00.000Z',
    )
  })
})
