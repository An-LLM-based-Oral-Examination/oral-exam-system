import { createElement } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import axios, { AxiosError, AxiosHeaders, CanceledError } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextType } from '@/context/auth-context'
import { LegacyRoleRouteLayout } from '@/routes/LegacyRoleRouteLayout'
import apiClient from '@/services/api.client'
import { rotateSessionEpoch } from '@/services/authSessionState'
import { examPreparationService } from '@/services/examPreparation.service'
import { kioskExamService } from '@/services/kioskExam.service'
import { normalizeAntiCheatLog, officialExamService } from '@/services/officialExam.service'
import { questionService } from '@/services/question.service'
import type { StoredMockExamSession } from '@/types/mockExam.types'
import type { AntiCheatLogItem } from '@/types/officialExam.types'
import {
  clearInClassExamSession,
  saveInClassExamDrafts,
  saveInClassExamSession,
} from '@/utils/inClassExamSessionStorage'
import { resolvePublicAssetUrl } from '@/utils/mediaUrl'
import {
  clearMockExamSession,
  listMockExamSessions,
  readMockExamQueuedFollowUp,
  readMockExamSession,
  readMockExamSessionById,
  saveMockExamQueuedFollowUp,
  saveMockExamSession,
} from '@/utils/mockExamSessionStorage'
import {
  clearPracticeRuntimes,
  removePracticeRuntime,
  savePracticeRuntime,
  type StoredPracticeRuntime,
} from '@/utils/practiceSessionStorage'

vi.mock('@/App.tsx', () => ({
  default: () => null,
}))
vi.mock('@/index.css', () => ({}))

function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function makeJwt(payload: Record<string, unknown>): string {
  const header = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = toBase64Url(JSON.stringify(payload))
  return `${header}.${body}.sig`
}

function makeMockSession(sessionId: string, courseCode = 'PRN231'): StoredMockExamSession {
  const now = Date.now()
  return {
    sessionId,
    courseId: `course-${courseCode}`,
    courseCode,
    courseName: `Course ${courseCode}`,
    hasFollowUp: true,
    durationMinutes: 30,
    startedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 30 * 60_000).toISOString(),
    usedQuota: 1,
    remainingQuota: 2,
    maxDailyQuota: 3,
    questions: [],
    answers: [],
  }
}

function makeAuthContext(role: 'Instructor' | 'DepartmentHead' = 'Instructor'): AuthContextType {
  return {
    user: {
      id: 'user-route-1',
      email: 'lecturer@fpt.edu.vn',
      fullName: 'Giảng viên Kiểm thử',
      role,
      mustChangePassword: false,
    },
    token: 'test-token',
    isAuthenticated: true,
    isStudent: false,
    isInstructor: role === 'Instructor',
    isDepartmentHead: role === 'DepartmentHead',
    isExaminationOfficer: false,
    isProctor: false,
    isAdmin: false,
    loginWithPassword: async () => undefined,
    loginWithGoogle: async () => undefined,
    changePassword: async () => undefined,
    logout: async () => undefined,
    hasRole: (roles) => (Array.isArray(roles) ? roles.includes(role) : roles === role),
  }
}

