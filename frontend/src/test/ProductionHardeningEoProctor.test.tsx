import { BrowserRouter, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RoomStudentsModal } from '@/components/examination-officer/RoomStudentsModal'
import { CandidateRosterImportPanel } from '@/components/examination-officer/CandidateRosterImportPanel'
import { ExaminationOfficerShiftMonitorPage } from '@/pages/examination-officer/ExaminationOfficerShiftMonitorPage'
import { ExaminationOfficerGradePublicationPage } from '@/pages/examination-officer/ExaminationOfficerGradePublicationPage'
import { ExaminationOfficerDlqPage } from '@/pages/examination-officer/ExaminationOfficerDlqPage'
import { ExaminationOfficerRosterImportPage } from '@/pages/examination-officer/ExaminationOfficerRosterImportPage'
import { ProctorAttendancePage } from '@/pages/proctor/ProctorAttendancePage'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import { useAuth } from '@/hooks/useAuth'
import { useAntiCheatHub, type UseAntiCheatHubOptions } from '@/hooks/useAntiCheatHub'
import type {
  AuditEvidenceItem,
  CandidateImportPreviewResponse,
  ExamAntiCheatLog,
  ExamShift,
  OfficialExamSession,
  SessionCandidateItem,
} from '@/types/officialExam.types'
import type { DeadLetterQueueTask } from '@/types/deadLetterQueue.types'
import type { ShiftAttendanceMonitor } from '@/types/proctor.types'
import { getToasts } from '@/components/common/toastStore'

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessionCandidates: vi.fn(),
    assignTicket: vi.fn(),
    removeTicket: vi.fn(),
    updateTicket: vi.fn(),
    previewCandidateImport: vi.fn(),
    commitCandidateImport: vi.fn(),
    removeSessionCandidate: vi.fn(),
    downloadCandidateTemplate: vi.fn(),
    getAuditEvidence: vi.fn(),
    getAntiCheatLogs: vi.fn(),
    getShifts: vi.fn(),
    getSessions: vi.fn(),
    getExamSets: vi.fn(),
    publishGrades: vi.fn(),
    exportShiftExcel: vi.fn(),
    exportShiftPdf: vi.fn(),
    updateShiftStatus: vi.fn(),
    unlockTicketDevice: vi.fn(),
  },
}))

vi.mock('@/services/examRecovery.service', () => ({
  readRecovery: async (shiftId: string) => [{
    ticketId: 'ticket-' + shiftId + '-1', studentId: 'stu-1', seatNumber: 1,
    status: 'IN_PROGRESS', pendingCount: 0, lastSyncAt: null, incidents: [],
  }],
}))
vi.mock('@/services/incidentCenter.service', () => ({
  listIncidents: vi.fn(async () => []),
  roomReviews: vi.fn(async () => []),
  reportGroup: vi.fn(async () => []),
}))

vi.mock('@/services/proctor.service', () => ({
  proctorService: {
    getShiftAttendance: vi.fn(),
    updateTicketAttendance: vi.fn(),
    recordViolation: vi.fn(),
    suspendTicket: vi.fn(),
  },
}))

vi.mock('@/services/deadLetterQueue.service', () => ({
  deadLetterQueueService: {
    listForExaminationOfficer: vi.fn(),
    replayForExaminationOfficer: vi.fn(),
    resolveForExaminationOfficer: vi.fn(),
  },
}))

vi.mock('@/hooks/useAuth', () => ({
  useAuth: vi.fn(),
}))

vi.mock('@/hooks/useAntiCheatHub', () => ({
  useAntiCheatHub: vi.fn(),
}))

const mockGetSessionCandidates = vi.mocked(officialExamService.getSessionCandidates)
const mockPreviewCandidateImport = vi.mocked(officialExamService.previewCandidateImport)
const mockCommitCandidateImport = vi.mocked(officialExamService.commitCandidateImport)
const mockGetAuditEvidence = vi.mocked(officialExamService.getAuditEvidence)
const mockGetAntiCheatLogs = vi.mocked(officialExamService.getAntiCheatLogs)
const mockGetShifts = vi.mocked(officialExamService.getShifts)
const mockGetSessions = vi.mocked(officialExamService.getSessions)
const mockGetExamSets = vi.mocked(officialExamService.getExamSets)
const mockGetShiftAttendance = vi.mocked(proctorService.getShiftAttendance)
const mockRecordViolation = vi.mocked(proctorService.recordViolation)
const mockListDlq = vi.mocked(deadLetterQueueService.listForExaminationOfficer)
const mockReplayDlq = vi.mocked(deadLetterQueueService.replayForExaminationOfficer)
const mockUseAuth = vi.mocked(useAuth)
const mockUseAntiCheatHub = vi.mocked(useAntiCheatHub)

function buildCandidate(index: number, isAllocated = false): SessionCandidateItem {
  const code = `SE17${String(index).padStart(4, '0')}`
  return {
    studentId: `stu-${index}`,
    studentCode: code,
    fullName: `Thí sinh ${index}`,
    email: `${code.toLowerCase()}@fpt.edu.vn`,
    importedAt: '2026-11-20T07:00:00.000Z',
    isAllocated,
    ticketId: isAllocated ? `ticket-${index}` : null,
    shiftId: isAllocated ? 'shift-1' : null,
    roomLab: isAllocated ? 'LAB-101' : null,
    seatNumber: isAllocated ? index : null,
    ticketStatus: isAllocated ? 'SCHEDULED' : null,
  }
}

function buildAttendance(
  shiftId: string,
  shiftName: string,
  shiftStatus: string,
  seatCount = 2,
): ShiftAttendanceMonitor {
  return {
    shiftId,
    shiftName,
    roomLab: `LAB-${shiftId}`,
    shiftStatus,
    startTime:
      shiftStatus === 'completed'
        ? '2026-11-20T08:00:00.000Z'
        : new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    endTime:
      shiftStatus === 'completed'
        ? '2026-11-20T09:30:00.000Z'
        : new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    totalSeats: 24,
    assignedTicketsCount: seatCount,
    checkedInCount: seatCount,
    inProgressCount: shiftStatus === 'in_progress' ? seatCount : 0,
    submittedCount: 0,
    suspendedCount: 0,
    seats: Array.from({ length: seatCount }, (_, idx) => ({
      seatNumber: idx + 1,
      isOccupied: true,
      ticketId: `ticket-${shiftId}-${idx + 1}`,
      studentId: `stu-${shiftId}-${idx + 1}`,
      studentCode: `SE17${shiftId.slice(-2)}${idx + 1}`,
      fullName: `SV ${shiftName} #${idx + 1}`,
      ipAddress: '10.0.0.1',
      deviceId: `DEV-${shiftId}-${idx + 1}`,
      deviceUnlockCount: 0,
      violationCount: 0,
      setCode: `SET-0${idx + 1}`,
      status: shiftStatus === 'in_progress' ? 'IN_PROGRESS' : 'SCHEDULED',
      isCheckedIn: true,
      isSuspended: false,
      suspensionReason: null,
      checkedInAt: '2026-11-20T08:00:00.000Z',
      submittedAt: null,
    })),
  }
}

