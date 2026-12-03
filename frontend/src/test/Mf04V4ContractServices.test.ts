import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import apiClient from '@/services/api.client'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import { questionService } from '@/services/question.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { kioskExamService } from '@/services/kioskExam.service'
import { officialExamService } from '@/services/officialExam.service'
import {
  QUESTION_ARCHETYPE_CODES,
  QUESTION_ARCHETYPE_META,
  SLOT_GRADING_MODE_CODES,
  SLOT_GRADING_MODE_META,
  computeSubItemScaledPoints,
  countWords,
  getDefaultGradingMode,
  isGradingModeAllowed,
  parseAuthoringConfig,
  resolveEffectiveSubMaxPoints,
  resolveSubItemMaxPointsFromGroup,
  sanitizeSafeMediaUrl,
} from '@/lib/mf04V4Archetypes'
import {
  buildWritingDraftKey,
  clearDraftsForOtherUsers,
  clearTicketDrafts,
  clearWritingDraftsForTicketLocal,
  computeWritingContentHash,
  deleteWritingDraftLocal,
  listWritingDraftsForTicketLocal,
  loadWritingDraftLocal,
  pickNewerDraft,
  saveDraft,
  saveWritingDraftLocal,
} from '@/lib/writingDraftStore'
import {
  MF04_V4_ERROR_MESSAGES,
  extractMf04ErrorCode,
  mapMf04ErrorMessage,
  preparationError,
  translateMf04V4Error,
} from '@/lib/examPreparation'

