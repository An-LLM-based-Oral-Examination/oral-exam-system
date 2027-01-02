import { afterEach, describe, expect, it, vi } from 'vitest'
import { apiClient } from '@/services/api.client'
import { inClassShiftService } from '@/services/inClassShift.service'
import { isRouteAllowedForRole } from '@/routes/routeAccess'
import {
  evaluateInClassPoolSelection,
  formatDifficultyListLabel,
  formatPoolModeLabel,
} from '@/utils/inClassShiftPool'
import type { InClassShiftPoolStats } from '@/types/inClassShift.types'

vi.mock('@/services/api.client', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}))

const samplePoolStats: InClassShiftPoolStats = {
  classId: 'cls-1',
  courseId: 'course-1',
  courseCode: 'PRN231',
  courseBankCounts: { easy: 4, medium: 3, hard: 0, total: 7 },
  clos: [
    {
      cloId: 'clo-1',
      cloCode: 'CLO1',
      description: 'Hiểu kiến trúc Clean Architecture',
      counts: { easy: 3, medium: 1, hard: 0, total: 4 },
    },
    {
      cloId: 'clo-2',
      cloCode: 'CLO2',
      description: 'Triển khai CQRS & MediatR',
      counts: { easy: 1, medium: 2, hard: 0, total: 3 },
    },
    {
      cloId: 'clo-3',
      cloCode: 'CLO3',
      description: 'Bảo mật JWT & RBAC',
      counts: { easy: 0, medium: 0, hard: 0, total: 0 },
    },
  ],
}

