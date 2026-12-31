import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { AxiosError, AxiosHeaders, type AxiosAdapter } from 'axios'
import { createMemoryRouter, MemoryRouter, Route, Routes, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextType } from '@/context/auth-context'
import { appRoutes } from '@/routes/AppRoutes'
import { Navbar } from '@/components/layout/Navbar'
import { ExamRecoveryPanel } from '@/components/official-exams/ExamRecoveryPanel'
import { ExaminationOfficerGradePublicationPage } from '@/pages/examination-officer/ExaminationOfficerGradePublicationPage'
import { ProctorAttendancePage } from '@/pages/proctor/ProctorAttendancePage'
import {
  hasOutstandingRecoveryIncident,
  isRecoveryDeviceTransferBlocked,
  isRecoveryTicketBlockingClose,
} from '@/lib/examRecoveryRules'
import { apiClient } from '@/services/api.client'
import { classService } from '@/services/class.service'
import { courseService } from '@/services/course.service'
import {
  GradeVerificationError,
  verifyGradeCertificate,
} from '@/services/gradeVerification.service'
import * as incidentCenterService from '@/services/incidentCenter.service'
import { notificationService } from '@/services/notification.service'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import type { User, UserRole } from '@/types/auth.types'
import type { CourseDto } from '@/types/practice.types'

vi.mock('@/hooks/useAntiCheatHub', () => ({
  useAntiCheatHub: () => ({
    status: 'connected',
    isConnected: true,
    alerts: [],
    latestAlert: null,
    reconnectVersion: 0,
    lastError: null,
    isPermanentFailure: false,
    clearAlerts: vi.fn(),
  }),
}))

function createAuthValue(role: UserRole): AuthContextType {
  const user: User = {
    id: `wave1-${role.toLowerCase()}`,
    email: `${role.toLowerCase()}@fpt.edu.vn`,
    fullName: `Người dùng ${role}`,
    role,
    mustChangePassword: false,
  }
  return {
    user,
    token: 'wave1-token',
    isAuthenticated: true,
    isStudent: role === 'Student',
    isInstructor: role === 'Instructor',
    isDepartmentHead: role === 'DepartmentHead',
    isExaminationOfficer: role === 'ExaminationOfficer',
    isProctor: role === 'Proctor',
    isAdmin: role === 'Admin',
    loginWithPassword: async () => undefined,
    loginWithGoogle: async () => undefined,
    changePassword: async () => undefined,
    logout: async () => undefined,
    hasRole: (roles) => roles.includes(role),
  }
}

function createFakeJwt(expSeconds: number): string {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = btoa(JSON.stringify({ sub: 'u1', exp: expSeconds }))
  return `${header}.${payload}.signature`
}

let activeRouter: ReturnType<typeof createMemoryRouter> | undefined

