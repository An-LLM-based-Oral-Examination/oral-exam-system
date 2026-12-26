import { expect, test } from '../fixtures/test'
import { E2E_IDS, makeUuid, makeUser } from '../helpers/mock-data'

const semesterId = E2E_IDS.semester
const scheduledSessionId = makeUuid('eo-list', 1)
const liveSessionId = makeUuid('eo-list', 2)

test('shows one filtered exam session list with two cards per desktop row and responsive mobile layout', async ({
  page,
  apiMocks,
  authSession,
}, testInfo) => {
  await apiMocks.setupWave01Defaults({ activeUser: makeUser('ExaminationOfficer') })
  await apiMocks.mockJson('GET', '/api/v1/semesters', 200, [
    {
      id: semesterId,
      code: 'FA26',
      name: 'Fall 2026',
      startDate: '2026-09-01T00:00:00.000Z',
      endDate: '2026-12-31T00:00:00.000Z',
      isActive: true,
    },
  ])
  await apiMocks.mockJson('GET', '/api/v1/official-exams/sessions', 200, [
    {
      id: scheduledSessionId,
      courseId: E2E_IDS.course,
      courseCode: 'PRN231',
      courseName: 'Building Cross-Platform Back-End Applications',
      semesterId,
      examAttemptType: 'FE',
      title: 'PRN231 · Fall 2026 · FE',
      examDate: '2026-11-20T08:00:00.000Z',
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      examInputMode: 'VOICE',
      transcriptBufferSeconds: 0,
      status: 'scheduled',
      candidateCount: 120,
    },
    {
      id: liveSessionId,
      courseId: makeUuid('eo-list-course', 2),
      courseCode: 'SWE201',
      courseName: 'Introduction to Software Engineering',
      semesterId,
      examAttemptType: 'RE',
      title: 'SWE201 · Fall 2026 · RE',
      examDate: '2026-11-21T08:00:00.000Z',
      hasFollowUp: false,
      maxFollowUpQuestions: 0,
      examInputMode: 'VOICE',
      transcriptBufferSeconds: 0,
      status: 'in_progress',
      candidateCount: 32,
    },
  ])
  await apiMocks.mockJson('GET', '/api/v1/official-exams/shifts*', 200, [])
  await apiMocks.mockJson('GET', '/api/v1/official-exams/preparations*', 200, [])
  await apiMocks.mockJson(
    'GET',
    `/api/v1/official-exams/semesters/${semesterId}/eligible-courses`,
    200,
    [],
  )
  await authSession.seedSession('ExaminationOfficer')

  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('/examination-officer/exams', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Kỳ thi chính thức' })).toBeVisible()
  const scheduledSessionCard = page.getByRole('link', { name: /PRN231 · Fall 2026 · FE/ })
  const liveSessionCard = page.getByRole('link', { name: /SWE201 · Fall 2026 · RE/ })
  await expect(scheduledSessionCard).toBeVisible()
  await expect(liveSessionCard).toBeVisible()
  await expect(page.getByRole('button', { name: 'Lọc theo môn học' })).toBeVisible()
  await expect(page.getByRole('tab', { name: /Đã lên lịch\s*1/ })).toBeVisible()
  await expect(page.getByRole('tab', { name: /Đang diễn ra\s*1/ })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Môn học' })).toHaveCount(0)
  const firstCourseCard = scheduledSessionCard.locator('xpath=ancestor::article[1]')
  const secondCourseCard = liveSessionCard.locator('xpath=ancestor::article[1]')
  await expect(firstCourseCard.getByText(/Thi lần 1/)).toBeVisible()
  await expect(secondCourseCard.getByText(/Thi lại/)).toBeVisible()
  const firstCardBounds = await firstCourseCard.boundingBox()
  const secondCardBounds = await secondCourseCard.boundingBox()
  expect(firstCardBounds).not.toBeNull()
  expect(secondCardBounds).not.toBeNull()
  expect(Math.abs(firstCardBounds!.y - secondCardBounds!.y)).toBeLessThan(2)
  expect(firstCardBounds!.x).not.toBe(secondCardBounds!.x)
  await page.screenshot({ path: testInfo.outputPath('official-exam-sessions-desktop.png'), fullPage: true })

  await page.getByRole('button', { name: 'Lọc theo môn học' }).click()
  await page.getByRole('option', { name: /PRN231/ }).click()
  await expect(scheduledSessionCard).toBeVisible()
  await expect(liveSessionCard).toHaveCount(0)
  await expect(scheduledSessionCard).toHaveAttribute('href', /course=/)
  await page.getByRole('button', { name: 'Lọc theo môn học' }).click()
  await page.getByRole('option', { name: 'Tất cả môn học' }).click()
  await expect(liveSessionCard).toBeVisible()

  await page.getByRole('tab', { name: /Đang diễn ra\s*1/ }).click()
  await expect(liveSessionCard).toBeVisible()
  await expect(scheduledSessionCard).toHaveCount(0)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/examination-officer/exams', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Kỳ thi chính thức' })).toBeVisible()
  const mobileScheduledCard = page.getByRole('link', { name: /PRN231 · Fall 2026 · FE/ })
  const mobileLiveCard = page.getByRole('link', { name: /SWE201 · Fall 2026 · RE/ })
  await expect(mobileScheduledCard).toBeVisible()
  await expect(mobileLiveCard).toBeVisible()
  const mobileScheduledBounds = await mobileScheduledCard.boundingBox()
  const mobileLiveBounds = await mobileLiveCard.boundingBox()
  expect(mobileScheduledBounds).not.toBeNull()
  expect(mobileLiveBounds).not.toBeNull()
  expect(Math.abs(mobileScheduledBounds!.y - mobileLiveBounds!.y)).toBeGreaterThan(100)
  await page.screenshot({ path: testInfo.outputPath('official-exam-sessions-mobile.png'), fullPage: true })
  const hasNoHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  )
  expect(hasNoHorizontalOverflow).toBe(true)
})

test('renders the examination officer dashboard with shared metric cards', async ({
  page,
  apiMocks,
  authSession,
}, testInfo) => {
  await apiMocks.setupWave01Defaults({ activeUser: makeUser('ExaminationOfficer') })
  await apiMocks.mockJson('GET', '/api/v1/official-exams/sessions', 200, [])
  await apiMocks.mockJson('GET', '/api/v1/official-exams/shifts*', 200, [])
  await apiMocks.mockJson('GET', '/api/v1/appeals*', 200, [])
  await apiMocks.mockJson('GET', '/api/v1/examination-officer/dlq/tasks*', 200, [])
  await authSession.seedSession('ExaminationOfficer')

  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('/examination-officer/dashboard', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: /Xin chào/ })).toBeVisible()
  const metrics = page.getByRole('region', { name: 'Tổng quan Khảo thí' })
  await expect(metrics.getByRole('link')).toHaveCount(4)
  await page.screenshot({
    path: testInfo.outputPath('examination-officer-dashboard-desktop.png'),
    fullPage: true,
  })
})