describe('Production Hardening Contract Suite (audit-contract)', () => {
  const originalAdapter = apiClient.defaults.adapter

  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    cleanup()
    apiClient.defaults.adapter = originalAdapter
    sessionStorage.clear()
    localStorage.clear()
    vi.restoreAllMocks()
  })

  describe('mediaUrl: resolvePublicAssetUrl strict whitelist', () => {
    it('allows https://, http://, and single-slash internal paths', () => {
      expect(resolvePublicAssetUrl('https://r2.example.com/q/diagram.png?sig=1')).toBe(
        'https://r2.example.com/q/diagram.png?sig=1',
      )
      expect(resolvePublicAssetUrl('http://localhost:5000/uploads/q1.png')).toBe(
        'http://localhost:5000/uploads/q1.png',
      )
      expect(resolvePublicAssetUrl('/uploads/questions/202611/solid.png')).toMatch(
        /\/uploads\/questions\/202611\/solid\.png$/,
      )
    })

    it('blocks protocol-relative, data:, javascript:, vbscript:, file:, blob: (by default), and control chars', () => {
      const dangerousUrls = [
        '',
        '   ',
        '//evil.example/payload.png',
        '/\\evil.example/payload.png',
        'data:image/svg+xml,<svg onload=alert(1)>',
        'data:image/png;base64,iVBORw0KGgo=',
        'javascript:alert(1)',
        'JAVASCRIPT:alert(1)',
        'vbscript:msgbox(1)',
        'file:///etc/passwd',
        'blob:https://oralexam.io.vn/1234-5678',
        'uploads/relative-without-slash.png',
        'java\tscript:alert(1)',
        'https://example.com/\u0000bad.png',
      ]

      for (const candidate of dangerousUrls) {
        expect(resolvePublicAssetUrl(candidate)).toBeNull()
      }

      expect(
        resolvePublicAssetUrl('blob:https://oralexam.io.vn/1234-5678', { allowBlob: true }),
      ).toBe('blob:https://oralexam.io.vn/1234-5678')
    })
  })

  describe('Session storages: userId isolation & QuotaExceededError resilience', () => {
    it('isolates mock exam sessions and queued follow-ups per userId and purges legacy localStorage keys', () => {
      localStorage.setItem(
        'mf02_mock_exam_sessions',
        JSON.stringify({ 'legacy-sess': makeMockSession('legacy-sess') }),
      )

      sessionStorage.setItem(
        'user_profile',
        JSON.stringify({ id: 'student-a', role: 'Student', email: 'a@fpt.edu.vn', fullName: 'SV A' }),
      )
      saveMockExamSession(makeMockSession('sess-a', 'PRN231'))
      saveMockExamQueuedFollowUp('sess-a', {
        answerId: 'ans-fu-a',
        questionId: 'q-1',
        parentAnswerId: 'ans-1',
        prompt: 'Câu hỏi phụ của SV A',
        followUpIndex: 1,
        maxFollowUps: 2,
      })

      expect(localStorage.getItem('mf02_mock_exam_sessions')).toBeNull()
      expect(readMockExamSession()?.sessionId).toBe('sess-a')
      expect(readMockExamQueuedFollowUp('sess-a')?.prompt).toBe('Câu hỏi phụ của SV A')

      // SV B đăng nhập trên máy dùng chung — tuyệt đối không đọc được bài của SV A
      sessionStorage.setItem(
        'user_profile',
        JSON.stringify({ id: 'student-b', role: 'Student', email: 'b@fpt.edu.vn', fullName: 'SV B' }),
      )
      expect(readMockExamSession()).toBeNull()
      expect(readMockExamSessionById('sess-a')).toBeNull()
      expect(listMockExamSessions()).toEqual([])
      expect(readMockExamQueuedFollowUp('sess-a')).toBeNull()

      // Fallback nhận diện theo JWT sub khi user_profile chưa có
      sessionStorage.removeItem('user_profile')
      sessionStorage.setItem('access_token', makeJwt({ sub: 'student-a', exp: 2_000_000_000 }))
      expect(readMockExamSession()?.sessionId).toBe('sess-a')

      clearMockExamSession()
      expect(readMockExamSession()).toBeNull()
    })

    it('never throws when sessionStorage/localStorage raises QuotaExceededError or SecurityError', () => {
      const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError')
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw quotaError
      })
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw quotaError
      })

      expect(() => saveMockExamSession(makeMockSession('sess-quota'))).not.toThrow()
      expect(() =>
        saveMockExamQueuedFollowUp('sess-quota', {
          answerId: 'a1',
          questionId: 'q1',
          parentAnswerId: 'p1',
          prompt: 'Follow-up',
          followUpIndex: 1,
          maxFollowUps: 2,
        }),
      ).not.toThrow()
      expect(() => clearMockExamSession()).not.toThrow()

      expect(() =>
        saveInClassExamSession({
          shift: {
            id: 'shift-1',
            classId: 'cls-1',
            className: 'SE1801',
            courseCode: 'PRN231',
            title: 'Quiz',
            description: '',
            status: 'ACTIVE',
            startTime: '2026-11-20T08:00:00Z',
            durationMinutes: 60,
            examDurationMinutes: 20,
            questionCount: 1,
            hasFollowUp: false,
            maxFollowUpQuestions: 0,
            isAutoPublishGrades: false,
            questionPoolMode: 'ALL_COURSE_BANK',
            selectedDifficulties: ['easy'],
            selectedCloIds: [],
            passwordRotationSeconds: 300,
            gracePeriodSeconds: 45,
            joinedCount: 1,
            submittedCount: 0,
            createdAt: '2026-11-20T07:50:00Z',
          },
          questions: [],
          startedAt: Date.now(),
          examEndsAt: Date.now() + 60_000,
        }),
      ).not.toThrow()
      expect(() =>
        saveInClassExamDrafts('shift-1', { drafts: { q1: 'answer' }, questionIndex: 0 }),
      ).not.toThrow()
      expect(() => clearInClassExamSession()).not.toThrow()

      const practiceRuntime: StoredPracticeRuntime = {
        version: 1,
        sessionId: 'p-1',
        studentId: 'stu-1',
        transcriptBufferSeconds: 60,
        config: {
          courseId: 'c1',
          courseName: 'PRN231',
          courseCode: 'PRN231',
          mode: 'PER_QUESTION',
          selectedDifficulties: ['medium'],
          questionCount: null,
          microphoneName: 'Default',
        },
        questions: [],
        drafts: [],
        currentQuestionIndex: 0,
        mainQuestionsCompleted: 0,
        questionDifficulties: {},
        activeFollowUp: null,
        pendingAnswerId: null,
        fullSessionSubmitted: false,
      }
      expect(() => savePracticeRuntime(practiceRuntime)).not.toThrow()
      expect(() => removePracticeRuntime('p-1')).not.toThrow()
      expect(() => clearPracticeRuntimes()).not.toThrow()
    })
  })

  describe('api.client: ERR_CANCELED preservation, 401 abort guard & safe storage', () => {
    it('short-circuits ERR_CANCELED without converting to fake ProblemDetails 500 or logging warning', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const controller = new AbortController()

      apiClient.defaults.adapter = async (config) => {
        throw new CanceledError('canceled', config)
      }

      let caught: unknown
      try {
        await apiClient.get('/official-exams/sessions', { signal: controller.signal })
      } catch (error) {
        caught = error
      }

      expect(axios.isCancel(caught)).toBe(true)
      expect((caught as AxiosError).code).toBe('ERR_CANCELED')
      expect((caught as { status?: number }).status).toBeUndefined()
      expect(warnSpy).not.toHaveBeenCalled()
    })

    it('skips retrying 401 request if signal is aborted while single-flight refresh is in flight', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      rotateSessionEpoch()
      sessionStorage.setItem('access_token', 'expired-token')

      const controller = new AbortController()
      let releaseRefresh!: () => void
      let refreshEntered!: () => void
      const refreshStarted = new Promise<void>((resolve) => {
        refreshEntered = resolve
      })
      let retryCount = 0

      apiClient.defaults.adapter = async (config) => {
        if (config.url === '/auth/refresh-token') {
          refreshEntered()
          await new Promise<void>((resolve) => {
            releaseRefresh = resolve
          })
          return {
            data: { accessToken: 'rotated-token' },
            status: 200,
            statusText: 'OK',
            headers: new AxiosHeaders(),
            config,
          }
        }
        if (config._retry) {
          retryCount += 1
          return {
            data: { ok: true },
            status: 200,
            statusText: 'OK',
            headers: new AxiosHeaders(),
            config,
          }
        }
        throw new AxiosError('unauthorized', 'ERR_BAD_REQUEST', config, null, {
          status: 401,
          statusText: 'Unauthorized',
          data: {},
          headers: new AxiosHeaders(),
          config,
        })
      }

      const pending = apiClient
        .get('/protected-cancel-after-401', { signal: controller.signal })
        .catch((err: unknown) => err)

      await refreshStarted
      controller.abort()
      releaseRefresh()
      await pending

      expect(retryCount).toBe(0)
    })

    it('does not crash when sessionStorage throws SecurityError during requests', async () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new DOMException('Blocked', 'SecurityError')
      })
      apiClient.defaults.adapter = async (config) => ({
        data: { ok: true },
        status: 200,
        statusText: 'OK',
        headers: new AxiosHeaders(),
        config,
      })

      const response = await apiClient.get<{ ok: boolean }>('/health')
      expect(response.data).toEqual({ ok: true })
    })
  })

  describe('LegacyRoleRouteLayout: forwards location.state on redirect', () => {
    it('preserves { openCreate: true } when redirecting /question-bank/create to canonical lecturer route', async () => {
      function TargetProbe() {
        const location = useLocation()
        return createElement(
          'div',
          { 'data-testid': 'target-probe' },
          `${location.pathname}|${JSON.stringify(location.state)}`,
        )
      }

      render(
        createElement(
          AuthContext.Provider,
          { value: makeAuthContext('Instructor') },
          createElement(
            MemoryRouter,
            {
              initialEntries: [
                { pathname: '/question-bank/create', state: { openCreate: true, from: 'legacy' } },
              ],
            },
            createElement(
              Routes,
              null,
              createElement(Route, {
                path: '/question-bank/create',
                element: createElement(LegacyRoleRouteLayout, {
                  redirects: { Instructor: '/lecturer/question-bank/create' },
                }),
              }),
              createElement(Route, {
                path: '/lecturer/question-bank/create',
                element: createElement(TargetProbe),
              }),
            ),
          ),
        ),
      )

      expect(await screen.findByTestId('target-probe')).toHaveTextContent(
        '/lecturer/question-bank/create|{"openCreate":true,"from":"legacy"}',
      )
    })
  })

  describe('main.tsx: vite:preloadError once-guard & offline protection', () => {
    it('reloads at most once when online, yields on repeat, and skips reload when offline or storage blocked', async () => {
      const { CHUNK_RELOAD_STORAGE_KEY, handleVitePreloadError } = await import('@/main')

      const reloadMock = vi.fn()
      const originalLocation = window.location
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: { ...originalLocation, reload: reloadMock },
      })

      const originalOnLineDescriptor = Object.getOwnPropertyDescriptor(
        Navigator.prototype,
        'onLine',
      )
      const setOnline = (online: boolean) => {
        Object.defineProperty(window.navigator, 'onLine', {
          configurable: true,
          value: online,
        })
      }

      try {
        // 1. Offline -> không preventDefault và không reload
        setOnline(false)
        const offlineEvent = new Event('vite:preloadError', { cancelable: true })
        expect(handleVitePreloadError(offlineEvent)).toBe(false)
        expect(offlineEvent.defaultPrevented).toBe(false)
        expect(reloadMock).not.toHaveBeenCalled()

        // 2. Online lần 1 -> đặt cờ sessionStorage, preventDefault và reload đúng 1 lần
        setOnline(true)
        const firstEvent = new Event('vite:preloadError', { cancelable: true })
        expect(handleVitePreloadError(firstEvent)).toBe(true)
        expect(firstEvent.defaultPrevented).toBe(true)
        expect(reloadMock).toHaveBeenCalledTimes(1)
        expect(sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY)).toBe('1')

        // 3. Online lần 2 -> thấy cờ đã thử → không preventDefault, không reload (nhường ErrorBoundary)
        const secondEvent = new Event('vite:preloadError', { cancelable: true })
        expect(handleVitePreloadError(secondEvent)).toBe(false)
        expect(secondEvent.defaultPrevented).toBe(false)
        expect(reloadMock).toHaveBeenCalledTimes(1)

        // 4. Storage bị chặn SecurityError -> không reload vòng lặp
        sessionStorage.clear()
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          throw new DOMException('Blocked', 'SecurityError')
        })
        const blockedEvent = new Event('vite:preloadError', { cancelable: true })
        expect(handleVitePreloadError(blockedEvent)).toBe(false)
        expect(blockedEvent.defaultPrevented).toBe(false)
        expect(reloadMock).toHaveBeenCalledTimes(1)
      } finally {
        Object.defineProperty(window, 'location', {
          configurable: true,
          value: originalLocation,
        })
        if (originalOnLineDescriptor) {
          Object.defineProperty(Navigator.prototype, 'onLine', originalOnLineDescriptor)
        } else {
          Object.defineProperty(window.navigator, 'onLine', {
            configurable: true,
            value: true,
          })
        }
      }
    })
  })

  describe('Contracts: AntiCheatLogItem fields & heavy endpoint timeouts', () => {
    it('preserves optional isLocked and remainingStrikes in normalizeAntiCheatLog', () => {
      const normalized: AntiCheatLogItem = normalizeAntiCheatLog({
        id: 'log-1',
        ticketId: 'ticket-1',
        shiftId: 'shift-1',
        studentId: 'stu-1',
        clientEventId: 'evt-1',
        studentCode: 'SE170001',
        studentName: 'Nguyễn Văn A',
        eventType: 'WINDOW_BLUR',
        severity: 'CRITICAL',
        details: 'Vi phạm lần 4',
        violationCount: 4,
        occurredAt: '2026-11-20T08:15:00.000Z',
        isLocked: true,
        remainingStrikes: 0,
      })

      expect(normalized.isLocked).toBe(true)
      expect(normalized.remainingStrikes).toBe(0)
    })

    it('sets extended timeout >= 60s on heavy MF-04 & upload endpoints', async () => {
      const postSpy = vi.spyOn(apiClient, 'post').mockImplementation(async (url) => {
        if (url.includes('/complete')) {
          return {
            data: {
              ticketId: 't1',
              completedSection: {
                sectionStateId: 'ss1',
                sectionId: 's1',
                sectionOrderIndex: 1,
                status: 'COMPLETED',
                allocatedSeconds: 300,
                carryOverSeconds: 0,
                startedAt: null,
                deadlineUtc: null,
                completedAt: '2026-11-20T08:10:00Z',
                completionReason: 'MANUAL_NEXT',
                unusedSecondsCarriedOut: 10,
                remainingSeconds: 0,
              },
              nextSection: null,
              unusedSecondsCarriedOver: 10,
              activeSectionId: null,
              allSectionsFinished: true,
              serverUtcNow: '2026-11-20T08:10:00Z',
              sectionStates: [],
            },
          } as never
        }
        if (url.includes('/auto-allocate-students')) {
          return {
            data: {
              sessionId: 'sess-1',
              dryRun: true,
              totalEligibleStudents: 0,
              previouslyAllocatedCount: 0,
              newlyAllocatedCount: 0,
              shiftGroups: [],
            },
          } as never
        }
        return { data: {} } as never
      })
      const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({
        data: new Blob(['ok']),
        headers: { 'content-type': 'application/pdf' },
      } as never)

      await kioskExamService.completeSection('t1', 's1', {
        reason: 'MANUAL_NEXT',
        confirmUnanswered: false,
      })
      await officialExamService.autoAllocateStudents('sess-1', {
        assignHandedOverExamSets: true,
        dryRun: true,
      })
      await officialExamService.exportShiftPdf('shift-1')
      await officialExamService.exportShiftExcel('shift-1')
      await examPreparationService.decide('set-1', 'approve', 'Đạt chuẩn')
      await examPreparationService.handOver('sess-1', ['set-1'])
      await examPreparationService.similarity('set-1')
      await examPreparationService.getBankCurationCandidates('course-1')
      await questionService.uploadQuestionImage(new File(['png'], 'diagram.png', { type: 'image/png' }))

      expect(postSpy).toHaveBeenCalledWith(
        '/official-exams/tickets/t1/sections/s1/complete',
        expect.any(Object),
        expect.objectContaining({ timeout: 60_000 }),
      )
      expect(postSpy).toHaveBeenCalledWith(
        '/official-exams/sessions/sess-1/auto-allocate-students',
        expect.any(Object),
        expect.objectContaining({ timeout: 90_000 }),
      )
      expect(postSpy).toHaveBeenCalledWith(
        '/official-exams/exam-sets/set-1/approve',
        expect.any(Object),
        expect.objectContaining({ timeout: 60_000 }),
      )
      expect(postSpy).toHaveBeenCalledWith(
        '/official-exams/sessions/sess-1/preparation/hand-over',
        expect.any(Object),
        expect.objectContaining({ timeout: 60_000 }),
      )
      expect(postSpy).toHaveBeenCalledWith(
        '/questions/upload-image',
        expect.any(FormData),
        expect.objectContaining({ timeout: 60_000 }),
      )
      expect(getSpy).toHaveBeenCalledWith(
        '/official-exams/shifts/shift-1/export-pdf',
        expect.objectContaining({ responseType: 'blob', timeout: 90_000 }),
      )
      expect(getSpy).toHaveBeenCalledWith(
        '/official-exams/shifts/shift-1/export-excel',
        expect.objectContaining({ responseType: 'blob', timeout: 90_000 }),
      )
      expect(getSpy).toHaveBeenCalledWith(
        '/official-exams/exam-sets/set-1/similarity',
        expect.objectContaining({ timeout: 60_000 }),
      )
      expect(getSpy).toHaveBeenCalledWith(
        '/official-exams/courses/course-1/bank-curation-candidates',
        expect.objectContaining({ timeout: 60_000 }),
      )
    })
  })
})
