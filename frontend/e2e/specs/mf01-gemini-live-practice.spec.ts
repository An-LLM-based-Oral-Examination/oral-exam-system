import { expect, test } from '../fixtures/test'
import { isLiveApiMode } from '../fixtures/env'
import { E2E_IDS, makeCourse, makeSemester, makeUser, makeUuid } from '../helpers/mock-data'

test.describe('Phase 3 — MF-01 Gemini 3.8 Live Real-Time Oral Interview', () => {
  test('Student navigates from sidebar "Phỏng vấn trực tiếp" to /practice/live, runs real AudioWorklet Pre-Flight, interviews over mocked WS, and views Rubric Scorecard', async ({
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
    const questionId = makeUuid('0301', 2)
    const answerId = makeUuid('0301', 3)
    const criterionId = makeUuid('0301', 4)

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
        questionId,
        questionTitle: 'Dependency Injection trong ASP.NET Core',
        questionContent: 'Hãy phân biệt vòng đời Scoped, Transient và Singleton khi cấu hình DI.',
        cloCode: 'CLO2',
        courseCode: 'PRN231',
        persona: 'se_tech_lead',
        ephemeralToken: 'auth_tokens/e2e-ephemeral-token',
        model: 'gemini-3.8-live',
        expiresAtUtc: '2026-12-10T05:00:00Z',
        maxDurationSeconds: 300,
        idleTimeoutSeconds: 45,
        maxOffTopicStrikes: 2,
        remainingSessionsTodayForCourse: 2,
      })

      await apiMocks.mockJson(
        'POST',
        `/api/v1/practice/live-sessions/${liveSessionId}/complete`,
        200,
        {
          sessionId: liveSessionId,
          answerId,
          score: 8.75,
          confidenceScore: 0.94,
          feedback: 'Trả lời mạch lạc, phân biệt rõ phạm vi Scoped và Singleton.',
          isSuspicious: false,
          suspiciousReason: null,
          terminationReason: 'completed_by_student',
          offTopicStrikes: 0,
          durationSeconds: 32,
          details: [
            {
              criterionId,
              criterionName: 'Phân biệt vòng đời DI',
              score: 8.75,
              maxScore: 10,
              comment: 'Giải thích chính xác cách dùng DbContext với Scoped.',
            },
          ],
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
                    text: 'Chào bạn, hãy trình bày sự khác biệt giữa Scoped và Singleton trong ASP.NET Core.',
                  },
                  turnComplete: true,
                },
              }),
            )
          }
        })
      })
    }

    // 1. Open /practice, verify Live card is separated, and navigate via dedicated sidebar link to /practice/live
    await page.goto('/practice', { waitUntil: 'domcontentloaded' })
    await expect(page.getByRole('radio', { name: /Phỏng vấn trực tiếp/i })).toHaveCount(0)
    const liveSidebarLink = page.getByRole('link', { name: 'Phỏng vấn trực tiếp' })
    await expect(liveSidebarLink).toBeVisible()
    await liveSidebarLink.click()
    await expect(page).toHaveURL(/\/practice\/live/)

    if (!isLiveApiMode()) {
      await expect(page.getByText('Lượt còn lại hôm nay (môn này)')).toBeVisible()
      await expect(page.getByText('3/3', { exact: true })).toBeVisible()
    }

    // 2. Run real AudioWorklet + Chromium fake mic Pre-Flight
    await page.getByRole('button', { name: /Kiểm tra micro & chuẩn bị/i }).click()
    await expect(page.getByText(/Bước kiểm tra micro đã sẵn sàng/i)).toBeVisible()

    // Confirm headphone checkbox and start interview
    await page.getByRole('checkbox', { name: /tai nghe/i }).check()
    await page.getByRole('button', { name: /Bắt đầu phỏng vấn ngay/i }).click()

    // 3. Verify live room, question card, examiner subtitle, and Push-to-Talk toggle
    await expect(page.getByText('Phụ đề hội thoại trực tiếp')).toBeVisible()
    if (!isLiveApiMode()) {
      await expect(
        page.getByText(/Chào bạn, hãy trình bày sự khác biệt giữa Scoped và Singleton/i),
      ).toBeVisible()
    }

    await page.getByRole('button', { name: /Nhấn để nói \(Space\)/i }).click()
    await expect(page.getByRole('button', { name: /Giữ để nói/i })).toBeVisible()

    // Verify ephemeralToken never leaked into sessionStorage
    const hasLeakedToken = await page.evaluate(() =>
      Object.values(window.sessionStorage).some((val) => val.includes('e2e-ephemeral-token')),
    )
    expect(hasLeakedToken).toBe(false)

    // 4. End interview -> verify Rubric Scorecard + collapsible transcript
    await page.getByRole('button', { name: /Kết thúc & Chấm điểm/i }).click()
    await expect(page.getByText('Kết quả phỏng vấn trực tiếp')).toBeVisible()
    if (!isLiveApiMode()) {
      await expect(page.getByText('8.75')).toBeVisible()
      await expect(page.getByText('Phân biệt vòng đời DI')).toBeVisible()
      await page.getByRole('button', { name: /Xem lại hội thoại 2 chiều/i }).click()
      await expect(
        page.getByText(/Chào bạn, hãy trình bày sự khác biệt giữa Scoped và Singleton/i),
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
    await page.getByRole('button', { name: /Kiểm tra micro & chuẩn bị/i }).click()
    await page.getByRole('checkbox', { name: /tai nghe/i }).check()
    await page.getByRole('button', { name: /Bắt đầu phỏng vấn ngay/i }).click()

    if (!isLiveApiMode()) {
      await expect(
        page.getByRole('heading', { name: /Phỏng vấn trực tiếp tạm thời gián đoạn/i }),
      ).toBeVisible()
      await expect(page.getByText(/Lượt luyện tập trong ngày KHÔNG bị trừ/i)).toBeVisible()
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
    await expect(page.getByText(/Đã cập nhật cấu hình \[Practice:LiveEnabled\]/i)).toBeVisible()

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
      await page.getByLabel(/Hạn ngạch phỏng vấn trực tiếp mỗi ngày/i).fill('')
      await page.getByRole('button', { name: 'Cập nhật môn học' }).click()
      await expect(page.getByText('Đã cập nhật môn học [PRN231] thành công.')).toBeVisible()
      expect(lastUpdateBody).toMatchObject({ clearMaxLivePracticePerDay: true })
      expect(lastUpdateBody?.maxLivePracticePerDay).toBeUndefined()
    }
  })
})
