import { expect, test } from '../fixtures/test'
import { isLiveApiMode } from '../fixtures/env'
import { E2E_IDS, makeCourse, makeSemester, makeUser, makeUuid } from '../helpers/mock-data'

test.describe('Phase 3 v3.1 — MF-01 Gemini 3.8 Live AI Tutor Conversation', () => {
  test('Student navigates from sidebar "Trợ giảng AI Live" to /practice/live, runs real AudioWorklet Pre-Flight, discusses over mocked WS, and views 4-point Study Summary (no 0-10 score)', async ({
    page,
    authSession,
    apiMocks,
  }) => {
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text())
    })
    page.on('pageerror', (err) => {
      pageErrors.push(err.message)
    })

    await authSession.seedSession('Student')

    const courseId = E2E_IDS.course
    const liveSessionId = makeUuid('0301', 1)

    if (!isLiveApiMode()) {
      await apiMocks.mockJson('GET', '/api/v1/student/classes/my-classes', 200, [
        {
          classId: E2E_IDS.class1,
          classCode: 'SE1801',
          className: 'SE1801 - PRN231',
          courseId,
          courseCode: 'PRN231',
          courseName: 'Building Cross-Platform Back-End Applications with .NET',
          semesterId: E2E_IDS.semester,
          semesterCode: 'FA26',
          lecturerName: 'Trần Văn Giảng Viên',
        },
      ])

      await apiMocks.mockJson('GET', '/api/v1/courses', 200, [
        makeCourse({
          id: courseId,
          code: 'PRN231',
          name: 'Building Cross-Platform Back-End Applications with .NET',
        }),
      ])

      await apiMocks.mockJson('GET', '/api/v1/practice/student/history*', 200, [])
      await apiMocks.mockJson('GET', '/api/v1/practice/config*', 200, {
        minMixedPracticeQuestions: 3,
        maxMixedPracticeQuestions: 10,
        maxPracticeQuestionsPerSession: 10,
        maxPracticeFollowUpQuestions: 2,
        sessionInactivityTimeoutMinutes: 5,
        transcriptBufferSeconds: 60,
        courseId,
        liveEnabled: true,
        liveMaxSessionsPerCoursePerDay: 3,
        liveRemainingSessionsTodayForCourse: 3,
        liveMaxDurationSeconds: 300,
        liveIdleTimeoutSeconds: 45,
        liveMaxOffTopicStrikes: 2,
      })

      await apiMocks.mockJson('POST', '/api/v1/practice/live-sessions/token', 200, {
        sessionId: liveSessionId,
        courseCode: 'PRN231',
        courseName: 'Building Cross-Platform Back-End Applications with .NET',
        isEnglishCourse: false,
        activeClosCount: 4,
        questionId: null,
        questionTitle: null,
        questionContent: null,
        cloCode: null,
        persona: null,
        ephemeralToken: 'auth_tokens/e2e-ephemeral-token',
        model: 'gemini-3.8-live',
        expiresAtUtc: '2026-12-10T05:00:00Z',
        maxDurationSeconds: 300,
        idleTimeoutSeconds: 45,
        maxOffTopicStrikes: 2,
        remainingSessionsTodayForCourse: 2,
      })

      const studySummary = [
        'Các nội dung đã trao đổi:',
        '- Đã thảo luận về sự khác biệt giữa Scoped và Singleton trong ASP.NET Core.',
        '',
        'Điểm mạnh:',
        '- Giải thích chính xác cách dùng DbContext với vòng đời Scoped.',
        '',
        'Điểm cần ôn thêm:',
        '- Xem lại lỗi Captive Dependency khi inject Scoped vào Singleton.',
        '',
        'Gợi ý bước tiếp theo:',
        '- Thực hành tạo IServiceScopeFactory trong BackgroundService.',
      ].join('\n')

      await apiMocks.mockJson(
        'POST',
        `/api/v1/practice/live-sessions/${liveSessionId}/complete`,
        200,
        {
          sessionId: liveSessionId,
          summaryText: studySummary,
          terminationReason: 'completed_by_student',
          offTopicStrikes: 0,
          durationSeconds: 32,
          isSuspicious: false,
          suspiciousReason: null,
          answerId: null,
          score: null,
          confidenceScore: null,
          feedback: studySummary,
          details: [],
        },
      )

      await page.routeWebSocket(/generativelanguage\.googleapis\.com/i, (ws) => {
        let sentSetupComplete = false
        let sentGreeting = false
        ws.onMessage((raw) => {
          const text = typeof raw === 'string' ? raw : raw.toString('utf8')
          if (!sentSetupComplete && text.includes('setup')) {
            sentSetupComplete = true
            ws.send(JSON.stringify({ setupComplete: {} }))
            return
          }
          if (!sentGreeting && text.includes('clientContent')) {
            sentGreeting = true
            ws.send(
              JSON.stringify({
                serverContent: {
                  outputTranscription: {
                    text: 'Chào bạn, hôm nay mình cùng ôn phần nào của môn PRN231 nhỉ?',
                  },
                  turnComplete: true,
                },
              }),
            )
          }
        })
      })
    }

    // 1. Open /practice, verify Live is separated, and navigate via dedicated sidebar link to /practice/live
    await page.goto('/practice', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('radio', { name: /Trợ giảng AI Live|Phỏng vấn trực tiếp/i })).toHaveCount(0)
    const liveSidebarLink = page.getByRole('link', { name: 'Trợ giảng AI Live' })
    await expect(liveSidebarLink).toBeVisible()
    await liveSidebarLink.click()
    await expect(page).toHaveURL(/\/practice\/live/)

    if (!isLiveApiMode()) {
      await expect(page.getByText('Lượt còn lại hôm nay (môn này)')).toBeVisible()
      await expect(page.getByText('3/3', { exact: true })).toBeVisible()
      await expect(page.getByRole('radio')).toHaveCount(0)
    }

    // 2. Run real AudioWorklet + Chromium fake mic Pre-Flight
    await page.getByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i }).click()
    await expect(page.getByText(/Bước kiểm tra micro đã sẵn sàng/i)).toBeVisible()

    // Confirm headphone checkbox and start conversation
    await page.getByRole('checkbox', { name: /tai nghe/i }).check()
    await page.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i }).click()

    // 3. Verify animated voice stage (live text transcript hidden during conversation), subject scope card, and Push-to-Talk toggle
    await expect(page.getByText('Trò chuyện trực tiếp bằng giọng nói')).toBeVisible()
    await expect(page.getByTestId('live-voice-stage')).toBeVisible()
    await expect(page.getByText('Phạm vi môn học đang trò chuyện')).toBeVisible()
    if (!isLiveApiMode()) {
      await expect(page.getByText('1 lượt đã ghi nhận')).toBeVisible()
      await expect(
        page.getByText(/Chào bạn, hôm nay mình cùng ôn phần nào của môn PRN231 nhỉ\?/i),
      ).toHaveCount(0)
    }

    await page.getByRole('button', { name: /Nhấn để nói \(Space\)/i }).click()
    await expect(page.getByRole('button', { name: /Giữ để nói/i })).toBeVisible()

    // Verify ephemeralToken never leaked into sessionStorage
    const hasLeakedToken = await page.evaluate(() =>
      Object.values(window.sessionStorage).some((val) => val.includes('e2e-ephemeral-token')),
    )
    expect(hasLeakedToken).toBe(false)

    // 4. End conversation -> verify 4-point Study Summary + collapsible transcript (NO 0-10 score/Rubric)
    await page.getByRole('button', { name: /Kết thúc & Tổng kết buổi học/i }).click()
    await expect(page.getByText(/Tổng kết buổi trò chuyện · Trợ giảng AI Live/i)).toBeVisible()
    if (!isLiveApiMode()) {
      await expect(page.getByText('Bản tổng kết buổi học')).toBeVisible()
      await expect(page.getByText(/Giải thích chính xác cách dùng DbContext với vòng đời Scoped/i)).toBeVisible()
      await expect(page.getByText('Đã tổng kết')).toBeVisible()
      await expect(page.getByText(/Chi tiết theo tiêu chí Rubric/i)).toHaveCount(0)
      await page.getByRole('button', { name: /Xem lại hội thoại 2 chiều/i }).click()
      await expect(
        page.getByText(/Chào bạn, hôm nay mình cùng ôn phần nào của môn PRN231 nhỉ\?/i),
      ).toBeVisible()
      expect(apiMocks.getUnmockedHits()).toEqual([])
    }

    expect(pageErrors).toEqual([])
    expect(consoleErrors).toEqual([])
  })

  test('Student sees 503 graceful fallback reassuring quota is not deducted and can return to /practice', async ({
    page,
    authSession,
    apiMocks,
  }) => {
    await authSession.seedSession('Student')
    const courseId = E2E_IDS.course

    if (!isLiveApiMode()) {
      await apiMocks.mockJson('GET', '/api/v1/student/classes/my-classes', 200, [
        {
          classId: E2E_IDS.class1,
          classCode: 'SE1801',
          className: 'SE1801 - PRN231',
          courseId,
          courseCode: 'PRN231',
          courseName: 'Building Cross-Platform Back-End Applications with .NET',
          semesterId: E2E_IDS.semester,
          semesterCode: 'FA26',
          lecturerName: 'Trần Văn Giảng Viên',
        },
      ])
      await apiMocks.mockJson('GET', '/api/v1/courses', 200, [
        makeCourse({ id: courseId, code: 'PRN231', name: 'Cross-Platform .NET' }),
      ])
      await apiMocks.mockJson('GET', '/api/v1/practice/student/history*', 200, [])
      await apiMocks.mockJson('GET', '/api/v1/practice/config*', 200, {
        minMixedPracticeQuestions: 3,
        maxMixedPracticeQuestions: 10,
        maxPracticeQuestionsPerSession: 10,
        maxPracticeFollowUpQuestions: 2,
        sessionInactivityTimeoutMinutes: 5,
        transcriptBufferSeconds: 60,
        courseId,
        liveEnabled: true,
        liveMaxSessionsPerCoursePerDay: 3,
        liveRemainingSessionsTodayForCourse: 3,
        liveMaxDurationSeconds: 300,
        liveIdleTimeoutSeconds: 45,
        liveMaxOffTopicStrikes: 2,
      })
      await apiMocks.mockProblem(
        'POST',
        '/api/v1/practice/live-sessions/token',
        503,
        'Gemini Live API đang tạm bận.',
      )
    }

    await page.goto(`/practice/live?courseId=${courseId}`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: /Kiểm tra micro & vào trò chuyện/i }).click()
    await page.getByRole('checkbox', { name: /tai nghe/i }).check()
    await page.getByRole('button', { name: /Bắt đầu trò chuyện ngay/i }).click()

    if (!isLiveApiMode()) {
      await expect(
        page.getByRole('heading', { name: /Trợ giảng AI Live tạm thời gián đoạn/i }),
      ).toBeVisible()
      await expect(page.getByText(/Lượt trò chuyện trong ngày KHÔNG bị trừ/i)).toBeVisible()
      await page.getByRole('link', { name: /Chuyển sang Luyện tập từng câu/i }).click()
      await expect(page).toHaveURL(/\/practice\?course=/)
    }
  })

  test('Admin toggles Practice:LiveEnabled boolean config and updates course maxLivePracticePerDay override', async ({
    page,
    authSession,
    apiMocks,
  }) => {
    await authSession.seedSession('Admin')
    const courseId = E2E_IDS.course
    const programSeId = makeUuid('0302', 1)

    let liveEnabledVal = 'true'
    let currentMaxLive: number | null = 4
    let lastUpdateBody: Record<string, unknown> | null = null

    if (!isLiveApiMode()) {
      await page.route('**/api/v1/admin/system-configs**', async (route) => {
        const req = route.request()
        const method = req.method().toUpperCase()
        const url = new URL(req.url())
        if (method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([
              {
                id: 'cfg-live-1',
                key: 'Practice:LiveEnabled',
                value: liveEnabledVal,
                description: 'Bật/tắt phỏng vấn trực tiếp',
                updatedAt: '2026-12-10T00:00:00Z',
              },
              {
                id: 'cfg-live-2',
                key: 'Practice:LiveMaxSessionsPerCoursePerDay',
                value: '3',
                description: 'Hạn ngạch mặc định',
                updatedAt: '2026-12-10T00:00:00Z',
              },
            ]),
          })
          return
        }
        if (method === 'PUT' && url.pathname.includes('Practice%3ALiveEnabled')) {
          const body = JSON.parse(req.postData() || '{}') as { value?: string }
          liveEnabledVal = body.value ?? liveEnabledVal
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id: 'cfg-live-1',
              key: 'Practice:LiveEnabled',
              value: liveEnabledVal,
              description: 'Bật/tắt phỏng vấn trực tiếp',
              updatedAt: '2026-12-10T01:00:00Z',
            }),
          })
          return
        }
        await route.fallback()
      })
    }

    await page.goto('/admin/configs', { waitUntil: 'domcontentloaded' })
    await expect(page.getByText('Practice:LiveEnabled').first()).toBeVisible()
    await page.getByRole('button', { name: 'Chỉnh sửa Practice:LiveEnabled' }).first().click()
    await page.getByLabel(/Giá trị cấu hình/i).selectOption('false')
    await page.getByRole('button', { name: /Lưu cấu hình/i }).click()
    await expect(
      page.getByText('Đã cập nhật cấu hình "Bật chế độ Trợ giảng AI Live".'),
    ).toBeVisible()

    if (!isLiveApiMode()) {
      await apiMocks.mockJson('GET', '/api/v1/semesters*', 200, [makeSemester()])
      await apiMocks.mockJson('GET', '/api/v1/academic-programs*', 200, [
        {
          id: programSeId,
          code: 'SE',
          name: 'Software Engineering',
          departmentHeadUserId: E2E_IDS.users.DepartmentHead,
          departmentHeadName: 'Lê Thị Trưởng Bộ Môn',
          isActive: true,
          coursesCount: 1,
        },
      ])
      await apiMocks.mockJson('GET', '/api/v1/admin/users*', 200, {
        items: [makeUser('DepartmentHead')],
        totalCount: 1,
        page: 1,
        pageSize: 100,
        totalPages: 1,
      })

      await page.route('**/api/v1/admin/courses**', async (route) => {
        const req = route.request()
        const method = req.method().toUpperCase()
        if (method === 'GET') {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify([
              {
                ...makeCourse({ id: courseId, code: 'PRN231', name: 'Cross-Platform .NET' }),
                academicProgramId: programSeId,
                semesterId: E2E_IDS.semester,
                semesterCode: 'FA26',
                maxMockExamsPerDay: 3,
                maxLivePracticePerDay: currentMaxLive,
              },
            ]),
          })
          return
        }
        if (method === 'PUT') {
          lastUpdateBody = JSON.parse(req.postData() || '{}') as Record<string, unknown>
          if (lastUpdateBody.clearMaxLivePracticePerDay === true) {
            currentMaxLive = null
          } else if (typeof lastUpdateBody.maxLivePracticePerDay === 'number') {
            currentMaxLive = lastUpdateBody.maxLivePracticePerDay
          }
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ...makeCourse({ id: courseId, code: 'PRN231', name: 'Cross-Platform .NET' }),
              maxLivePracticePerDay: currentMaxLive,
            }),
          })
          return
        }
        await route.fallback()
      })
    }

    await page.goto('/admin/courses', { waitUntil: 'domcontentloaded' })
    if (!isLiveApiMode()) {
      await expect(page.getByText(/Live: 4 phiên\/ngày/i).first()).toBeVisible()
      await page.getByRole('button', { name: 'Sửa môn học PRN231' }).click()
      await page.getByLabel(/Hạn ngạch Trợ giảng AI Live mỗi ngày/i).fill('')
      await page.getByRole('button', { name: 'Cập nhật môn học' }).click()
      await expect(page.getByText('Đã cập nhật môn học [PRN231] thành công.')).toBeVisible()
      expect(lastUpdateBody).toMatchObject({ clearMaxLivePracticePerDay: true })
      expect(lastUpdateBody?.maxLivePracticePerDay).toBeUndefined()
    }
  })
})