describe('MF-05 RC-3 pool selection & service contract', () => {
  afterEach(() => {
    vi.resetAllMocks()
  })

  it('enforces role guards on MF-05 lecturer and student routes', () => {
    expect(isRouteAllowedForRole('Instructor', '/lecturer/in-class-shifts')).toBe(true)
    expect(isRouteAllowedForRole('Instructor', '/lecturer/classes/cls-1/shifts/sh-1/results')).toBe(true)
    expect(isRouteAllowedForRole('Student', '/lecturer/in-class-shifts')).toBe(false)
    expect(isRouteAllowedForRole('DepartmentHead', '/lecturer/in-class-shifts')).toBe(false)

    expect(isRouteAllowedForRole('Student', '/in-class-exam')).toBe(true)
    expect(isRouteAllowedForRole('Student', '/in-class-exam/session')).toBe(true)
    expect(isRouteAllowedForRole('Instructor', '/in-class-exam/session')).toBe(false)
    expect(isRouteAllowedForRole('Admin', '/in-class-exam/session')).toBe(false)
  })

  it('validates totalQuestionsPerStudent in range 1..10 and updates preview when changing difficulties or CLOs', () => {
    const invalidZero = evaluateInClassPoolSelection({
      poolStats: samplePoolStats,
      poolMode: 'ALL_COURSE_BANK',
      totalQuestionsPerStudent: 0,
      selectedDifficulties: ['easy'],
      selectedCloIds: [],
    })
    expect(invalidZero.isValid).toBe(false)
    expect(invalidZero.errors[0]).toContain('1 đến 10')

    const invalidEleven = evaluateInClassPoolSelection({
      poolStats: samplePoolStats,
      poolMode: 'ALL_COURSE_BANK',
      totalQuestionsPerStudent: 11,
      selectedDifficulties: ['easy'],
      selectedCloIds: [],
    })
    expect(invalidEleven.isValid).toBe(false)

    const validBank = evaluateInClassPoolSelection({
      poolStats: samplePoolStats,
      poolMode: 'ALL_COURSE_BANK',
      totalQuestionsPerStudent: 4,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: [],
    })
    expect(validBank.isValid).toBe(true)
    expect(validBank.totalAvailable).toBe(7)
    expect(validBank.difficultyPreview).toEqual([
      { difficulty: 'easy', label: 'Dễ', availableCount: 4, allocatedCount: 2 },
      { difficulty: 'medium', label: 'Trung bình', availableCount: 3, allocatedCount: 2 },
    ])

    const validSelectedClos = evaluateInClassPoolSelection({
      poolStats: samplePoolStats,
      poolMode: 'SELECTED_CLOS',
      totalQuestionsPerStudent: 3,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: ['clo-1', 'clo-2'],
    })
    expect(validSelectedClos.isValid).toBe(true)
    expect(validSelectedClos.totalAvailable).toBe(7)
    expect(validSelectedClos.cloPreview.map((c) => c.allocatedCount)).toEqual([2, 1])
  })

  it('blocks more CLOs than questions (R1 #12) and rejects pools lacking eligible questions', () => {
    const moreClosThanQuestions = evaluateInClassPoolSelection({
      poolStats: samplePoolStats,
      poolMode: 'SELECTED_CLOS',
      totalQuestionsPerStudent: 1,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: ['clo-1', 'clo-2'],
    })
    expect(moreClosThanQuestions.isValid).toBe(false)
    expect(moreClosThanQuestions.errors).toContain(
      'Số CLO đã chọn (2) không được vượt quá tổng số câu hỏi mỗi sinh viên (1).',
    )
    const poolWithEmptyClo = evaluateInClassPoolSelection({
      poolStats: samplePoolStats,
      poolMode: 'SELECTED_CLOS',
      totalQuestionsPerStudent: 3,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: ['clo-1', 'clo-2', 'clo-3'],
    })
    expect(poolWithEmptyClo.isValid).toBe(false)
    expect(poolWithEmptyClo.errors.some((e) => e.includes('CLO3'))).toBe(true)

    const missingHard = evaluateInClassPoolSelection({
      poolStats: samplePoolStats,
      poolMode: 'ALL_COURSE_BANK',
      totalQuestionsPerStudent: 2,
      selectedDifficulties: ['easy', 'hard'],
      selectedCloIds: [],
    })
    expect(missingHard.isValid).toBe(false)
    expect(missingHard.errors.some((e) => e.includes('Khó'))).toBe(true)

    const duplicateCloIds = evaluateInClassPoolSelection({
      poolStats: samplePoolStats,
      poolMode: 'SELECTED_CLOS',
      totalQuestionsPerStudent: 1,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: ['clo-1', 'clo-1'],
    })
    expect(duplicateCloIds.isValid).toBe(true)
    expect(duplicateCloIds.totalAvailable).toBe(4)
    expect(duplicateCloIds.cloPreview).toHaveLength(1)

    const invalidCloId = evaluateInClassPoolSelection({
      poolStats: samplePoolStats,
      poolMode: 'SELECTED_CLOS',
      totalQuestionsPerStudent: 2,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: ['clo-1', 'clo-missing'],
    })
    expect(invalidCloId.isValid).toBe(false)
    expect(
      invalidCloId.errors.some((e) =>
        e.includes('không còn hoạt động hoặc không thuộc môn học này'),
      ),
    ).toBe(true)
  })

  it('sends SELECTED_CLOS payload without selectedQuestionIds and reads legacy SELECTED_POOL shifts cleanly', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        id: 'shift-new-1',
        classId: 'cls-1',
        className: 'PRN231 - SE1801',
        courseCode: 'PRN231',
        shiftName: 'Progress Quiz 1',
        startTime: '2026-11-17T08:00:00Z',
        endTime: '2026-11-17T09:00:00Z',
        status: 'SCHEDULED',
        isLocked: false,
        questionPoolMode: 'SELECTED_CLOS',
        totalQuestionsPerStudent: 3,
        selectedDifficulties: ['easy', 'medium'],
        selectedCloIds: ['clo-1', 'clo-2'],
        selectedCloCodes: ['CLO1', 'CLO2'],
        examDurationMinutes: 20,
      },
    })

    const created = await inClassShiftService.createShift({
      classId: 'cls-1',
      shiftName: 'Progress Quiz 1',
      startTime: '2026-11-17T08:00:00+07:00',
      endTime: '2026-11-17T09:00:00+07:00',
      questionPoolMode: 'SELECTED_CLOS',
      totalQuestionsPerStudent: 3,
      selectedDifficulties: ['easy', 'medium'],
      selectedCloIds: ['clo-1', 'clo-2'],
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      isAutoPublishGrades: false,
      examDurationMinutes: 20,
    })

    expect(apiClient.post).toHaveBeenCalledTimes(1)
    const [url, sentBody] = vi.mocked(apiClient.post).mock.calls[0] as [string, Record<string, unknown>]
    expect(url).toBe('/lecturer/in-class-shifts')
    expect('selectedQuestionIds' in sentBody).toBe(false)
    expect(sentBody.questionPoolMode).toBe('SELECTED_CLOS')
    expect(sentBody.totalQuestionsPerStudent).toBe(3)
    expect(sentBody.selectedDifficulties).toEqual(['easy', 'medium'])
    expect(sentBody.selectedCloIds).toEqual(['clo-1', 'clo-2'])

    expect(created.questionPoolMode).toBe('SELECTED_CLOS')
    expect(created.selectedCloCodes).toEqual(['CLO1', 'CLO2'])
    expect(formatPoolModeLabel(created.questionPoolMode, created.selectedCloCodes)).toBe(
      'Theo CLO (CLO1, CLO2)',
    )
    expect(formatDifficultyListLabel(created.selectedDifficulties)).toBe('Dễ · Trung bình')

    // Đọc tương thích ngược ca cũ dùng SELECTED_POOL
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: {
        id: 'shift-legacy-1',
        classId: 'cls-1',
        className: 'PRN231 - SE1801',
        shiftName: 'Ca cũ SELECTED_POOL',
        startTime: '2026-11-10T08:00:00Z',
        endTime: '2026-11-10T09:00:00Z',
        status: 'FINALIZED',
        isLocked: true,
        questionPoolMode: 'SELECTED_POOL',
        totalQuestionsPerStudent: 2,
      },
    })

    const legacy = await inClassShiftService.getShift('shift-legacy-1')
    expect(legacy.questionPoolMode).toBe('SELECTED_POOL')
    expect(legacy.selectedDifficulties).toEqual(['easy', 'medium', 'hard'])
    expect(formatPoolModeLabel(legacy.questionPoolMode)).toBe('Bộ câu chọn sẵn (ca cũ)')
  })

  it('maps imageUrl and imageDescription (camelCase and PascalCase) in parseAssignedQuestions on enter and resume', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        joinedAt: '2026-11-18T05:00:00Z',
        examEndsAt: '2026-11-18T05:20:00Z',
        remainingSeconds: 1200,
        timedOut: false,
        status: 'IN_PROGRESS',
        assignedQuestions: [
          {
            questionId: 'q-img-1',
            title: 'Clean Architecture',
            content: 'Phân tích sơ đồ phụ thuộc',
            imageUrl: '/uploads/questions/clean-arch.png',
            imageDescription: 'Sơ đồ 4 tầng Clean Architecture',
          },
          {
            questionId: 'q-img-2',
            title: 'CQRS',
            content: 'So sánh Command và Query',
            ImageUrl: 'https://cdn.example.test/cqrs.webp',
            ImageDescription: 'Sơ đồ luồng MediatR',
          },
          {
            questionId: 'q-no-img',
            title: '3NF',
            content: 'Chuẩn hóa 3NF là gì?',
            imageUrl: null,
            imageDescription: null,
          },
        ],
      },
    })

    const entered = await inClassShiftService.enterStudentShift('shift-1', '123456')
    expect(entered.questions).toEqual([
      {
        questionId: 'q-img-1',
        title: 'Clean Architecture',
        content: 'Phân tích sơ đồ phụ thuộc',
        imageUrl: '/uploads/questions/clean-arch.png',
        imageDescription: 'Sơ đồ 4 tầng Clean Architecture',
      },
      {
        questionId: 'q-img-2',
        title: 'CQRS',
        content: 'So sánh Command và Query',
        imageUrl: 'https://cdn.example.test/cqrs.webp',
        imageDescription: 'Sơ đồ luồng MediatR',
      },
      {
        questionId: 'q-no-img',
        title: '3NF',
        content: 'Chuẩn hóa 3NF là gì?',
        imageUrl: null,
        imageDescription: null,
      },
    ])

    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        joinedAt: '2026-11-18T05:00:00Z',
        examEndsAt: '2026-11-18T05:20:00Z',
        remainingSeconds: 1100,
        timedOut: false,
        status: 'IN_PROGRESS',
        assignedQuestion: {
          questionId: 'q-single',
          title: 'Single Question',
          content: 'Nội dung đơn',
          ImageUrl: '/uploads/questions/single.jpg',
          ImageDescription: 'Mô tả ảnh đơn',
        },
      },
    })

    const resumed = await inClassShiftService.resumeStudentShift('shift-1')
    expect(resumed.questions).toEqual([
      {
        questionId: 'q-single',
        title: 'Single Question',
        content: 'Nội dung đơn',
        imageUrl: '/uploads/questions/single.jpg',
        imageDescription: 'Mô tả ảnh đơn',
      },
    ])
  })

  it('falls back to /student/classes/my-classes and only exposes myFinalScore when FINALIZED or locked', async () => {
    vi.mocked(apiClient.get)
      .mockRejectedValueOnce({ status: 404 })
      .mockResolvedValueOnce({
        data: [
          {
            classId: 'cls-42',
            className: 'SE1842',
            courseCode: 'SWD392',
            courseName: 'Software Architecture and Design',
          },
        ],
      })
      .mockResolvedValueOnce({
        data: [
          {
            id: 'sh-open',
            classId: 'cls-42',
            shiftName: 'Quiz chưa chốt',
            status: 'CLOSED',
            isLocked: false,
            myParticipationStatus: 'GRADED',
            myFinalScore: 9.0,
            startTime: '2026-11-18T08:00:00Z',
            endTime: '2026-11-18T09:00:00Z',
          },
          {
            id: 'sh-final',
            classId: 'cls-42',
            shiftName: 'Quiz đã chốt',
            status: 'FINALIZED',
            isLocked: true,
            myParticipationStatus: 'FINALIZED',
            myFinalScore: 8.75,
            startTime: '2026-11-18T08:00:00Z',
            endTime: '2026-11-18T09:00:00Z',
          },
        ],
      })

    const shifts = await inClassShiftService.listStudentShifts()

    expect(apiClient.get).toHaveBeenNthCalledWith(1, '/student/in-class-shifts/my')
    expect(apiClient.get).toHaveBeenNthCalledWith(2, '/student/classes/my-classes')
    expect(apiClient.get).toHaveBeenNthCalledWith(3, '/student/in-class-shifts/by-class/cls-42')

    expect(shifts).toHaveLength(2)
    expect(shifts[0].courseName).toBe('Software Architecture and Design')
    expect(shifts[0].myFinalScore).toBeNull()
    expect(shifts[1].myFinalScore).toBe(8.75)
  })

  it('requestNextFollowUp overrides Axios timeout to 65s for synchronous AI follow-up generation', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({
      data: {
        hasMoreFollowUp: true,
        followUpIndex: 1,
        maxFollowUpQuestions: 2,
        parentSubmissionId: 'sub-1',
        questionId: 'q-1',
        followUpPrompt: 'Giải thích thêm về cơ chế chống deadlock trong PostgreSQL.',
      },
    })

    const nextFollowUp = await inClassShiftService.requestNextFollowUp('shift-1', 'sub-1')

    expect(apiClient.post).toHaveBeenCalledWith(
      '/student/in-class-shifts/shift-1/submissions/sub-1/next-followup',
      undefined,
      { timeout: 65_000 },
    )
    expect(nextFollowUp.hasMoreFollowUp).toBe(true)
    expect(nextFollowUp.followUpIndex).toBe(1)
  })

  it('M5-2 & M5-6: groupStudents maps ABSENT accurately and requires every answer graded before GRADED', async () => {
    vi.mocked(apiClient.get).mockImplementation(async (url: string) => {
      if (url.endsWith('/submissions')) {
        return {
          data: [
            {
              id: 'sub-partial-1',
              shiftId: 'shift-m5',
              studentId: 'stu-partial',
              studentCode: 'SE180001',
              studentName: 'SV Đang Chấm',
              questionId: 'q-1',
              transcript: 'Trả lời câu 1',
              aiScore: 8.0,
              finalScore: 8.0,
              status: 'AI_GRADED',
              isFollowUp: false,
              followUpIndex: 0,
            },
            {
              id: 'sub-partial-2',
              shiftId: 'shift-m5',
              studentId: 'stu-partial',
              studentCode: 'SE180001',
              studentName: 'SV Đang Chấm',
              questionId: 'q-2',
              transcript: 'Trả lời câu 2',
              aiScore: null,
              finalScore: null,
              status: 'SUBMITTED',
              isFollowUp: false,
              followUpIndex: 0,
            },
          ],
        } as never
      }
      return {
        data: {
          id: 'shift-m5',
          classId: 'cls-1',
          className: 'SE1801',
          shiftName: 'Ca kiểm tra',
          status: 'CLOSED',
          isLocked: false,
          startTime: '2026-11-20T08:00:00Z',
          endTime: '2026-11-20T09:00:00Z',
          totalQuestionsPerStudent: 2,
          participants: [
            {
              studentId: 'stu-partial',
              studentCode: 'SE180001',
              studentName: 'SV Đang Chấm',
              status: 'SUBMITTED',
              joinedAt: '2026-11-20T08:05:00Z',
            },
            {
              studentId: 'stu-absent',
              studentCode: 'SE180002',
              studentName: 'SV Vắng Mặt',
              status: 'ABSENT',
              joinedAt: '2026-11-20T08:05:00Z',
            },
          ],
        },
      } as never
    })

    const submissions = await inClassShiftService.listSubmissions('shift-m5')
    const partial = submissions.find((s) => s.studentId === 'stu-partial')
    const absent = submissions.find((s) => s.studentId === 'stu-absent')
    expect(partial?.status).toBe('GRADING')
    expect(partial?.aiScore).toBeNull()
    expect(partial?.finalScore).toBeNull()
    expect(absent?.status).toBe('ABSENT')
  })

  it('keeps suspension and zero score after finalization and sends the reason separately', async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({ data: [] } as never)
      .mockResolvedValueOnce({ data: { status: 'FINALIZED', participants: [
        { studentId: 's1', status: 'SUSPENDED', suspensionReason: 'Vi phạm' },
      ] } } as never)
    const rows = await inClassShiftService.listSubmissions('shift-1')
    expect(rows[0]).toMatchObject({ status: 'SUSPENDED', suspensionReason: 'Vi phạm', finalScore: 0 })
    vi.mocked(apiClient.post).mockResolvedValueOnce({ data: {} } as never)
    await inClassShiftService.suspendParticipant('shift-1', 's1', 'Vi phạm')
    expect(apiClient.post).toHaveBeenCalledWith(
      '/lecturer/in-class-shifts/shift-1/participants/s1/suspend', { reason: 'Vi phạm' },
    )
  })

  it('Wave 1B: exposes markParticipantAbsent, exportShiftGrades (60s timeout + Content-Disposition), updateShift, and deleteShift', async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({ data: {} } as never)
    await inClassShiftService.markParticipantAbsent('shift-1', 'stu-2')
    expect(apiClient.post).toHaveBeenCalledWith(
      '/lecturer/in-class-shifts/shift-1/participants/stu-2/absent',
    )

    const blob = new Blob(['xlsx-bytes'], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    vi.mocked(apiClient.get).mockResolvedValueOnce({
      data: blob,
      headers: {
        'content-disposition': "attachment; filename*=UTF-8''BangDiem_Ca1.xlsx",
      },
    } as never)
    const exported = await inClassShiftService.exportShiftGrades('shift-1')
    expect(apiClient.get).toHaveBeenCalledWith('/lecturer/in-class-shifts/shift-1/export', {
      responseType: 'blob',
      timeout: 60_000,
    })
    expect(exported.blob).toBe(blob)
    expect(exported.fileName).toBe('BangDiem_Ca1.xlsx')

    vi.mocked(apiClient.put).mockResolvedValueOnce({ data: {} } as never)
    await inClassShiftService.updateShift('shift-1', {
      shiftName: 'Ca cập nhật',
      startTime: '2026-12-05T08:00:00+07:00',
      endTime: '2026-12-05T09:00:00+07:00',
      questionPoolMode: 'ALL_COURSE_BANK',
      totalQuestionsPerStudent: 2,
      selectedDifficulties: ['easy', 'medium'],
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      isAutoPublishGrades: false,
      examDurationMinutes: 20,
    })
    expect(apiClient.put).toHaveBeenCalledWith(
      '/lecturer/in-class-shifts/shift-1',
      expect.objectContaining({
        shiftName: 'Ca cập nhật',
        isAutoPublishGrades: false,
      }),
    )

    vi.mocked(apiClient.delete).mockResolvedValueOnce({ data: {} } as never)
    await inClassShiftService.deleteShift('shift-1')
    expect(apiClient.delete).toHaveBeenCalledWith('/lecturer/in-class-shifts/shift-1')
  })

  it('M5-5 & M5-3: defaults gracePeriodSeconds to 45 and preserves nextFollowUpPrompt while keeping parent followUpPrompt null', async () => {
    vi.mocked(apiClient.get)
      .mockResolvedValueOnce({
        data: {
          shiftId: 'shift-1',
          currentPassword: '123456',
          remainingSeconds: 240,
          validFrom: '2026-11-20T08:00:00Z',
          validTo: '2026-11-20T08:05:00Z',
        },
      } as never)
      .mockResolvedValueOnce({
        data: [
          {
            id: 'sub-main-1',
            questionId: 'q-1',
            questionTitle: 'SOLID',
            questionContent: 'Giải thích DIP?',
            transcript: 'Module cấp cao phụ thuộc abstraction.',
            status: 'SUBMITTED',
            isFollowUp: false,
            followUpIndex: 0,
            followUpPrompt: 'Cho ví dụ thực tế với repository?',
          },
        ],
      } as never)

    const otp = await inClassShiftService.getActivePassword('shift-1')
    expect(otp.gracePeriodSeconds).toBe(45)
    expect(otp.remainingSeconds).toBe(240)

    const results = await inClassShiftService.listStudentResults('shift-1')
    expect(results[0].followUpPrompt).toBeNull()
    expect(results[0].nextFollowUpPrompt).toBe('Cho ví dụ thực tế với repository?')
  })
})
