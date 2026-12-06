import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authService } from '@/services/auth.service'
import {
  applyCompletedInClassShifts,
  clearInClassExamSession,
  loadInClassExamDrafts,
  loadInClassExamSession,
  markInClassShiftCompleted,
  reconcileCompletedInClassShifts,
  saveInClassExamDrafts,
  saveInClassExamSession,
} from '../inClassExamSessionStorage'
import type { InClassShift } from '@/types/inClassShift.types'

function buildShift(overrides: Partial<InClassShift> = {}): InClassShift {
  return {
    id: 'shift-1',
    classId: 'cls-1',
    className: 'SE1801',
    courseCode: 'PRN231',
    title: 'Quiz 1',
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
    ...overrides,
  }
}

function loginAs(userId: string) {
  sessionStorage.setItem(
    'user_profile',
    JSON.stringify({
      id: userId,
      email: `${userId}@fpt.edu.vn`,
      fullName: `Student ${userId}`,
      role: 'Student',
      mustChangePassword: false,
    }),
  )
}

describe('inClassExamSessionStorage M5-1 userId namespacing & legacy purge', () => {
  beforeEach(() => {
    sessionStorage.clear()
    localStorage.clear()
  })

  afterEach(() => {
    sessionStorage.clear()
    localStorage.clear()
    vi.restoreAllMocks()
  })

  it('isolates drafts and completedShiftIds per userId and never leaks Student A state to Student B', async () => {
    loginAs('student-a')
    saveInClassExamDrafts('shift-1', {
      drafts: { q1: 'Bài làm của SV A' },
      submittedKeys: { q1: true },
      questionIndex: 0,
    })
    markInClassShiftCompleted('shift-completed-a')

    expect(sessionStorage.getItem('inClassExam.drafts.v1:student-a')).toContain('Bài làm của SV A')
    expect(sessionStorage.getItem('inClassExam.completedShiftIds.v1:student-a')).toContain(
      'shift-completed-a',
    )
    expect(localStorage.getItem('inClassExam.drafts.v1:student-a')).toBeNull()
    expect(localStorage.getItem('inClassExam.completedShiftIds.v1:student-a')).toBeNull()

    // Chuyển sang SV B trên cùng trình duyệt
    loginAs('student-b')
    expect(loadInClassExamDrafts('shift-1')).toBeNull()

    const finishSpy = vi.fn().mockResolvedValue(undefined)
    const shiftsForB = [buildShift({ id: 'shift-completed-a', myParticipationStatus: 'JOINED' })]
    await reconcileCompletedInClassShifts(shiftsForB, finishSpy)
    expect(finishSpy).not.toHaveBeenCalled()

    const appliedForB = applyCompletedInClassShifts(shiftsForB)
    expect(appliedForB[0].myParticipationStatus).toBe('JOINED')

    // SV A đăng nhập lại -> vẫn còn dữ liệu riêng của SV A
    loginAs('student-a')
    expect(loadInClassExamDrafts('shift-1')?.drafts.q1).toBe('Bài làm của SV A')
    const appliedForA = applyCompletedInClassShifts(shiftsForB)
    expect(appliedForA[0].myParticipationStatus).toBe('SUBMITTED')
  })

  it('purges legacy unscoped localStorage keys so prior shared-browser data never submits for another user', async () => {
    localStorage.setItem(
      'inClassExam.drafts.v1',
      JSON.stringify({
        'shift-1': { drafts: { q1: 'Legacy draft' }, questionIndex: 0, updatedAt: Date.now() },
      }),
    )
    localStorage.setItem('inClassExam.completedShiftIds.v1', JSON.stringify(['shift-legacy']))

    loginAs('student-b')
    expect(loadInClassExamDrafts('shift-1')).toBeNull()
    expect(localStorage.getItem('inClassExam.drafts.v1')).toBeNull()

    const finishSpy = vi.fn().mockResolvedValue(undefined)
    await reconcileCompletedInClassShifts(
      [buildShift({ id: 'shift-legacy', myParticipationStatus: 'JOINED' })],
      finishSpy,
    )
    expect(finishSpy).not.toHaveBeenCalled()
    expect(localStorage.getItem('inClassExam.completedShiftIds.v1')).toBeNull()
  })

  it('uses :anonymous scope without throwing when unauthenticated and clears session on authService.clearSession()', () => {
    saveInClassExamDrafts('shift-anon', {
      drafts: { q1: 'Test harness draft' },
      questionIndex: 0,
    })
    expect(sessionStorage.getItem('inClassExam.drafts.v1:anonymous')).toContain('Test harness draft')
    expect(loadInClassExamDrafts('shift-anon')?.drafts.q1).toBe('Test harness draft')

    localStorage.setItem('inClassExam.drafts.v1:legacy-user', JSON.stringify({}))
    loginAs('student-a')
    saveInClassExamSession({
      shift: buildShift({ id: 'shift-a' }),
      questions: [{ questionId: 'q1', title: 'Q1', content: 'C1' }],
      startedAt: Date.now(),
      examEndsAt: Date.now() + 60_000,
    })
    expect(loadInClassExamSession()?.shift.id).toBe('shift-a')

    authService.clearSession()
    expect(loadInClassExamSession()).toBeNull()
    expect(sessionStorage.getItem('inClassExam.drafts.v1:anonymous')).toBeNull()
    expect(localStorage.getItem('inClassExam.drafts.v1:legacy-user')).toBeNull()

    clearInClassExamSession()
    expect(sessionStorage.getItem('inClassExam.activeShiftId.v1')).toBeNull()
  })

  it('Wave 1A: scopes activeShiftId per userId and purges legacy unscoped key', () => {
    sessionStorage.setItem('inClassExam.activeShiftId.v1', 'legacy-shift')

    loginAs('student-a')
    saveInClassExamSession({
      shift: buildShift({ id: 'shift-only-a' }),
      questions: [{ questionId: 'q1', title: 'Q1', content: 'C1' }],
      startedAt: Date.now(),
      examEndsAt: Date.now() + 60_000,
    })

    expect(sessionStorage.getItem('inClassExam.activeShiftId.v1')).toBeNull()
    expect(sessionStorage.getItem('inClassExam.activeShiftId.v1:student-a')).toBe('shift-only-a')
    expect(loadInClassExamSession()?.shift.id).toBe('shift-only-a')

    // Student B logs in on the same tab -> must NOT inherit Student A's activeShiftId
    loginAs('student-b')
    expect(loadInClassExamSession()).toBeNull()

    clearInClassExamSession()
    expect(sessionStorage.getItem('inClassExam.activeShiftId.v1:student-a')).toBeNull()
  })
})
