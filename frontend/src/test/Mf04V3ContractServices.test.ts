import { beforeEach, describe, expect, it, vi } from 'vitest'
import apiClient from '@/services/api.client'
import { field, readNullableNumber } from '@/services/mf04.response'
import { kioskExamService } from '@/services/kioskExam.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import { examSetBankService } from '@/services/examSetBank.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { mockExamService } from '@/services/mockExam.service'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import {
  getHandedOverSetIds,
  isDeliverable,
  isPaperHandedOver,
  preparationError,
} from '@/lib/examPreparation'
import { clarifyToastText, userMessage } from '@/lib/userMessage'
import {
  formatEoDate,
  formatEoTimeRange,
  formatPreparationStatusLabel,
} from '@/components/examination-officer/eoFormatters'
import type { ExamPaper, ExamPreparation } from '@/types/examPreparation.types'

function buildPaper(overrides: Partial<ExamPaper> = {}): ExamPaper {
  return {
    id: 'set-1',
    assignmentId: 'assign-1',
    structureId: 'struct-v2',
    courseId: 'course-1',
    sessionId: 'session-1',
    createdBy: 'lecturer-1',
    setCode: 'DE-01',
    status: 'OFFICIAL',
    reviewNotes: null,
    submittedAt: '2026-11-10T08:00:00.000Z',
    approvedAt: '2026-11-11T08:00:00.000Z',
    handedOverAt: null,
    generatedAt: '2026-11-09T08:00:00.000Z',
    isSampleSet: false,
    isActive: true,
    questions: [],
    ...overrides,
  }
}

function buildPreparation(overrides: Partial<ExamPreparation> = {}): ExamPreparation {
  return {
    id: 'prep-1',
    sessionId: 'session-1',
    title: 'PRN231 · FE',
    courseId: 'course-1',
    courseCode: 'PRN231',
    semesterId: 'sem-1',
    semesterCode: 'FA26',
    examStructureId: 'struct-v2',
    status: 'IN_PROGRESS',
    requiredSetCount: 2,
    approvedSetCount: 2,
    handedOverSetCount: 1,
    handedOverSets: [
      {
        sessionSetId: 'ss-1',
        examSetId: 'set-1',
        setCode: 'DE-01',
        structureId: 'struct-v2',
        structureVersion: 2,
        sourceType: 'NEW_AUTHORED',
        handedOverAt: '2026-11-12T08:00:00.000Z',
        ticketCount: 0,
        canRevoke: true,
      },
    ],
    deadline: '2026-11-20T08:00:00.000Z',
    notes: null,
    requestedAt: '2026-11-01T08:00:00.000Z',
    handedOverAt: null,
    assignments: [],
    ...overrides,
  }
}