describe('Wave 1B MF-04 Frontend fixes (P0-2, P0-5b, P0-8, P1-4, P1-15, P1-16)', () => {
  beforeEach(() => {
    sessionStorage.clear()
    vi.restoreAllMocks()
    window.history.replaceState({}, '', '/')
  })

  afterEach(() => {
    cleanup()
    activeRouter?.dispose()
    activeRouter = undefined
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  describe('1. [P0-2 FE] Lecturer-as-Proctor route & layout', () => {
    it('lets Instructor and Proctor open assigned shifts with their own portal navigation', async () => {
      vi.spyOn(officialExamService, 'getShifts').mockResolvedValue([])
      vi.spyOn(notificationService, 'list').mockResolvedValue({
        items: [],
        page: 1,
        pageSize: 20,
        totalCount: 0,
        unreadCount: 0,
      })

      const instructorRouter = createMemoryRouter(appRoutes, { initialEntries: ['/proctor'] })
      activeRouter = instructorRouter
      render(
        <AuthContext.Provider value={createAuthValue('Instructor')}>
          <RouterProvider router={instructorRouter} />
        </AuthContext.Provider>,
      )
      await act(async () => {
        await instructorRouter.initialize()
        await vi.dynamicImportSettled()
      })

      expect(instructorRouter.state.location.pathname).toBe('/proctor')
      expect(await within(screen.getByRole('main')).findByRole('heading', { name: 'Lịch phân công' })).toBeInTheDocument()
      expect(screen.getByRole('navigation', { name: 'Các phân hệ portal' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Quản lý lớp học' })).toHaveAttribute(
        'href',
        '/lecturer/classes',
      )

      cleanup()
      instructorRouter.dispose()

      const proctorRouter = createMemoryRouter(appRoutes, { initialEntries: ['/proctor'] })
      activeRouter = proctorRouter
      render(
        <AuthContext.Provider value={createAuthValue('Proctor')}>
          <RouterProvider router={proctorRouter} />
        </AuthContext.Provider>,
      )
      await act(async () => {
        await proctorRouter.initialize()
        await vi.dynamicImportSettled()
      })

      expect(proctorRouter.state.location.pathname).toBe('/proctor')
      expect(await within(screen.getByRole('main')).findByRole('heading', { name: 'Lịch phân công' })).toBeInTheDocument()
      const proctorNavigation = screen.getByRole('navigation', { name: 'Các phân hệ portal' })
      expect(within(proctorNavigation).getByRole('link', { name: 'Lịch phân công' })).toHaveAttribute('href', '/proctor')
      expect(within(proctorNavigation).queryByRole('link', { name: 'Giám sát phòng thi' })).not.toBeInTheDocument()
      expect(within(proctorNavigation).queryByRole('link', { name: 'Quản lý lớp học' })).not.toBeInTheDocument()
    })
  })

  describe('2. [P0-5b FE & P0-1 FE] Recovery transfer unlock and non-IN_PROGRESS shift-close parity', () => {
    it('unblocks transfer for APPROVED, LOCKED+BLOCKED (DENIED), and historical DENIED + later APPROVED while blocking unapproved interruption, SYNC_TIMEOUT, and pending uploads', () => {
      const baseRow = {
        status: 'IN_PROGRESS',
        pendingCount: 0,
        lastSyncAt: '2026-12-20T10:30:00Z',
        resumeState: 'RESUME_READY',
        incidents: [{ kind: 'SESSION_INTERRUPTED', status: 'APPROVED' }],
      }

      expect(isRecoveryDeviceTransferBlocked(baseRow)).toBe(false)
      expect(hasOutstandingRecoveryIncident(baseRow)).toBe(true)

      expect(
        isRecoveryDeviceTransferBlocked({
          ...baseRow,
          resumeState: 'HOLD',
          incidents: [{ kind: 'SESSION_INTERRUPTED', status: 'OPEN' }],
        }),
      ).toBe(true)

      expect(
        isRecoveryDeviceTransferBlocked({
          ...baseRow,
          resumeState: 'HOLD',
          incidents: [],
        }),
      ).toBe(true)

      expect(
        isRecoveryDeviceTransferBlocked({
          ...baseRow,
          resumeState: 'HOLD',
          incidents: [{ kind: 'SESSION_INTERRUPTED', status: 'FORWARDED' }],
        }),
      ).toBe(true)

      for (const syncStatus of ['OPEN', 'FORWARDED', 'LATE_ALLOWED'] as const) {
        expect(
          isRecoveryDeviceTransferBlocked({
            ...baseRow,
            incidents: [
              { kind: 'SESSION_INTERRUPTED', status: 'APPROVED' },
              { kind: 'SYNC_TIMEOUT', status: syncStatus },
            ],
          }),
        ).toBe(true)
      }

      // LOCKED + BLOCKED (DENY_RESUME) with pendingCount === 0 stays unlockable by EO to match BE UnlockExamTicketDevice
      expect(
        isRecoveryDeviceTransferBlocked({
          ...baseRow,
          status: 'LOCKED',
          resumeState: 'BLOCKED',
          incidents: [{ kind: 'SESSION_INTERRUPTED', status: 'DENIED' }],
        }),
      ).toBe(false)

      // Historical DENIED incident must not block transfer after a later SESSION_INTERRUPTED is APPROVED
      expect(
        isRecoveryDeviceTransferBlocked({
          ...baseRow,
          status: 'IN_PROGRESS',
          resumeState: 'RESUME_READY',
          incidents: [
            { kind: 'SESSION_INTERRUPTED', status: 'DENIED' },
            { kind: 'SESSION_INTERRUPTED', status: 'APPROVED' },
          ],
        }),
      ).toBe(false)

      expect(
        isRecoveryDeviceTransferBlocked({
          ...baseRow,
          pendingCount: 1,
        }),
      ).toBe(true)
    })

    it('does not block shift close or mark outstanding for LOCKED or SUBMITTED tickets with OPEN/FORWARDED incidents', () => {
      const shiftEnd = '2026-12-20T10:00:00Z'
      const nowMs = Date.parse('2026-12-20T10:01:00Z')

      const lockedWithOpen = {
        status: 'LOCKED',
        pendingCount: 0,
        lastSyncAt: '2026-12-20T09:50:00Z',
        resumeState: 'HOLD',
        incidents: [{ kind: 'SESSION_INTERRUPTED', status: 'FORWARDED' }],
      }
      expect(hasOutstandingRecoveryIncident(lockedWithOpen)).toBe(false)
      expect(isRecoveryTicketBlockingClose(lockedWithOpen, shiftEnd, nowMs)).toBe(false)

      const submittedWithOpen = {
        status: 'SUBMITTED',
        pendingCount: 0,
        lastSyncAt: '2026-12-20T09:55:00Z',
        resumeState: 'ACTIVE',
        incidents: [{ kind: 'STORAGE_ERROR', status: 'OPEN' }],
      }
      expect(hasOutstandingRecoveryIncident(submittedWithOpen)).toBe(false)
      expect(isRecoveryTicketBlockingClose(submittedWithOpen, shiftEnd, nowMs)).toBe(false)
    })

    it('emits empty blockedDevices in ExamRecoveryPanel when SESSION_INTERRUPTED is APPROVED while keeping shift close blocked', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValue({
        data: [
          {
            ticketId: 'ticket-approved',
            studentId: 'stu-1',
            seatNumber: 3,
            status: 'IN_PROGRESS',
            resumeState: 'RESUME_READY',
            pendingCount: 0,
            lastSyncAt: '2026-12-20T10:31:00Z',
            incidents: [
              {
                id: 'inc-1',
                kind: 'SESSION_INTERRUPTED',
                detectedAt: '2026-12-20T10:30:00Z',
                reportedAt: '2026-12-20T10:30:30Z',
                status: 'APPROVED',
                history: [],
              },
            ],
          },
        ],
      })

      const onBlock = vi.fn()
      render(
        <ExamRecoveryPanel
          shiftId="shift-1"
          officer
          live
          seats={[]}
          onBlock={onBlock}
        />,
      )

      await waitFor(() => {
        expect(onBlock).toHaveBeenCalledWith(
          expect.objectContaining({
            shiftId: 'shift-1',
            blockedDevices: new Set(),
            reason: expect.stringContaining('Chưa thể kết thúc ca'),
          }),
        )
      })
    })
  })

  describe('3. [P0-8 FE] Discipline review & suspend visibility on completed shifts before publish', () => {
    it('lets EO review and suspend a non-auto-locked ticket with pending DISCIPLINE on a completed unpublished shift', async () => {
      vi.spyOn(officialExamService, 'getShifts').mockResolvedValue([
        {
          id: 'shift-done',
          sessionId: 'session-1',
          shiftName: 'Ca Chiều Lab 201',
          roomLab: 'Lab 201',
          startTime: '2026-12-20T08:00:00Z',
          endTime: '2026-12-20T09:00:00Z',
          proctorUserId: 'proctor-1',
          examinerUserId: 'examiner-1',
          proctorName: 'Giám thị 1',
          examinerName: 'Giám khảo 1',
          status: 'completed',
          isGradesPublished: false,
          gradesPublishedAt: null,
        },
      ])
      vi.spyOn(officialExamService, 'getShiftOverview').mockResolvedValue(null as never)
      vi.spyOn(officialExamService, 'getAuditEvidence').mockResolvedValue([
        {
          ticketId: 'ticket-disc',
          studentCode: 'SE180099',
          fullName: 'Trần Văn Vi Phạm',
          seatNumber: 4,
          status: 'AUDITED',
          audioR2Url: null,
          audioHashSha256: null,
          transcriptWhisper: 'Answer',
          aiScore: 7.5,
          confidenceScore: 0.9,
          isSuspicious: false,
          suspiciousReason: null,
          cotTrace: 'OK',
          finalScore: 7.5,
          isLocked: false,
        },
      ])
      vi.spyOn(incidentCenterService, 'listIncidents').mockResolvedValue([
        {
          id: 'disc-1',
          ticketId: 'ticket-disc',
          kind: 'DISCIPLINE',
          status: 'FORWARDED',
          seenAt: null,
          queuedAt: '2026-12-20T08:55:00Z',
          decisionReason: null,
          shiftId: 'shift-done',
          shiftName: 'Ca Chiều Lab 201',
          roomLab: 'Lab 201',
          courseCode: 'PRN231',
          sessionId: 'session-1',
          sessionTitle: 'PRN231 FE',
          studentCode: 'SE180099',
          fullName: 'Trần Văn Vi Phạm',
          startTime: '2026-12-20T08:00:00Z',
          endTime: '2026-12-20T09:00:00Z',
          shiftStatus: 'completed',
          seatNumber: 4,
          proctorName: 'Giám thị 1',
          proctorId: 'proctor-1',
          groupId: null,
          reason: 'Sử dụng tài liệu giấy cuối giờ thi',
          batchEligible: false,
          exclusion: null,
          bucket: 'pending',
        },
      ])

      render(
        <MemoryRouter initialEntries={['/examination-officer/grades/shift-done']}>
          <Routes>
            <Route
              path="/examination-officer/grades/:shiftId"
              element={<ExaminationOfficerGradePublicationPage />}
            />
          </Routes>
        </MemoryRouter>,
      )

      expect(await screen.findByText('SE180099 · Trần Văn Vi Phạm')).toBeInTheDocument()
      expect(screen.getByText('Đề nghị đình chỉ')).toBeInTheDocument()
      expect(screen.getByText('Sử dụng tài liệu giấy cuối giờ thi')).toBeInTheDocument()
      expect(
        screen.getByText(/Còn 1 đề nghị đình chỉ của Giám thị chưa được xem xét/),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Công bố điểm' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Xem xét kỷ luật' })).toBeEnabled()

      const suspendBtn = screen.getByRole('button', { name: 'Đình chỉ thi' })
      expect(suspendBtn).toBeEnabled()
      fireEvent.click(suspendBtn)
      expect(await screen.findByRole('dialog')).toBeInTheDocument()
    })

    it('keeps pending DISCIPLINE status visible on ProctorAttendancePage after shift ends (COMPLETED)', async () => {
      window.history.replaceState({}, '', '/proctor/attendance?shiftId=shift-ended')
      vi.spyOn(officialExamService, 'getShifts').mockResolvedValue([
        {
          id: 'shift-ended',
          sessionId: 'session-1',
          shiftName: 'Ca Vừa Kết Thúc',
          roomLab: 'Lab 205',
          startTime: '2026-12-20T08:00:00Z',
          endTime: '2026-12-20T09:00:00Z',
          proctorUserId: 'wave1-proctor',
          examinerUserId: 'examiner-1',
          proctorName: 'Giám thị 1',
          examinerName: 'Giám khảo 1',
          status: 'completed',
        },
      ])
      vi.spyOn(officialExamService, 'getAntiCheatLogs').mockResolvedValue([])
      vi.spyOn(proctorService, 'getShiftAttendance').mockResolvedValue({
        shiftId: 'shift-ended',
        shiftName: 'Ca Vừa Kết Thúc',
        roomLab: 'Lab 205',
        shiftStatus: 'COMPLETED',
        startTime: '2026-12-20T08:00:00Z',
        endTime: '2026-12-20T09:00:00Z',
        totalSeats: 1,
        assignedTicketsCount: 1,
        checkedInCount: 1,
        inProgressCount: 0,
        submittedCount: 1,
        suspendedCount: 0,
        seats: [
          {
            seatNumber: 1,
            isOccupied: true,
            ticketId: 'ticket-ended-1',
            studentId: 'stu-1',
            studentCode: 'SE180001',
            fullName: 'Lê Văn B',
            ipAddress: '10.0.0.1',
            status: 'SUBMITTED',
            isCheckedIn: true,
            isSuspended: false,
            suspensionReason: null,
            checkedInAt: '2026-12-20T08:00:00Z',
            submittedAt: '2026-12-20T08:59:00Z',
          },
        ],
      })
      vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [] })
      vi.spyOn(incidentCenterService, 'roomReviews').mockResolvedValue([
        {
          id: 'rev-disc-1',
          ticketId: 'ticket-ended-1',
          kind: 'DISCIPLINE',
          status: 'FORWARDED',
          seenAt: null,
          queuedAt: '2026-12-20T08:58:00Z',
          decisionReason: null,
        },
      ])

      render(
        <AuthContext.Provider value={createAuthValue('Proctor')}>
          <MemoryRouter initialEntries={['/proctor/attendance?shiftId=shift-ended']}>
            <ProctorAttendancePage />
          </MemoryRouter>
        </AuthContext.Provider>,
      )

      expect(
        await screen.findByText('Có 1 đề nghị đình chỉ đang chờ Khảo thí xem xét.'),
      ).toBeInTheDocument()
      expect(screen.getByLabelText('Chờ xem xét đình chỉ')).toBeInTheDocument()
      expect(
        screen.getByText('Đang chờ Khảo thí xem xét đề nghị đình chỉ.'),
      ).toBeInTheDocument()
      expect(screen.getByText('Đã chuyển Khảo thí')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Lập biên bản' }))
      expect(
        await screen.findByText('Thí sinh này đã có đề nghị đình chỉ đang chờ Khảo thí xem xét.'),
      ).toBeInTheDocument()
    })
  })

  describe('4. [P1-4 FE] Student active classes / courses semester filter', () => {
    it('excludes classes whose semesterIsActive === false while keeping active or unspecified semesters', async () => {
      vi.spyOn(classService, 'listMyClasses').mockResolvedValue([
        {
          classId: 'cls-old',
          classCode: 'SE1701',
          className: 'Old Sem',
          courseId: 'course-old',
          courseCode: 'PRN211',
          courseName: 'Old Course',
          semesterId: 'sem-old',
          semesterCode: 'SU25',
          lecturerName: 'GV 1',
          semesterIsActive: false,
        } as never,
        {
          classId: 'cls-active',
          classCode: 'SE1801',
          className: 'Active Sem',
          courseId: 'course-active',
          courseCode: 'PRN231',
          courseName: 'Active Course',
          semesterId: 'sem-active',
          semesterCode: 'FA26',
          lecturerName: 'GV 2',
          semesterIsActive: true,
        } as never,
        {
          classId: 'cls-legacy',
          classCode: 'SE1802',
          className: 'Legacy Payload',
          courseId: 'course-legacy',
          courseCode: 'SWP391',
          courseName: 'Legacy Course',
          semesterId: 'sem-active',
          semesterCode: 'FA26',
          lecturerName: 'GV 3',
        },
      ])

      const courses: CourseDto[] = [
        {
          id: 'course-old',
          code: 'PRN211',
          name: 'Old Course',
          credits: 3,
          transcriptBufferSeconds: 60,
          maxFollowUpQuestions: 2,
          hasFollowUp: true,
          examInputMode: 'VoiceOnly',
          isActive: true,
        },
        {
          id: 'course-active',
          code: 'PRN231',
          name: 'Active Course',
          credits: 3,
          transcriptBufferSeconds: 60,
          maxFollowUpQuestions: 2,
          hasFollowUp: true,
          examInputMode: 'VoiceOnly',
          isActive: true,
        },
        {
          id: 'course-legacy',
          code: 'SWP391',
          name: 'Legacy Course',
          credits: 3,
          transcriptBufferSeconds: 60,
          maxFollowUpQuestions: 2,
          hasFollowUp: true,
          examInputMode: 'VoiceOnly',
          isActive: true,
        },
      ]
      vi.spyOn(courseService, 'getCourses').mockResolvedValue(courses)

      const result = await courseService.getEnrolledCourses()
      expect(result.map((c) => c.id)).toEqual(['course-active', 'course-legacy'])
    })
  })

  describe('5. [P1-15] Proctor profile navigation in Navbar', () => {
    it('renders clickable Link to /profile for Proctor with accessible name', () => {
      render(
        <AuthContext.Provider value={createAuthValue('Proctor')}>
          <MemoryRouter initialEntries={['/proctor']}>
            <Navbar />
          </MemoryRouter>
        </AuthContext.Provider>,
      )

      const profileLink = screen.getByRole('link', { name: 'Hồ sơ & Đổi mật khẩu' })
      expect(profileLink).toHaveAttribute('href', '/profile')
    })
  })

  describe('6. [P1-16] Grade QR verification auth refresh via apiClient', () => {
    const validHash = 'b'.repeat(64)

    it('refreshes an expired JWT via apiClient before calling public verification endpoint', async () => {
      const expiredToken = createFakeJwt(Math.floor(Date.now() / 1000) - 60)
      const freshToken = createFakeJwt(Math.floor(Date.now() / 1000) + 3600)
      sessionStorage.setItem('access_token', expiredToken)

      const calls: Array<{ url: string; auth: string }> = []
      const adapter: AxiosAdapter = async (config) => {
        const auth =
          typeof config.headers?.get === 'function'
            ? String(config.headers.get('Authorization') ?? '')
            : String(config.headers?.Authorization ?? '')
        calls.push({ url: config.url ?? '', auth })

        if (config.url === '/auth/refresh-token') {
          return {
            data: { accessToken: freshToken },
            status: 200,
            statusText: 'OK',
            headers: new AxiosHeaders(),
            config,
          }
        }
        return {
          data: {
            status: 'VALID',
            university: 'FPTU',
            digitalSignatureIssuer: 'FPTU Board',
            certificateHash: validHash,
            certificateThumbprint: null,
            certificateSignedAt: '2026-12-20T08:00:00Z',
            isTampered: false,
            shiftId: 's1',
            shiftName: 'Ca 1',
            roomLab: '402',
            sessionTitle: 'PRN231',
            courseCode: 'PRN231',
            courseName: 'Back-End',
            semesterCode: 'FA26',
            examDate: '2026-12-20',
            shiftStartTime: '2026-12-20T08:00:00Z',
            shiftEndTime: '2026-12-20T09:00:00Z',
            proctorName: 'GT 1',
            totalStudents: 1,
            lockedTicketsCount: 1,
            isFullyLocked: true,
            isPiiRedacted: false,
            verifiedAtUtc: '2026-12-20T09:05:00Z',
            studentScores: [
              {
                seatNumber: 1,
                studentCode: 'SE180001',
                fullName: 'Sinh viên A',
                finalScore: 9,
                isLocked: true,
              },
            ],
          },
          status: 200,
          statusText: 'OK',
          headers: new AxiosHeaders(),
          config,
        }
      }

      const originalAdapter = apiClient.defaults.adapter
      apiClient.defaults.adapter = adapter
      try {
        const result = await verifyGradeCertificate(validHash)
        expect(result.isPiiRedacted).toBe(false)
        expect(result.studentScores).toHaveLength(1)
        expect(calls.map((c) => c.url)).toEqual([
          '/auth/refresh-token',
          `/verification/grades/${validHash}`,
        ])
        expect(calls[1].auth).toBe(`Bearer ${freshToken}`)
      } finally {
        apiClient.defaults.adapter = originalAdapter
      }
    })

    it('keeps unauthenticated public lookup working cleanly without calling /auth/refresh-token and maps 429', async () => {
      const calledUrls: string[] = []
      let shouldRateLimit = false
      const adapter: AxiosAdapter = async (config) => {
        calledUrls.push(config.url ?? '')
        if (shouldRateLimit) {
          throw new AxiosError('Too Many Requests', 'ERR_BAD_REQUEST', config, null, {
            data: { status: 429, detail: 'Rate limit exceeded' },
            status: 429,
            statusText: 'Too Many Requests',
            headers: new AxiosHeaders(),
            config,
          })
        }
        return {
          data: {
            status: 'VALID',
            university: 'FPTU',
            digitalSignatureIssuer: 'FPTU Board',
            certificateHash: validHash,
            certificateThumbprint: null,
            certificateSignedAt: null,
            isTampered: false,
            shiftId: 's1',
            shiftName: 'Ca 1',
            roomLab: '402',
            sessionTitle: 'PRN231',
            courseCode: 'PRN231',
            courseName: 'Back-End',
            semesterCode: 'FA26',
            examDate: '2026-12-20',
            shiftStartTime: '2026-12-20T08:00:00Z',
            shiftEndTime: '2026-12-20T09:00:00Z',
            proctorName: '',
            totalStudents: 24,
            lockedTicketsCount: 24,
            isFullyLocked: true,
            isPiiRedacted: true,
            verifiedAtUtc: '2026-12-20T09:05:00Z',
            studentScores: [],
          },
          status: 200,
          statusText: 'OK',
          headers: new AxiosHeaders(),
          config,
        }
      }

      const originalAdapter = apiClient.defaults.adapter
      apiClient.defaults.adapter = adapter
      try {
        const publicResult = await verifyGradeCertificate(validHash)
        expect(publicResult.isPiiRedacted).toBe(true)
        expect(calledUrls).toEqual([`/verification/grades/${validHash}`])

        shouldRateLimit = true
        await expect(verifyGradeCertificate(validHash)).rejects.toThrow(GradeVerificationError)
        await expect(verifyGradeCertificate(validHash)).rejects.toMatchObject({ status: 429 })
      } finally {
        apiClient.defaults.adapter = originalAdapter
      }
    })
  })
})
