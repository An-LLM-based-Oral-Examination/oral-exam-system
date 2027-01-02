import { expect, test } from '../fixtures/test'
import { E2E_IDS, makeUser, makeUuid } from '../helpers/mock-data'

const sessionId = makeUuid('0f04', 1)
const shiftId = makeUuid('0f04', 2)
const ticketId = makeUuid('0f04', 3)
const examSetId = makeUuid('0f04', 4)

test.describe('Area 4 — MF-04 Official Exam End-to-End Flows', () => {
  test('EO @wave02 views 24-seat room estimate and defaults RequestExamPreparationDialog from max students per room', async ({
    page,
    authSession,
    apiMocks,
  }) => {
    const lecturer = makeUser('Instructor')
    const proctor = makeUser('Proctor')

    // Keep the browser, shift and preparation deadline inside the shared FA26 semester.
    await page.clock.setFixedTime(new Date('2026-10-15T03:00:00Z'))
    await authSession.seedSession('ExaminationOfficer')
    await apiMocks.mockJson('GET', '/api/v1/official-exams/sessions', 200, [
      {
        id: sessionId,
        courseId: E2E_IDS.course,
        courseCode: 'PRN231',
        courseName: 'Building Cross-Platform Back-End Applications',
        semesterId: E2E_IDS.semester,
        examAttemptType: 'FE',
        examStructureId: E2E_IDS.examStructure,
        title: 'PRN231 · Fall 2026 · FE',
        examDate: '2026-11-20',
        hasFollowUp: false,
        maxFollowUpQuestions: 2,
        examInputMode: 'VoiceWithTranscriptEdit',
        transcriptBufferSeconds: 60,
        status: 'scheduled',
      },
    ])
    await apiMocks.mockJson('GET', '/api/v1/official-exams/shifts*', 200, [
      {
        id: shiftId,
        sessionId,
        shiftName: 'Ca 1 · P101',
        roomLab: 'P101',
        startTime: '2026-11-20T01:00:00.000Z',
        endTime: '2026-11-20T03:00:00.000Z',
        maxSeats: 24,
        assignedTicketsCount: 0,
        status: 'scheduled',
        isExamPublished: false,
        proctorUserId: proctor.id,
        examinerUserId: lecturer.id,
      },
    ])
    await apiMocks.mockJson('GET', '/api/v1/official-exams/preparations*', 200, [])
    await apiMocks.mockJson('GET', '/api/v1/official-exams/exam-sets*', 200, [])
    await apiMocks.mockJson(
      'GET',
      `/api/v1/official-exams/sessions/${sessionId}/enrollment-estimate`,
      200,
      {
        sessionId,
        courseId: E2E_IDS.course,
        courseCode: 'PRN231',
        courseName: 'Building Cross-Platform Back-End Applications',
        semesterId: E2E_IDS.semester,
        semesterCode: 'FA26',
        examAttemptType: 'FE',
        candidateSource: 'imported',
        hasImportedCandidates: true,
        importedCandidateCount: 24,
        semesterEnrolledCount: 24,
        eligibleStudentCount: 24,
        allocatedStudentCount: 0,
        unallocatedStudentCount: 24,
        maxStudentsPerRoom: 24,
        recommendedTotalRooms: 1,
        recommendedAdditionalRooms: 1,
        currentShiftRoomCount: 0,
        currentTotalCapacity: 0,
        currentAvailableSeats: 0,
        handedOverExamSetCount: 0,
      },
    )
    await apiMocks.mockJson(
      'GET',
      `/api/v1/official-exams/sessions/${sessionId}/candidates*`,
      200,
      {
        sessionId,
        examAttemptType: 'FE',
        totalCount: 24,
        allocatedCount: 0,
        unallocatedCount: 24,
        pageNumber: 1,
        pageSize: 100,
        items: [],
      },
    )
    await apiMocks.mockJson('GET', `/api/v1/courses/${E2E_IDS.course}/lecturers`, 200, [
      {
        lecturerId: lecturer.id,
        fullName: lecturer.fullName,
        email: lecturer.email,
        semesterId: E2E_IDS.semester,
      },
    ])
    await apiMocks.mockJson('GET', '/api/v1/semesters/classes*', 200, [])
    await apiMocks.mockJson('GET', '/api/v1/examination-officer/appeals/allocation-proposal', 200, [])
    await apiMocks.mockJson(
      'GET',
      `/api/v1/courses/${E2E_IDS.course}/shift-staff-candidates*`,
      200,
      {
        proctors: [{ userId: proctor.id, fullName: proctor.fullName, detail: proctor.email }],
        examiners: [{ userId: lecturer.id, fullName: lecturer.fullName, detail: lecturer.email }],
        departmentHeadIds: [E2E_IDS.users.DepartmentHead],
      },
    )
    await apiMocks.mockJson('GET', '/api/v1/official-exams/shift-staff*', 200, {
      proctors: [
        {
          userId: proctor.id,
          fullName: proctor.fullName,
          email: proctor.email,
          username: 'proctor',
          role: 'proctor',
          detail: proctor.email,
          isCourseAssigned: false,
        },
      ],
      examiners: [
        {
          userId: lecturer.id,
          fullName: lecturer.fullName,
          email: lecturer.email,
          username: 'lecturer',
          role: 'lecturer',
          detail: lecturer.email,
          isCourseAssigned: true,
        },
      ],
    })
    await apiMocks.mockJson(
      'POST',
      `/api/v1/official-exams/sessions/${sessionId}/preparation`,
      201,
      {
        id: makeUuid('0f04', 99),
        sessionId,
        requiredSetCount: 4,
        deadline: '2026-11-18T10:00:00.000Z',
      },
    )

    await page.goto(`/examination-officer/exams/${sessionId}`, { waitUntil: 'domcontentloaded' })
    await expect(page.getByText(/PRN231 · Fall 2026 · FE/)).toBeVisible()

    await page.getByRole('tab', { name: /Yêu cầu & Nhận đề/ }).click()
    const requestPreparation = page.getByRole('button', { name: /Yêu cầu chuẩn bị đề/ })
    await expect(requestPreparation).toBeEnabled()
    await requestPreparation.click()
    const prepDialog = page.getByRole('dialog')
    await expect(prepDialog).toBeVisible()

    const setCountInput = prepDialog.getByLabel(/Số bộ đề cần chuẩn bị/)
    await expect(setCountInput).toHaveValue('24')

    await setCountInput.fill('4')
    await prepDialog.getByLabel(/Hạn bàn giao bộ đề/).fill('2026-11-18T17:00')
    await prepDialog.getByLabel(/Ghi chú cho Trưởng Bộ môn/).fill('Chuẩn bị 4 bộ đề thi FE.')
    await prepDialog.getByRole('button', { name: /Gửi yêu cầu cho Trưởng BM/ }).click()

    await expect(prepDialog).toBeHidden()
    const prepRequests = apiMocks.getRequests(`/api/v1/official-exams/sessions/${sessionId}/preparation`)
    expect(prepRequests).toHaveLength(1)
    expect(prepRequests[0]?.body).toMatchObject({
      requiredSetCount: 4,
      notes: 'Chuẩn bị 4 bộ đề thi FE.',
    })

    await page.getByRole('tab', { name: /DSSV dự thi/ }).click()
    await expect(page.getByText(/Danh sách thí sinh dự thi · Thi lần 1/)).toBeVisible()
  })

  test('Proctor @wave02 marks seat attendance and logs anti-cheat violation without grade/unlock actions', async ({
    page,
    authSession,
    apiMocks,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const student = makeUser('Student')
    let isCheckedIn = false

    await authSession.seedSession('Proctor')
    await apiMocks.mockJson('GET', '/api/v1/official-exams/shifts*', 200, [
      {
        id: shiftId,
        sessionId,
        shiftName: 'Ca 1 · PRN231 FE',
        roomLab: 'LAB-301',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        proctorUserId: E2E_IDS.users.Proctor,
        examinerUserId: E2E_IDS.users.Instructor,
        status: 'in_progress',
        isExamPublished: true,
        maxSeats: 24,
      },
    ])

    await apiMocks.mockJson('GET', `/api/v1/official-exams/shifts/${shiftId}/recovery`, 200, [])
    await apiMocks.mockJson('GET', `/api/v1/official-exams/recovery/incidents/room/${shiftId}`, 200, [])
    await page.route(`**/api/v1/proctor/shifts/${shiftId}/attendance`, async (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          shiftId,
          shiftName: 'Ca 1 · PRN231 FE',
          roomLab: 'LAB-301',
          shiftStatus: 'in_progress',
          startTime: '2026-11-20T08:00:00.000Z',
          endTime: '2026-11-20T09:30:00.000Z',
          totalSeats: 24,
          assignedTicketsCount: 1,
          checkedInCount: isCheckedIn ? 1 : 0,
          inProgressCount: isCheckedIn ? 1 : 0,
          submittedCount: 0,
          suspendedCount: 0,
          seats: [
            {
              seatNumber: 1,
              isOccupied: true,
              ticketId,
              studentId: student.id,
              studentCode: 'SE180001',
              fullName: student.fullName,
              deviceId: 'BYOD-SE180001-DEVICE',
              violationCount: 0,
              examSetId,
              examSetCode: 'PRN-FE-01',
              status: isCheckedIn ? 'IN_PROGRESS' : 'SCHEDULED',
              isCheckedIn,
              isSuspended: false,
            },
          ],
        }),
      })
    })

    await page.route(`**/api/v1/proctor/tickets/${ticketId}/attendance`, async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback()
      isCheckedIn = true
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ticketId,
          shiftId,
          studentId: student.id,
          studentCode: 'SE180001',
          fullName: student.fullName,
          seatNumber: 1,
          examSetId,
          examSetCode: 'PRN-FE-01',
          status: 'IN_PROGRESS',
          isSuspended: false,
          updatedAt: '2026-11-20T08:05:00.000Z',
        }),
      })
    })

    await apiMocks.mockJson(
      'GET',
      `/api/v1/official-exams/shifts/${shiftId}/anti-cheat/logs`,
      200,
      [],
    )
    await apiMocks.mockJson('POST', `/api/v1/proctor/shifts/${shiftId}/violations`, 201, {
      id: makeUuid('0f04', 20),
      shiftId,
      ticketId,
      studentId: student.id,
      eventType: 'UNAUTHORIZED_DEVICE',
      severity: 'HIGH',
      details: 'Thí sinh sử dụng thiết bị cấm trong phòng thi.',
      occurredAt: '2026-11-20T08:12:00.000Z',
    })

    await page.goto('/proctor', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('main').getByRole('heading', { name: 'Lịch phân công' })).toBeVisible()
    await page.getByRole('button', { name: 'Mở menu điều hướng' }).click()
    await expect(page.getByRole('navigation', { name: 'Các phân hệ portal' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Giám sát phòng thi', exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: 'Đóng menu', exact: true }).click()
    await page.getByRole('link', { name: /Vào phòng thi.*PRN231/ }).click()

    const seat = page.getByRole('button', { name: /#01/ }).filter({ hasText: 'SE180001' })
    const details = page.getByRole('dialog', { name: 'Chi tiết thí sinh' })
    await expect(seat).toBeVisible()
    await expect(details).toHaveCount(0)
    await seat.click()
    await expect(details.getByRole('button', { name: 'Có mặt' })).toBeInViewport()
    await page.keyboard.press('Escape')
    await expect(seat).toBeFocused()
    await seat.click()
    await expect(page.getByRole('button', { name: /Công bố điểm/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Đình chỉ vé/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /Mở khóa máy/ })).toHaveCount(0)

    await details.getByRole('button', { name: 'Có mặt' }).click()
    await expect(page.getByText('Đã điểm danh ghế 1.')).toBeVisible()

    await details.getByRole('button', { name: 'Lập biên bản' }).click()
    const report = page.getByRole('dialog', { name: 'Lập biên bản' })
    const violationType = report.getByRole('button', { name: 'Loại vi phạm' })
    await violationType.click()
    await page.getByRole('option', { name: 'Thiết bị cấm' }).click()
    await expect(violationType).toBeFocused()
    const severity = report.getByRole('button', { name: 'Mức độ' })
    await severity.click()
    await page.keyboard.press('Escape')
    await expect(report).toBeVisible()
    await expect(severity).toBeFocused()
    await report
      .getByLabel('Nội dung biên bản')
      .fill('Thí sinh sử dụng thiết bị cấm trong phòng thi.')
    await report.getByRole('button', { name: 'Gửi biên bản' }).click()
    await expect(page.getByText(/Đã ghi nhận biên bản vi phạm tại ghế #1/)).toBeVisible()

    const violationRequests = apiMocks.getRequests(`/api/v1/proctor/shifts/${shiftId}/violations`)
    expect(violationRequests).toHaveLength(1)
    expect(violationRequests[0]?.body).toMatchObject({
      ticketId,
      eventType: 'UNAUTHORIZED_DEVICE',
      severity: 'HIGH',
      details: 'Thí sinh sử dụng thiết bị cấm trong phòng thi.',
    })
  })

  test('Lecturer @wave02 audits MF-04 evidence and overrides score with reason without grade publish button', async ({
    page,
    authSession,
    apiMocks,
  }) => {
    const student = makeUser('Student')
    const submissionId = makeUuid('0f04', 31)
    const questionContent = 'Giải thích nguyên lý Dependency Inversion và cho ví dụ.'
    const overrideReason = 'Thí sinh giải thích đúng nguyên lý DIP và có ví dụ minh họa.'
    await authSession.seedSession('Instructor')

    await apiMocks.mockJson('GET', '/api/v1/official-exams/shifts*', 200, [
      {
        id: shiftId,
        sessionId,
        shiftName: 'Ca 1 · PRN231 FE',
        roomLab: 'LAB-301',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        proctorUserId: E2E_IDS.users.Proctor,
        examinerUserId: E2E_IDS.users.Instructor,
        status: 'completed',
        isExamPublished: true,
      },
    ])
    await apiMocks.mockJson(
      'GET',
      `/api/v1/official-exams/shifts/${shiftId}/overview`,
      200,
      {
        shiftId,
        sessionId,
        shiftName: 'Ca 1 · PRN231 FE',
        roomLab: 'LAB-301',
        startTime: '2026-11-20T08:00:00.000Z',
        endTime: '2026-11-20T09:30:00.000Z',
        status: 'completed',
        proctorUserId: E2E_IDS.users.Proctor,
        examinerUserId: E2E_IDS.users.Instructor,
        gradingFinalizedAt: null,
        isGradesPublished: false,
        gradesPublishedAt: null,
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
          canReassignStaff: false,
          canMarkAbsent: false,
          canFinalizeGrading: false,
          canPublishGrades: false,
          pending05AReconciliationCount: 0,
        },
        students: [],
        recentAuditLogs: [],
      },
    )
    await apiMocks.mockJson(
      'GET',
      `/api/v1/official-exams/shifts/${shiftId}/audit-evidence`,
      200,
      [
        {
          ticketId,
          studentCode: 'SE180001',
          fullName: student.fullName,
          seatNumber: 1,
          submissionId,
          questionId: makeUuid('0f04', 32),
          questionContent,
          maxPoints: 2.5,
          status: 'AI_GRADED',
          audioR2Url: null,
          audioHashSha256: 'a'.repeat(64),
          transcriptWhisper: 'Dependency Inversion giúp tách tầng Application khỏi Infrastructure.',
          aiScore: 6.5,
          confidenceScore: 0.62,
          isSuspicious: true,
          suspiciousReason: 'Độ tin cậy AI dưới 70%, cần giảng viên hậu kiểm.',
          cotTrace: 'Thí sinh nêu được ý chính nhưng thiếu ví dụ Interface.',
          finalScore: 6.5,
          isLocked: false,
        },
      ],
    )
    await apiMocks.mockJson('PUT', `/api/v1/official-exams/tickets/${ticketId}/override-score`, 200, {
      auditId: makeUuid('0f04', 30),
      ticketId,
      lecturerId: E2E_IDS.users.Instructor,
      originalAiScore: 6.5,
      auditedScore: 8.0,
      overrideReason,
      ticketStatus: 'AI_GRADED',
      isLocked: false,
      auditedAt: '2026-11-20T10:00:00.000Z',
    })

    await page.goto(`/lecturer/audit?shiftId=${shiftId}`, { waitUntil: 'domcontentloaded' })
    await expect(page.getByText('SE180001').first()).toBeVisible()
    await expect(page.getByText('Độ tin cậy thấp', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Xem bài' }).click()
    await expect(page.getByText(questionContent, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Chỉnh điểm', exact: true }).click()
    await expect(page.getByRole('button', { name: /Công bố điểm/ })).toHaveCount(0)

    const adjustment = page.getByRole('dialog', { name: 'Điều chỉnh điểm' })
    const score = adjustment.getByLabel('Điểm sau hậu kiểm')
    await expect(score).toHaveAttribute('max', '2.5')
    await score.fill('2')
    await adjustment.getByLabel('Lý do điều chỉnh').fill(overrideReason)
    await adjustment.getByRole('button', { name: 'Lưu điểm', exact: true }).click()

    await expect(adjustment).toHaveCount(0)
    const overrideRequests = apiMocks.getRequests(
      `/api/v1/official-exams/tickets/${ticketId}/override-score`,
    )
    expect(overrideRequests).toHaveLength(1)
    expect(overrideRequests[0]?.body).toMatchObject({
      ticketId,
      submissionId,
      auditedScore: 8,
      overrideReason,
    })
    expect(apiMocks.getRequests(`/api/v1/official-exams/tickets/${ticketId}/lock`)).toHaveLength(0)
  })

  test('Student @wave02 sees the official exam schedule and desktop instructions', async ({
    page,
    authSession,
    apiMocks,
  }) => {
    await authSession.seedSession('Student')
    await apiMocks.mockJson('GET', '/api/v1/student/dashboard', 200, {
      officialExamTickets: [{
        ticketId,
        shiftId,
        courseCode: 'PRN231',
        courseName: 'Building Cross-Platform Back-End Applications',
        sessionTitle: 'PRN231 Final Oral Exam',
        roomLab: 'Lab 101',
        seatNumber: 5,
        examDate: '2027-11-20',
        startTime: '2027-11-20T08:00:00Z',
        endTime: '2027-11-20T09:30:00Z',
        status: 'SCHEDULED',
        isGradesPublished: false,
      }],
    })

    await page.goto('/exam', { waitUntil: 'domcontentloaded' })
    await expect(page.getByText('Bài thi được thực hiện trên ứng dụng desktop.')).toBeVisible()
    await expect(page.getByText('PRN231 Final Oral Exam', { exact: true })).toBeVisible()
    await expect(page.getByText(/Lab 101/)).toBeVisible()
    await expect(page.getByRole('button', { name: /Xác nhận nhận máy|Kiểm tra Microphone/ })).toHaveCount(0)
  })
})