describe('MF-04 v3 Wave 1 Foundation: response helpers, services, libs & formatters', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  describe('mf04.response.ts field() & readNullableNumber()', () => {
    it('falls through to subsequent aliases when primary key is null or undefined', () => {
      expect(field({ audioR2Url: null, audioUrl: 'https://r2.example/a.webm' }, 'audioR2Url', 'audioUrl')).toBe(
        'https://r2.example/a.webm',
      )
      expect(field({ ticketStatus: undefined, status: 'LOCKED' }, 'ticketStatus', 'status')).toBe('LOCKED')
      expect(field({ code: null, Code: 'QT-01' }, 'code')).toBe('QT-01')
      expect(field({ primary: null, secondary: undefined }, 'primary', 'secondary')).toBeNull()
      expect(field({ secondary: undefined }, 'primary', 'secondary')).toBeUndefined()
    })

    it('preserves valid falsy values (false, 0, empty string) without falling through', () => {
      expect(field({ isLocked: false, isKioskLocked: true }, 'isLocked', 'isKioskLocked')).toBe(false)
      expect(field({ remainingExamSeconds: 0, remainingShiftSeconds: 300 }, 'remainingExamSeconds', 'remainingShiftSeconds')).toBe(0)
      expect(field({ notice: '', fallback: 'other' }, 'notice', 'fallback')).toBe('')
    })

    it('parses finite numbers and numeric strings with alias fallthrough in readNullableNumber', () => {
      expect(readNullableNumber({ primary: null, fallback: '42.5' }, 'primary', 'fallback')).toBe(42.5)
      expect(readNullableNumber({ score: 0, fallback: 9 }, 'score', 'fallback')).toBe(0)
      expect(readNullableNumber({ score: null }, 'score')).toBeNull()
    })
  })

  describe('kioskExamService.heartbeat()', () => {
    it('reads BE ticketStatus, shouldTerminateExam, deviceUnlockRequired, shiftStatus and section timers', async () => {
      const ticketId = '00000000-0000-4000-8000-000000000101'
      const shiftId = '00000000-0000-4000-8000-000000000102'
      const signal = new AbortController().signal

      const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
        data: {
          ticketId,
          shiftId,
          ticketStatus: 'LOCKED',
          shiftStatus: 'in_progress',
          serverUtcNow: '2026-11-20T08:15:00.000Z',
          remainingShiftSeconds: 900,
          isLocked: true,
          deviceUnlockRequired: true,
          shouldTerminateExam: true,
          notice: 'Vé thi đã bị khóa do vi phạm quy chế.',
          examDeadlineUtc: '2026-11-20T08:30:00.000Z',
          remainingExamSeconds: 600,
          activeSectionId: 'sec-2',
          activeSectionDeadlineUtc: '2026-11-20T08:20:00.000Z',
          activeSectionRemainingSeconds: 300,
          sectionStates: [
            {
              sectionStateId: 'st-2',
              sectionId: 'sec-2',
              sectionOrderIndex: 2,
              status: 'IN_PROGRESS',
              allocatedSeconds: 600,
              carryOverSeconds: 30,
              startedAt: '2026-11-20T08:10:00.000Z',
              deadlineUtc: '2026-11-20T08:20:00.000Z',
              completedAt: null,
              completionReason: null,
              unusedSecondsCarriedOut: 0,
              remainingSeconds: 300,
            },
            {
              sectionStateId: 'st-1',
              sectionId: 'sec-1',
              sectionOrderIndex: 1,
              status: 'COMPLETED',
              allocatedSeconds: 600,
              carryOverSeconds: 0,
              startedAt: '2026-11-20T08:00:00.000Z',
              deadlineUtc: '2026-11-20T08:10:00.000Z',
              completedAt: '2026-11-20T08:09:30.000Z',
              completionReason: 'MANUAL_NEXT',
              unusedSecondsCarriedOut: 30,
              remainingSeconds: 0,
            },
          ],
        },
      } as never)

      const result = await kioskExamService.heartbeat(
        ticketId,
        { isFullscreen: true, displayCount: 1 },
        { deviceId: 'OES-DEVICE-123456789', kioskSessionToken: 'tok-1' },
        signal,
      )

      expect(post).toHaveBeenCalledWith(
        `/official-exams/tickets/${ticketId}/heartbeat`,
        { isFullscreen: true, displayCount: 1 },
        {
          headers: {
            'X-Device-Id': 'OES-DEVICE-123456789',
            'X-Kiosk-Session-Token': 'tok-1',
          },
          signal,
        },
      )
      expect(result).toMatchObject({
        ticketId,
        shiftId,
        status: 'LOCKED',
        shiftStatus: 'in_progress',
        isLocked: true,
        deviceUnlockRequired: true,
        shouldTerminateExam: true,
        notice: 'Vé thi đã bị khóa do vi phạm quy chế.',
        serverNowUtc: '2026-11-20T08:15:00.000Z',
        remainingShiftSeconds: 900,
        remainingExamSeconds: 600,
        activeSectionId: 'sec-2',
        activeSectionRemainingSeconds: 300,
      })
      expect(result.sectionStates?.map((item) => item.sectionId)).toEqual(['sec-1', 'sec-2'])
    })
  })

  describe('courseQuestionTypeService & officialBlueprintService', () => {
    it('normalizes nullable code/createdBy without crashing .trim() and sends null for blank code', async () => {
      const courseId = 'course/1'
      const typeId = 'qt/1'
      const signal = new AbortController().signal

      const get = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
        data: [
          {
            Id: typeId,
            CourseId: courseId,
            Code: null,
            Name: 'Vấn đáp tình huống',
            Description: null,
            DisplayOrder: 1,
            IsActive: true,
            UsageCount: 2,
            CreatedBy: null,
            CreatedAt: '2026-11-01T00:00:00.000Z',
            UpdatedAt: '2026-11-01T00:00:00.000Z',
          },
        ],
      } as never)
      const put = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({
        data: {
          id: typeId,
          courseId,
          code: null,
          name: 'Vấn đáp tình huống',
          description: null,
          displayOrder: 1,
          isActive: false,
          usageCount: 2,
          createdBy: null,
          createdAt: '2026-11-01T00:00:00.000Z',
          updatedAt: '2026-11-02T00:00:00.000Z',
        },
      } as never)

      const list = await courseQuestionTypeService.list(courseId, true, signal)
      expect(list).toHaveLength(1)
      expect(list[0].code).toBeNull()
      expect(list[0].createdBy).toBeNull()
      expect(get).toHaveBeenCalledWith(`/courses/${encodeURIComponent(courseId)}/question-types`, {
        params: { includeInactive: true },
        signal,
      })

      const updated = await courseQuestionTypeService.update(courseId, typeId, {
        code: '   ',
        name: '  Vấn đáp tình huống  ',
        description: '  ',
        displayOrder: 1,
        isActive: false,
      })
      expect(put).toHaveBeenCalledWith(
        `/courses/${encodeURIComponent(courseId)}/question-types/${encodeURIComponent(typeId)}`,
        {
          code: null,
          name: 'Vấn đáp tình huống',
          description: null,
          displayOrder: 1,
          isActive: false,
        },
      )
      expect(updated.code).toBeNull()
      expect(updated.isActive).toBe(false)
    })

    it('preserves nullable bloomLevel in officialBlueprintService.getActive()', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
        data: {
          hasBlueprint: true,
          blueprint: {
            id: 'bp-1',
            courseId: 'course-1',
            courseCode: 'PRN231',
            name: 'Khung đề v1',
            structureKind: 'OFFICIAL',
            version: 1,
            parentStructureId: null,
            totalQuestions: 1,
            easyCount: 0,
            mediumCount: 1,
            hardCount: 0,
            durationMinutes: 15,
            requiredSetCount: 4,
            isActive: true,
            isReferenced: false,
            createdBy: 'dh-1',
            createdAt: '2026-11-01T00:00:00.000Z',
            sections: [
              {
                id: 'sec-1',
                orderIndex: 1,
                title: 'Phần 1',
                description: null,
                durationMinutes: 15,
                slots: [
                  {
                    id: 'slot-1',
                    sectionId: 'sec-1',
                    slotOrderInSection: 1,
                    globalOrderIndex: 1,
                    questionTypeId: 'qt-1',
                    questionTypeName: 'Lý thuyết',
                    cloId: null,
                    cloCode: null,
                    difficulty: 'medium',
                    bloomLevel: null,
                    maxPoints: 10,
                    inputMode: 'VoiceOnly',
                    transcriptBufferSeconds: null,
                    hasFollowUp: false,
                    maxFollowUpQuestions: 0,
                  },
                ],
              },
            ],
          },
        },
      } as never)

      const res = await officialBlueprintService.getActive('course-1')
      expect(res.hasBlueprint).toBe(true)
      expect(res.blueprint?.sections[0].slots[0].bloomLevel).toBeNull()
      expect(res.blueprint?.sections[0].slots[0].inputMode).toBe('VoiceOnly')
    })
  })

  describe('officialExamService.getAuditEvidence() & BYOD checkIn()', () => {
    it('normalizes sorted multi-question mainSubmissions[] while keeping ticket totals separate from per-question scores', async () => {
      const shiftId = '00000000-0000-4000-8000-000000000201'
      const ticketId = '00000000-0000-4000-8000-000000000202'

      vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
        data: [
          {
            ticketId,
            studentCode: 'SE170001',
            fullName: 'Nguyễn Văn A',
            seatNumber: 1,
            status: 'AI_GRADED',
            audioR2Url: 'https://r2.example/q2.webm',
            audioHashSha256: 'b'.repeat(64),
            transcriptWhisper: 'Câu 2 transcript',
            aiScore: 7.4,
            confidenceScore: 0.88,
            isSuspicious: false,
            suspiciousReason: null,
            cotTrace: 'Ticket summary',
            finalScore: 7.4,
            isLocked: false,
            submissionId: 'sub-2',
            ticketTotalAiScore: 7.4,
            ticketTotalFinalScore: 7.4,
            mainSubmissions: [
              {
                submissionId: 'sub-2',
                examQuestionId: 'q-2',
                orderIndex: 2,
                questionTitle: 'Câu 2',
                questionContent: 'Nội dung 2',
                audioR2Url: 'https://r2.example/q2.webm',
                audioHashSha256: 'b'.repeat(64),
                transcriptWhisper: 'Câu 2 transcript',
                aiScore: 8.0,
                confidenceScore: 0.9,
                isSuspicious: false,
                suspiciousReason: null,
                finalScore: 8.0,
                cotTrace: 'CoT 2',
                sectionId: 'sec-2',
                sectionOrderIndex: 2,
                sectionTitle: 'Phần 2',
                questionTypeName: 'Thực hành',
                maxPoints: 6.0,
                weightedAiScore: 4.8,
                weightedFinalScore: 4.8,
                criterionDetails: [
                  {
                    criterionId: 'crit-2',
                    criterionName: 'Phân tích',
                    maxScore: 10,
                    aiScore: 8.0,
                    auditedScore: null,
                    comment: 'Tốt',
                  },
                ],
              },
              {
                submissionId: 'sub-1',
                examQuestionId: 'q-1',
                orderIndex: 1,
                questionTitle: 'Câu 1',
                questionContent: 'Nội dung 1',
                audioR2Url: 'https://r2.example/q1.webm',
                audioHashSha256: 'a'.repeat(64),
                transcriptWhisper: 'Câu 1 transcript',
                aiScore: 6.5,
                confidenceScore: 0.72,
                isSuspicious: true,
                suspiciousReason: 'Độ tin cậy thấp',
                finalScore: 6.5,
                cotTrace: 'CoT 1',
                sectionId: 'sec-1',
                sectionOrderIndex: 1,
                sectionTitle: 'Phần 1',
                questionTypeName: 'Lý thuyết',
                maxPoints: 4.0,
                weightedAiScore: 2.6,
                weightedFinalScore: 2.6,
              },
            ],
            followUpItems: [
              {
                submissionId: 'sub-1-fu-1',
                parentSubmissionId: 'sub-1',
                examQuestionId: 'q-1',
                followUpIndex: 1,
                followUpPrompt: 'Giải thích thêm?',
                transcriptWhisper: 'Trả lời phụ 1',
                audioR2Url: 'https://r2.example/q1_fu1.webm',
                audioHashSha256: 'c'.repeat(64),
                aiScore: 7.0,
                finalScore: 7.0,
                cotTrace: 'CoT FU1',
              },
            ],
          },
        ],
      } as never)

      const items = await officialExamService.getAuditEvidence(shiftId)
      expect(items).toHaveLength(1)
      expect(items[0].ticketTotalAiScore).toBe(7.4)
      expect(items[0].ticketTotalFinalScore).toBe(7.4)
      expect(items[0].mainSubmissions).toHaveLength(2)
      expect(items[0].mainSubmissions?.[0]).toMatchObject({
        submissionId: 'sub-1',
        examQuestionId: 'q-1',
        sectionOrderIndex: 1,
        sectionTitle: 'Phần 1',
        aiScore: 6.5,
        maxPoints: 4.0,
        weightedAiScore: 2.6,
        isSuspicious: true,
      })
      expect(items[0].mainSubmissions?.[1]).toMatchObject({
        submissionId: 'sub-2',
        examQuestionId: 'q-2',
        sectionOrderIndex: 2,
        aiScore: 8.0,
        weightedAiScore: 4.8,
        criterionDetails: [expect.objectContaining({ criterionId: 'crit-2', aiScore: 8.0 })],
      })
      expect(items[0].followUpItems?.[0]).toMatchObject({
        submissionId: 'sub-1-fu-1',
        parentSubmissionId: 'sub-1',
        examQuestionId: 'q-1',
      })
    })

    it('synthesizes a 1-item mainSubmissions fallback when legacy audit-evidence omits mainSubmissions', async () => {
      vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
        data: [
          {
            ticketId: 'ticket-legacy',
            studentCode: 'SE170002',
            fullName: 'Trần Thị B',
            seatNumber: 2,
            status: 'AI_GRADED',
            submissionId: 'sub-legacy-1',
            questionId: 'q-legacy-1',
            questionTitle: 'Câu legacy',
            audioR2Url: 'https://r2.example/legacy.webm',
            audioHashSha256: 'd'.repeat(64),
            transcriptWhisper: 'Legacy transcript',
            aiScore: 7.5,
            confidenceScore: 0.85,
            isSuspicious: false,
            suspiciousReason: null,
            cotTrace: 'Legacy CoT',
            finalScore: 7.5,
            isLocked: false,
          },
        ],
      } as never)

      const items = await officialExamService.getAuditEvidence('shift-legacy')
      expect(items[0].mainSubmissions).toHaveLength(1)
      expect(items[0].mainSubmissions?.[0]).toMatchObject({
        submissionId: 'sub-legacy-1',
        examQuestionId: 'q-legacy-1',
        questionTitle: 'Câu legacy',
        aiScore: 7.5,
        finalScore: 7.5,
      })
    })

    it('attaches fallback BYOD X-Device-Id headers and body in officialExamService.checkIn()', async () => {
      const ticketId = '00000000-0000-4000-8000-000000000209'
      const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
        data: {
          id: ticketId,
          shiftId: 'shift-1',
          studentId: 'student-1',
          studentCode: 'SE170001',
          seatNumber: 3,
          ipAddress: '10.0.0.1',
          status: 'IN_PROGRESS',
          checkedInAt: '2026-11-20T08:00:00.000Z',
          examSetId: 'set-1',
        },
      } as never)

      await officialExamService.checkIn(ticketId)

      expect(post).toHaveBeenCalledWith(
        `/official-exams/tickets/${ticketId}/check-in`,
        expect.objectContaining({
          deviceId: expect.stringMatching(/^[A-Za-z0-9._:-]{16,128}$/),
          kioskVersion: expect.any(String),
        }),
        {
          headers: expect.objectContaining({
            'X-Device-Id': expect.stringMatching(/^[A-Za-z0-9._:-]{16,128}$/),
            'X-Kiosk-Version': expect.any(String),
          }),
        },
      )
    })
  })

  describe('examSetBankService & examPreparationService contracts', () => {
    it('sends both query ?reason and body { reason } on revokeHandedOverSet (including delegation)', async () => {
      const sessionId = 'session/1'
      const examSetId = 'set/1'
      const signal = new AbortController().signal
      const del = vi.spyOn(apiClient, 'delete').mockResolvedValue({
        data: {
          sessionSetId: 'ss-1',
          examSetId,
          revokedAt: '2026-11-20T09:00:00.000Z',
        },
      } as never)

      const first = await examSetBankService.revokeHandedOverSet(
        sessionId,
        examSetId,
        '  Đề bị lỗi hình minh họa  ',
        signal,
      )
      const second = await examPreparationService.revokeHandedOverSet(
        sessionId,
        examSetId,
        '  Đề bị lỗi hình minh họa  ',
        signal,
      )

      expect(first).toEqual({
        sessionSetId: 'ss-1',
        examSetId,
        revokedAt: '2026-11-20T09:00:00.000Z',
      })
      expect(second).toEqual(first)
      expect(del).toHaveBeenCalledTimes(2)
      for (let callIndex = 1; callIndex <= 2; callIndex += 1) {
        expect(del).toHaveBeenNthCalledWith(
          callIndex,
          `/official-exams/sessions/${encodeURIComponent(sessionId)}/handed-over-sets/${encodeURIComponent(examSetId)}`,
          {
            params: { reason: 'Đề bị lỗi hình minh họa' },
            data: { reason: 'Đề bị lỗi hình minh họa' },
            signal,
          },
        )
      }
    })

    it('propagates wrapper yellowThresholdPercent in availableQuestions and omits empty sessionId in list()', async () => {
      const get = vi
        .spyOn(apiClient, 'get')
        .mockResolvedValueOnce({
          data: {
            structureId: 'struct-1',
            courseId: 'course-1',
            courseCode: 'PRN231',
            requiredSetCount: 4,
            yellowThresholdPercent: 65,
            totalAvailable: 1,
            yellowCount: 1,
            items: [
              {
                questionId: 'q-1',
                sourceQuestionId: null,
                usedCount: 0,
                maxUses: 2,
                remainingUses: 2,
                canSelect: true,
                disabledReason: null,
                isYellowPendingByOtherLecturer: true,
                yellowWarningLabel: 'Đã có người chọn',
              },
            ],
          },
        } as never)
        .mockResolvedValueOnce({ data: null } as never)
        .mockResolvedValueOnce({ data: [] } as never)

      const questions = await examPreparationService.availableQuestions('struct-1', 'session-1')
      expect(questions).toHaveLength(1)
      expect(questions[0].yellowThresholdPercent).toBe(65)

      const empty = await examPreparationService.availableQuestions('struct-1', null)
      expect(empty).toEqual([])

      await examPreparationService.list('')
      expect(get).toHaveBeenNthCalledWith(3, '/official-exams/preparations', {
        params: { sessionId: undefined },
      })
    })

    it('Wave 1A: lists course authoring assignments via GET /courses/{courseId}/authoring-assignments', async () => {
      const courseId = 'course/1'
      const signal = new AbortController().signal
      const get = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
        data: [
          {
            Id: 'assign-1',
            CourseId: courseId,
            SessionId: null,
            SessionTitle: null,
            IsBankAssignment: true,
            StructureId: 'struct-1',
            StructureName: 'Khung đề v2',
            StructureVersion: 2,
            LecturerId: 'lec-1',
            LecturerName: 'Nguyễn Văn A',
            AssignedBy: 'dh-1',
            SetCount: 3,
            Deadline: '2026-11-30T10:00:00.000Z',
            Notes: 'Soạn 3 bộ đề kho môn',
            AssignedAt: '2026-11-01T08:00:00.000Z',
            Draft: 1,
            Pending: 1,
            NeedsRevision: 0,
            Rejected: 0,
            Approved: 1,
          },
        ],
      } as never)

      const items = await examSetBankService.listAuthoringAssignments(
        courseId,
        { bankOnly: true, structureId: 'struct-1' },
        signal,
      )

      expect(get).toHaveBeenCalledWith(
        `/courses/${encodeURIComponent(courseId)}/authoring-assignments`,
        {
          params: { bankOnly: true, structureId: 'struct-1' },
          signal,
        },
      )
      expect(items).toEqual([
        {
          id: 'assign-1',
          courseId,
          sessionId: null,
          sessionTitle: null,
          isBankAssignment: true,
          structureId: 'struct-1',
          structureName: 'Khung đề v2',
          structureVersion: 2,
          lecturerId: 'lec-1',
          lecturerName: 'Nguyễn Văn A',
          assignedBy: 'dh-1',
          setCount: 3,
          deadline: '2026-11-30T10:00:00.000Z',
          notes: 'Soạn 3 bộ đề kho môn',
          assignedAt: '2026-11-01T08:00:00.000Z',
          draft: 1,
          pending: 1,
          needsRevision: 0,
          rejected: 0,
          approved: 1,
        },
      ])
    })

    it('Wave 1.5: supports canDelete on question types, listAllAuthoringAssignments, ProctorSeatItem.isLocked, and MockExam clock fields', async () => {
      const signal = new AbortController().signal
      const get = vi
        .spyOn(apiClient, 'get')
        .mockResolvedValueOnce({
          data: [
            {
              id: 'qt-1',
              courseId: 'course-1',
              code: 'QT1',
              name: 'Lý thuyết',
              description: null,
              displayOrder: 1,
              isActive: true,
              usageCount: 0,
              canDelete: true,
              createdBy: null,
              createdAt: '2026-11-01T00:00:00.000Z',
              updatedAt: '2026-11-01T00:00:00.000Z',
            },
          ],
        } as never)
        .mockResolvedValueOnce({
          data: [
            {
              id: 'assign-all-1',
              courseId: 'course-1',
              sessionId: null,
              sessionTitle: null,
              isBankAssignment: true,
              structureId: 'struct-1',
              structureName: 'Khung đề v2',
              structureVersion: 2,
              lecturerId: 'lec-1',
              lecturerName: 'Nguyễn Văn A',
              assignedBy: 'dh-1',
              setCount: 2,
              deadline: '2026-11-30T10:00:00.000Z',
              notes: null,
              assignedAt: '2026-11-01T08:00:00.000Z',
              draft: 0,
              pending: 1,
              needsRevision: 0,
              rejected: 0,
              approved: 1,
            },
          ],
        } as never)
        .mockResolvedValueOnce({
          data: {
            shiftId: 'shift-1',
            shiftName: 'Ca 1',
            roomLab: 'Lab 301',
            shiftStatus: 'in_progress',
            startTime: '2026-11-20T08:00:00.000Z',
            endTime: '2026-11-20T09:00:00.000Z',
            totalSeats: 24,
            assignedTicketsCount: 1,
            checkedInCount: 1,
            inProgressCount: 0,
            submittedCount: 1,
            suspendedCount: 0,
            seats: [
              {
                seatNumber: 1,
                isOccupied: true,
                ticketId: 'ticket-1',
                studentId: 'stu-1',
                studentCode: 'SE180001',
                fullName: 'Trần Văn A',
                ipAddress: null,
                status: 'PUBLISHED',
                isLocked: true,
                isCheckedIn: true,
                isSuspended: false,
                suspensionReason: null,
                checkedInAt: '2026-11-20T08:01:00.000Z',
                examStartedAt: '2026-11-20T08:02:00.000Z',
                submittedAt: '2026-11-20T08:40:00.000Z',
              },
            ],
          },
        } as never)

      const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
        data: {
          sessionId: '00000000-0000-4000-8000-000000000301',
          courseId: '00000000-0000-4000-8000-000000000302',
          courseCode: 'PRN231',
          courseName: 'Backend',
          hasFollowUp: false,
          durationMinutes: 30,
          startedAt: '2026-11-20T08:00:00.000Z',
          expiresAt: '2026-11-20T08:30:00.000Z',
          serverNowUtc: '2026-11-20T08:00:05.000Z',
          remainingSeconds: 1795,
          usedQuota: 1,
          remainingQuota: 2,
          maxDailyQuota: 3,
          questions: [
            {
              id: '00000000-0000-4000-8000-000000000303',
              orderIndex: 1,
              title: 'Câu 1',
              content: 'Nội dung câu 1',
              bloomLevel: 'Understand',
              difficulty: 'easy',
              cloCode: 'CLO1',
              rubricCriteria: [{ name: 'Ý chính', maxScore: 10 }],
            },
          ],
        },
      } as never)

      const types = await courseQuestionTypeService.list('course-1', false, signal)
      expect(types[0].canDelete).toBe(true)

      const allAssignments = await examSetBankService.listAllAuthoringAssignments(
        { courseId: 'course-1', bankOnly: true },
        signal,
      )
      expect(get).toHaveBeenNthCalledWith(2, '/exam-set-bank/assignments', {
        params: { courseId: 'course-1', bankOnly: true },
        signal,
      })
      expect(allAssignments[0].id).toBe('assign-all-1')

      const attendance = await proctorService.getShiftAttendance('shift-1')
      expect(attendance.seats[0].isLocked).toBe(true)
      expect(attendance.seats[0].examStartedAt).toBe('2026-11-20T08:02:00.000Z')

      const started = await mockExamService.startSession('00000000-0000-4000-8000-000000000302', false)
      expect(post).toHaveBeenCalledTimes(1)
      expect(started.serverNowUtc).toBe('2026-11-20T08:00:05.000Z')
      expect(started.remainingSeconds).toBe(1795)
      expect(started.questions[0].cloCode).toBe('CLO1')
    })
  })

  describe('lib/examPreparation.ts, lib/userMessage.ts & eoFormatters.ts', () => {
    it('detects v3 3NF handed-over sets via handedOverSetIds and excludes handed-over/sample sets from isDeliverable', () => {
      const prep = buildPreparation()
      const handedOverIds = getHandedOverSetIds(prep)
      const handedOverV3 = buildPaper({ id: 'set-1', status: 'OFFICIAL', handedOverAt: null })
      const bankReusable = buildPaper({
        id: 'set-2',
        status: 'OFFICIAL',
        assignmentId: null,
        sessionId: null,
      })
      const samplePaper = buildPaper({ id: 'set-sample', status: 'OFFICIAL', isSampleSet: true })
      const oldBlueprintPaper = buildPaper({ id: 'set-old', status: 'OFFICIAL', structureId: 'struct-v1' })

      expect(handedOverIds.has('set-1')).toBe(true)
      expect(isPaperHandedOver(handedOverV3, handedOverIds)).toBe(true)
      expect(isPaperHandedOver(bankReusable, handedOverIds)).toBe(false)

      expect(isDeliverable(handedOverV3, prep)).toBe(false)
      expect(isDeliverable(handedOverV3, handedOverIds)).toBe(false)
      expect(isDeliverable(bankReusable, prep)).toBe(true)
      expect(isDeliverable(bankReusable, handedOverIds)).toBe(true)
      expect(isDeliverable(samplePaper, prep)).toBe(false)
      expect(isDeliverable(oldBlueprintPaper, prep)).toBe(false)
    })

    it('strips UNPROCESSABLE and UPPER_SNAKE_CASE domain prefixes while keeping valid Vietnamese & CLO prefixes', () => {
      expect(
        userMessage(
          { detail: 'UNPROCESSABLE: SHIFT_DURATION_SHORTER_THAN_BLUEPRINT: Thời lượng ca thi ngắn hơn khung đề.' },
          'Lỗi mặc định.',
        ),
      ).toBe('Thời lượng ca thi ngắn hơn khung đề.')
      expect(
        clarifyToastText('YELLOW_OVERLAP_THRESHOLD_EXCEEDED: Tỷ lệ câu trùng vượt ngưỡng 70%.'),
      ).toBe('Tỷ lệ câu trùng vượt ngưỡng 70%.')
      expect(
        preparationError({ detail: 'UNPROCESSABLE: Bộ đề chưa đủ số câu theo khung.' }),
      ).toBe('Bộ đề chưa đủ số câu theo khung.')
      expect(userMessage({ detail: 'CLO1: Chuẩn đầu ra vẫn đang được sử dụng.' }, 'Lỗi.')).toBe(
        'CLO1: Chuẩn đầu ra vẫn đang được sử dụng.',
      )
      expect(
        userMessage({ detail: 'UNPROCESSABLE: Npgsql.PostgresException: 42703' }, 'Lỗi an toàn.'),
      ).toBe('Lỗi an toàn.')
    })

    it('formats CONFIGURED, READY_FOR_HANDOVER, date-only YYYY-MM-DD and cross-midnight shift ranges', () => {
      expect(formatPreparationStatusLabel('CONFIGURED')).toBe('Đã cấu hình khung đề')
      expect(formatPreparationStatusLabel('READY_FOR_HANDOVER')).toBe('Đủ đề bàn giao')
      expect(formatEoDate('2026-11-20')).toBe('20/11/2026')

      const sameDay = formatEoTimeRange('2026-11-20T08:00:00', '2026-11-20T09:30:00')
      expect(sameDay).toBe('20/11/2026 · 08:00–09:30')

      const crossMidnight = formatEoTimeRange('2026-11-20T23:30:00', '2026-11-21T00:30:00')
      expect(crossMidnight).toBe('20/11/2026 · 23:30 – 21/11/2026 · 00:30')
    })
  })
})
