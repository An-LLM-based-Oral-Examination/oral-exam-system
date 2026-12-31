import { beforeEach, describe, expect, it, vi } from 'vitest'
import apiClient from './api.client'
import { officialExamService } from './officialExam.service'

const sessionId = '00000000-0000-4000-8000-000000000020'
const shiftId = '00000000-0000-4000-8000-000000000021'
const ticketId = '00000000-0000-4000-8000-000000000022'

describe('kiosk shift policy contract', () => {
  it('preserves explicit false settings and camera policy when reading a shift', async () => {
    const policy = {
      shiftId,
      allowMultipleDisplays: true,
      enforceUniqueDevice: false,
      enableKeyboardLockdown: false,
      enableFocusMonitoring: false,
      checkInPhotoPolicy: 'DISABLED',
      policyVersion: 4,
    }
    const get = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({ data: policy })
    await expect(officialExamService.getKioskEnvironmentPolicy(shiftId)).resolves.toEqual(policy)
    expect(get).toHaveBeenCalledWith(`/official-exams/shifts/${shiftId}/kiosk-environment-policy`)
    get.mockRestore()
  })
})

describe('CT-8 operational service contracts', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('uses guarded unpublish, system-fault cancellation, FE retake, whole-session publish, and export endpoints', async () => {
    const post = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValueOnce({
        data: {
          success: true,
          shiftId,
          isExamPublished: false,
          message: 'Đã thu hồi mở đề.',
        },
      } as never)
      .mockResolvedValueOnce({
        data: { success: true },
      } as never)
      .mockResolvedValueOnce({
        data: {
          sessionId,
          publishedShiftCount: 2,
          totalPublishedTickets: 18,
          publishedAt: '2026-11-20T12:00:00.000Z',
          sessionStatus: 'COMPLETED',
          message: 'Đã công bố điểm toàn đợt.',
        },
      } as never)
    const get = vi
      .spyOn(apiClient, 'get')
      .mockResolvedValueOnce({
        data: {
          reSessionId: sessionId,
          feSessionId: 'fe-session-1',
          feSessionTitle: 'PRN231 · FE',
          candidates: [
            {
              studentId: 'student-1',
              studentCode: 'SE170001',
              fullName: 'Nguyen Van A',
              email: 'student@example.edu.vn',
              feScore: 3.5,
              retakeReason: 'Absent',
            },
          ],
        },
      } as never)
      .mockResolvedValueOnce({
        data: new Blob(['xlsx']),
        headers: {
          'content-disposition': 'attachment; filename="session-grades.xlsx"',
          'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        },
      } as never)

    await expect(officialExamService.unpublishShift(shiftId)).resolves.toMatchObject({
      success: true,
      shiftId,
      isExamPublished: false,
    })
    await expect(officialExamService.getRetakeCandidatesFromFe(sessionId)).resolves.toMatchObject({
      feSessionId: 'fe-session-1',
      candidates: [{ studentId: 'student-1', feScore: 3.5, retakeReason: 'Absent' }],
    })
    const systemFaultReason = 'Sự cố hệ thống diện rộng làm phòng thi không thể tiếp tục.'
    await expect(officialExamService.cancelShiftForSystemFault(shiftId, systemFaultReason)).resolves.toBeUndefined()
    await expect(officialExamService.publishSessionGrades(sessionId)).resolves.toMatchObject({
      sessionId,
      publishedShiftCount: 2,
      totalPublishedTickets: 18,
    })
    await expect(officialExamService.exportSessionExcel(sessionId)).resolves.toMatchObject({
      fileName: `official-exam-session-${sessionId}.xlsx`,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })

    expect(post).toHaveBeenNthCalledWith(1, `/official-exams/shifts/${shiftId}/unpublish`)
    expect(post).toHaveBeenNthCalledWith(
      2,
      `/official-exams/shifts/${shiftId}/cancel-system-fault`,
      { reason: systemFaultReason },
      { timeout: 90_000 },
    )
    expect(post).toHaveBeenNthCalledWith(
      3,
      `/official-exams/sessions/${sessionId}/publish-grades`,
      undefined,
      { timeout: 120_000 },
    )
    expect(get).toHaveBeenNthCalledWith(
      1,
      `/official-exams/sessions/${sessionId}/retake-candidates-from-fe`,
      undefined,
    )
    expect(get).toHaveBeenNthCalledWith(
      2,
      `/official-exams/sessions/${sessionId}/export-excel`,
      {
        responseType: 'blob',
        timeout: 120_000,
      },
    )
  })
})

const sessionPayload = {
  id: sessionId,
  courseId: '00000000-0000-4000-8000-000000000023',
  examStructureId: '00000000-0000-4000-8000-000000000024',
  title: 'PRN231 Final Oral Exam',
  examDate: '2026-11-20',
  hasFollowUp: true,
  maxFollowUpQuestions: 2,
  examInputMode: 'VoiceWithTranscriptEdit',
  transcriptBufferSeconds: 60,
  status: 'SCHEDULED',
}

const shiftPayload = {
  id: shiftId,
  sessionId,
  shiftName: 'Ca 1',
  roomLab: 'Lab 301',
  startTime: '2026-11-20T08:00:00.000Z',
  endTime: '2026-11-20T09:30:00.000Z',
  proctorUserId: 'proctor-1',
  examinerUserId: 'examiner-1',
  examinerName: 'Examiner',
  proctorName: 'Proctor',
  status: 'SCHEDULED',
}