const baseShift: ExamShift = {
  id: 'shift-1',
  sessionId: 'session-1',
  shiftName: 'Ca 1 - Sáng',
  roomLab: 'LAB-101',
  startTime: '2026-11-20T08:00:00.000Z',
  endTime: '2026-11-20T09:30:00.000Z',
  proctorUserId: 'proctor-1',
  examinerUserId: 'examiner-1',
  examinerName: 'Giám khảo A',
  proctorName: 'Giám thị A',
  status: 'completed',
  maxSeats: 24,
  isGradesPublished: false,
  gradesPublishedAt: null,
}

const baseEvidenceItem: AuditEvidenceItem = {
  ticketId: 'ticket-1',
  studentCode: 'SE170001',
  fullName: 'Nguyễn Văn A',
  seatNumber: 1,
  status: 'AUDITED',
  audioR2Url: null,
  audioHashSha256: null,
  transcriptWhisper: 'Answer',
  aiScore: 8.5,
  confidenceScore: 0.91,
  isSuspicious: false,
  suspiciousReason: null,
  cotTrace: 'Solid',
  finalScore: 8.5,
  isLocked: false,
}

let capturedHubOptions: UseAntiCheatHubOptions | undefined

describe('ProductionHardeningEoProctor (#76)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    capturedHubOptions = undefined
    window.history.replaceState({}, '', '/')

    mockUseAuth.mockReturnValue({
      user: {
        id: 'proctor-1',
        email: 'proctor@fpt.edu.vn',
        fullName: 'Giám thị 1',
        role: 'Proctor',
      },
      isAuthenticated: true,
    } as never)

    mockUseAntiCheatHub.mockImplementation((_shiftId, options) => {
      capturedHubOptions = options
      return {
        status: 'connected',
        isConnected: true,
        alerts: [],
        latestAlert: null,
        incidentRevision: 0,
        reconnectVersion: 0,
        lastError: null,
        isPermanentFailure: false,
        clearAlerts: vi.fn(),
      }
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe('1. RoomStudentsModal — >100 SV pagination & debounced server search (#12)', () => {
    const allUnallocated = Array.from({ length: 120 }, (_, idx) => buildCandidate(idx + 1, false))
    const futureShift: ExamShift = {
      ...baseShift,
      id: 'shift-room-1',
      status: 'scheduled',
      isExamPublished: false,
      startTime: '2099-11-20T08:00:00.000Z',
      endTime: '2099-11-20T09:30:00.000Z',
    }

    it('paginates unallocated candidates past #100 and performs debounced server-side search', async () => {
      mockGetShiftAttendance.mockResolvedValue(
        buildAttendance('shift-room-1', 'Ca 1', 'scheduled', 1),
      )
      mockGetSessionCandidates.mockImplementation(async (_sessionId, params) => {
        const searchText = (params?.search ?? '').trim().toLowerCase()
        const page = params?.pageNumber ?? 1
        const pageSize = params?.pageSize ?? 50
        const filtered = searchText
          ? allUnallocated.filter(
              (item) =>
                item.studentCode.toLowerCase().includes(searchText) ||
                item.fullName.toLowerCase().includes(searchText),
            )
          : allUnallocated
        const slice = filtered.slice((page - 1) * pageSize, page * pageSize)
        return {
          sessionId: 'session-1',
          examAttemptType: 'FE',
          totalCount: filtered.length,
          allocatedCount: 0,
          unallocatedCount: filtered.length,
          pageNumber: page,
          pageSize,
          items: slice,
        }
      })

      render(
        <RoomStudentsModal
          open
          sessionId="session-1"
          shift={futureShift}
          shifts={[futureShift]}
          onClose={vi.fn()}
          onChanged={vi.fn()}
        />,
      )

      expect(await screen.findByText(/Trang 1\/3/)).toBeInTheDocument()
      expect(mockGetSessionCandidates).toHaveBeenCalledWith('session-1', {
        allocatedOnly: false,
        search: undefined,
        pageNumber: 1,
        pageSize: 50,
      })

      fireEvent.click(screen.getByRole('button', { name: /Trang sau/i }))
      expect(await screen.findByText(/Trang 2\/3/)).toBeInTheDocument()
      const candidatePicker = screen.getByRole('button', {
        name: 'Chọn nhanh từ thí sinh chưa xếp phòng',
      })
      fireEvent.click(candidatePicker)
      expect(await screen.findByRole('option', { name: /SE170051/ })).toBeInTheDocument()
      fireEvent.keyDown(window, { key: 'Escape' })

      fireEvent.click(screen.getByRole('button', { name: /Trang sau/i }))
      expect(await screen.findByText(/Trang 3\/3/)).toBeInTheDocument()
      fireEvent.click(candidatePicker)
      expect(await screen.findByRole('option', { name: /SE170115/ })).toBeInTheDocument()
      fireEvent.keyDown(window, { key: 'Escape' })

      const searchInput = screen.getByLabelText('Tìm thí sinh chưa xếp phòng')
      const callsBeforeSearch = mockGetSessionCandidates.mock.calls.length
      fireEvent.change(searchInput, { target: { value: 'SE170115' } })
      // Debounce prevents immediate request on the same tick
      expect(mockGetSessionCandidates.mock.calls.length).toBe(callsBeforeSearch)

      await waitFor(() => {
        expect(mockGetSessionCandidates).toHaveBeenCalledWith('session-1', {
          allocatedOnly: false,
          search: 'SE170115',
          pageNumber: 1,
          pageSize: 50,
        })
      })
      fireEvent.click(candidatePicker)
      expect(await screen.findByRole('option', { name: /SE170115/ })).toBeInTheDocument()
    })
  })

  describe('2. CandidateRosterImportPanel — badge fix, APPEND 0-new guard, preview pagination & double-click lock (#15a)', () => {
    it('fixes search badge mismatch, blocks APPEND commit with 0 net-new students, paginates 120 preview rows, and locks double-click', async () => {
      mockGetSessionCandidates.mockImplementation(async (_sessionId, params) => {
        if (params?.search) {
          return {
            sessionId: 'session-1',
            examAttemptType: 'FE',
            totalCount: 1,
            allocatedCount: 12,
            unallocatedCount: 108,
            pageNumber: 1,
            pageSize: 100,
            items: [buildCandidate(5, true)],
          }
        }
        return {
          sessionId: 'session-1',
          examAttemptType: 'FE',
          totalCount: 120,
          allocatedCount: 12,
          unallocatedCount: 108,
          pageNumber: 1,
          pageSize: 100,
          items: [buildCandidate(1, true)],
        }
      })

      let resolvePreview: ((value: CandidateImportPreviewResponse) => void) | null = null
      mockPreviewCandidateImport.mockImplementation(
        () =>
          new Promise<CandidateImportPreviewResponse>((resolve) => {
            resolvePreview = resolve
          }),
      )

      render(
        <CandidateRosterImportPanel
          sessionId="session-1"
          examAttemptType="FE"
          onRosterChanged={vi.fn()}
        />,
      )

      expect(await screen.findByText('12/120 đã xếp phòng')).toBeInTheDocument()

      const searchInput = screen.getByPlaceholderText('Tìm MSSV hoặc họ tên…')
      fireEvent.change(searchInput, { target: { value: 'SE170005' } })

      expect(await screen.findByText('1 khớp · 12/120 đã xếp phòng')).toBeInTheDocument()
      expect(screen.queryByText('12/1 đã xếp phòng')).not.toBeInTheDocument()

      // Switch to APPEND mode & upload CSV
      fireEvent.click(screen.getByLabelText('Thêm vào danh sách hiện có'))
      const fileInput = screen.getByLabelText('Chọn tệp danh sách thí sinh')
      const csvFile = new File(['studentCode\nSE170001'], 'roster.csv', { type: 'text/csv' })
      fireEvent.change(fileInput, { target: { files: [csvFile] } })

      const previewButton = screen.getByRole('button', { name: 'Kiểm tra tệp' })
      fireEvent.click(previewButton)
      fireEvent.click(previewButton)
      expect(mockPreviewCandidateImport).toHaveBeenCalledTimes(1)

      const previewRows = Array.from({ length: 120 }, (_, idx) => ({
        sourceRow: idx + 2,
        studentCode: `SE17${String(idx + 1).padStart(4, '0')}`,
        studentId: `stu-${idx + 1}`,
        fullName: `Thí sinh ${idx + 1}`,
        email: null,
        isValid: true,
        isEnrolledInSemester: true,
        alreadyInSession: true,
        issues: [],
      }))

      await act(async () => {
        resolvePreview?.({
          sessionId: 'session-1',
          examAttemptType: 'FE',
          mode: 'APPEND',
          totalRows: 120,
          validCount: 120,
          invalidCount: 0,
          duplicateCount: 0,
          existingCandidateCount: 120,
          projectedTotalCandidates: 120,
          maxStudentsPerRoom: 24,
          recommendedTotalRooms: 5,
          canCommit: true,
          issues: [],
          rows: previewRows,
        })
      })

      expect(
        await screen.findByText(/0 thí sinh mới cần thêm/i),
      ).toBeInTheDocument()
      const pagination = within(screen.getByRole('navigation', {
        name: 'Phân trang xem trước danh sách thí sinh',
      }))
      for (const [page, first, last] of [[1, 1, 50], [2, 51, 100], [3, 101, 120]]) {
        if (page > 1) fireEvent.click(pagination.getByRole('button', { name: `Trang ${page}` }))
        expect(screen.getByText(`Xem ${last - first + 1}/120 dòng phù hợp · Trang ${page}/3`)).toBeInTheDocument()
        expect(screen.getByText(`Thí sinh ${first}`)).toBeInTheDocument()
        expect(screen.getByText(`Thí sinh ${last}`)).toBeInTheDocument()
        expect(screen.queryByText(`Thí sinh ${last + 1}`)).not.toBeInTheDocument()
      }

      const commitButton = screen.getByRole('button', { name: /Không có thí sinh mới/i })
      expect(commitButton).toBeDisabled()
      expect(mockCommitCandidateImport).not.toHaveBeenCalled()
    })

    it('auto-previews immediately on file selection, shows A1 ticket preservation/revocation summary on REPLACE, and offers 1-click APPEND fallback on 409', async () => {
      mockGetSessionCandidates.mockResolvedValue({
        sessionId: 'session-1',
        examAttemptType: 'FE',
        totalCount: 5,
        allocatedCount: 5,
        unallocatedCount: 0,
        pageNumber: 1,
        pageSize: 100,
        items: [buildCandidate(1, true)],
      })
      mockPreviewCandidateImport
        .mockResolvedValueOnce({
          sessionId: 'session-1',
          examAttemptType: 'FE',
          mode: 'REPLACE',
          totalRows: 2,
          validCount: 2,
          invalidCount: 0,
          duplicateCount: 0,
          existingCandidateCount: 5,
          projectedTotalCandidates: 2,
          maxStudentsPerRoom: 24,
          recommendedTotalRooms: 1,
          canCommit: true,
          issues: [],
          rows: [
            {
              sourceRow: 2,
              studentCode: 'SE170001',
              studentId: 'stu-1',
              fullName: 'Thí sinh 1',
              email: null,
              isValid: true,
              isEnrolledInSemester: true,
              alreadyInSession: true,
              issues: [],
            },
            {
              sourceRow: 3,
              studentCode: 'SE170002',
              studentId: 'stu-2',
              fullName: 'Thí sinh 2',
              email: null,
              isValid: true,
              isEnrolledInSemester: true,
              alreadyInSession: true,
              issues: [],
            },
          ],
          willRevokeTicketCount: 3,
          preservedTicketCount: 2,
        })
        .mockResolvedValueOnce({
          sessionId: 'session-1',
          examAttemptType: 'FE',
          mode: 'APPEND',
          totalRows: 2,
          validCount: 2,
          invalidCount: 0,
          duplicateCount: 0,
          existingCandidateCount: 5,
          projectedTotalCandidates: 5,
          maxStudentsPerRoom: 24,
          recommendedTotalRooms: 1,
          canCommit: true,
          issues: [],
          rows: [],
        })

      render(
        <CandidateRosterImportPanel
          sessionId="session-1"
          examAttemptType="FE"
          onRosterChanged={vi.fn()}
        />,
      )

      expect(await screen.findByText('5/5 đã xếp phòng')).toBeInTheDocument()

      const fileInput = screen.getByLabelText('Chọn tệp danh sách thí sinh')
      const csvFile = new File(['studentCode\nSE170001\nSE170002'], 'replace.csv', {
        type: 'text/csv',
      })
      fireEvent.change(fileInput, { target: { files: [csvFile] } })

      // Auto-preview ran immediately without clicking "Kiểm tra tệp"
      const revocationBanner = await screen.findByText(/Thay thế danh sách sẽ giữ nguyên vị trí ghế/i)
      expect(revocationBanner).toHaveTextContent(/2 thí sinh/i)
      expect(revocationBanner).toHaveTextContent(/3 ghế chưa sử dụng/i)
      expect(mockPreviewCandidateImport).toHaveBeenCalledWith('session-1', csvFile, 'REPLACE')

      // Toggling mode to APPEND automatically re-previews
      fireEvent.click(screen.getByLabelText('Thêm vào danh sách hiện có'))
      await waitFor(() =>
        expect(mockPreviewCandidateImport).toHaveBeenLastCalledWith('session-1', csvFile, 'APPEND'),
      )

      // Non-409 validation error (e.g. 400 missing column) MUST NOT render 1-click APPEND fallback
      mockPreviewCandidateImport.mockRejectedValueOnce({
        status: 400,
        detail: 'Tệp danh sách thí sinh không có cột MSSV hợp lệ.',
      })
      fireEvent.click(screen.getByLabelText('Thay thế danh sách cũ'))
      expect(await screen.findByText(/không có cột MSSV hợp lệ/i)).toBeInTheDocument()
      expect(
        screen.queryByRole('button', {
          name: /Chuyển sang [“"']Thêm vào danh sách hiện có[”"']/i,
        }),
      ).not.toBeInTheDocument()

      // 409 conflict when a shift is already published shows 1-click APPEND fallback button
      mockPreviewCandidateImport.mockRejectedValueOnce({
        status: 409,
        detail:
          'Đợt thi đã mở đề hoặc đã có thí sinh điểm danh/làm bài nên không thể thay thế toàn bộ danh sách.',
      })
      mockPreviewCandidateImport.mockResolvedValueOnce({
        sessionId: 'session-1',
        examAttemptType: 'FE',
        mode: 'APPEND',
        totalRows: 2,
        validCount: 2,
        invalidCount: 0,
        duplicateCount: 0,
        existingCandidateCount: 5,
        projectedTotalCandidates: 5,
        maxStudentsPerRoom: 24,
        recommendedTotalRooms: 1,
        canCommit: true,
        issues: [],
        rows: [],
      })
      fireEvent.click(screen.getByRole('button', { name: 'Kiểm tra tệp' }))
      const fallbackButton = await screen.findByRole('button', {
        name: /Chuyển sang [“"']Thêm vào danh sách hiện có[”"']/i,
      })
      fireEvent.click(fallbackButton)
      await waitFor(() =>
        expect(mockPreviewCandidateImport).toHaveBeenLastCalledWith('session-1', csvFile, 'APPEND'),
      )
    })
  })

  describe('3. ExaminationOfficerShiftMonitorPage — skip evidence on active shift, reset on shiftId switch & lock alert reload (#15b)', () => {
    function ShiftSwitcherHarness() {
      const navigate = useNavigate()
      return (
        <div>
          <button
            type="button"
            onClick={() => navigate('/examination-officer/monitor/shift-2')}
          >
            Chuyển sang ca 2
          </button>
          <Routes>
            <Route
              path="/examination-officer/monitor/:shiftId"
              element={<ExaminationOfficerShiftMonitorPage />}
            />
          </Routes>
        </div>
      )
    }

    it('skips getAuditEvidence on in_progress shift, resets state on :shiftId change, and reloads attendance on lock-triggering SignalR alert', async () => {
      mockGetAntiCheatLogs.mockResolvedValue([])
      mockGetAuditEvidence.mockResolvedValue([baseEvidenceItem])
      const active = buildAttendance('shift-1', 'Ca 1 Đang Thi', 'in_progress', 2)
      active.startTime = new Date(Date.now() - 600_000).toISOString()
      active.seats[0].examStartedAt = new Date(Date.now() - 300_000).toISOString()
      mockGetShiftAttendance.mockImplementation(async (shiftId) =>
        shiftId === 'shift-1'
          ? active
          : buildAttendance('shift-2', 'Ca 2 Đã Xong', 'completed', 1),
      )

      render(
        <MemoryRouter initialEntries={['/examination-officer/monitor/shift-1']}>
          <ShiftSwitcherHarness />
        </MemoryRouter>,
      )

      expect(await screen.findByText('Ca 1 Đang Thi')).toBeInTheDocument()
      expect(mockGetAuditEvidence).not.toHaveBeenCalled()
      expect(
        screen.getByRole('button', { name: /Hồ sơ ca thi/ }),
      ).toBeInTheDocument()

      // Non-lock alert should NOT reload attendance
      const callsBeforeAlerts = mockGetShiftAttendance.mock.calls.length
      await act(async () => {
        capturedHubOptions?.onAlert?.({
          id: 'log-1',
          ticketId: 'ticket-shift-1-1',
          shiftId: 'shift-1',
          studentId: 'stu-1',
          clientEventId: 'evt-low-1',
          studentCode: 'SE17-11',
          studentName: 'SV 1',
          eventType: 'WINDOW_BLUR',
          severity: 'LOW',
          details: 'Cảnh báo nhẹ',
          violationCount: 1,
          occurredAt: '2026-11-20T08:10:00.000Z',
        })
      })
      expect(mockGetShiftAttendance).toHaveBeenCalledTimes(callsBeforeAlerts)

      // Lock-triggering alert (isLocked: true) MUST reload attendance
      await act(async () => {
        capturedHubOptions?.onAlert?.({
          id: 'log-2',
          ticketId: 'ticket-shift-1-1',
          shiftId: 'shift-1',
          studentId: 'stu-1',
          clientEventId: 'evt-lock-1',
          studentCode: 'SE17-11',
          studentName: 'SV 1',
          eventType: 'WINDOW_BLUR',
          severity: 'CRITICAL',
          details: 'Tự động khóa bài thi',
          violationCount: 4,
          occurredAt: '2026-11-20T08:12:00.000Z',
          isLocked: true,
          remainingStrikes: 0,
        } as ExamAntiCheatLog)
      })
      await waitFor(() => {
        expect(mockGetShiftAttendance).toHaveBeenCalledTimes(callsBeforeAlerts + 1)
      })

      // Apply seat filter & open Unlock dialog, then switch route to shift-2
      fireEvent.click(screen.getByRole('button', { name: /^Đang thi 1/ }))
      fireEvent.click(screen.getByText('Thiết bị'))
      expect(screen.queryByRole('button', { name: 'Mở khóa máy' })).not.toBeInTheDocument()
      const unlock = screen.getByRole('button', { name: 'Đổi máy thi' })
      await waitFor(() => expect(unlock).toBeEnabled())
      fireEvent.click(unlock)
      expect(
        await screen.findByRole('dialog', { name: 'Đổi máy thi' }),
      ).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Chuyển sang ca 2' }))
      expect(await screen.findByText('Ca 2 Đã Xong')).toBeInTheDocument()
      expect(
        screen.queryByRole('dialog', { name: 'Đổi máy thi' }),
      ).not.toBeInTheDocument()
      expect(mockGetAuditEvidence).not.toHaveBeenCalled()
      expect(screen.queryByText('Ca 1 Đang Thi')).not.toBeInTheDocument()
    })
  })

  describe('4. ExaminationOfficerGradePublicationPage — LOCKED && !isLocked block, status/reason columns & noopener noreferrer (#15c)', () => {
    it('blocks publish on Kiosk auto-locked ticket (status LOCKED, isLocked false), renders status & suspiciousReason columns, and uses rel="noopener noreferrer"', async () => {
      mockGetShifts.mockResolvedValue([
        {
          ...baseShift,
          id: 'shift-grade-1',
          certificateHash: 'CERT-HASH-ABC123',
        },
      ])
      mockGetAuditEvidence.mockResolvedValue([
        {
          ...baseEvidenceItem,
          ticketId: 'ticket-auto-locked',
          studentCode: 'SE170010',
          fullName: 'SV Kiosk Tự Khóa',
          status: 'LOCKED',
          isLocked: false,
          aiScore: 0,
          finalScore: 0,
          isSuspicious: true,
          suspiciousReason: 'Rời cửa sổ thi 4 lần liên tiếp',
        },
        {
          ...baseEvidenceItem,
          ticketId: 'ticket-suspended',
          studentCode: 'SE170011',
          fullName: 'SV Đã Đình Chỉ',
          status: 'LOCKED',
          isLocked: true,
          aiScore: 0,
          finalScore: 0,
          isSuspicious: false,
          suspiciousReason: null,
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

      expect(await screen.findByText('SE170010 · SV Kiosk Tự Khóa')).toBeInTheDocument()
      expect(
        screen.getByText(
          'Còn 1 vé bị Kiosk tự khóa do vi phạm chưa được đình chỉ hoặc hậu kiểm.',
        ),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Công bố điểm' })).toBeDisabled()

      // Table columns Trạng thái & Lý do nghi ngờ
      expect(screen.getByRole('columnheader', { name: 'Trạng thái' })).toBeInTheDocument()
      expect(screen.getByRole('columnheader', { name: 'Lý do nghi ngờ' })).toBeInTheDocument()
      expect(screen.getByText('Kiosk tự khóa')).toBeInTheDocument()
      expect(screen.getByText('Rời cửa sổ thi 4 lần liên tiếp')).toBeInTheDocument()

      const qrLink = screen.getByRole('link', { name: /Xác thực chứng thư QR/i })
      expect(qrLink).toHaveAttribute('rel', 'noopener noreferrer')
    })
  })

  describe('5. ExaminationOfficerDlqPage — safe payloadJson parsing, double-replay guard & 120 SV search/pagination (#15d)', () => {
    it('extracts safe context without leaking raw JSON/transcript, guards double-replay & disables all row buttons, and paginates/searches 120 tasks', async () => {
      const tasks: DeadLetterQueueTask[] = Array.from({ length: 120 }, (_, idx) => {
        const num = idx + 1
        return {
          id: `dlq-${num}`,
          taskType: 'OFFICIAL_GRADING',
          payloadJson:
            num === 2
              ? 'INVALID_JSON{{{'
              : JSON.stringify({
                  studentCode: `SE17${String(num).padStart(4, '0')}`,
                  ticketId: `tkt-${String(num).padStart(4, '0')}-abcdef1234`,
                  submissionId: `sub-${String(num).padStart(4, '0')}-9876543210`,
                  jobId: `job-${num}`,
                  transcript: 'TOP_SECRET_STUDENT_TRANSCRIPT_SHOULD_NOT_LEAK',
                }),
          errorMessage: `Gemini timeout #${num}`,
          retryCount: 3,
          status: 'pending',
          createdAt: '2026-11-20T09:00:00.000Z',
          resolvedAt: null,
        }
      })

      mockListDlq.mockResolvedValue(tasks)
      let resolveReplay: (() => void) | null = null
      mockReplayDlq.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveReplay = () =>
              resolve({
                id: 'dlq-1',
                dlqId: 'dlq-1',
                status: 'requeued',
                message: 'Đã gửi chấm lại.',
              })
          }),
      )

      render(<ExaminationOfficerDlqPage />)

      expect(await screen.findByText('MSSV: SE170001')).toBeInTheDocument()
      expect(screen.getByText(/Hiển thị 20\/120 bài chấm · Trang 1\/6/)).toBeInTheDocument()
      // Never leak raw transcript or JSON
      expect(
        screen.queryByText(/TOP_SECRET_STUDENT_TRANSCRIPT_SHOULD_NOT_LEAK/),
      ).not.toBeInTheDocument()
      expect(screen.queryByText(/INVALID_JSON/)).not.toBeInTheDocument()

      // Rapid double-click on Replay triggers API only ONCE and disables all row buttons
      const replayButtons = screen.getAllByRole('button', { name: 'Chấm lại' })
      const resolveButtons = screen.getAllByRole('button', { name: 'Xử lý' })
      fireEvent.click(replayButtons[0])
      fireEvent.click(replayButtons[0])
      expect(mockReplayDlq).toHaveBeenCalledTimes(1)
      expect(replayButtons[1]).toBeDisabled()
      expect(resolveButtons[1]).toBeDisabled()

      await act(async () => {
        resolveReplay?.()
      })
      await waitFor(() => {
        expect(screen.getAllByRole('button', { name: 'Chấm lại' })[0]).toBeEnabled()
      })

      // Search finds student #118 (originally on page 6)
      const searchBox = screen.getByLabelText('Tìm bài chấm cần xử lý')
      fireEvent.change(searchBox, { target: { value: 'SE170118' } })
      expect(await screen.findByText('MSSV: SE170118')).toBeInTheDocument()
      expect(screen.queryByText('MSSV: SE170001')).not.toBeInTheDocument()
    })
  })

  describe('6. ExaminationOfficerRosterImportPage — back link & getExamSets warning (#15e)', () => {
    it('links back to /examination-officer/exams/:sessionId and displays warning instead of swallowing getExamSets failure', async () => {
      const session: OfficialExamSession = {
        id: 'session-abc',
        courseId: 'course-1',
        title: 'Kỳ thi PRN231',
        examDate: '2026-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 0,
        examInputMode: 'VoiceOnly',
        transcriptBufferSeconds: 30,
        status: 'scheduled',
      }
      mockGetShifts.mockResolvedValue([{ ...baseShift, id: 'shift-import-1', sessionId: 'session-abc' }])
      mockGetSessions.mockResolvedValue([session])
      mockGetExamSets.mockRejectedValue(new Error('Network timeout'))

      render(
        <MemoryRouter initialEntries={['/examination-officer/shifts/shift-import-1/import-roster']}>
          <Routes>
            <Route
              path="/examination-officer/shifts/:shiftId/import-roster"
              element={<ExaminationOfficerRosterImportPage />}
            />
          </Routes>
        </MemoryRouter>,
      )

      const backLink = await screen.findByRole('link', { name: /Quay lại chi tiết đợt thi/i })
      expect(backLink).toHaveAttribute('href', '/examination-officer/exams/session-abc')
      expect(await screen.findByText(/Không thể tải danh sách bộ đề đã bàn giao/i)).toBeInTheDocument()
      expect(screen.queryByText('0 bộ đề')).not.toBeInTheDocument()
    })
  })

  describe('7. ProctorAttendancePage — initial logs, MULTI_MONITOR + 8 event labels, shift reset, idempotent violation & no EO suspend UI (#15f)', () => {
    const proctorShifts: ExamShift[] = [
      { ...baseShift, id: 'shift-a', shiftName: 'Ca A Lab 101', roomLab: 'Lab 101', status: 'in_progress' },
      { ...baseShift, id: 'shift-b', shiftName: 'Ca B Lab 102', roomLab: 'Lab 102', status: 'in_progress' },
    ]

    it('loads initial anti-cheat logs, renders Vietnamese labels for MULTI_MONITOR & all 8 new event codes, resets on shift switch, reloads on lock alert, and sends clientEventId with double-click lock', async () => {
      const initialLogs: ExamAntiCheatLog[] = [
        'MULTI_MONITOR',
        'TAB_SWITCH',
        'REMOTE_CONTROL',
        'DISALLOWED_PROCESS',
        'AUDIO_TAMPER',
        'HEARTBEAT_TIMEOUT',
        'DEVICE_DISCONNECTION',
        'MULTIPLE_FACES',
        'VOICE_DETECTED',
      ].map((eventType, idx) => ({
        id: `hist-${idx + 1}`,
        clientEventId: `hist-evt-${idx + 1}`,
        ticketId: 'ticket-shift-a-1',
        shiftId: 'shift-a',
        studentId: 'stu-shift-a-1',
        studentCode: 'SE17-a1',
        studentName: 'SV Ca A #1',
        eventType,
        severity: 'HIGH',
        details: `Chi tiết ${eventType}`,
        violationCount: idx + 1,
        occurredAt: `2026-11-20T08:0${idx}:00.000Z`,
      }))

      mockGetShifts.mockResolvedValue(proctorShifts)
      mockGetShiftAttendance.mockImplementation(async (shiftId) =>
        shiftId === 'shift-a'
          ? buildAttendance('shift-a', 'Ca A Lab 101', 'in_progress', 1)
          : buildAttendance('shift-b', 'Ca B Lab 102', 'in_progress', 1),
      )
      mockGetAntiCheatLogs.mockImplementation(async (shiftId) =>
        shiftId === 'shift-a' ? initialLogs : [],
      )

      let resolveViolation: (() => void) | null = null
      mockRecordViolation.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveViolation = () =>
              resolve({
                id: 'vio-1',
                shiftId: 'shift-a',
                ticketId: 'ticket-shift-a-1',
                studentId: 'stu-shift-a-1',
                eventType: 'PROCTOR_REPORTED_VIOLATION',
                severity: 'HIGH',
                details: 'Mở điện thoại trong phòng thi',
                occurredAt: '2026-11-20T08:20:00.000Z',
              })
          }),
      )

      window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-a')
      const roomA = render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
      expect(await screen.findByRole('heading', { name: 'Ca A Lab 101' })).toBeInTheDocument()
      expect(mockGetAntiCheatLogs).toHaveBeenCalledWith('shift-a')

      const feedSection = await screen.findByRole('complementary', { name: 'Chi tiết thí sinh' })
      for (const expectedLabel of [
        'Phát hiện nhiều màn hình',
        'Chuyển cửa sổ / tab',
        'Phát hiện điều khiển từ xa',
        'Phát hiện ứng dụng bị cấm',
        'Nghi vấn can thiệp âm thanh',
        'Mất tín hiệu kết nối thiết bị',
        'Ngắt kết nối thiết bị',
        'Phát hiện nhiều khuôn mặt',
        'Phát hiện giọng nói lạ',
      ]) {
        expect(within(feedSection).getByText((text, node) => node?.tagName === 'SUMMARY' && text.includes(expectedLabel))).toBeInTheDocument()
      }

      // Lock-triggering SignalR alert reloads shift attendance
      const attendanceCallsBeforeAlert = mockGetShiftAttendance.mock.calls.length
      await act(async () => {
        capturedHubOptions?.onAlert?.({
          id: 'live-lock',
          clientEventId: 'live-lock-evt',
          ticketId: 'ticket-shift-a-1',
          shiftId: 'shift-a',
          studentId: 'stu-shift-a-1',
          studentCode: 'SE17-a1',
          studentName: 'SV Ca A #1',
          eventType: 'WINDOW_BLUR',
          severity: 'CRITICAL',
          details: 'Đã tự khóa vé thi',
          violationCount: 4,
          occurredAt: '2026-11-20T08:25:00.000Z',
          isLocked: true,
        } as ExamAntiCheatLog)
      })
      await waitFor(() => {
        expect(mockGetShiftAttendance).toHaveBeenCalledTimes(attendanceCallsBeforeAlert + 1)
      })

      // Select seat #01, open popup, double-submit -> sends clientEventId once
      fireEvent.click(screen.getByRole('button', { name: /#01/i }))
      fireEvent.click(screen.getByRole('button', { name: 'Lập biên bản' }))
      fireEvent.change(screen.getByPlaceholderText('Mô tả hành vi vi phạm trong phòng thi...'), {
        target: { value: 'Mở điện thoại trong phòng thi' },
      })
      const reportButton = screen.getByRole('button', { name: /Gửi biên bản/i })
      fireEvent.click(reportButton)
      fireEvent.click(reportButton)
      expect(mockRecordViolation).toHaveBeenCalledTimes(1)
      expect(mockRecordViolation).toHaveBeenCalledWith(
        'shift-a',
        expect.objectContaining({
          ticketId: 'ticket-shift-a-1',
          eventType: 'PROCTOR_REPORTED_VIOLATION',
          severity: 'HIGH',
          details: 'Mở điện thoại trong phòng thi',
          clientEventId: expect.stringMatching(/^proctor-/),
        }),
      )

      await act(async () => {
        resolveViolation?.()
      })
      await waitFor(() => {
        expect(
          getToasts().some((item) => /Đã ghi nhận biên bản vi phạm tại ghế #1/.test(item.message)),
        ).toBe(true)
      })

      roomA.unmount()
      window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-b')
      render(<ProctorAttendancePage />, { wrapper: BrowserRouter })
      expect(await screen.findByRole('heading', { name: 'Ca B Lab 102' })).toBeInTheDocument()
      expect(screen.queryByText('Phát hiện nhiều màn hình')).not.toBeInTheDocument()
    })

    it('removes dead EO suspend UI even when accessed by ExaminationOfficer', async () => {
      window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-a')
      mockUseAuth.mockReturnValue({
        user: {
          id: 'eo-1',
          email: 'eo@fpt.edu.vn',
          fullName: 'Khảo thí 1',
          role: 'ExaminationOfficer',
        },
        isAuthenticated: true,
      } as never)
      mockGetShifts.mockResolvedValue(proctorShifts)
      mockGetShiftAttendance.mockResolvedValue(
        buildAttendance('shift-a', 'Ca A Lab 101', 'in_progress', 1),
      )
      mockGetAntiCheatLogs.mockResolvedValue([])

      render(<ProctorAttendancePage />, { wrapper: BrowserRouter })

      const seat1 = await screen.findByRole('button', { name: /#01/i })
      fireEvent.click(seat1)

      expect(screen.queryByLabelText(/Lý do đình chỉ vé thi/i)).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Đình chỉ vé/i })).not.toBeInTheDocument()
    })
  })

  describe('8. Wave 2D hardening — GradePublication partial v4.1 submissions, ShiftMonitor guards/formatting & Proctor live selectedSeat', () => {
    it('blocks GradePublication when 1 of 3 v4.1 mainSubmissions is ungraded, shows progress & .toFixed(2), and enables once 3/3 graded', async () => {
      mockGetShifts.mockResolvedValue([{ ...baseShift, id: 'shift-v4-grade', gradingFinalizedAt: '2026-11-20T10:00:00Z' }])
      const makeSub = (
        id: string,
        orderIndex: number,
        itemOrder: number,
        aiScore: number | null,
      ) => ({
        submissionId: id,
        examQuestionId: 'q-multi-1',
        orderIndex,
        questionTitle: 'Case Study Logistics',
        questionContent: 'Ngữ liệu tình huống.',
        questionImageUrl: null,
        questionImageDescription: null,
        audioR2Url: null,
        audioHashSha256: null,
        transcriptWhisper: 'Câu trả lời',
        timestampsWhisper: null,
        aiScore,
        confidenceScore: aiScore !== null ? 0.88 : null,
        isSuspicious: false,
        suspiciousReason: null,
        finalScore: aiScore,
        cotTrace: null,
        sectionId: 'sec-1',
        sectionOrderIndex: 1,
        sectionTitle: 'Phần 1',
        questionTypeName: 'Ngữ liệu đa câu',
        maxPoints: 10,
        weightedAiScore: aiScore !== null ? aiScore / 3 : null,
        weightedFinalScore: aiScore !== null ? aiScore / 3 : null,
        archetypeCode: 'STIMULUS_MULTI_ORAL' as const,
        gradingMode: 'TRANSCRIPT_RUBRIC' as const,
        questionItemId: `item-${itemOrder}`,
        questionItemOrderIndex: itemOrder,
        questionItemPrompt: `Ý ${itemOrder}`,
        questionItemWeight: 1,
      })

      mockGetAuditEvidence.mockResolvedValue([
        {
          ...baseEvidenceItem,
          ticketId: 'ticket-v4-partial',
          studentCode: 'SE180901',
          fullName: 'SV Chấm Dở V4',
          status: 'AI_GRADED',
          isLocked: false,
          aiScore: 7.5,
          finalScore: 7.5,
          ticketTotalAiScore: 7.5,
          ticketTotalFinalScore: 7.5,
          mainSubmissions: [
            makeSub('sub-1', 1, 1, 8.0),
            makeSub('sub-2', 1, 2, 7.0),
            makeSub('sub-3', 1, 3, null),
          ],
        },
      ])

      const { unmount } = render(
        <MemoryRouter initialEntries={['/examination-officer/grades/shift-v4-grade']}>
          <Routes>
            <Route
              path="/examination-officer/grades/:shiftId"
              element={<ExaminationOfficerGradePublicationPage />}
            />
          </Routes>
        </MemoryRouter>,
      )

      expect(await screen.findByText('SE180901 · SV Chấm Dở V4')).toBeInTheDocument()
      expect(screen.getByText('2/3 câu đã chấm')).toBeInTheDocument()
      expect(screen.getAllByText('7.50')).toHaveLength(2)
      expect(screen.getByText('Còn 1 bài thi chưa hoàn tất chấm AI.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Công bố điểm' })).toBeDisabled()
      unmount()

      mockGetAuditEvidence.mockResolvedValue([
        {
          ...baseEvidenceItem,
          ticketId: 'ticket-v4-partial',
          studentCode: 'SE180901',
          fullName: 'SV Chấm Dở V4',
          status: 'AI_GRADED',
          isLocked: true,
          aiScore: 8.0,
          finalScore: 8.0,
          ticketTotalAiScore: 8.0,
          ticketTotalFinalScore: 8.0,
          mainSubmissions: [
            makeSub('sub-1', 1, 1, 8.0),
            makeSub('sub-2', 1, 2, 7.0),
            makeSub('sub-3', 1, 3, 9.0),
          ],
        },
      ])

      render(
        <MemoryRouter initialEntries={['/examination-officer/grades/shift-v4-grade']}>
          <Routes>
            <Route
              path="/examination-officer/grades/:shiftId"
              element={<ExaminationOfficerGradePublicationPage />}
            />
          </Routes>
        </MemoryRouter>,
      )

      expect(await screen.findByText('3/3 câu đã chấm')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Công bố điểm' })).toBeEnabled()
    })

    it('disables Bắt đầu ca thi on ShiftMonitor when shift has 0 tickets or missing exam sets, handles 422 SHIFT_DURATION_SHORTER_THAN_BLUEPRINT, and keeps scores out of room monitoring', async () => {
      mockGetAntiCheatLogs.mockResolvedValue([])
      mockGetAuditEvidence.mockResolvedValue([
        {
          ...baseEvidenceItem,
          ticketTotalAiScore: 8.5,
          aiScore: 8.5,
          confidenceScore: 0.91,
        },
      ])

      const unallocatedShift = buildAttendance('shift-empty', 'Ca Trống', 'scheduled', 0)
      mockGetShiftAttendance.mockResolvedValueOnce(unallocatedShift)

      const { unmount: unmountEmpty } = render(
        <MemoryRouter initialEntries={['/examination-officer/monitor/shift-empty']}>
          <Routes>
            <Route
              path="/examination-officer/monitor/:shiftId"
              element={<ExaminationOfficerShiftMonitorPage />}
            />
          </Routes>
        </MemoryRouter>,
      )

      expect(await screen.findByText('Ca Trống')).toBeInTheDocument()
      const startBtnEmpty = screen.getByRole('button', { name: /Bắt đầu ca thi/i })
      expect(startBtnEmpty).toBeDisabled()
      expect(startBtnEmpty).toHaveAttribute(
        'title',
        expect.stringContaining('chưa có thí sinh nào được phân bổ vé'),
      )
      unmountEmpty()

      const missingSetShift = buildAttendance('shift-noset', 'Ca Thiếu Đề', 'scheduled', 1)
      missingSetShift.seats[0].setCode = null
      mockGetShiftAttendance.mockResolvedValueOnce(missingSetShift)

      const { unmount: unmountMissingSet } = render(
        <MemoryRouter initialEntries={['/examination-officer/monitor/shift-noset']}>
          <Routes>
            <Route
              path="/examination-officer/monitor/:shiftId"
              element={<ExaminationOfficerShiftMonitorPage />}
            />
          </Routes>
        </MemoryRouter>,
      )

      expect(await screen.findByText('Ca Thiếu Đề')).toBeInTheDocument()
      const startBtnMissingSet = screen.getByRole('button', { name: /Bắt đầu ca thi/i })
      expect(startBtnMissingSet).toBeDisabled()
      expect(startBtnMissingSet).toHaveAttribute(
        'title',
        expect.stringContaining('chưa được phát bộ đề'),
      )
      unmountMissingSet()

      const readyShift = buildAttendance('shift-ready', 'Ca Sẵn Sàng', 'scheduled', 1)
      mockGetShiftAttendance.mockResolvedValueOnce(readyShift)
      vi.mocked(officialExamService.updateShiftStatus).mockRejectedValueOnce({
        status: 422,
        detail: 'SHIFT_DURATION_SHORTER_THAN_BLUEPRINT: Ca thi 20 phút ngắn hơn Khung đề 30 phút.',
      })

      const { unmount: unmountReady } = render(
        <MemoryRouter initialEntries={['/examination-officer/monitor/shift-ready']}>
          <Routes>
            <Route
              path="/examination-officer/monitor/:shiftId"
              element={<ExaminationOfficerShiftMonitorPage />}
            />
          </Routes>
        </MemoryRouter>,
      )

      expect(await screen.findByText('Ca Sẵn Sàng')).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /Bắt đầu ca thi/i }))
      fireEvent.click(await screen.findByRole('button', { name: 'Xác nhận bắt đầu' }))
      expect(
        await screen.findByText(/quay lại Bước 2 · Tạo Ca ở chi tiết đợt thi/i),
      ).toBeInTheDocument()
      unmountReady()

      // Completed shifts also keep grading data in the grading module
      mockGetShiftAttendance.mockResolvedValueOnce(
        buildAttendance('shift-done', 'Ca Đã Xong', 'completed', 1),
      )
      render(
        <MemoryRouter initialEntries={['/examination-officer/monitor/shift-done']}>
          <Routes>
            <Route
              path="/examination-officer/monitor/:shiftId"
              element={<ExaminationOfficerShiftMonitorPage />}
            />
          </Routes>
        </MemoryRouter>,
      )

      expect(await screen.findByText('Ca Đã Xong')).toBeInTheDocument()
      expect(mockGetAuditEvidence).not.toHaveBeenCalled()
      expect(screen.queryByText('8.50')).not.toBeInTheDocument()
      expect(screen.queryByText('91%')).not.toBeInTheDocument()
      expect(screen.queryByText('0.91')).not.toBeInTheDocument()
    })

    it('auto-loads single assigned shift on ProctorAttendancePage and live-updates open selectedSeat panel when SignalR triggers LOCKED refresh', async () => {
      mockGetShifts.mockResolvedValue([
        {
          ...baseShift,
          id: 'shift-only-1',
          shiftName: 'Ca Duy Nhất Lab 301',
          roomLab: 'Lab 301',
          status: 'in_progress',
        },
      ])
      mockGetAntiCheatLogs.mockResolvedValue([])

      const initialAttendance = buildAttendance('shift-only-1', 'Ca Duy Nhất Lab 301', 'in_progress', 1)
      initialAttendance.seats[0].deviceId = null
      initialAttendance.seats[0].status = 'IN_PROGRESS'
      initialAttendance.seats[0].isCheckedIn = true
      initialAttendance.seats[0].examStartedAt = '2026-11-20T08:05:00.000Z'
      initialAttendance.seats[0].violationCount = 1

      const lockedAttendance = buildAttendance('shift-only-1', 'Ca Duy Nhất Lab 301', 'in_progress', 1)
      lockedAttendance.seats[0].deviceId = null
      lockedAttendance.seats[0].status = 'LOCKED'
      lockedAttendance.seats[0].isCheckedIn = true
      lockedAttendance.seats[0].examStartedAt = '2026-11-20T08:05:00.000Z'
      lockedAttendance.seats[0].violationCount = 4

      mockGetShiftAttendance
        .mockResolvedValueOnce(initialAttendance)
        .mockResolvedValueOnce(lockedAttendance)

      render(<ProctorAttendancePage />, { wrapper: BrowserRouter })

      expect(await screen.findByRole('heading', { name: 'Ca Duy Nhất Lab 301' })).toBeInTheDocument()

      fireEvent.click(await screen.findByRole('button', { name: /#01/i }))
      const details = within(screen.getByRole('complementary', { name: 'Chi tiết thí sinh' }))
      expect(details.getByText('Đang thi')).toBeInTheDocument()
      expect(details.getByRole('button', { name: 'Lập biên bản' })).toBeEnabled()
      expect(screen.queryByRole('button', { name: /Đổi ghế/i })).not.toBeInTheDocument()

      // SignalR emits lock-triggering alert -> refreshAttendanceQuietly updates monitor & derived selectedSeat immediately
      await act(async () => {
        capturedHubOptions?.onAlert?.({
          id: 'lock-evt-1',
          clientEventId: 'lock-evt-1',
          ticketId: 'ticket-shift-only-1-1',
          shiftId: 'shift-only-1',
          studentId: 'stu-shift-only-1-1',
          studentCode: 'SE17-11',
          studentName: 'SV Ca Duy Nhất #1',
          eventType: 'WINDOW_BLUR',
          severity: 'CRITICAL',
          details: 'Rời cửa sổ thi lần 4',
          violationCount: 4,
          occurredAt: '2026-11-20T08:30:00.000Z',
          isLocked: true,
          remainingStrikes: 0,
        } as ExamAntiCheatLog)
      })

      await waitFor(() => {
        expect(details.getByText('Kiosk tự khóa')).toBeInTheDocument()
      })
      expect(details.queryByRole('button', { name: 'Có mặt' })).not.toBeInTheDocument()
      expect(details.queryByRole('button', { name: 'Báo vắng' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Đổi ghế/i })).not.toBeInTheDocument()
    })
  })
})
