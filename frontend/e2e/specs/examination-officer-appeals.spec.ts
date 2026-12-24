import { expect, test } from '../fixtures/test'
import { E2E_IDS, makeUser } from '../helpers/mock-data'
import type { Appeal } from '../../src/types/appeal.types'
import type { OfficialExamSession } from '../../src/types/officialExam.types'

const semesterId = 'e2e-semester-appeals'
const sessionId = 'e2e-session-appeals'
const courseId = E2E_IDS.course
const lecturerId = E2E_IDS.users.Instructor

const sessions: OfficialExamSession[] = [
  {
    id: sessionId,
    courseId,
    courseCode: 'SWD392',
    courseName: 'Software Architecture',
    semesterId,
    title: 'SWD392 Final Examination',
    examDate: '2026-11-20T08:00:00.000Z',
    hasFollowUp: false,
    maxFollowUpQuestions: 0,
    examInputMode: 'VOICE',
    transcriptBufferSeconds: 0,
    status: 'COMPLETED',
  },
]

const appeals: Appeal[] = [
  {
    id: 'e2e-appeal-pending',
    ticketId: 'e2e-ticket-pending',
    studentId: E2E_IDS.users.Student,
    studentCode: 'SE180001',
    studentName: 'Nguyễn Minh Sinh Viên',
    sessionId,
    sessionTitle: 'Legacy title is not used for grouping',
    submissionId: null,
    reason: 'This private reason should not appear in the Examination Officer portal.',
    status: 'SUBMITTED_TO_EXAM_OFFICE',
    assignedTo: null,
    assignedToName: '',
    reviewedBy: null,
    reviewedByName: null,
    decision: null,
    originalScore: 6,
    proposedScore: null,
    reviewNotes: null,
    decisionNotes: null,
    createdAt: '2026-11-18T08:00:00.000Z',
    updatedAt: '2026-11-18T08:00:00.000Z',
    resolvedAt: null,
  },
]

test('renders the two-level appeal assignment flow without mobile overflow', async ({ page, apiMocks, authSession }, testInfo) => {
  await apiMocks.setupWave01Defaults({ activeUser: makeUser('ExaminationOfficer') })
  await apiMocks.mockJson('GET', '/api/v1/appeals', 200, appeals)
  await apiMocks.mockJson('GET', '/api/v1/official-exams/sessions', 200, sessions)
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
  await apiMocks.mockJson('GET', '/api/v1/examination-officer/appeals/propose-allocation*', 200, {
    totalAppeals: 1,
    totalLecturers: 1,
    exceedsStandardQuota: false,
    lecturerSummaries: [
      {
        lecturerId,
        lecturerName: 'Trần Văn Giảng Viên',
        email: 'lecturer.e2e@fe.edu.vn',
        assignedCount: 0,
        existingActiveCount: 0,
        remainingQuota: 24,
      },
    ],
    items: [
      {
        appealId: appeals[0].id,
        ticketId: appeals[0].ticketId,
        studentCode: appeals[0].studentCode,
        studentName: appeals[0].studentName,
        sessionId,
        sessionTitle: sessions[0].title,
        initialExaminerUserId: 'e2e-original-examiner',
        initialExaminerName: 'Initial examiner',
        proposedLecturerId: lecturerId,
        proposedLecturerName: 'Trần Văn Giảng Viên',
        originalScore: 6,
        reason: 'private',
        eligibleLecturerIds: [lecturerId],
      },
    ],
  })
  await apiMocks.mockJson(
    'POST',
    `/api/v1/examination-officer/appeals/${appeals[0].id}/assign-lecturer`,
    200,
    { ...appeals[0], status: 'ASSIGNED_TO_LECTURER', assignedTo: lecturerId, assignedToName: 'Trần Văn Giảng Viên' },
  )
  await authSession.seedSession('ExaminationOfficer')

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/examination-officer/appeals')
  await expect(page.getByRole('heading', { name: 'Phúc khảo theo môn học' })).toBeVisible()
  const courseCard = page.getByRole('link', { name: /SWD392.*FA26/ })
  await expect(courseCard).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('eo-appeals-course-list.png'), fullPage: true })

  await courseCard.click()
  await expect(page).toHaveURL(new RegExp(`/examination-officer/appeals/courses/${courseId}\\?semesterId=${semesterId}`))
  await expect(page.getByRole('heading', { name: /SWD392 · Software Architecture/ })).toBeVisible()
  await expect(page.getByText('Nguyễn Minh Sinh Viên', { exact: true })).toBeVisible()
  await expect(page.getByText(/This private reason/)).toHaveCount(0)
  await expect(page.locator('textarea')).toHaveCount(0)
  expect(apiMocks.getRequests(/\/appeals\/[^/]+\/evidence/)).toHaveLength(0)

  const studentRow = page.getByRole('row', { name: /Nguyễn Minh Sinh Viên/ })
  await studentRow.getByLabel('Chọn giảng viên chấm lại cho Nguyễn Minh Sinh Viên').click()
  await page.getByRole('option', { name: /Trần Văn Giảng Viên/ }).click()
  await studentRow.getByRole('button', { name: 'Phân công' }).click()
  const assignmentUrl = `/api/v1/examination-officer/appeals/${appeals[0].id}/assign-lecturer`
  await expect.poll(() => apiMocks.getRequests(assignmentUrl).length).toBe(1)
  expect(apiMocks.getRequests(assignmentUrl)[0].body).toEqual({ lecturerId })

  await page.screenshot({ path: testInfo.outputPath('eo-appeals-desktop.png'), fullPage: true })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.reload()
  await expect(page.getByRole('heading', { name: /SWD392 · Software Architecture/ })).toBeVisible()
  await expect.poll(() => page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )).toBeLessThanOrEqual(1)
  await expect(page.getByText('Nguyễn Minh Sinh Viên', { exact: true })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('eo-appeals-mobile.png'), fullPage: true })
})