describe('officialExamService MF-04 contract', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('requests binary evidence through the authenticated API without passing a URL', async () => {
    const bytes = new ArrayBuffer(32)
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: bytes } as never)
    const signal = new AbortController().signal
    expect(await officialExamService.getAudioStream(ticketId, 'answer', signal)).toBe(bytes)
    expect(get).toHaveBeenCalledWith(`/official-exams/tickets/${ticketId}/audio-stream`,
      expect.objectContaining({ params: { submissionId: 'answer' }, responseType: 'arraybuffer', signal }))
  })

  it('loads and creates official sessions/shifts without changing backend state machine', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: [sessionPayload] } as never)
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: shiftPayload } as never)

    await expect(officialExamService.getSessions({ status: 'SCHEDULED' })).resolves.toMatchObject([
      { id: sessionId, status: 'SCHEDULED' },
    ])
    await expect(
      officialExamService.createShift({
        sessionId,
        shiftName: 'Ca 1',
        roomLab: 'Lab 301',
        startTime: shiftPayload.startTime,
        endTime: shiftPayload.endTime,
        proctorUserId: 'proctor-1',
        examinerUserId: 'examiner-1',
      }),
    ).resolves.toMatchObject({ id: shiftId, roomLab: 'Lab 301' })

    expect(get).toHaveBeenCalledWith('/official-exams/sessions', { params: { status: 'SCHEDULED' } })
    expect(post).toHaveBeenCalledWith('/official-exams/shifts', {
      sessionId,
      shiftName: 'Ca 1',
      roomLab: 'Lab 301',
      startTime: shiftPayload.startTime,
      endTime: shiftPayload.endTime,
      proctorUserId: 'proctor-1',
      examinerUserId: 'examiner-1',
    })
  })

  it('preserves backend operational stage and SLA data for the session header', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: [{
        ...sessionPayload,
        operationalStage: 'AWAITING_AUDIT',
        pendingHours: 49.5,
        isOverdueSla: true,
      }],
    } as never)

    await expect(officialExamService.getSessions()).resolves.toMatchObject([
      {
        operationalStage: 'AWAITING_AUDIT',
        pendingHours: 49.5,
        isOverdueSla: true,
      },
    ])
  })

  it('normalizes official sessions when examStructureId is null', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: [{ ...sessionPayload, examStructureId: null }],
    } as never)

    await expect(officialExamService.getSessions()).resolves.toMatchObject([
      { id: sessionId, examStructureId: null },
    ])
  })

  it('preserves AI roleplay grading status and shift buffer warnings from the API', async () => {
    vi.spyOn(apiClient, 'get')
      .mockResolvedValueOnce({
        data: [{ ...shiftPayload, bufferWarning: 'Nên bố trí thêm thời gian đệm.' }],
      } as never)
      .mockResolvedValueOnce({
        data: [
          {
            ticketId,
            studentCode: 'SE170001',
            fullName: 'Nguyen Van A',
            seatNumber: 1,
            status: 'AI_GRADED',
            isLocked: false,
            mainSubmissions: [
              {
                submissionId: 'roleplay-main-1',
                examQuestionId: 'roleplay-question-1',
                orderIndex: 1,
                archetypeCode: 'AI_ROLEPLAY',
                gradingStatus: 'ai_graded',
                followUpGenerationStatus: 'SKIPPED_SYSTEM_ERROR',
                gradingFailureCode: 'AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE',
              },
            ],
            followUpItems: [
              {
                submissionId: 'roleplay-followup-1',
                parentSubmissionId: 'roleplay-main-1',
                examQuestionId: 'roleplay-question-1',
                followUpIndex: 1,
                gradingStatus: 'pending',
                followUpGenerationStatus: 'SKIPPED_SYSTEM_ERROR',
                gradingFailureCode: 'AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE',
                isSuspicious: true,
                suspiciousReason: 'AI system interruption',
              },
            ],
          },
        ],
      } as never)

    await expect(officialExamService.getShifts()).resolves.toMatchObject([
      { id: shiftId, bufferWarning: 'Nên bố trí thêm thời gian đệm.' },
    ])
    await expect(officialExamService.getAuditEvidence(shiftId)).resolves.toMatchObject([
      {
        ticketId,
        mainSubmissions: [
          {
            gradingStatus: 'ai_graded',
            followUpGenerationStatus: 'SKIPPED_SYSTEM_ERROR',
            gradingFailureCode: 'AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE',
          },
        ],
        followUpItems: [
          {
            submissionId: 'roleplay-followup-1',
            gradingStatus: 'pending',
            followUpGenerationStatus: 'SKIPPED_SYSTEM_ERROR',
            gradingFailureCode: 'AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE',
            isSuspicious: true,
            suspiciousReason: 'AI system interruption',
          },
        ],
      },
    ])
  })

  it('preserves willRevokeTicketCount, preservedTicketCount, and revokedTicketCount on candidate import preview & commit', async () => {
    const file = new File(['MSSV\nSE170001\n'], 'candidates.csv', { type: 'text/csv' })
    vi.spyOn(apiClient, 'post')
      .mockResolvedValueOnce({
        data: {
          sessionId,
          examAttemptType: 'FE',
          mode: 'REPLACE',
          totalRows: 1,
          validCount: 1,
          invalidCount: 0,
          duplicateCount: 0,
          canCommit: true,
          existingCandidateCount: 5,
          projectedTotalCandidates: 1,
          maxStudentsPerRoom: 24,
          recommendedTotalRooms: 1,
          willRevokeTicketCount: 3,
          preservedTicketCount: 1,
          unenrolledWarningCodes: ['SE170001'],
          passedInFeCodes: ['SE170002'],
          rows: [],
          issues: [],
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          sessionId,
          examAttemptType: 'FE',
          mode: 'REPLACE',
          importedCount: 1,
          totalCandidateCount: 1,
          recommendedTotalRooms: 1,
          importedAt: '2026-11-20T08:00:00.000Z',
          revokedTicketCount: 3,
        },
      } as never)

    await expect(
      officialExamService.previewCandidateImport(sessionId, file, 'REPLACE'),
    ).resolves.toMatchObject({
      willRevokeTicketCount: 3,
      preservedTicketCount: 1,
      unenrolledWarningCodes: ['SE170001'],
      passedInFeCodes: ['SE170002'],
    })
    await expect(
      officialExamService.commitCandidateImport(sessionId, file, 'REPLACE'),
    ).resolves.toMatchObject({
      revokedTicketCount: 3,
    })
  })

  it('publishes a shift and grades through the one-way backend endpoints', async () => {
    const post = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValueOnce({ data: { success: true, shiftId, message: 'Exam published.' } } as never)
      .mockResolvedValueOnce({
        data: {
          shiftId,
          totalPublished: 35,
          publishedAt: '2026-11-20T12:00:00.000Z',
          message: 'Grades published.',
        },
      } as never)

    await expect(officialExamService.publishShift(shiftId)).resolves.toEqual({
      success: true,
      shiftId,
      message: 'Exam published.',
    })
    await expect(officialExamService.publishGrades(shiftId)).resolves.toMatchObject({
      shiftId,
      totalPublished: 35,
    })

    expect(post).toHaveBeenNthCalledWith(1, `/official-exams/shifts/${shiftId}/publish`)
    expect(post).toHaveBeenNthCalledWith(
      2,
      `/official-exams/shifts/${shiftId}/publish-grades`,
      {},
      { timeout: 90_000 },
    )
  })

  it('keeps the kiosk persist-first order: authorization, seal, then submission', async () => {
    const post = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValueOnce({
        data: {
          objectKey: 'STT_SE170001.webm',
          fileName: 'STT_SE170001.webm',
          uploadUrl: 'https://storage.example/upload',
          expiresAt: '2026-11-20T10:00:00.000Z',
          requiredHeaders: { 'Content-Type': 'audio/webm' },
        },
      } as never)
    const put = vi
      .spyOn(apiClient, 'put')
      .mockResolvedValueOnce({
        data: {
          ticketId,
          objectKey: 'STT_SE170001.webm',
          sha256: 'a'.repeat(64),
          contentLength: 1024,
          verifiedAt: '2026-11-20T10:01:00.000Z',
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          ticketId,
          status: 'SUBMITTED',
          submittedAt: '2026-11-20T10:02:00.000Z',
          submissionCount: 3,
        },
      } as never)

    await officialExamService.createAudioUploadAuthorization(ticketId)
    await officialExamService.sealAudio(ticketId, { objectKey: 'STT_SE170001.webm', sha256: 'a'.repeat(64) })
    await officialExamService.submitExam(ticketId, [
      {
        examQuestionId: 'question-1',
        transcriptWhisper: 'Answer transcript',
        timestampsWhisper: null,
        timeSpentSeconds: 42,
      },
    ])

    expect(post).toHaveBeenCalledWith(
      `/official-exams/tickets/${ticketId}/audio-upload-authorizations`,
    )
    expect(put).toHaveBeenNthCalledWith(
      1,
      `/official-exams/tickets/${ticketId}/audio`,
      {
        objectKey: 'STT_SE170001.webm',
        sha256: 'a'.repeat(64),
      },
      { timeout: 60_000 },
    )
    expect(put).toHaveBeenNthCalledWith(
      2,
      `/official-exams/tickets/${ticketId}/submission`,
      {
        answers: [
          {
            examQuestionId: 'question-1',
            transcriptWhisper: 'Answer transcript',
            timestampsWhisper: null,
            timeSpentSeconds: 42,
          },
        ],
      },
      { timeout: 60_000 },
    )
  })

  it('normalizes student grade acknowledgement and keeps appeal eligibility in the response', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        ticketId,
        studentCode: 'SE170001',
        fullName: 'Le Vu Hoang',
        courseCode: 'PRN231',
        status: 'PUBLISHED',
        isLocked: true,
        totalScore: 7.5,
        publishedAt: '2026-11-20T12:00:00.000Z',
        publishedBy: 'examination-officer',
        studentAcknowledgementStatus: 'PENDING',
        detailedScorecard: [],
        internalAppeal: {
          canAppeal: true,
          instruction: 'Submit within the configured deadline.',
          appealDeadlineDays: 3,
          appealEndpoint: '/api/v1/student/appeals',
        },
      },
    } as never)
    const post = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        ticketId,
        studentId: 'student-1',
        studentAcknowledgementStatus: 'ACKNOWLEDGED',
        acknowledgedAtUtc: '2026-11-20T12:05:00.000Z',
        message: 'Grade acknowledged.',
      },
    } as never)

    await expect(officialExamService.getStudentGrade(ticketId, 'student-1')).resolves.toMatchObject({
      ticketId,
      internalAppeal: { canAppeal: true, appealDeadlineDays: 3 },
    })
    await expect(officialExamService.acknowledgeGrade(ticketId, 'student-1')).resolves.toMatchObject({
      studentAcknowledgementStatus: 'ACKNOWLEDGED',
    })

    expect(get).toHaveBeenCalledWith(`/student/official-exams/${ticketId}/grade`, {
      params: { studentId: 'student-1' },
    })
    expect(post).toHaveBeenCalledWith(
      `/student/official-exams/${ticketId}/acknowledge-grade`,
      undefined,
      { params: { studentId: 'student-1' } },
    )
  })

  it('sends the same roster file for preview and commit and preserves backend fullName/setCode', async () => {
    const file = new File(['studentCode,seatNumber,ipAddress\nSE170001,1,10.0.0.1'], 'roster.csv', {
      type: 'text/csv',
    })
    const post = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValueOnce({
        data: {
          shiftId,
          totalRowCount: 1,
          validRowCount: 1,
          errorRowCount: 0,
          availableHandedOverSetCount: 1,
          rows: [
            {
              sourceRow: 2,
              studentCode: 'SE170001',
              fullName: 'Nguyen An',
              seatNumber: 1,
              ipAddress: '10.0.0.1',
              setCode: 'SET-01',
              isValid: true,
              errors: [],
            },
          ],
          globalErrors: [],
          canCommit: true,
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          shiftId,
          createdTicketCount: 1,
          tickets: [
            {
              id: ticketId,
              shiftId,
              studentId: 'student-1',
              studentCode: 'SE170001',
              seatNumber: 1,
              ipAddress: '10.0.0.1',
              status: 'SCHEDULED',
              checkedInAt: '2026-11-20T07:55:00.000Z',
              examSetId: 'set-1',
            },
          ],
        },
      } as never)

    await expect(officialExamService.previewTicketRosterImport(shiftId, file)).resolves.toMatchObject({
      rows: [{ fullName: 'Nguyen An', setCode: 'SET-01' }],
      canCommit: true,
    })
    await expect(officialExamService.commitTicketRosterImport(shiftId, file)).resolves.toMatchObject({
      createdTicketCount: 1,
      tickets: [{ studentCode: 'SE170001' }],
    })

    expect(post).toHaveBeenCalledTimes(2)
    expect((post.mock.calls[0][1] as FormData).get('file')).toBe(file)
    expect((post.mock.calls[1][1] as FormData).get('file')).toBe(file)
  })

  it('downloads the bulk ticket roster template through the /official-exams/tickets/import/template endpoint', async () => {
    const csvBlob = new Blob(['studentCode,seatNumber,ipAddress\nSE170001,1,10.0.0.1\n'], {
      type: 'text/csv',
    })
    const xlsxBlob = new Blob(['xlsx-bytes'], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    const get = vi
      .spyOn(apiClient, 'get')
      .mockResolvedValueOnce({
        data: csvBlob,
        headers: {
          'content-type': 'text/csv',
          'content-disposition': 'attachment; filename="exam-tickets-template.csv"',
        },
      } as never)
      .mockResolvedValueOnce({
        data: xlsxBlob,
        headers: {
          'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        },
      } as never)

    await expect(officialExamService.downloadTicketRosterTemplate('csv')).resolves.toMatchObject({
      blob: csvBlob,
      fileName: 'exam-tickets-template.csv',
      contentType: 'text/csv',
    })
    await expect(officialExamService.downloadTicketRosterTemplate('xlsx')).resolves.toMatchObject({
      blob: xlsxBlob,
      fileName: 'exam-tickets-template.xlsx',
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })

    expect(get).toHaveBeenNthCalledWith(1, '/official-exams/tickets/import/template', {
      params: { format: 'csv' },
      responseType: 'blob',
    })
    expect(get).toHaveBeenNthCalledWith(2, '/official-exams/tickets/import/template', {
      params: { format: 'xlsx' },
      responseType: 'blob',
    })
  })

  it('normalizes anti-cheat logs without crashing when clientEventId is absent and preserves explicit values', async () => {
    const logIdWithoutClient = '00000000-0000-4000-8000-000000000091'
    const logIdWithClient = '00000000-0000-4000-8000-000000000092'
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: [
        {
          id: logIdWithoutClient,
          ticketId,
          shiftId,
          studentId: 'student-1',
          studentCode: 'SE170001',
          studentName: 'Nguyen Van A',
          eventType: 'WINDOW_BLUR',
          severity: 'HIGH',
          details: 'Mất tiêu điểm cửa sổ',
          violationCount: 1,
          occurredAt: '2026-11-20T08:10:00.000Z',
        },
        {
          id: logIdWithClient,
          ticketId,
          shiftId,
          studentId: 'student-1',
          clientEventId: 'client-evt-uuid-1',
          studentCode: 'SE170001',
          studentName: 'Nguyen Van A',
          eventType: 'WINDOW_BLUR',
          severity: 'CRITICAL',
          details: 'Vi phạm lần 3',
          violationCount: 3,
          occurredAt: '2026-11-20T08:12:00.000Z',
        },
      ],
    } as never)

    const logs = await officialExamService.getAntiCheatLogs(shiftId)
    expect(logs).toHaveLength(2)
    expect(logs[0]).toMatchObject({
      id: logIdWithoutClient,
      clientEventId: logIdWithoutClient,
      violationCount: 1,
    })
    expect(logs[1]).toMatchObject({
      id: logIdWithClient,
      clientEventId: 'client-evt-uuid-1',
      violationCount: 3,
    })
  })

  it('calls all Sprint 1 6-step EO & DH Follow-up endpoints with synchronized contracts', async () => {
    const semesterId = '00000000-0000-4000-8000-000000000030'
    const studentId = '00000000-0000-4000-8000-000000000031'
    const file = new File(['MSSV\nSE170001\n'], 'candidates.csv', { type: 'text/csv' })
    const templateBlob = new Blob(['MSSV\nSE170001\n'], { type: 'text/csv' })

    const get = vi
      .spyOn(apiClient, 'get')
      .mockResolvedValueOnce({
        data: [
          {
            courseId: 'course-1',
            courseCode: 'PRN231',
            courseName: 'Backend',
            semesterId,
            semesterCode: 'FA26',
            activeClassCount: 2,
            eligibleStudentCount: 50,
            maxStudentsPerRoom: 24,
            recommendedRoomCount: 3,
            activeExamStructureId: 'struct-1',
            activeExamStructureName: 'Final Structure',
            handedOverExamSetCount: 24,
            hasFollowUp: true,
            maxFollowUpQuestions: 2,
          },
        ],
      } as never)
      .mockResolvedValueOnce({
        data: {
          sessionId,
          examAttemptType: 'FE',
          totalCount: 1,
          allocatedCount: 0,
          unallocatedCount: 1,
          pageNumber: 1,
          pageSize: 50,
          items: [
            {
              id: 'cand-1',
              sessionId,
              studentId,
              studentCode: 'SE170001',
              fullName: 'Nguyen Van A',
              isAllocated: false,
            },
          ],
        },
      } as never)
      .mockResolvedValueOnce({
        data: templateBlob,
        headers: { 'content-type': 'text/csv' },
      } as never)
      .mockResolvedValueOnce({
        data: {
          sessionId,
          courseId: 'course-1',
          examAttemptType: 'FE',
          hasImportedCandidates: true,
          eligibleStudentCount: 50,
          allocatedStudentCount: 0,
          unallocatedStudentCount: 50,
          maxStudentsPerRoom: 24,
          currentShiftRoomCount: 0,
          currentTotalCapacity: 0,
          currentAvailableSeats: 0,
          recommendedTotalRooms: 3,
          recommendedAdditionalRooms: 3,
          handedOverExamSetCount: 24,
        },
      } as never)

    const post = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValueOnce({
        data: { semesterId, createdCount: 1, skippedCount: 0, sessions: [sessionPayload] },
      } as never)
      .mockResolvedValueOnce({
        data: {
          sessionId,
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
          rows: [],
          issues: [],
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          sessionId,
          examAttemptType: 'FE',
          mode: 'REPLACE',
          importedCount: 1,
          totalCandidateCount: 1,
          recommendedTotalRooms: 1,
          importedAt: '2026-11-20T08:00:00.000Z',
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          sessionId,
          shiftGroupName: 'Ca 1',
          createdRoomCount: 1,
          totalCapacityCreated: 24,
          shifts: [shiftPayload],
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          sessionId,
          dryRun: true,
          totalEligibleStudents: 50,
          previouslyAllocatedCount: 0,
          newlyAllocatedCount: 50,
          shiftGroups: [],
        },
      } as never)
      .mockResolvedValueOnce({
        data: { shiftId, totalDistributed: 20, message: 'OK', distributedTickets: [] },
      } as never)

    const put = vi
      .spyOn(apiClient, 'put')
      .mockResolvedValueOnce({ data: { ...shiftPayload, status: 'in_progress' } } as never)
      .mockResolvedValueOnce({
        data: { ...sessionPayload, hasFollowUp: true, maxFollowUpQuestions: 3 },
      } as never)

    const del = vi.spyOn(apiClient, 'delete').mockResolvedValueOnce({ data: undefined } as never)

    await expect(officialExamService.getEligibleCourses(semesterId)).resolves.toHaveLength(1)
    await expect(
      officialExamService.batchCreateSessions(semesterId, {
        examDate: '2026-11-20',
        examAttemptType: 'FE',
        transcriptBufferSeconds: 60,
        courses: [{ courseId: 'course-1', examAttemptType: 'FE' }],
      }),
    ).resolves.toMatchObject({ createdCount: 1 })
    await expect(
      officialExamService.previewCandidateImport(sessionId, file, 'REPLACE'),
    ).resolves.toMatchObject({ canCommit: true, recommendedTotalRooms: 1 })
    await expect(
      officialExamService.commitCandidateImport(sessionId, file, 'REPLACE'),
    ).resolves.toMatchObject({ importedCount: 1 })
    await expect(officialExamService.getSessionCandidates(sessionId)).resolves.toMatchObject({
      totalCount: 1,
    })
    await expect(
      officialExamService.removeSessionCandidate(sessionId, studentId),
    ).resolves.toBeUndefined()
    await expect(officialExamService.downloadCandidateTemplate('csv')).resolves.toMatchObject({
      blob: templateBlob,
    })
    await expect(officialExamService.getEnrollmentEstimate(sessionId)).resolves.toMatchObject({
      recommendedTotalRooms: 3,
    })
    await expect(
      officialExamService.batchOpenShifts(sessionId, {
        shiftGroupName: 'Ca 1',
        startTime: shiftPayload.startTime,
        endTime: shiftPayload.endTime,
        rooms: [
          {
            roomLab: 'Lab 301',
            maxSeats: 24,
            proctorUserId: 'proctor-1',
            examinerUserId: 'examiner-1',
          },
        ],
      }),
    ).resolves.toMatchObject({ createdRoomCount: 1 })
    await expect(
      officialExamService.autoAllocateStudents(sessionId, {
        assignHandedOverExamSets: true,
        dryRun: true,
      }),
    ).resolves.toMatchObject({ newlyAllocatedCount: 50 })
    await expect(officialExamService.distributeShiftTickets(shiftId)).resolves.toMatchObject({
      totalDistributed: 20,
    })
    await expect(
      officialExamService.updateShiftStatus(shiftId, 'in_progress'),
    ).resolves.toMatchObject({ status: 'in_progress' })
    await expect(
      officialExamService.configureFollowUp(sessionId, {
        hasFollowUp: true,
        maxFollowUpQuestions: 3,
      }),
    ).resolves.toMatchObject({ hasFollowUp: true, maxFollowUpQuestions: 3 })

    expect(get).toHaveBeenCalledWith(`/official-exams/semesters/${semesterId}/eligible-courses`)
    expect(post).toHaveBeenCalledWith(
      `/official-exams/semesters/${semesterId}/sessions/batch`,
      expect.any(Object),
    )
    expect(del).toHaveBeenCalledWith(
      `/official-exams/sessions/${sessionId}/candidates/${studentId}`,
    )
    expect(put).toHaveBeenCalledWith(`/official-exams/shifts/${shiftId}/status`, {
      status: 'in_progress',
    })
    expect(put).toHaveBeenCalledWith(`/official-exams/sessions/${sessionId}/follow-up-config`, {
      hasFollowUp: true,
      maxFollowUpQuestions: 3,
    })
  })

  it('calls EO-only BYOD unlock-device endpoint with trimmed reason and reconciliation flag', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        ticketId,
        shiftId,
        studentCode: 'SE170001',
        seatNumber: 4,
        previousDeviceId: 'BYOD-OLD-123456789',
        deviceUnlockCount: 1,
        unlockedBy: 'eo-1',
        unlockedAt: '2026-11-20T08:15:00.000Z',
        reason: 'Laptop cá nhân bị hỏng nguồn giữa giờ.',
      },
    } as never)

    await expect(
      officialExamService.unlockTicketDevice(ticketId, '  Laptop cá nhân bị hỏng nguồn giữa giờ.  '),
    ).resolves.toMatchObject({
      ticketId,
      previousDeviceId: 'BYOD-OLD-123456789',
      deviceUnlockCount: 1,
    })
    expect(post).toHaveBeenCalledWith(`/official-exams/tickets/${ticketId}/unlock-device`, {
      reason: 'Laptop cá nhân bị hỏng nguồn giữa giờ.',
      dataReconciliationConfirmed: false,
    })

    post.mockResolvedValueOnce({
      data: {
        ticketId,
        shiftId,
        studentCode: 'SE170001',
        seatNumber: 4,
        previousDeviceId: 'BYOD-OLD-123456789',
        deviceUnlockCount: 2,
        unlockedBy: 'eo-1',
        unlockedAt: '2026-11-20T08:25:00.000Z',
        reason: 'Đã đối soát dữ liệu và đổi sang máy dự phòng.',
      },
    } as never)

    await officialExamService.unlockTicketDevice(
      ticketId,
      'Đã đối soát dữ liệu và đổi sang máy dự phòng.',
      true,
    )
    expect(post).toHaveBeenLastCalledWith(`/official-exams/tickets/${ticketId}/unlock-device`, {
      reason: 'Đã đối soát dữ liệu và đổi sang máy dự phòng.',
      dataReconciliationConfirmed: true,
    })

    post.mockResolvedValueOnce({
      data: {
        ticketId,
        shiftId,
        studentCode: 'SE170001',
        seatNumber: 4,
        previousDeviceId: 'BYOD-OLD-123456789',
        deviceUnlockCount: 3,
        unlockedBy: 'eo-1',
        unlockedAt: '2026-11-20T08:30:00.000Z',
        reason: 'Gỡ khóa để thí sinh thi tiếp trên thiết bị hiện tại.',
      },
    } as never)

    await officialExamService.unlockTicketDevice(
      ticketId,
      'Gỡ khóa để thí sinh thi tiếp trên thiết bị hiện tại.',
      true,
      false,
    )
    expect(post).toHaveBeenLastCalledWith(`/official-exams/tickets/${ticketId}/unlock-device`, {
      reason: 'Gỡ khóa để thí sinh thi tiếp trên thiết bị hiện tại.',
      dataReconciliationConfirmed: true,
      requireDeviceChange: false,
    })

    post.mockResolvedValueOnce({
      data: {
        ticketId,
        shiftId,
        studentCode: 'SE170001',
        seatNumber: 4,
        previousDeviceId: 'BYOD-OLD-123456789',
        deviceUnlockCount: 4,
        unlockedBy: 'eo-1',
        unlockedAt: '2026-11-20T08:35:00.000Z',
        reason: 'Chuyển thí sinh sang máy dự phòng mới.',
      },
    } as never)

    await officialExamService.unlockTicketDevice(
      ticketId,
      'Chuyển thí sinh sang máy dự phòng mới.',
      false,
      true,
    )
    expect(post).toHaveBeenLastCalledWith(`/official-exams/tickets/${ticketId}/unlock-device`, {
      reason: 'Chuyển thí sinh sang máy dự phòng mới.',
      dataReconciliationConfirmed: false,
      requireDeviceChange: true,
    })

    post.mockResolvedValueOnce({
      data: {
        ticketId,
        shiftId,
        studentCode: 'SE170001',
        seatNumber: 4,
        previousDeviceId: 'BYOD-OLD-123456789',
        deviceUnlockCount: 5,
        unlockedBy: 'eo-1',
        unlockedAt: '2026-11-20T08:40:00.000Z',
        reason: 'Máy cũ hỏng hoàn toàn, đã đổi máy dự phòng.',
        deadDeviceReplaced: true,
        freezeApplied: true,
        reconciliation05ARequired: true,
        recoveryIncidentId: 'incident-1',
      },
    } as never)

    await expect(
      officialExamService.unlockTicketDevice(
        ticketId,
        'Máy cũ hỏng hoàn toàn, đã đổi máy dự phòng.',
        false,
        true,
        true,
      ),
    ).resolves.toMatchObject({
      deadDeviceReplaced: true,
      freezeApplied: true,
      reconciliation05ARequired: true,
      recoveryIncidentId: 'incident-1',
    })
    expect(post).toHaveBeenLastCalledWith(`/official-exams/tickets/${ticketId}/unlock-device`, {
      reason: 'Máy cũ hỏng hoàn toàn, đã đổi máy dự phòng.',
      dataReconciliationConfirmed: false,
      requireDeviceChange: true,
      forceDeadDeviceReplacement: true,
    })
  })

  it('confirms audit without locking the ticket and forwards accepted pronunciation decisions', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        auditId: 'audit-1',
        ticketId,
        lecturerId: 'lecturer-1',
        originalAiScore: 7.5,
        auditedScore: 7.5,
        overrideReason: '[CONFIRMED] Giám khảo đã kiểm tra và xác nhận kết quả hậu kiểm bài thi.',
        ticketStatus: 'AUDITED',
        isLocked: false,
        auditedAt: '2026-11-20T09:45:00.000Z',
      },
    } as never)

    await expect(
      officialExamService.confirmTicketAudit(ticketId, {
        acceptedPronunciationIds: ['pronunciation-1'],
      }),
    ).resolves.toMatchObject({ ticketId, ticketStatus: 'AUDITED', isLocked: false })
    expect(post).toHaveBeenCalledWith(`/official-exams/tickets/${ticketId}/confirm-audit`, {
      acceptedPronunciationIds: ['pronunciation-1'],
    })
  })

  it('resolves 05-A reconciliation with an explicit decision and trimmed reason', async () => {
    const post = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        ticketId,
        shiftId,
        resolutionDecision: 'FORCE_ZERO',
        ticketStatus: 'AUDITED',
        resolvedAuditCount: 2,
        resolvedAtUtc: '2026-11-20T10:00:00.000Z',
        reason: 'Đã xác minh thiếu bằng chứng do máy hỏng hoàn toàn.',
      },
    } as never)

    await expect(
      officialExamService.resolveTicketReconciliation(ticketId, {
        resolutionDecision: 'FORCE_ZERO',
        reason: '  Đã xác minh thiếu bằng chứng do máy hỏng hoàn toàn.  ',
      }),
    ).resolves.toMatchObject({
      ticketId,
      resolutionDecision: 'FORCE_ZERO',
      resolvedAuditCount: 2,
    })
    expect(post).toHaveBeenCalledWith(
      `/official-exams/tickets/${ticketId}/resolve-reconciliation`,
      {
        resolutionDecision: 'FORCE_ZERO',
        reason: 'Đã xác minh thiếu bằng chứng do máy hỏng hoàn toàn.',
      },
    )
  })

  it('M4-6: does not fabricate feSession from existingSessionId when only reSession exists', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: [
        {
          courseId: 'course-re-only',
          courseCode: 'PRN231',
          courseName: 'Backend',
          semesterId: 'sem-1',
          semesterCode: 'FA26',
          activeClassCount: 2,
          eligibleStudentCount: 40,
          maxStudentsPerRoom: 24,
          recommendedRoomCount: 2,
          handedOverExamSetCount: 4,
          hasFollowUp: false,
          maxFollowUpQuestions: 2,
          existingSessionId: 're-session-99',
          existingSessionTitle: 'PRN231 (RE)',
          existingSessionStatus: 'scheduled',
          feSession: null,
          reSession: {
            sessionId: 're-session-99',
            title: 'PRN231 (RE)',
            status: 'scheduled',
            candidateCount: 12,
            allocatedCount: 0,
          },
        },
      ],
    } as never)

    const eligible = await officialExamService.getEligibleCourses('sem-1')
    expect(eligible).toHaveLength(1)
    expect(eligible[0].feSession).toBeNull()
    expect(eligible[0].reSession).toMatchObject({
      sessionId: 're-session-99',
      candidateCount: 12,
    })
  })

  it('Wave 1A: preserves publishedBy: null and 7 additive weighted scorecard fields in getStudentGrade', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: {
        ticketId,
        studentCode: 'SE170001',
        fullName: 'Le Vu Hoang',
        courseCode: 'PRN231',
        status: 'PUBLISHED',
        isLocked: true,
        totalScore: 8.2,
        publishedAt: '2026-11-20T12:00:00.000Z',
        publishedBy: null,
        studentAcknowledgementStatus: 'PENDING',
        detailedScorecard: [
          {
            questionId: 'q-1',
            score: 8.2,
            criteriaScores: [],
            strengths: 'Trình bày rõ ràng.',
            weaknesses: null,
            improvementSuggestions: null,
            questionTitle: 'Phân tích kiến trúc Clean Architecture',
            questionContent: 'Giải thích Dependency Rule.',
            studentTranscript: 'Câu trả lời của sinh viên',
            lecturerOverrideReason: null,
            sectionOrderIndex: 1,
            sectionTitle: 'Phần 1 · Kiến trúc',
            slotOrder: 1,
            questionTypeCode: 'QT-ARCH',
            questionTypeName: 'Thiết kế hệ thống',
            maxPoints: 6.0,
            weightedScore: 4.92,
          },
        ],
      },
    } as never)

    const grade = await officialExamService.getStudentGrade(ticketId)
    expect(grade.publishedBy).toBeNull()
    expect(grade.detailedScorecard).toHaveLength(1)
    expect(grade.detailedScorecard[0]).toMatchObject({
      sectionOrderIndex: 1,
      sectionTitle: 'Phần 1 · Kiến trúc',
      slotOrder: 1,
      questionTypeCode: 'QT-ARCH',
      questionTypeName: 'Thiết kế hệ thống',
      maxPoints: 6.0,
      weightedScore: 4.92,
    })
  })

  it('Wave 1.5: falls back bulk preview counts from normalizedRows and reads X-Signature-Thumbprint on PDF export', async () => {
    const file = new File(['studentCode,seatNumber\nSE170001,1\nSE170002,2'], 'roster.csv', {
      type: 'text/csv',
    })
    vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      data: {
        shiftId,
        totalRowCount: 0,
        validRowCount: 1,
        errorRowCount: 0,
        availableHandedOverSetCount: 2,
        rows: [
          { sourceRow: 2, studentCode: 'SE170001', seatNumber: 1, isValid: true, errors: [] },
          {
            sourceRow: 3,
            studentCode: 'SE170002',
            seatNumber: 2,
            isValid: false,
            errors: [{ sourceRow: 3, code: 'INVALID', field: 'studentCode', message: 'Không hợp lệ' }],
          },
        ],
        globalErrors: [],
        canCommit: false,
      },
    } as never)

    const preview = await officialExamService.previewTicketRosterImport(shiftId, file)
    expect(preview.totalRowCount).toBe(2)
    expect(preview.validRowCount).toBe(1)
    expect(preview.errorRowCount).toBe(1)

    const pdfBlob = new Blob(['%PDF-1.7'], { type: 'application/pdf' })
    vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: pdfBlob,
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': 'attachment; filename="grades.pdf"',
        'x-certificate-hash': 'sha256-abc',
        'x-signature-thumbprint': 'THUMBPRINT-999',
      },
    } as never)

    const exported = await officialExamService.exportShiftPdf(shiftId)
    expect(exported.certificateHash).toBe('sha256-abc')
    expect(exported.signatureThumbprint).toBe('THUMBPRINT-999')
  })

  it('issues kiosk emergency exit challenge (PR #61) and preserves examCode on distributeShiftTickets', async () => {
    const post = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValueOnce({
        data: {
          challengeId: 'ch-1',
          ticketId,
          challenge: 'EXIT-9988',
          expiresAtUtc: '2026-12-06T09:02:00.000Z',
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          shiftId,
          totalDistributed: 1,
          message: 'Đã phân bổ bộ đề thi cho ca thi.',
          distributedTickets: [
            {
              ticketId,
              studentCode: 'SE170001',
              seatNumber: 1,
              examSetId: 'set-1',
              examCode: 'PRN231-FA26-CA1-FE-0001',
            },
          ],
        },
      } as never)

    const challenge = await officialExamService.issueEmergencyExitChallenge(
      ticketId,
      'Mất kết nối mạng đột ngột cần đổi máy',
    )
    expect(challenge).toEqual({
      challengeId: 'ch-1',
      ticketId,
      challenge: 'EXIT-9988',
      expiresAtUtc: '2026-12-06T09:02:00.000Z',
    })
    expect(post).toHaveBeenNthCalledWith(
      1,
      `/official-exams/tickets/${ticketId}/emergency-exit-challenges`,
      { reason: 'Mất kết nối mạng đột ngột cần đổi máy' },
    )

    const distributed = await officialExamService.distributeShiftTickets(shiftId)
    expect(distributed.distributedTickets[0]).toMatchObject({
      ticketId,
      studentCode: 'SE170001',
      seatNumber: 1,
      examSetId: 'set-1',
      examCode: 'PRN231-FA26-CA1-FE-0001',
    })
  })

  it('calls shift overview, staff reassignment, ticket unsuspend, mark absent, and finalize grading endpoints with exact contracts', async () => {
    const get = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      data: {
        shiftId,
        sessionId,
        semesterCode: 'FA26',
        semesterName: 'Fall 2026',
        courseId: 'course-1',
        courseCode: 'PRN231',
        courseName: 'Backend',
        examAttemptType: 'FE',
        shiftName: 'Ca 1',
        roomLab: 'LAB-301',
        maxSeats: 24,
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        status: 'completed',
        isExamPublished: true,
        publishedAt: '2026-11-20T07:50:00.000Z',
        isGradesPublished: false,
        gradesPublishedAt: null,
        certificateHash: null,
        proctorUserId: 'p1',
        proctorName: 'Proctor 1',
        proctorEmail: 'p1@fpt.edu.vn',
        examinerUserId: 'e1',
        examinerName: 'Examiner 1',
        examinerEmail: 'e1@fpt.edu.vn',
        examinerTeachingOverlapCount: 2,
        pendingHours: 49.5,
        isOverdueSla: true,
        examOfficerName: 'EO 1',
        summary: {
          totalTickets: 1,
          scheduledCount: 0,
          inProgressCount: 0,
          submittedCount: 0,
          aiGradedCount: 1,
          auditedCount: 0,
          violationLockedCount: 0,
          finalizedCount: 0,
          publishedCount: 0,
          absentCount: 0,
          suspendedCount: 0,
          canReassignStaff: true,
          canMarkAbsent: false,
          canFinalizeGrading: true,
          canPublishGrades: false,
          pending05AReconciliationCount: 1,
        },
        students: [
          {
            ticketId,
            studentId: 'stu-1',
            studentCode: 'SE170001',
            fullName: 'Nguyen Van A',
            seatNumber: 1,
            status: 'AI_GRADED',
            isLocked: false,
            isViolationLocked: false,
            isSuspended: false,
            isAbsent: false,
            examSetCode: 'SET-01',
            deviceId: 'DEV-01',
            deviceUnlockCount: 0,
            violationCount: 0,
            aiScore: 8.5,
            finalScore: 8.5,
            auditedByName: null,
            overrideReason: null,
            submittedAt: '2026-11-20T09:00:00.000Z',
            gradesPublishedAt: null,
            hasPending05AReconciliation: true,
          },
        ],
        recentAuditLogs: [
          {
            id: 'log-1',
            action: 'REASSIGN_SHIFT_STAFF',
            actorName: 'EO 1',
            detail: 'Changed examiner',
            createdAt: '2026-11-20T08:00:00.000Z',
          },
        ],
      },
    } as never)

    const put = vi.spyOn(apiClient, 'put').mockResolvedValueOnce({
      data: {
        shiftId,
        proctorUserId: 'p2',
        proctorName: 'Proctor 2',
        examinerUserId: 'e2',
        examinerName: 'Examiner 2',
        updatedAt: '2026-11-20T08:10:00.000Z',
      },
    } as never)

    const post = vi
      .spyOn(apiClient, 'post')
      .mockResolvedValueOnce({
        data: {
          ticketId,
          shiftId,
          studentCode: 'SE170001',
          fullName: 'Nguyen Van A',
          seatNumber: 1,
          previousStatus: 'LOCKED',
          newStatus: 'IN_PROGRESS',
          reopenedForExam: true,
          requeuedGradingJobs: 0,
          updatedAt: '2026-11-20T08:15:00.000Z',
          message: 'Đã gỡ đình chỉ.',
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          shiftId,
          markedCount: 2,
          markedStudentCodes: ['SE170002', 'SE170003'],
          updatedAt: '2026-11-20T09:35:00.000Z',
          message: 'Đã chốt vắng thi.',
        },
      } as never)
      .mockResolvedValueOnce({
        data: {
          shiftId,
          finalizedCount: 20,
          alreadyFinalizedCount: 4,
          totalTickets: 24,
          finalizedAt: '2026-11-20T10:00:00.000Z',
          message: 'Đã chốt điểm toàn ca.',
        },
      } as never)

    const overview = await officialExamService.getShiftOverview(shiftId)
    expect(overview.summary.canReassignStaff).toBe(true)
    expect(overview.summary.pending05AReconciliationCount).toBe(1)
    expect(overview.students[0].hasPending05AReconciliation).toBe(true)
    expect(overview.examinerTeachingOverlapCount).toBe(2)
    expect(overview.pendingHours).toBe(49.5)
    expect(overview.isOverdueSla).toBe(true)
    expect(overview.students[0].studentCode).toBe('SE170001')
    expect(overview.recentAuditLogs).toHaveLength(1)
    expect(get).toHaveBeenCalledWith(`/official-exams/shifts/${shiftId}/overview`)

    const staff = await officialExamService.reassignShiftStaff(shiftId, {
      proctorUserId: 'p2',
      examinerUserId: 'e2',
      reason: '  Đổi nhân sự đột xuất  ',
    })
    expect(staff.examinerName).toBe('Examiner 2')
    expect(put).toHaveBeenCalledWith(`/official-exams/shifts/${shiftId}/staff`, {
      proctorUserId: 'p2',
      examinerUserId: 'e2',
      reason: 'Đổi nhân sự đột xuất',
    })

    const unsuspended = await officialExamService.unsuspendTicket(ticketId, {
      reason: '  Xác minh lỗi hệ điều hành  ',
      reopenForExam: true,
    })
    expect(unsuspended.reopenedForExam).toBe(true)
    expect(post).toHaveBeenNthCalledWith(1, `/official-exams/tickets/${ticketId}/unsuspend`, {
      reason: 'Xác minh lỗi hệ điều hành',
      reopenForExam: true,
    })

    const absent = await officialExamService.markAbsentTickets(shiftId, 'Vắng mặt cuối ca')
    expect(absent.markedCount).toBe(2)
    expect(absent.markedStudentCodes).toEqual(['SE170002', 'SE170003'])
    expect(post).toHaveBeenNthCalledWith(2, `/official-exams/shifts/${shiftId}/mark-absent`, {
      reason: 'Vắng mặt cuối ca',
    })

    const finalized = await officialExamService.finalizeShiftGrading(shiftId)
    expect(finalized.totalTickets).toBe(24)
    expect(post).toHaveBeenNthCalledWith(
      3,
      `/official-exams/shifts/${shiftId}/finalize-grading`,
      {},
      { timeout: 90_000 },
    )
  })
})