describe('MF-04 v4.1 Wave 1 Foundation: Archetypes, Services, Writing Draft Store & Errors', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    sessionStorage.clear()
    localStorage.clear()
  })

  afterEach(async () => {
    await clearDraftsForOtherUsers(null)
    sessionStorage.clear()
    localStorage.clear()
  })

  describe('lib/mf04V4Archetypes.ts', () => {
    it('defines Vietnamese metadata for all 7 archetypes and 4 grading modes and enforces compatibility matrix', () => {
      expect(QUESTION_ARCHETYPE_CODES).toHaveLength(7)
      expect(SLOT_GRADING_MODE_CODES).toHaveLength(4)

      for (const code of QUESTION_ARCHETYPE_CODES) {
        const meta = QUESTION_ARCHETYPE_META[code]
        expect(meta.label.trim().length).toBeGreaterThan(0)
        expect(meta.description.trim().length).toBeGreaterThan(0)
        expect(meta.allowedGradingModes).toContain(meta.defaultGradingMode)
      }
      for (const mode of SLOT_GRADING_MODE_CODES) {
        expect(SLOT_GRADING_MODE_META[mode].label.trim().length).toBeGreaterThan(0)
      }

      expect(getDefaultGradingMode('ORAL_STANDARD')).toBe('TRANSCRIPT_RUBRIC')
      expect(getDefaultGradingMode('TEXT_WRITING')).toBe('TEXT_RUBRIC')
      expect(getDefaultGradingMode('ORAL_REPRODUCTION')).toBe('CROSS_BLOCK_CHECK')
      expect(getDefaultGradingMode('ORAL_CLOZE_READ_ALOUD')).toBe('AUDIO_NATIVE_RUBRIC')

      expect(isGradingModeAllowed('TEXT_WRITING', 'TEXT_RUBRIC')).toBe(true)
      expect(isGradingModeAllowed('TEXT_WRITING', 'TRANSCRIPT_RUBRIC')).toBe(false)
      expect(isGradingModeAllowed('ORAL_REPRODUCTION', 'CROSS_BLOCK_CHECK')).toBe(true)
      expect(isGradingModeAllowed('ORAL_REPRODUCTION', 'TEXT_RUBRIC')).toBe(false)
      expect(isGradingModeAllowed('STIMULUS_MULTI_ORAL', 'AUDIO_NATIVE_RUBRIC')).toBe(true)

      expect(QUESTION_ARCHETYPE_META.STIMULUS_MULTI_ORAL.minSubItemsFloor).toBe(1)
      expect(QUESTION_ARCHETYPE_META.AUDIO_PROMPT_ORAL.minSubItemsFloor).toBe(1)
      expect(QUESTION_ARCHETYPE_META.ORAL_REPRODUCTION.requiresContextSource).toBe(true)
      expect(QUESTION_ARCHETYPE_META.TEXT_WRITING.forbidsFollowUp).toBe(true)
      expect(QUESTION_ARCHETYPE_META.ORAL_STANDARD.isSimpleStandard).toBe(true)
    })

    it('computes scaled sub-item points accurately and parses authoring config / word count safely', () => {
      expect(
        computeSubItemScaledPoints(
          [{ internalWeight: 1 }, { internalWeight: 1 }, { internalWeight: 1 }],
          3,
        ),
      ).toEqual([1, 1, 1])
      expect(
        computeSubItemScaledPoints(
          [{ internalWeight: 1 }, { internalWeight: 2 }, { internalWeight: 1 }],
          6,
        ),
      ).toEqual([1.5, 3, 1.5])
      expect(
        computeSubItemScaledPoints(
          [{ internalWeight: 1 }, { internalWeight: 1 }, { internalWeight: 1 }],
          5,
        ),
      ).toEqual([1.67, 1.67, 1.67])
      expect(computeSubItemScaledPoints([], 5)).toEqual([])
      expect(computeSubItemScaledPoints([{ internalWeight: 0 }], 5)).toEqual([0])

      expect(parseAuthoringConfig('{"minWords":150,"maxWords":300}')).toEqual({
        minWords: 150,
        maxWords: 300,
      })
      expect(parseAuthoringConfig('{"MinWords":100,"MaxWords":null}')).toEqual({
        minWords: 100,
        maxWords: null,
      })
      expect(parseAuthoringConfig('{invalid-json')).toEqual({})
      expect(parseAuthoringConfig(null)).toEqual({})

      expect(countWords('')).toBe(0)
      expect(countWords('   ')).toBe(0)
      expect(countWords('  Kiến trúc   phần mềm\nClean Architecture  ')).toBe(6)
    })
  })

  describe('courseQuestionTypeService & officialBlueprintService v4.1', () => {
    it('normalizes default ORAL_STANDARD and sends archetypeCode when provided', async () => {
      const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
        data: {
          id: 'qt-2',
          courseId: 'course-1',
          code: 'CASE',
          name: 'Case Study nhiều câu hỏi',
          description: null,
          displayOrder: 2,
          isActive: true,
          usageCount: 0,
          archetypeCode: 'STIMULUS_MULTI_ORAL',
          createdBy: 'dh-1',
          createdAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      } as never)

      const created = await courseQuestionTypeService.create('course-1', {
        code: 'CASE',
        name: 'Case Study nhiều câu hỏi',
        displayOrder: 2,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
      })
      expect(post).toHaveBeenCalledWith('/courses/course-1/question-types', {
        code: 'CASE',
        name: 'Case Study nhiều câu hỏi',
        description: null,
        displayOrder: 2,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
      })
      expect(created.archetypeCode).toBe('STIMULUS_MULTI_ORAL')
    })

    it('normalizes and saves 2-tier blueprint sections, slot timers, DAG contextSourceGlobalOrderIndex and audio settings', async () => {
      const put = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({
        data: {
          createdNewVersion: true,
          previousStructureId: 'bp-v1',
          blueprint: {
            id: 'bp-v2',
            courseId: 'course-1',
            courseCode: 'PEN401',
            name: 'PEN401 v4.1',
            structureKind: 'OFFICIAL',
            version: 2,
            parentStructureId: 'bp-v1',
            totalQuestions: 2,
            easyCount: 0,
            mediumCount: 2,
            hardCount: 0,
            durationMinutes: 20,
            requiredSetCount: 4,
            isActive: true,
            isReferenced: false,
            createdBy: 'dh-1',
            createdAt: '2026-12-02T00:00:00Z',
            sections: [
              {
                id: 'sec-1',
                orderIndex: 1,
                title: 'Nghe & Đọc hiểu',
                description: null,
                durationMinutes: 20,
                hasStrictSlotTimers: true,
                allowSlotCarryOver: true,
                slots: [
                  {
                    id: 'slot-1',
                    sectionId: 'sec-1',
                    slotOrderInSection: 1,
                    globalOrderIndex: 1,
                    questionTypeId: 'qt-writing',
                    questionTypeName: 'Viết luận',
                    archetypeCode: 'TEXT_WRITING',
                    cloId: null,
                    cloCode: null,
                    difficulty: 'medium',
                    bloomLevel: null,
                    maxPoints: 5,
                    inputMode: 'VoiceOnly',
                    transcriptBufferSeconds: null,
                    hasFollowUp: false,
                    maxFollowUpQuestions: 0,
                    durationSeconds: 600,
                    prepSeconds: 30,
                    minSubItems: 0,
                    maxSubItems: 0,
                    contextSourceSlotId: null,
                    contextSourceGlobalOrderIndex: null,
                    gradingMode: 'TEXT_RUBRIC',
                    maxAudioPlays: null,
                    allowNotepad: false,
                    keepStimulusVisible: true,
                  },
                  {
                    id: 'slot-2',
                    sectionId: 'sec-1',
                    slotOrderInSection: 2,
                    globalOrderIndex: 2,
                    questionTypeId: 'qt-repro',
                    questionTypeName: 'Trình bày lại',
                    archetypeCode: 'ORAL_REPRODUCTION',
                    cloId: null,
                    cloCode: null,
                    difficulty: 'medium',
                    bloomLevel: null,
                    maxPoints: 5,
                    inputMode: 'VoiceOnly',
                    transcriptBufferSeconds: null,
                    hasFollowUp: false,
                    maxFollowUpQuestions: 0,
                    durationSeconds: 600,
                    prepSeconds: 45,
                    minSubItems: 0,
                    maxSubItems: 0,
                    contextSourceSlotId: 'slot-1',
                    contextSourceGlobalOrderIndex: 1,
                    gradingMode: 'CROSS_BLOCK_CHECK',
                    maxAudioPlays: null,
                    allowNotepad: true,
                    keepStimulusVisible: false,
                  },
                ],
              },
            ],
          },
        },
      } as never)

      const saved = await officialBlueprintService.save('course-1', {
        name: 'PEN401 v4.1',
        requiredSetCount: 4,
        sections: [
          {
            orderIndex: 1,
            title: 'Nghe & Đọc hiểu',
            durationMinutes: 20,
            hasStrictSlotTimers: true,
            allowSlotCarryOver: true,
            slots: [
              {
                slotOrderInSection: 1,
                questionTypeId: 'qt-writing',
                cloId: null,
                difficulty: 'medium',
                maxPoints: 5,
                inputMode: 'VoiceOnly',
                transcriptBufferSeconds: null,
                hasFollowUp: false,
                maxFollowUpQuestions: 0,
                durationSeconds: 600,
                prepSeconds: 30,
                gradingMode: 'TEXT_RUBRIC',
              },
              {
                slotOrderInSection: 2,
                questionTypeId: 'qt-repro',
                cloId: null,
                difficulty: 'medium',
                maxPoints: 5,
                inputMode: 'VoiceOnly',
                transcriptBufferSeconds: null,
                hasFollowUp: false,
                maxFollowUpQuestions: 0,
                durationSeconds: 600,
                prepSeconds: 45,
                contextSourceGlobalOrderIndex: 1,
                gradingMode: 'CROSS_BLOCK_CHECK',
                allowNotepad: true,
                keepStimulusVisible: false,
              },
            ],
          },
        ],
      })

      expect(put).toHaveBeenCalledWith(
        '/courses/course-1/official-blueprint',
        expect.objectContaining({
          sections: [
            expect.objectContaining({
              hasStrictSlotTimers: true,
              allowSlotCarryOver: true,
              slots: expect.arrayContaining([
                expect.objectContaining({
                  slotOrderInSection: 2,
                  contextSourceGlobalOrderIndex: 1,
                  gradingMode: 'CROSS_BLOCK_CHECK',
                }),
              ]),
            }),
          ],
        }),
      )
      expect(saved.blueprint.sections[0].hasStrictSlotTimers).toBe(true)
      expect(saved.blueprint.sections[0].allowSlotCarryOver).toBe(true)
      expect(saved.blueprint.sections[0].slots[1]).toMatchObject({
        archetypeCode: 'ORAL_REPRODUCTION',
        contextSourceSlotId: 'slot-1',
        contextSourceGlobalOrderIndex: 1,
        gradingMode: 'CROSS_BLOCK_CHECK',
        allowNotepad: true,
        keepStimulusVisible: false,
      })
    })
  })

  describe('questionService & examPreparationService v4.1 media & sub-items', () => {
    it('uploads private question audio and fetches presigned preview URL with optional itemId', async () => {
      const audioFile = new File(['mp3-bytes'], 'listening.mp3', { type: 'audio/mpeg' })
      const signal = new AbortController().signal
      const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
        data: {
          audioObjectKey: 'exam-media/questions/course-1/abc.mp3',
          previewUrl: 'https://r2.private/presigned-1',
          expiresAt: '2026-12-02T06:05:00Z',
          contentType: 'audio/mpeg',
          sizeBytes: 1245184,
        },
      } as never)
      const get = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
        data: {
          audioObjectKey: 'exam-media/questions/course-1/item-1.mp3',
          downloadUrl: 'https://r2.private/presigned-item-1',
          expiresAt: '2026-12-02T06:06:00Z',
        },
      } as never)

      const uploaded = await questionService.uploadQuestionAudio(audioFile, 'course-1', signal)
      expect(uploaded).toEqual({
        audioObjectKey: 'exam-media/questions/course-1/abc.mp3',
        previewUrl: 'https://r2.private/presigned-1',
        expiresAt: '2026-12-02T06:05:00Z',
        contentType: 'audio/mpeg',
        sizeBytes: 1245184,
      })
      expect(post).toHaveBeenCalledWith(
        '/questions/upload-audio',
        expect.any(FormData),
        expect.objectContaining({ timeout: 120_000, signal }),
      )

      const preview = await questionService.getQuestionAudioPreviewUrl('q/1', 'item-1', signal)
      expect(preview).toEqual({
        audioObjectKey: 'exam-media/questions/course-1/item-1.mp3',
        downloadUrl: 'https://r2.private/presigned-item-1',
        expiresAt: '2026-12-02T06:06:00Z',
      })
      expect(get).toHaveBeenCalledWith('/questions/q%2F1/audio-preview-url', {
        params: { itemId: 'item-1' },
        signal,
      })
    })

    it('normalizes v4.1 items, audioObjectKey, hasAudio and slotId filter in questionService & examPreparationService', async () => {
      const get = vi
        .spyOn(apiClient, 'get')
        .mockResolvedValueOnce({
          data: {
            id: 'q-1',
            courseId: 'course-1',
            courseCode: 'PEN401',
            rubricId: 'rub-1',
            title: 'Case Study 1',
            content: 'Read the passage carefully.',
            difficulty: 'medium',
            bloomLevel: 'Analyze',
            source: 'manual',
            approvalStatus: 'APPROVED',
            archetypeCode: 'STIMULUS_MULTI_ORAL',
            audioObjectKey: 'exam-media/questions/course-1/clip.mp3',
            hasAudio: true,
            authoringConfigJson: '{"minWords":150}',
            itemCount: 2,
            items: [
              {
                id: 'item-2',
                orderIndex: 2,
                promptText: 'Câu con 2',
                expectedAnswer: 'Đáp án 2',
                scoringNotes: 'Ghi chú 2',
                internalWeight: 2,
                promptTtsAudioKey: null,
              },
              {
                id: 'item-1',
                orderIndex: 1,
                promptText: 'Câu con 1',
                expectedAnswer: 'Đáp án 1',
                scoringNotes: null,
                internalWeight: 1,
                promptTtsAudioKey: null,
              },
            ],
            keyPoints: [],
            isActive: true,
            createdAt: '2026-12-02T00:00:00Z',
            rubric: { id: 'rub-1', name: 'Rubric', description: null, totalMaxScore: 10, criteria: [] },
          },
        } as never)
        .mockResolvedValueOnce({
          data: {
            structureId: 'struct-1',
            courseId: 'course-1',
            courseCode: 'PEN401',
            requiredSetCount: 4,
            yellowThresholdPercent: 70,
            totalAvailable: 1,
            yellowCount: 0,
            items: [
              {
                questionId: 'q-1',
                sourceQuestionId: null,
                title: 'Case Study 1',
                archetypeCode: 'STIMULUS_MULTI_ORAL',
                hasAudio: true,
                itemCount: 2,
                usedCount: 0,
                maxUses: 2,
                remainingUses: 2,
                canSelect: true,
                disabledReason: null,
              },
            ],
          },
        } as never)

      const detail = await questionService.getQuestionById('q-1')
      expect(detail.archetypeCode).toBe('STIMULUS_MULTI_ORAL')
      expect(detail.hasAudio).toBe(true)
      expect(detail.itemCount).toBe(2)
      expect(detail.items?.map((item) => item.id)).toEqual(['item-1', 'item-2'])

      const available = await examPreparationService.availableQuestionsWithMeta(
        'struct-1',
        'sess-1',
        undefined,
        undefined,
        { slotId: 'slot-1' },
      )
      expect(get).toHaveBeenNthCalledWith(
        2,
        '/official-exams/structures/struct-1/available-questions',
        expect.objectContaining({
          params: expect.objectContaining({ slotId: 'slot-1' }),
        }),
      )
      expect(available.items[0]).toMatchObject({
        questionId: 'q-1',
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        hasAudio: true,
        itemCount: 2,
      })
    })
  })

  describe('kioskExamService & officialExamService v4.1 runtime, evidence & scorecard', () => {
    it('calls completeSlot, consumeAudioPlay, saveWritingDraft, refreshMediaUrls and TEXT_WRITING submitQuestionAnswer', async () => {
      const headers = { deviceId: 'BYOD-01', kioskSessionToken: 'tok-1' }
      const signal = new AbortController().signal

      const post = vi
        .spyOn(apiClient, 'post')
        .mockResolvedValueOnce({
          data: {
            ticketId: 't-1',
            completedSlot: {
              slotStateId: 'ss-1',
              sectionStateId: 'secst-1',
              slotId: 'slot-1',
              sectionId: 'sec-1',
              slotOrderInSection: 1,
              status: 'COMPLETED',
              allocatedSeconds: 180,
              carryOverSeconds: 0,
              startedAt: '2026-12-02T06:00:00Z',
              deadlineUtc: '2026-12-02T06:03:00Z',
              completedAt: '2026-12-02T06:02:25Z',
              completionReason: 'MANUAL_NEXT',
              unusedSecondsCarriedOut: 35,
              remainingSeconds: 0,
              audioPlayCount: 1,
              maxAudioPlays: 2,
              remainingAudioPlays: 1,
              lastAudioPlayedAt: '2026-12-02T06:00:20Z',
            },
            nextSlot: {
              slotStateId: 'ss-2',
              sectionStateId: 'secst-1',
              slotId: 'slot-2',
              sectionId: 'sec-1',
              slotOrderInSection: 2,
              status: 'IN_PROGRESS',
              allocatedSeconds: 180,
              carryOverSeconds: 35,
              startedAt: '2026-12-02T06:02:25Z',
              deadlineUtc: '2026-12-02T06:06:00Z',
              completedAt: null,
              completionReason: null,
              unusedSecondsCarriedOut: 0,
              remainingSeconds: 215,
              audioPlayCount: 0,
              maxAudioPlays: null,
              remainingAudioPlays: null,
              lastAudioPlayedAt: null,
            },
            unusedSecondsCarriedOver: 35,
            activeSlotId: 'slot-2',
            activeSectionId: 'sec-1',
            allSlotsInSectionFinished: false,
            serverUtcNow: '2026-12-02T06:02:25Z',
            sectionStates: [],
            slotStates: [],
          },
        } as never)
        .mockResolvedValueOnce({
          data: {
            ticketId: 't-1',
            slotId: 'slot-1',
            audioPlayCount: 2,
            maxAudioPlays: 2,
            remainingAudioPlays: 0,
            lastAudioPlayedAt: '2026-12-02T06:02:11Z',
          },
        } as never)
        .mockResolvedValueOnce({
          data: {
            ticketId: 't-1',
            serverUtcNow: '2026-12-02T06:05:00Z',
            mediaPreCache: [
              {
                questionId: 'q-1',
                questionItemId: null,
                mediaKind: 'STIMULUS_AUDIO',
                objectKey: 'exam-media/questions/c1/a.mp3',
                downloadUrl: 'https://r2.private/media-1',
                expiresAt: '2026-12-02T06:10:00Z',
              },
            ],
          },
        } as never)
        .mockResolvedValueOnce({
          data: {
            objectKey: 'official-exams/s/t/01_SE170001_Q01_I02_F0.webm',
            fileName: '01_SE170001_Q01_I02_F0.webm',
            uploadUrl: 'https://r2.private/put-1',
            expiresAt: '2026-12-02T06:10:00Z',
            requiredHeaders: { 'Content-Type': 'audio/webm' },
          },
        } as never)

      const put = vi
        .spyOn(apiClient, 'put')
        .mockResolvedValueOnce({
          data: {
            submissionId: 'sub-draft-1',
            ticketId: 't-1',
            questionId: 'q-writing',
            questionItemId: null,
            draftVersion: 4,
            wordCount: 248,
            savedAt: '2026-12-02T06:12:00Z',
            idempotentReplay: false,
          },
        } as never)
        .mockResolvedValueOnce({
          data: {
            submissionId: 'sub-draft-1',
            ticketId: 't-1',
            questionId: 'q-writing',
            questionItemId: null,
            followUpIndex: 0,
            audioObjectKey: null,
            audioHashSha256: null,
            writtenAnswerText: 'Essay final content.',
            status: 'RECORDED',
            canRequestFollowUp: false,
          },
        } as never)

      const slotDone = await kioskExamService.completeSlot(
        't-1',
        'slot-1',
        { reason: 'MANUAL_NEXT', confirmUnanswered: false },
        headers,
        signal,
      )
      expect(slotDone.unusedSecondsCarriedOver).toBe(35)
      expect(slotDone.activeSlotId).toBe('slot-2')
      expect(post).toHaveBeenNthCalledWith(
        1,
        '/official-exams/tickets/t-1/slots/slot-1/complete',
        { reason: 'MANUAL_NEXT', confirmUnanswered: false },
        expect.objectContaining({ timeout: 60_000, signal }),
      )

      const audioPlay = await kioskExamService.consumeAudioPlay(
        't-1',
        'slot-1',
        { clientAttemptId: 'attempt-1' },
        headers,
        signal,
      )
      expect(audioPlay.remainingAudioPlays).toBe(0)
      expect(post).toHaveBeenNthCalledWith(
        2,
        '/official-exams/tickets/t-1/slots/slot-1/consume-audio-play',
        { clientAttemptId: 'attempt-1' },
        expect.objectContaining({ timeout: 30_000, signal }),
      )

      const media = await kioskExamService.refreshMediaUrls('t-1', headers, signal)
      expect(media.mediaPreCache).toHaveLength(1)
      expect(media.mediaPreCache[0].mediaKind).toBe('STIMULUS_AUDIO')

      const auth = await kioskExamService.createQuestionAudioUploadAuthorization(
        't-1',
        'q-1',
        { followUpIndex: 0, questionItemId: 'item-2' },
        headers,
        signal,
      )
      expect(auth.fileName).toBe('01_SE170001_Q01_I02_F0.webm')

      const draft = await kioskExamService.saveWritingDraft(
        't-1',
        'q-writing',
        {
          questionItemId: null,
          writtenAnswerText: 'In modern software engineering...',
          draftVersion: 4,
          timeSpentSeconds: 620,
          contentHash: computeWritingContentHash('In modern software engineering...'),
        },
        headers,
        signal,
      )
      expect(draft.wordCount).toBe(248)
      expect(put).toHaveBeenNthCalledWith(
        1,
        '/official-exams/tickets/t-1/questions/q-writing/writing-draft',
        expect.objectContaining({ draftVersion: 4 }),
        expect.objectContaining({ timeout: 30_000, signal }),
      )

      const submittedText = await kioskExamService.submitQuestionAnswer(
        't-1',
        'q-writing',
        {
          followUpIndex: 0,
          questionItemId: null,
          audioObjectKey: null,
          audioHashSha256: null,
          writtenAnswerText: 'Essay final content.',
          draftVersion: 5,
          timeSpentSeconds: 700,
        },
        headers,
        signal,
      )
      expect(submittedText.writtenAnswerText).toBe('Essay final content.')
      expect(submittedText.audioHashSha256).toBe('')
    })

    it('normalizes v4.1 workstation question, mediaPreCache, slotStates, audit evidence sub-items and scorecard', async () => {
      vi.spyOn(apiClient, 'get')
        .mockResolvedValueOnce({
          data: {
            id: 't-1',
            shiftId: 'shift-1',
            shiftName: 'Ca 1',
            roomLab: 'Lab 301',
            startTime: '2026-12-02T06:00:00Z',
            endTime: '2026-12-02T07:00:00Z',
            shiftStatus: 'in_progress',
            sessionTitle: 'PEN401 FE',
            studentId: 'stu-1',
            seatNumber: 1,
            status: 'IN_PROGRESS',
            serverNowUtc: '2026-12-02T06:01:00Z',
            activeSlotId: 'slot-1',
            activeSlotDeadlineUtc: '2026-12-02T06:06:00Z',
            activeSlotRemainingSeconds: 300,
            sections: [
              {
                sectionId: 'sec-1',
                orderIndex: 1,
                title: 'Listening & Speaking',
                description: null,
                durationMinutes: 15,
                hasStrictSlotTimers: true,
                allowSlotCarryOver: true,
                questionIds: ['q-1'],
                slotIds: ['slot-1'],
              },
            ],
            slotStates: [
              {
                slotStateId: 'st-1',
                sectionStateId: 'secst-1',
                slotId: 'slot-1',
                sectionId: 'sec-1',
                slotOrderInSection: 1,
                status: 'IN_PROGRESS',
                allocatedSeconds: 300,
                carryOverSeconds: 0,
                startedAt: '2026-12-02T06:01:00Z',
                deadlineUtc: '2026-12-02T06:06:00Z',
                completedAt: null,
                completionReason: null,
                unusedSecondsCarriedOut: 0,
                remainingSeconds: 300,
                audioPlayCount: 1,
                maxAudioPlays: 2,
                remainingAudioPlays: 1,
                lastAudioPlayedAt: '2026-12-02T06:01:10Z',
              },
            ],
            mediaPreCache: [
              {
                questionId: 'q-1',
                questionItemId: null,
                mediaKind: 'STIMULUS_AUDIO',
                objectKey: 'exam-media/questions/c1/clip.mp3',
                downloadUrl: 'https://r2.private/clip',
                expiresAt: '2026-12-02T06:06:00Z',
              },
            ],
            questions: [
              {
                questionId: 'q-1',
                orderIndex: 1,
                title: 'Listening Part 2',
                content: 'Listen to the audio and answer.',
                bloomLevel: 'Understand',
                difficulty: 'medium',
                structureSlotId: 'slot-1',
                sectionId: 'sec-1',
                archetypeCode: 'STIMULUS_MULTI_ORAL',
                gradingMode: 'TRANSCRIPT_RUBRIC',
                durationSeconds: 300,
                prepSeconds: 20,
                minSubItems: 1,
                maxSubItems: 5,
                maxAudioPlays: 2,
                allowNotepad: true,
                keepStimulusVisible: true,
                audioObjectKey: 'exam-media/questions/c1/clip.mp3',
                audioPresignedUrl: 'https://r2.private/clip',
                audioPresignedExpiresAt: '2026-12-02T06:06:00Z',
                items: [
                  {
                    id: 'item-2',
                    orderIndex: 2,
                    promptText: 'Sub-question 2',
                    internalWeight: 2,
                    promptTtsAudioKey: null,
                    promptTtsPresignedUrl: null,
                    promptTtsPresignedExpiresAt: null,
                  },
                  {
                    id: 'item-1',
                    orderIndex: 1,
                    promptText: 'Sub-question 1',
                    internalWeight: 1,
                    promptTtsAudioKey: null,
                    promptTtsPresignedUrl: null,
                    promptTtsPresignedExpiresAt: null,
                  },
                ],
                savedWritingDraft: {
                  submissionId: 'sub-1',
                  questionId: 'q-1',
                  questionItemId: null,
                  writtenAnswerText: 'Saved text',
                  draftVersion: 2,
                  savedAt: '2026-12-02T06:01:00Z',
                },
              },
            ],
          },
        } as never)
        .mockResolvedValueOnce({
          data: [
            {
              ticketId: 't-1',
              studentCode: 'SE180001',
              fullName: 'Nguyễn Văn A',
              seatNumber: 1,
              status: 'AI_GRADED',
              isLocked: false,
              mainSubmissions: [
                {
                  submissionId: 'sub-item-2',
                  examQuestionId: 'q-1',
                  orderIndex: 1,
                  sectionOrderIndex: 1,
                  archetypeCode: 'STIMULUS_MULTI_ORAL',
                  gradingMode: 'TRANSCRIPT_RUBRIC',
                  questionItemId: 'item-2',
                  questionItemOrderIndex: 2,
                  questionItemPrompt: 'Sub-question 2',
                  questionItemWeight: 2,
                  questionItemExpectedAnswer: 'Expected 2',
                  questionItemScoringNotes: 'Partial credit for keyword X',
                  writtenAnswerText: null,
                  aiScore: 8,
                  finalScore: 8,
                },
                {
                  submissionId: 'sub-item-1',
                  examQuestionId: 'q-1',
                  orderIndex: 1,
                  sectionOrderIndex: 1,
                  archetypeCode: 'TEXT_WRITING',
                  gradingMode: 'TEXT_RUBRIC',
                  questionItemId: 'item-1',
                  questionItemOrderIndex: 1,
                  questionItemPrompt: 'Sub-question 1',
                  questionItemWeight: 1,
                  questionItemExpectedAnswer: 'Expected 1',
                  questionItemScoringNotes: null,
                  writtenAnswerText: 'Student essay response.',
                  aiScore: 9,
                  finalScore: 9,
                },
              ],
            },
          ],
        } as never)
        .mockResolvedValueOnce({
          data: {
            ticketId: 't-1',
            studentCode: 'SE180001',
            fullName: 'Nguyễn Văn A',
            courseCode: 'PEN401',
            status: 'PUBLISHED',
            isLocked: true,
            totalScore: 8.5,
            publishedAt: '2026-12-02T08:00:00Z',
            publishedBy: 'Phòng Khảo thí',
            studentAcknowledgementStatus: 'PENDING',
            detailedScorecard: [
              {
                questionId: 'q-1',
                score: 8.5,
                criteriaScores: [],
                archetypeCode: 'TEXT_WRITING',
                gradingMode: 'TEXT_RUBRIC',
                questionItemId: 'item-1',
                questionItemOrderIndex: 1,
                questionItemPrompt: 'Write an essay',
                questionItemWeight: 1,
                writtenAnswerText: 'Student essay response.',
              },
            ],
          },
        } as never)

      const ticket = await kioskExamService.getCurrentTicket()
      expect(ticket.activeSlotId).toBe('slot-1')
      expect(ticket.activeSlotRemainingSeconds).toBe(300)
      expect(ticket.sections?.[0]).toMatchObject({
        hasStrictSlotTimers: true,
        allowSlotCarryOver: true,
        slotIds: ['slot-1'],
      })
      expect(ticket.slotStates?.[0].remainingAudioPlays).toBe(1)
      expect(ticket.mediaPreCache?.[0].downloadUrl).toBe('https://r2.private/clip')
      expect(ticket.questions[0].items?.map((item) => item.id)).toEqual(['item-1', 'item-2'])
      expect(ticket.questions[0].savedWritingDraft?.draftVersion).toBe(2)

      const evidence = await officialExamService.getAuditEvidence('shift-1')
      expect(evidence[0].mainSubmissions?.map((s) => s.submissionId)).toEqual([
        'sub-item-1',
        'sub-item-2',
      ])
      expect(evidence[0].mainSubmissions?.[0]).toMatchObject({
        archetypeCode: 'TEXT_WRITING',
        gradingMode: 'TEXT_RUBRIC',
        writtenAnswerText: 'Student essay response.',
      })
      expect(evidence[0].mainSubmissions?.[1]).toMatchObject({
        questionItemExpectedAnswer: 'Expected 2',
        questionItemScoringNotes: 'Partial credit for keyword X',
      })

      const grade = await officialExamService.getStudentGrade('t-1')
      expect(grade.detailedScorecard[0]).toMatchObject({
        archetypeCode: 'TEXT_WRITING',
        gradingMode: 'TEXT_RUBRIC',
        questionItemId: 'item-1',
        questionItemOrderIndex: 1,
        questionItemPrompt: 'Write an essay',
        questionItemWeight: 1,
        writtenAnswerText: 'Student essay response.',
      })
    })

    it('Red-Team: preserves submittedQuestionItemIds across kioskExamService.getCurrentTicket, kioskExamService.getTicketState and officialExamService.getCurrentTicket (camelCase, PascalCase, null & duplicates)', async () => {
      const baseTicketPayload = {
        id: 't-sub-1',
        shiftId: 'shift-1',
        shiftName: 'Ca 1',
        roomLab: 'Lab 301',
        startTime: '2026-12-02T06:00:00Z',
        endTime: '2026-12-02T07:00:00Z',
        shiftStatus: 'in_progress',
        sessionTitle: 'PEN401 FE',
        studentId: 'stu-1',
        seatNumber: 1,
        status: 'IN_PROGRESS',
        serverNowUtc: '2026-12-02T06:05:00Z',
        questions: [],
      }

      vi.spyOn(apiClient, 'get')
        .mockResolvedValueOnce({
          data: {
            ...baseTicketPayload,
            submittedQuestionItemIds: ['item-1', 'item-2'],
          },
        } as never)
        .mockResolvedValueOnce({
          data: {
            ticketId: 't-sub-1',
            shiftId: 'shift-1',
            status: 'IN_PROGRESS',
            SubmittedQuestionItemIds: [' item-1 ', 'item-2', 'item-1', '', '   ', null, 42],
          },
        } as never)
        .mockResolvedValueOnce({
          data: {
            ticketId: 't-sub-1',
            shiftId: 'shift-1',
            status: 'IN_PROGRESS',
            submittedQuestionItemIds: null,
          },
        } as never)
        .mockResolvedValueOnce({
          data: {
            ...baseTicketPayload,
            SubmittedQuestionItemIds: ['item-2', ' item-3 ', 'item-2'],
          },
        } as never)

      const kioskTicket = await kioskExamService.getCurrentTicket()
      expect(kioskTicket.submittedQuestionItemIds).toEqual(['item-1', 'item-2'])

      const pascalState = await kioskExamService.getTicketState('t-sub-1')
      expect(pascalState.submittedQuestionItemIds).toEqual(['item-1', 'item-2'])

      const nullState = await kioskExamService.getTicketState('t-sub-1')
      expect(nullState.submittedQuestionItemIds).toBeUndefined()

      const workstationTicket = await officialExamService.getCurrentTicket()
      expect(workstationTicket.submittedQuestionItemIds).toEqual(['item-2', 'item-3'])
    })
  })

  describe('lib/writingDraftStore.ts', () => {
    it('computes deterministic hashes and saves, loads, lists, deletes and clears writing drafts with fallback storage', async () => {
      const hashA = computeWritingContentHash('Essay paragraph 1')
      const hashASame = computeWritingContentHash('Essay paragraph 1')
      const hashB = computeWritingContentHash('Essay paragraph 2')
      expect(hashA).toBe(hashASame)
      expect(hashA).not.toBe(hashB)
      expect(hashA).toMatch(/^[0-9a-f]{16}$/)

      expect(buildWritingDraftKey('t-1', 'q-1', null)).toBe('t-1:q-1:root')
      expect(buildWritingDraftKey('t-1', 'q-1', 'item-1')).toBe('t-1:q-1:item-1')

      const savedRoot = await saveWritingDraftLocal({
        ticketId: 't-1',
        questionId: 'q-1',
        questionItemId: null,
        writtenAnswerText: 'Draft root v1',
        draftVersion: 1,
        timeSpentSeconds: 90,
      })
      await saveWritingDraftLocal({
        ticketId: 't-1',
        questionId: 'q-1',
        questionItemId: 'item-1',
        writtenAnswerText: 'Draft item v2',
        draftVersion: 2,
        timeSpentSeconds: 120,
      })

      expect(savedRoot.contentHash).toBe(computeWritingContentHash('Draft root v1'))
      const loadedRoot = await loadWritingDraftLocal('t-1', 'q-1', null)
      expect(loadedRoot?.writtenAnswerText).toBe('Draft root v1')
      expect(loadedRoot?.draftVersion).toBe(1)

      const listed = await listWritingDraftsForTicketLocal('t-1')
      expect(listed).toHaveLength(2)

      await deleteWritingDraftLocal('t-1', 'q-1', null)
      expect(await loadWritingDraftLocal('t-1', 'q-1', null)).toBeNull()
      expect(await listWritingDraftsForTicketLocal('t-1')).toHaveLength(1)

      await clearWritingDraftsForTicketLocal('t-1')
      expect(await listWritingDraftsForTicketLocal('t-1')).toEqual([])
    })
  })

  describe('lib/examPreparation.ts v4.1 error code translator', () => {
    it('extracts and translates v4.1 error codes from extensions, ProblemDetails type URIs, and prefixes', () => {
      expect(
        extractMf04ErrorCode({
          type: 'https://oralexam.fpt.edu.vn/errors/audio-play-limit-exceeded',
        }),
      ).toBe('AUDIO_PLAY_LIMIT_EXCEEDED')
      expect(
        extractMf04ErrorCode({
          extensions: { errorCode: 'SLOT_DAG_CYCLE_OR_BACKWARD_REF' },
        }),
      ).toBe('SLOT_DAG_CYCLE_OR_BACKWARD_REF')
      expect(
        extractMf04ErrorCode({
          type: 'https://oralexam.fpt.edu.vn/errors/stale-draft-version',
        }),
      ).toBe('STALE_DRAFT_VERSION')

      expect(
        translateMf04V4Error({
          type: 'https://oralexam.fpt.edu.vn/errors/slot-locked',
          detail: 'SLOT_LOCKED',
        }),
      ).toBe(MF04_V4_ERROR_MESSAGES.SLOT_LOCKED)

      expect(
        preparationError({
          detail: 'SLOT_TIMER_EXCEEDS_SECTION_DURATION: Tổng thời lượng vị trí vượt quá 15 phút.',
        }),
      ).toBe('Tổng thời lượng vị trí vượt quá 15 phút.')

      expect(
        preparationError({
          extensions: { errorCode: 'QUESTION_TYPE_ARCHETYPE_IN_USE' },
          detail: '',
        }),
      ).toBe(MF04_V4_ERROR_MESSAGES.QUESTION_TYPE_ARCHETYPE_IN_USE)
    })

    it('Red-Team: extracts errorCode from extensions, problem.extensions, response.data.extensions, data.extensions and kebab-case type URIs', () => {
      const slugCases: Array<[string, string]> = [
        ['audio-play-limit-exceeded', 'AUDIO_PLAY_LIMIT_EXCEEDED'],
        ['slot-locked', 'SLOT_LOCKED'],
        ['section-locked', 'SECTION_LOCKED'],
        ['unanswered-questions-in-slot', 'UNANSWERED_QUESTIONS_IN_SLOT'],
        ['slot-not-started', 'SLOT_NOT_STARTED'],
        ['slot-not-timed-out', 'SLOT_NOT_TIMED_OUT'],
        ['slot-audio-not-configured', 'SLOT_AUDIO_NOT_CONFIGURED'],
        ['stale-draft-version', 'STALE_DRAFT_VERSION'],
        ['writing-not-allowed-for-slot', 'WRITING_NOT_ALLOWED_FOR_SLOT'],
      ]

      for (const [slug, expectedCode] of slugCases) {
        expect(
          extractMf04ErrorCode({
            type: `https://oralexam.fpt.edu.vn/errors/${slug}`,
          }),
        ).toBe(expectedCode)
        expect(mapMf04ErrorMessage(expectedCode)).toBe(MF04_V4_ERROR_MESSAGES[expectedCode])
      }

      expect(
        extractMf04ErrorCode({
          response: { data: { extensions: { errorCode: 'SLOT_AUDIO_NOT_CONFIGURED' } } },
        }),
      ).toBe('SLOT_AUDIO_NOT_CONFIGURED')
      expect(
        extractMf04ErrorCode({
          problem: { extensions: { errorCode: 'UNANSWERED_QUESTIONS_IN_SLOT' } },
        }),
      ).toBe('UNANSWERED_QUESTIONS_IN_SLOT')
      expect(
        extractMf04ErrorCode({
          data: { extensions: { errorCode: 'SLOT_NOT_TIMED_OUT' } },
        }),
      ).toBe('SLOT_NOT_TIMED_OUT')
      expect(
        mapMf04ErrorMessage({
          response: { data: { extensions: { errorCode: 'SLOT_AUDIO_NOT_CONFIGURED' }, detail: '' } },
        }),
      ).toBe(MF04_V4_ERROR_MESSAGES.SLOT_AUDIO_NOT_CONFIGURED)
    })
  })

  describe('Red-Team security & shared guards (sanitizeSafeMediaUrl, resolveEffectiveSubMaxPoints, clearDraftsForOtherUsers)', () => {
    it('blocks dangerous schemes, control chars, protocol-relative URLs and default blob:, while permitting https/http/same-origin and explicit blob:', () => {
      expect(sanitizeSafeMediaUrl('javascript:alert(1)')).toBeNull()
      expect(sanitizeSafeMediaUrl('JAVASCRIPT:alert(1)')).toBeNull()
      expect(sanitizeSafeMediaUrl('data:audio/mp3;base64,SUQzAw==')).toBeNull()
      expect(sanitizeSafeMediaUrl('file:///etc/passwd')).toBeNull()
      expect(sanitizeSafeMediaUrl('vbscript:msgbox(1)')).toBeNull()
      expect(sanitizeSafeMediaUrl('ftp://files.example/a.mp3')).toBeNull()
      expect(sanitizeSafeMediaUrl('//evil.com/a.mp3')).toBeNull()
      expect(sanitizeSafeMediaUrl('/\\evil.com/a.mp3')).toBeNull()
      expect(sanitizeSafeMediaUrl('https://r2.example/a.mp3\nX-Injected: 1')).toBeNull()
      expect(sanitizeSafeMediaUrl('   ')).toBeNull()
      expect(sanitizeSafeMediaUrl(null)).toBeNull()

      const sameOriginBlobUrl = `blob:${window.location.origin}/1234-5678`
      expect(sanitizeSafeMediaUrl(sameOriginBlobUrl)).toBeNull()
      expect(sanitizeSafeMediaUrl(sameOriginBlobUrl, { allowBlob: true })).toBe(sameOriginBlobUrl)

      // Wave 1 hardening: C1 controls, bare '/', backslashes, missing '//', embedded creds, unsafe/cross-origin blob
      expect(sanitizeSafeMediaUrl('https://r2.example/a.mp3\u0085')).toBeNull()
      expect(sanitizeSafeMediaUrl('/')).toBeNull()
      expect(sanitizeSafeMediaUrl('/api/v1\\evil')).toBeNull()
      expect(sanitizeSafeMediaUrl('https://r2.example/a\\b.mp3')).toBeNull()
      expect(sanitizeSafeMediaUrl('https:r2.example/a.mp3')).toBeNull()
      expect(sanitizeSafeMediaUrl('https://user:pass@r2.example/a.mp3')).toBeNull()
      expect(sanitizeSafeMediaUrl('blob:javascript:alert(1)', { allowBlob: true })).toBeNull()
      expect(
        sanitizeSafeMediaUrl('blob:data:audio/mp3;base64,SUQz', { allowBlob: true }),
      ).toBeNull()
      expect(sanitizeSafeMediaUrl('blob:null/1234-5678', { allowBlob: true })).toBeNull()
      expect(
        sanitizeSafeMediaUrl('blob:https://evil.example/1234-5678', { allowBlob: true }),
      ).toBeNull()

      expect(
        sanitizeSafeMediaUrl('https://r2.private/media.mp3?X-Amz-Signature=abc%2F123'),
      ).toBe('https://r2.private/media.mp3?X-Amz-Signature=abc%2F123')
      expect(sanitizeSafeMediaUrl('http://127.0.0.1:5000/uploads/clip.mp3')).toBe(
        'http://127.0.0.1:5000/uploads/clip.mp3',
      )
      expect(sanitizeSafeMediaUrl('/api/v1/questions/123/audio')).toBe(
        '/api/v1/questions/123/audio',
      )
    })

    it('guards against double-counting parentMaxPoints across sub-items in resolveEffectiveSubMaxPoints', () => {
      // Sub-items echo parentMaxPoints (4.0) across 2 items -> split safely to 2.0
      expect(resolveEffectiveSubMaxPoints(4, 4, 2)).toBe(2)
      // Sub-item already carries its scaled share (1.5 < 4.0) -> preserve 1.5
      expect(resolveEffectiveSubMaxPoints(4, 1.5, 2)).toBe(1.5)
      // Single item receives full parent maxPoints
      expect(resolveEffectiveSubMaxPoints(4, 4, 1)).toBe(4)
      // Weighted split via options
      expect(
        resolveEffectiveSubMaxPoints(6, 6, 3, {
          siblingWeights: [1, 2, 1],
          itemIndex: 1,
        }),
      ).toBe(3)
      // Small-score precision: 0.1 * 1 / 10 = 0.01 must pick scaled (1), NOT unscaled (2)
      expect(
        resolveEffectiveSubMaxPoints(2, 2, 2, {
          rawScore: 0.1,
          weightedScore: 0.01,
        }),
      ).toBe(1)
      // Missing values return null
      expect(resolveEffectiveSubMaxPoints(null, null, 2)).toBeNull()

      // Group wrapper preserves weighted split across sibling submissions
      const group = [
        {
          submissionId: 's-1',
          examQuestionId: 'q-1',
          questionItemId: 'i-1',
          questionItemWeight: 1,
          maxPoints: 6,
          finalScore: 8,
          weightedFinalScore: 1.2,
        },
        {
          submissionId: 's-2',
          examQuestionId: 'q-1',
          questionItemId: 'i-2',
          questionItemWeight: 3,
          maxPoints: 6,
          finalScore: 8,
          weightedFinalScore: 3.6,
        },
      ]
      expect(resolveSubItemMaxPointsFromGroup(group[0], group)).toBe(1.5)
      expect(resolveSubItemMaxPointsFromGroup(group[1], group)).toBe(4.5)

      // Guard: items missing both examQuestionId and questionId must NOT be merged together
      const orphanItems = [
        { submissionId: 'o-1', questionItemId: 'item-a', maxPoints: 4 },
        { submissionId: 'o-2', questionItemId: 'item-b', maxPoints: 4 },
      ]
      expect(resolveSubItemMaxPointsFromGroup(orphanItems[0], orphanItems)).toBe(4)

      // Strict score-pair matching: finalScore without weightedFinalScore must NOT cross-pair with weightedAiScore
      const crossPairGroup = [
        {
          submissionId: 'cp-1',
          examQuestionId: 'q-cp',
          questionItemId: 'i-1',
          questionItemWeight: 1,
          maxPoints: 4,
          finalScore: 5,
          weightedFinalScore: null,
          aiScore: 8,
          weightedAiScore: 1.6,
        },
        {
          submissionId: 'cp-2',
          examQuestionId: 'q-cp',
          questionItemId: 'i-2',
          questionItemWeight: 1,
          maxPoints: 4,
          finalScore: 6,
          weightedFinalScore: null,
          aiScore: 8,
          weightedAiScore: 1.6,
        },
      ]
      expect(resolveSubItemMaxPointsFromGroup(crossPairGroup[0], crossPairGroup)).toBe(2)

      // Follow-up bypass: when sameMaxAcrossSiblings & followUps exist, prefer candidateScaled
      const followUpGroup = [
        {
          submissionId: 'fu-1',
          examQuestionId: 'q-fu',
          questionItemId: 'i-1',
          questionItemWeight: 1,
          maxPoints: 4,
          finalScore: 5,
          weightedFinalScore: 2.0,
          followUps: [{ submissionId: 'fu-child-1' }],
        },
        {
          submissionId: 'fu-2',
          examQuestionId: 'q-fu',
          questionItemId: 'i-2',
          questionItemWeight: 1,
          maxPoints: 4,
          finalScore: 5,
          weightedFinalScore: 1.0,
        },
      ]
      expect(resolveSubItemMaxPointsFromGroup(followUpGroup[0], followUpGroup)).toBe(2)

      // Partial submission (1/N sub-items): infer true sub maxPoints from matched (rawScore, weightedScore)
      const partialSingle = [
        {
          submissionId: 'p-1',
          examQuestionId: 'q-partial',
          questionItemId: 'i-1',
          maxPoints: 6,
          aiScore: 8,
          weightedAiScore: 1.6,
        },
      ]
      expect(resolveSubItemMaxPointsFromGroup(partialSingle[0], partialSingle)).toBe(2)
    })

    it('clearDraftsForOtherUsers removes drafts of other users, legacy drafts and corrupt JSON entries while keeping current user drafts', async () => {
      await saveWritingDraftLocal({
        userId: 'student-a',
        ticketId: 't-a',
        questionId: 'q-1',
        questionItemId: null,
        writtenAnswerText: 'Bài làm của sinh viên A',
        draftVersion: 1,
        timeSpentSeconds: 60,
      })
      await saveDraft(
        {
          ticketId: 't-b',
          questionId: 'q-1',
          questionItemId: null,
          writtenAnswerText: 'Bài làm của sinh viên B',
          draftVersion: 1,
          timeSpentSeconds: 45,
        },
        'student-b',
      )
      await saveWritingDraftLocal({
        ticketId: 't-legacy',
        questionId: 'q-1',
        questionItemId: null,
        writtenAnswerText: 'Bản nháp cũ không có userId',
        draftVersion: 1,
        timeSpentSeconds: 30,
      })
      localStorage.setItem('oralexam.writingDraft.v1:t-corrupt:q-1:root', '{invalid-json')

      // userId filter prevents loading another student's draft
      expect(await loadWritingDraftLocal('t-b', 'q-1', null, 'student-a')).toBeNull()
      expect(await listWritingDraftsForTicketLocal('t-b', 'student-a')).toEqual([])

      await clearDraftsForOtherUsers('student-a')

      expect((await loadWritingDraftLocal('t-a', 'q-1', null, 'student-a'))?.writtenAnswerText).toBe(
        'Bài làm của sinh viên A',
      )
      expect(await loadWritingDraftLocal('t-b', 'q-1', null)).toBeNull()
      expect(await loadWritingDraftLocal('t-legacy', 'q-1', null)).toBeNull()
      expect(localStorage.getItem('oralexam.writingDraft.v1:t-corrupt:q-1:root')).toBeNull()

      await clearTicketDrafts('t-a')
      expect(await loadWritingDraftLocal('t-a', 'q-1', null)).toBeNull()
    })

    it('Wave 1 hardening: writingDraftStore pickNewerDraft, NaN/Infinity guard, IDB tx.oncomplete commit wait, single-tx cursor clear & FIFO queue', async () => {
      const older = {
        key: 't-1:q-1:root',
        userId: 'stu-1',
        ticketId: 't-1',
        questionId: 'q-1',
        questionItemId: null,
        writtenAnswerText: 'Old v1',
        draftVersion: 1,
        contentHash: computeWritingContentHash('Old v1'),
        timeSpentSeconds: 10,
        updatedAt: '2026-12-02T06:00:00Z',
      }
      const newerByVersion = {
        ...older,
        writtenAnswerText: 'New v2',
        draftVersion: 2,
        updatedAt: '2026-12-02T05:59:00Z',
      }
      const newerByTime = {
        ...older,
        writtenAnswerText: 'Newer timestamp v1',
        draftVersion: 1,
        updatedAt: '2026-12-02T06:05:00Z',
      }
      expect(pickNewerDraft(older, newerByVersion)?.writtenAnswerText).toBe('New v2')
      expect(pickNewerDraft(older, newerByTime)?.writtenAnswerText).toBe('Newer timestamp v1')

      // NaN / Infinity sanitization
      const sanitized = await saveWritingDraftLocal({
        userId: 'stu-1',
        ticketId: 't-nan',
        questionId: 'q-1',
        writtenAnswerText: 'Check numbers',
        draftVersion: Number.NaN,
        timeSpentSeconds: Number.POSITIVE_INFINITY,
        syncedToServerVersion: Number.NEGATIVE_INFINITY,
      })
      expect(sanitized.draftVersion).toBe(0)
      expect(sanitized.timeSpentSeconds).toBe(0)
      expect(sanitized.syncedToServerVersion).toBe(0)

      // Fake IndexedDB verifying: (1) readwrite waits for tx.oncomplete, (2) stale IDB does NOT clobber newer sessionStorage, (3) clearDraftsForOtherUsers uses 1 readwrite cursor tx
      const idbStore = new Map<string, Record<string, unknown>>()
      idbStore.set('t-fresh:q-1:root', {
        key: 't-fresh:q-1:root',
        userId: 'stu-1',
        ticketId: 't-fresh',
        questionId: 'q-1',
        questionItemId: null,
        writtenAnswerText: 'Stale IDB v1',
        draftVersion: 1,
        contentHash: computeWritingContentHash('Stale IDB v1'),
        timeSpentSeconds: 10,
        updatedAt: '2026-12-02T06:00:00Z',
      })
      idbStore.set('t-other:q-1:root', {
        key: 't-other:q-1:root',
        userId: 'stu-2',
        ticketId: 't-other',
        questionId: 'q-1',
        questionItemId: null,
        writtenAnswerText: 'Other user IDB',
        draftVersion: 1,
        contentHash: computeWritingContentHash('Other user IDB'),
        timeSpentSeconds: 10,
        updatedAt: '2026-12-02T06:00:00Z',
      })

      let readwriteTxCount = 0
      let pendingPutComplete: (() => void) | null = null
      let holdNextPutCommit = false

      const fakeIndexedDb = {
        open: () => {
          const openReq: Record<string, unknown> = {
            result: {
              objectStoreNames: { contains: () => true },
              close: () => undefined,
              transaction: (_name: string, mode: IDBTransactionMode) => {
                if (mode === 'readwrite') readwriteTxCount += 1
                const tx: Record<string, unknown> = {}
                const fireComplete = () => {
                  const handler = tx.oncomplete as (() => void) | undefined
                  handler?.()
                }
                const store = {
                  put: (record: { key: string }) => {
                    const req: Record<string, unknown> = {}
                    queueMicrotask(() => {
                      idbStore.set(record.key, record as unknown as Record<string, unknown>)
                      req.result = record.key
                      ;(req.onsuccess as (() => void) | undefined)?.()
                      if (holdNextPutCommit) {
                        holdNextPutCommit = false
                        pendingPutComplete = fireComplete
                      } else {
                        queueMicrotask(fireComplete)
                      }
                    })
                    return req
                  },
                  get: (key: string) => {
                    const req: Record<string, unknown> = {}
                    queueMicrotask(() => {
                      req.result = idbStore.get(key)
                      ;(req.onsuccess as (() => void) | undefined)?.()
                    })
                    return req
                  },
                  getAll: () => {
                    const req: Record<string, unknown> = {}
                    queueMicrotask(() => {
                      req.result = Array.from(idbStore.values())
                      ;(req.onsuccess as (() => void) | undefined)?.()
                    })
                    return req
                  },
                  delete: (key: string) => {
                    const req: Record<string, unknown> = {}
                    queueMicrotask(() => {
                      idbStore.delete(key)
                      ;(req.onsuccess as (() => void) | undefined)?.()
                      queueMicrotask(fireComplete)
                    })
                    return req
                  },
                  clear: () => {
                    const req: Record<string, unknown> = {}
                    queueMicrotask(() => {
                      idbStore.clear()
                      ;(req.onsuccess as (() => void) | undefined)?.()
                      queueMicrotask(fireComplete)
                    })
                    return req
                  },
                  openCursor: () => {
                    const req: Record<string, unknown> = {}
                    const entries = Array.from(idbStore.entries())
                    let idx = 0
                    const step = () => {
                      if (idx >= entries.length) {
                        req.result = null
                        ;(req.onsuccess as (() => void) | undefined)?.()
                        queueMicrotask(fireComplete)
                        return
                      }
                      const [entryKey, entryVal] = entries[idx]
                      idx += 1
                      req.result = {
                        key: entryKey,
                        value: entryVal,
                        delete: () => {
                          idbStore.delete(entryKey)
                        },
                        continue: () => {
                          queueMicrotask(step)
                        },
                      }
                      ;(req.onsuccess as (() => void) | undefined)?.()
                    }
                    queueMicrotask(step)
                    return req
                  },
                }
                tx.objectStore = () => store
                return tx
              },
            },
          }
          queueMicrotask(() => {
            ;(openReq.onsuccess as (() => void) | undefined)?.()
          })
          return openReq
        },
      }

      vi.stubGlobal('indexedDB', fakeIndexedDb)
      try {
        // Put newer v2 in sessionStorage -> loadWritingDraftLocal must NOT let stale IDB v1 overwrite it
        sessionStorage.setItem(
          'oralexam.writingDraft.v1:t-fresh:q-1:root',
          JSON.stringify({
            key: 't-fresh:q-1:root',
            userId: 'stu-1',
            ticketId: 't-fresh',
            questionId: 'q-1',
            questionItemId: null,
            writtenAnswerText: 'Fresh sessionStorage v2',
            draftVersion: 2,
            contentHash: computeWritingContentHash('Fresh sessionStorage v2'),
            timeSpentSeconds: 30,
            updatedAt: '2026-12-02T06:02:00Z',
          }),
        )
        const loaded = await loadWritingDraftLocal('t-fresh', 'q-1', null, 'stu-1')
        expect(loaded?.writtenAnswerText).toBe('Fresh sessionStorage v2')
        expect(loaded?.draftVersion).toBe(2)

        // Verify readwrite waits for tx.oncomplete (not just request.onsuccess)
        holdNextPutCommit = true
        let saveResolved = false
        const savePromise = saveWritingDraftLocal({
          userId: 'stu-1',
          ticketId: 't-commit',
          questionId: 'q-1',
          writtenAnswerText: 'Commit check',
          draftVersion: 1,
          timeSpentSeconds: 12,
        }).then((rec) => {
          saveResolved = true
          return rec
        })
        await new Promise((resolve) => setTimeout(resolve, 15))
        expect(saveResolved).toBe(false)
        expect(pendingPutComplete).not.toBeNull()
        ;(pendingPutComplete as (() => void) | null)?.()
        await savePromise
        expect(saveResolved).toBe(true)

        // Verify clearDraftsForOtherUsers uses 1 atomic readwrite cursor tx in IDB
        const txBeforeClear = readwriteTxCount
        await clearDraftsForOtherUsers('stu-1')
        expect(readwriteTxCount - txBeforeClear).toBe(1)
        expect(idbStore.has('t-other:q-1:root')).toBe(false)
        expect(idbStore.has('t-commit:q-1:root')).toBe(true)
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it('Wave 1 hardening: examPreparation 6 new v2.0 codes, AxiosError message suppression, prefix —/–, uploadQuestionAudio fail-fast 422, slotStates section order, scorecard submissionId & paper normalization', async () => {
      // 1. All 6 newly added Contract v2.0 error codes + em-dash/en-dash prefix + AxiosError suppression
      const newCodes = [
        'COURSE_ID_REQUIRED',
        'INVALID_AUDIO_OBJECT_KEY',
        'STORAGE_UNAVAILABLE',
        'QUESTION_ITEM_REQUIRED',
        'QUESTION_ITEM_INVALID',
        'INVALID_DRAFT_VERSION',
      ] as const
      for (const code of newCodes) {
        expect(MF04_V4_ERROR_MESSAGES[code]).toBeTruthy()
        expect(mapMf04ErrorMessage(code)).toBe(MF04_V4_ERROR_MESSAGES[code])
      }
      expect(
        translateMf04V4Error({
          message: 'Request failed with status code 409',
          response: {
            status: 409,
            data: {
              type: 'https://oralexam.fpt.edu.vn/errors/audio-play-limit-exceeded',
              extensions: { errorCode: 'AUDIO_PLAY_LIMIT_EXCEEDED' },
            },
          },
        }),
      ).toBe(MF04_V4_ERROR_MESSAGES.AUDIO_PLAY_LIMIT_EXCEEDED)
      expect(
        translateMf04V4Error({
          detail: 'INVALID_DRAFT_VERSION — Phiên bản bản nháp phải từ 1 trở lên.',
        }),
      ).toBe('Phiên bản bản nháp phải từ 1 trở lên.')
      expect(
        translateMf04V4Error({
          detail: 'SLOT_LOCKED – Đã quá hạn nộp bài của vị trí.',
        }),
      ).toBe('Đã quá hạn nộp bài của vị trí.')

      // 2. questionService.uploadQuestionAudio fail-fast 422 COURSE_ID_REQUIRED & empty file.type fallback
      const postSpy = vi.spyOn(apiClient, 'post')
      const audioFileNoMime = new File(['bytes'], 'clip.mp3', { type: '' })
      await expect(questionService.uploadQuestionAudio(audioFileNoMime, '   ')).rejects.toMatchObject(
        {
          status: 422,
          errorCode: 'COURSE_ID_REQUIRED',
        },
      )
      expect(postSpy).not.toHaveBeenCalled()

      postSpy.mockResolvedValueOnce({
        data: {
          audioObjectKey: 'exam-media/questions/course-1/clip.mp3',
          previewUrl: 'https://r2.private/clip',
          expiresAt: '2026-12-02T06:05:00Z',
        },
      } as never)
      const uploadedNoMime = await questionService.uploadQuestionAudio(audioFileNoMime, 'course-1')
      expect(uploadedNoMime.contentType).toBe('application/octet-stream')

      // 3. kioskExamService preserves Section logical order (NEVER UUID localeCompare!) + mediaKind + isFinalized
      const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
        data: {
          id: 't-order-1',
          shiftId: 'shift-1',
          shiftName: 'Ca 1',
          roomLab: 'Lab 1',
          startTime: '2026-12-02T06:00:00Z',
          endTime: '2026-12-02T07:00:00Z',
          shiftStatus: 'in_progress',
          sessionTitle: 'PEN401 FE',
          studentId: 'stu-1',
          seatNumber: 1,
          status: 'IN_PROGRESS',
          serverNowUtc: '2026-12-02T06:01:00Z',
          sections: [
            {
              sectionId: 'ffff-sec-1',
              orderIndex: 1,
              title: 'Phần 1',
              durationMinutes: 10,
              questionIds: ['q-1'],
            },
            {
              sectionId: '0000-sec-2',
              orderIndex: 2,
              title: 'Phần 2',
              durationMinutes: 10,
              questionIds: ['q-2'],
            },
          ],
          slotStates: [
            {
              slotStateId: 'st-2',
              sectionStateId: 'ss-2',
              slotId: 'slot-s2-1',
              sectionId: '0000-sec-2',
              slotOrderInSection: 1,
              status: 'NOT_STARTED',
            },
            {
              slotStateId: 'st-1b',
              sectionStateId: 'ss-1',
              slotId: 'slot-s1-2',
              sectionId: 'ffff-sec-1',
              slotOrderInSection: 2,
              status: 'NOT_STARTED',
            },
            {
              slotStateId: 'st-1a',
              sectionStateId: 'ss-1',
              slotId: 'slot-s1-1',
              sectionId: 'ffff-sec-1',
              slotOrderInSection: 1,
              status: 'IN_PROGRESS',
            },
          ],
          mediaPreCache: [
            {
              questionId: 'q-1',
              questionItemId: 'item-1',
              mediaKind: 'item_tts_audio',
              objectKey: 'exam-media/questions/c1/tts.mp3',
              downloadUrl: 'https://r2.private/tts',
              expiresAt: '2026-12-02T06:06:00Z',
            },
            {
              questionId: 'q-2',
              questionItemId: null,
              mediaKind: 'UNKNOWN_KIND',
              objectKey: 'exam-media/questions/c1/stim.mp3',
              downloadUrl: 'https://r2.private/stim',
              expiresAt: '2026-12-02T06:06:00Z',
            },
          ],
          questions: [
            {
              questionId: 'q-1',
              orderIndex: 1,
              title: 'Essay',
              content: 'Write',
              bloomLevel: 'Apply',
              difficulty: 'medium',
              archetypeCode: 'TEXT_WRITING',
              savedWritingDraft: {
                submissionId: 'sub-w1',
                questionId: 'q-1',
                questionItemId: null,
                writtenAnswerText: 'Final essay',
                draftVersion: 3,
                savedAt: '2026-12-02T06:05:00Z',
                isFinalized: true,
              },
            },
          ],
        },
      } as never)

      const orderedTicket = await kioskExamService.getCurrentTicket()
      expect(orderedTicket.slotStates?.map((s) => s.slotId)).toEqual([
        'slot-s1-1',
        'slot-s1-2',
        'slot-s2-1',
      ])
      expect(orderedTicket.mediaPreCache?.map((m) => m.mediaKind)).toEqual([
        'ITEM_TTS_AUDIO',
        'STIMULUS_AUDIO',
      ])
      expect(orderedTicket.questions[0].savedWritingDraft?.isFinalized).toBe(true)

      // 4. examPreparationService.createPaper normalizes questions & trims whitespace audioObjectKey
      postSpy.mockResolvedValueOnce({
        data: {
          id: 'paper-1',
          structureId: 'struct-1',
          courseId: 'course-1',
          setCode: 'DE-01',
          status: 'DRAFT',
          questions: [
            {
              questionId: 'q-1',
              orderIndex: 1,
              title: 'Q1',
              audioObjectKey: '   ',
              items: [
                { id: 'i2', orderIndex: 2, promptText: 'P2', internalWeight: 1 },
                { id: 'i1', orderIndex: 1, promptText: 'P1', internalWeight: 1 },
              ],
            },
          ],
        },
      } as never)
      const createdPaper = await examPreparationService.createPaper({
        assignmentId: null,
        structureId: 'struct-1',
        courseId: 'course-1',
        setCode: 'DE-01',
        questionIds: ['q-1'],
      })
      expect(createdPaper.questions[0].audioObjectKey).toBeNull()
      expect(createdPaper.questions[0].hasAudio).toBeUndefined()
      expect(createdPaper.questions[0].items?.map((i) => i.id)).toEqual(['i1', 'i2'])

      // 5. officialExamService preserves scorecard submissionId & ExamSetQuestion v4.1 fields
      getSpy
        .mockResolvedValueOnce({
          data: {
            ticketId: 't-grade-1',
            studentCode: 'SE180001',
            fullName: 'SV Test',
            courseCode: 'PEN401',
            status: 'PUBLISHED',
            isLocked: true,
            totalScore: 8.5,
            publishedAt: '2026-12-02T08:00:00Z',
            publishedBy: 'EO',
            studentAcknowledgementStatus: 'PENDING',
            detailedScorecard: [
              {
                submissionId: 'sub-score-1',
                questionId: 'q-1',
                score: 8.5,
                criteriaScores: [],
              },
            ],
          },
        } as never)
        .mockResolvedValueOnce({
          data: [
            {
              id: 'set-1',
              structureId: 'struct-1',
              courseId: 'course-1',
              courseCode: 'PEN401',
              sessionId: null,
              createdBy: 'lec-1',
              setCode: 'DE-01',
              status: 'OFFICIAL',
              approvedBy: 'dh-1',
              reviewNotes: null,
              submittedAt: null,
              approvedAt: null,
              handedOverAt: null,
              generatedAt: '2026-12-02T06:00:00Z',
              isActive: true,
              questions: [
                {
                  questionId: 'q-1',
                  orderIndex: 1,
                  title: 'Listening',
                  content: 'Passage',
                  bloomLevel: 'Analyze',
                  difficulty: 'medium',
                  isDuplicate: false,
                  duplicateInSets: [],
                  archetypeCode: 'STIMULUS_MULTI_ORAL',
                  audioObjectKey: '  exam-media/questions/course-1/clip.mp3  ',
                  hasAudio: true,
                  itemCount: 2,
                  items: [
                    { id: 'it-2', orderIndex: 2, promptText: 'Second', internalWeight: 2 },
                    { id: 'it-1', orderIndex: 1, promptText: 'First', internalWeight: 1 },
                  ],
                },
              ],
            },
          ],
        } as never)

      const studentGrade = await officialExamService.getStudentGrade('t-grade-1')
      expect(studentGrade.detailedScorecard[0].submissionId).toBe('sub-score-1')

      const sets = await officialExamService.getExamSets({ courseId: 'course-1' })
      expect(sets[0].questions[0]).toMatchObject({
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        audioObjectKey: 'exam-media/questions/course-1/clip.mp3',
        hasAudio: true,
        itemCount: 2,
      })
      expect(sets[0].questions[0].items?.map((i) => i.id)).toEqual(['it-1', 'it-2'])
    })

    it('Wave 2-Sync: prioritizes effectiveMaxPoints, normalizes isFinalized/isSubmitted, and translates 6 new BE machine codes', async () => {
      // 1. effectiveMaxPoints priority #1 in resolveSubItemMaxPointsFromGroup (before any heuristic)
      const explicitEffectiveGroup = [
        {
          submissionId: 'e-1',
          examQuestionId: 'q-eff',
          questionItemId: 'i-1',
          questionItemWeight: 1,
          maxPoints: 6,
          effectiveMaxPoints: 1.666,
          finalScore: 5,
          weightedFinalScore: 3,
        },
        {
          submissionId: 'e-2',
          examQuestionId: 'q-eff',
          questionItemId: 'i-2',
          questionItemWeight: 1,
          maxPoints: 6,
          effectiveMaxPoints: 4.334,
        },
      ]
      expect(resolveSubItemMaxPointsFromGroup(explicitEffectiveGroup[0], explicitEffectiveGroup)).toBe(
        1.67,
      )
      expect(resolveSubItemMaxPointsFromGroup(explicitEffectiveGroup[1], explicitEffectiveGroup)).toBe(
        4.33,
      )
      expect(
        resolveSubItemMaxPointsFromGroup(
          { submissionId: 'e-single', maxPoints: 10, effectiveMaxPoints: 2.5 },
          [],
        ),
      ).toBe(2.5)

      // 2. isFinalized / isSubmitted normalization on KioskWritingDraftStateDto + effectiveMaxPoints on audit evidence
      const baseTicket = {
        id: 't-sync-1',
        shiftId: 'shift-1',
        shiftName: 'Ca 1',
        roomLab: 'Lab 201',
        startTime: '2026-12-02T06:00:00Z',
        endTime: '2026-12-02T07:00:00Z',
        shiftStatus: 'in_progress',
        sessionTitle: 'PEN401 FE',
        studentId: 'stu-1',
        seatNumber: 1,
        status: 'IN_PROGRESS',
        serverNowUtc: '2026-12-02T06:05:00Z',
      }
      vi.spyOn(apiClient, 'get')
        .mockResolvedValueOnce({
          data: {
            ...baseTicket,
            questions: [
              {
                questionId: 'q-w1',
                orderIndex: 1,
                title: 'Writing 1',
                content: 'Essay 1',
                bloomLevel: 'Apply',
                difficulty: 'medium',
                archetypeCode: 'TEXT_WRITING',
                savedWritingDraft: {
                  submissionId: 'sub-1',
                  questionId: 'q-w1',
                  questionItemId: null,
                  writtenAnswerText: 'Submitted essay',
                  draftVersion: 4,
                  savedAt: '2026-12-02T06:04:00Z',
                  isSubmitted: true,
                },
              },
              {
                questionId: 'q-w2',
                orderIndex: 2,
                title: 'Writing 2',
                content: 'Essay 2',
                bloomLevel: 'Apply',
                difficulty: 'medium',
                archetypeCode: 'TEXT_WRITING',
                savedWritingDraft: {
                  submissionId: 'sub-2',
                  questionId: 'q-w2',
                  questionItemId: null,
                  writtenAnswerText: 'Draft essay',
                  draftVersion: 1,
                  savedAt: '2026-12-02T06:03:00Z',
                },
              },
              {
                questionId: 'q-w3',
                orderIndex: 3,
                title: 'Writing 3',
                content: 'Essay 3',
                bloomLevel: 'Apply',
                difficulty: 'medium',
                archetypeCode: 'TEXT_WRITING',
                savedWritingDraft: {
                  submissionId: 'sub-3',
                  questionId: 'q-w3',
                  questionItemId: null,
                  writtenAnswerText: 'Explicit false finalized',
                  draftVersion: 2,
                  savedAt: '2026-12-02T06:04:30Z',
                  isFinalized: false,
                  isSubmitted: true,
                },
              },
            ],
          },
        } as never)
        .mockResolvedValueOnce({
          data: [
            {
              ticketId: 't-sync-1',
              studentCode: 'SE180001',
              fullName: 'Nguyễn Văn A',
              seatNumber: 1,
              status: 'AI_GRADED',
              isLocked: false,
              mainSubmissions: [
                {
                  submissionId: 'sub-ev-1',
                  examQuestionId: 'q-1',
                  orderIndex: 1,
                  questionItemId: 'item-1',
                  maxPoints: 6,
                  effectiveMaxPoints: 2.25,
                  aiScore: 8,
                  finalScore: 8,
                },
              ],
            },
          ],
        } as never)

      const syncedTicket = await kioskExamService.getCurrentTicket()
      expect(syncedTicket.questions[0].savedWritingDraft).toMatchObject({
        isFinalized: true,
        isSubmitted: true,
      })
      expect(syncedTicket.questions[1].savedWritingDraft?.isFinalized).toBe(false)
      expect(syncedTicket.questions[1].savedWritingDraft?.isSubmitted).toBeUndefined()
      expect(syncedTicket.questions[2].savedWritingDraft).toMatchObject({
        isFinalized: false,
        isSubmitted: true,
      })

      const auditItems = await officialExamService.getAuditEvidence('shift-1')
      expect(auditItems[0].mainSubmissions?.[0].effectiveMaxPoints).toBe(2.25)

      // 3. 6 newly standardized BE machine codes
      const syncCodes: Array<[string, string]> = [
        ['submission-already-exists', 'SUBMISSION_ALREADY_EXISTS'],
        ['audio-already-sealed', 'AUDIO_ALREADY_SEALED'],
        ['ticket-not-in-progress', 'TICKET_NOT_IN_PROGRESS'],
        ['shift-not-open', 'SHIFT_NOT_OPEN'],
        ['shift-closed', 'SHIFT_CLOSED'],
        ['exam-set-not-assigned', 'EXAM_SET_NOT_ASSIGNED'],
      ]
      for (const [slug, code] of syncCodes) {
        expect(MF04_V4_ERROR_MESSAGES[code]).toBeTruthy()
        expect(
          extractMf04ErrorCode({
            type: `https://oralexam.fpt.edu.vn/errors/${slug}`,
          }),
        ).toBe(code)
        expect(
          extractMf04ErrorCode({
            response: { data: { extensions: { errorCode: code } } },
          }),
        ).toBe(code)
        expect(mapMf04ErrorMessage(code)).toBe(MF04_V4_ERROR_MESSAGES[code])
      }
    })
  })
})
