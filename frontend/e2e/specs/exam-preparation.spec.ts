import { test, expect } from '../fixtures/test'
import { isLiveApiMode } from '../fixtures/env'
import { E2E_IDS, makeUuid } from '../helpers/mock-data'
import type {
  ExamBlueprint,
  ExamPaper,
  ExamPreparation,
  PaperSimilarityReport,
  ExamCapacityReport,
} from '../../src/types/examPreparation.types'
const root = '/department-head/exam-structures'
const sessionId = makeUuid('fe01', 1)
const assignmentId = makeUuid('fe02', 1)
const paperId = makeUuid('fe03', 1)
const paperId2 = makeUuid('fe03', 2)
const blue: ExamBlueprint = {
  id: E2E_IDS.examStructure,
  name: 'Cấu trúc vấn đáp cuối kỳ',
  totalQuestions: 3,
  durationMinutes: 30,
  easyCount: 1,
  mediumCount: 1,
  hardCount: 1,
  cloIds: [E2E_IDS.clo1],
}
function paper(id: string, code: string): ExamPaper {
  return {
    id,
    assignmentId,
    structureId: blue.id,
    courseId: E2E_IDS.course,
    sessionId,
    createdBy: E2E_IDS.users.Instructor,
    setCode: code,
    status: 'SUBMITTED_FOR_REVIEW',
    reviewNotes: null,
    submittedAt: '2026-11-24T08:00:00Z',
    approvedAt: null,
    handedOverAt: null,
    generatedAt: '2026-11-23T08:00:00Z',
    isActive: true,
    questions: [1, 2, 3].map((i) => ({
      questionId: makeUuid('fe04', i),
      sourceQuestionId: makeUuid('fe05', i),
      orderIndex: i,
      title: `Phân tích kiến trúc dịch vụ — câu ${i}`,
      content: `Nội dung câu ${i}: trình bày nguyên lý và phân tích ví dụ trong hệ thống phân tán.`,
      bloomLevel: 'Apply',
      difficulty: i === 1 ? 'easy' : i === 2 ? 'medium' : 'hard',
      cloId: E2E_IDS.clo1,
      sampleAnswer: `Đáp án mẫu câu ${i}: giải thích nguyên lý, phân tích ưu nhược điểm và ví dụ thực tế.`,
      imageUrl: null,
      imageDescription: null,
      rubricName: `Rubric câu ${i}`,
      totalMaxScore: 10,
      criteria: [
        {
          name: 'Hiểu đúng nguyên lý',
          description: 'Trình bày đầy đủ và chính xác các khái niệm.',
          maxScore: 6,
          weight: 0.6,
          bloomLevel: 'Understand',
          orderIndex: 1,
        },
        {
          name: 'Phân tích ví dụ',
          description: 'Liên hệ ví dụ, giải thích lựa chọn thiết kế.',
          maxScore: 4,
          weight: 0.4,
          bloomLevel: 'Apply',
          orderIndex: 2,
        },
      ],
    })),
  }
}
for (const viewport of [
  { width: 1440, height: 1000 },
  { width: 390, height: 844 },
]) {
  test(`head reviews papers in a question-tab drawer without navigation at ${viewport.width}px`, async ({
    page,
    authSession,
  }, testInfo) => {
    test.skip(isLiveApiMode(), 'Browser interaction regression uses isolated API fixtures.')
    await page.setViewportSize(viewport)
    let papers = [paper(paperId, 'PRN-FE-01'), paper(paperId2, 'PRN-FE-02')]
    const decisions: string[] = []
    const prep: ExamPreparation = {
      id: makeUuid('fe06', 1),
      sessionId,
      courseId: E2E_IDS.course,
      courseCode: 'PRN231',
      semesterId: E2E_IDS.semester,
      semesterCode: 'FA26',
      title: 'Thi cuối kỳ PRN231 — Vấn đáp',
      examStructureId: blue.id,
      status: 'IN_PROGRESS',
      requiredSetCount: 2,
      approvedSetCount: 0,
      handedOverSetCount: 0,
      deadline: '2099-12-31T08:00:00Z',
      notes: 'Soạn đề theo cấu trúc và phạm vi CLO đã thống nhất.',
      requestedAt: '2026-11-20T08:00:00Z',
      handedOverAt: null,
      assignments: [
        {
          id: assignmentId,
          lecturerId: E2E_IDS.users.Instructor,
          lecturerName: 'Nguyễn Trọng Tốt',
          structureId: blue.id,
          setCount: 2,
          deadline: '2099-12-30T08:00:00Z',
          notes: 'Chú ý ví dụ ứng dụng thực tế',
          assignedAt: '2026-11-21T08:00:00Z',
          blueprint: blue,
          draft: 0,
          pending: 2,
          needsRevision: 0,
          rejected: 0,
          approved: 0,
          handedOver: 0,
        },
      ],
    }
    await authSession.seedSession('DepartmentHead')
    await page.route('**/api/v1/**', async (route) => {
      const path = new URL(route.request().url()).pathname
      const method = route.request().method()
      const json = (body: unknown) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      if (path === '/api/v1/official-exams/preparations')
        return json([
          { ...prep, approvedSetCount: papers.filter((p) => p.status === 'OFFICIAL').length },
        ])
      if (path === '/api/v1/official-exams/sessions')
        return json([
          {
            id: sessionId,
            courseId: E2E_IDS.course,
            semesterId: E2E_IDS.semester,
            examStructureId: blue.id,
            title: prep.title,
            examDate: '2099-12-31',
            status: 'scheduled',
            examAttemptType: 'FE',
            hasFollowUp: false,
            maxFollowUpQuestions: 2,
            examInputMode: 'VoiceWithTranscriptEdit',
            transcriptBufferSeconds: 60,
          },
        ])
      if (path === '/api/v1/official-exams/exam-sets') return json(papers)
      if (path.startsWith('/api/v1/exam-structures/')) return json(blue)
      if (
        path === `/api/v1/courses/${E2E_IDS.course}/official-blueprint/versions` &&
        method === 'GET'
      ) {
        return json([
          {
            id: blue.id,
            courseId: E2E_IDS.course,
            name: blue.name,
            version: 1,
            parentStructureId: null,
            totalQuestions: blue.totalQuestions,
            durationMinutes: blue.durationMinutes,
            sectionCount: 1,
            requiredSetCount: prep.requiredSetCount,
            isActive: true,
            isReferenced: true,
            createdAt: '2026-11-20T08:00:00Z',
          },
        ])
      }
      if (
        path === `/api/v1/courses/${E2E_IDS.course}/official-blueprint/versions/${blue.id}` &&
        method === 'GET'
      ) {
        return json({
          id: blue.id,
          courseId: E2E_IDS.course,
          courseCode: 'PRN231',
          name: blue.name,
          structureKind: 'OFFICIAL',
          version: 1,
          parentStructureId: null,
          totalQuestions: blue.totalQuestions,
          easyCount: blue.easyCount,
          mediumCount: blue.mediumCount,
          hardCount: blue.hardCount,
          durationMinutes: blue.durationMinutes,
          requiredSetCount: prep.requiredSetCount,
          isActive: true,
          isReferenced: true,
          createdBy: E2E_IDS.users.DepartmentHead,
          createdAt: '2026-11-20T08:00:00Z',
          sections: [
            {
              id: makeUuid('fe09', 1),
              orderIndex: 1,
              title: 'Phần 1 · Vấn đáp kiến trúc',
              description: 'Kiểm tra nguyên lý và tình huống thực tế.',
              durationMinutes: blue.durationMinutes,
              hasStrictSlotTimers: false,
              allowSlotCarryOver: false,
              slots: [1, 2, 3].map((idx) => ({
                id: makeUuid('fe10', idx),
                sectionId: makeUuid('fe09', 1),
                slotOrderInSection: idx,
                globalOrderIndex: idx,
                questionTypeId: makeUuid('fe11', 1),
                questionTypeName: 'Vấn đáp chuẩn',
                archetypeCode: 'ORAL_STANDARD',
                cloId: E2E_IDS.clo1,
                cloCode: 'CLO1',
                difficulty: idx === 1 ? 'easy' : idx === 2 ? 'medium' : 'hard',
                bloomLevel: 'Apply',
                maxPoints: idx === 3 ? 4 : 3,
                inputMode: 'VoiceWithTranscriptEdit',
                transcriptBufferSeconds: 60,
                hasFollowUp: false,
                maxFollowUpQuestions: 0,
                durationSeconds: null,
                prepSeconds: null,
                minSubItems: 0,
                maxSubItems: 0,
                contextSourceSlotId: null,
                contextSourceGlobalOrderIndex: null,
                gradingMode: 'TRANSCRIPT_RUBRIC',
                maxAudioPlays: null,
                allowNotepad: false,
                keepStimulusVisible: true,
              })),
            },
          ],
        })
      }
      if (method === 'GET' && path.endsWith('/similarity')) {
        const current = papers.find((p) => p.id === path.split('/').at(-2))!
        const comparedPaper = {
          examSetId: makeUuid('fe07', 1),
          setCode: 'PRN-RE-03',
          sessionId: makeUuid('fe01', 2),
          sessionTitle: 'Thi học kỳ trước',
          semesterCode: 'SU26',
          questionCount: 3,
        }
        const report: PaperSimilarityReport = {
          examSetId: current.id,
          similarityPercent: 78,
          comparedPaper,
          questions: current.questions.map((q) => {
            const percent = q.orderIndex === 2 ? 90 : 72
            return {
              questionId: q.questionId,
              orderIndex: q.orderIndex,
              percent,
              band: percent >= 85 ? 'VERY_HIGH' : 'HIGH',
              matches: [
                {
                  examSetId: comparedPaper.examSetId,
                  setCode: comparedPaper.setCode,
                  sessionTitle: comparedPaper.sessionTitle,
                  semesterCode: comparedPaper.semesterCode,
                  questionId: makeUuid('fe08', q.orderIndex),
                  title: `Câu đối chiếu ${q.orderIndex}`,
                  content: `Nội dung đối chiếu ${q.orderIndex}`,
                  percent,
                  sameSource: false,
                  orderIndex: q.orderIndex,
                },
              ],
            }
          }),
        }
        return json(report)
      }
      if (method === 'POST' && path.endsWith('/preparation/capacity-preview')) {
        const report: ExamCapacityReport = {
          requiredSetCount: prep.requiredSetCount,
          reusePercent: 30,
          maxUses: 1,
          band: 'BALANCED',
          additionalQuestionsRequired: 0,
          suggestedReusePercent: null,
          warning: null,
        }
        return json(report)
      }
      if (path.endsWith('/history')) return json([])
      if (method === 'POST' && path.endsWith('/approve')) {
        const id = path.split('/').at(-2)
        decisions.push(id!)
        papers = papers.map((p) => (p.id === id ? { ...p, status: 'OFFICIAL' } : p))
        return json({ status: 'OFFICIAL', hasDuplicates: true, duplicateWarnings: [] })
      }
      return route.fallback()
    })
    await page.goto(root)
    await expect(
      page.getByRole('heading', { name: 'Chuẩn bị đề thi', exact: true, level: 2 }),
    ).toBeVisible()
    await page.getByRole('tab', { name: /^Đang chuẩn bị/ }).click()
    await page.getByRole('link', { name: /Thi cuối kỳ PRN231/ }).click()
    await expect(page.getByRole('heading', { name: 'Danh sách bộ đề' })).toBeVisible()
    const url = page.url()
    await page.screenshot({
      path: testInfo.outputPath(`request-${viewport.width}.png`),
      fullPage: true,
    })
    await page.getByRole('button', { name: 'Xem bộ đề PRN-FE-01', exact: true }).click()
    const drawer = page.getByRole('dialog', { name: 'Xem và duyệt bộ đề', exact: true })
    await expect(drawer.getByRole('heading', { name: 'PRN-FE-01', exact: true })).toBeVisible()
    const secondQuestion = drawer.getByRole('tab', { name: /^Câu 2\b/ })
    await secondQuestion.click()
    await expect(drawer.getByText('Rubric câu 2', { exact: true })).toBeVisible()
    const similarity = drawer.getByRole('region', { name: 'Tương đồng bộ đề' })
    await expect(similarity.getByText('78%', { exact: true })).toBeVisible()
    await expect(drawer.getByText('Tương đồng cao · PRN-RE-03')).toBeVisible()
    await expect(secondQuestion).toHaveAttribute('aria-selected', 'true')
    await expect(secondQuestion.getByText('90%', { exact: true })).toBeVisible()
    const comparison = drawer.getByRole('region', { name: 'Đối chiếu câu hỏi' })
    await comparison.getByText('Xem câu đối chiếu', { exact: true }).click()
    await expect(comparison.getByText('Nội dung đối chiếu 2', { exact: true })).toBeVisible()
    expect(page.url()).toBe(url)
    await expect.poll(() => drawer.evaluate((e) => e.scrollWidth <= e.clientWidth + 2)).toBe(true)
    await page.screenshot({
      path: testInfo.outputPath(`review-${viewport.width}.png`),
      fullPage: true,
    })
    await drawer.getByRole('button', { name: 'Duyệt bộ đề', exact: true }).click()
    await expect(drawer.getByRole('heading', { name: 'PRN-FE-02', exact: true })).toBeVisible()
    expect(decisions).toEqual([paperId])
    expect(page.url()).toBe(url)
    await drawer.getByRole('button', { name: 'Đóng bộ đề', exact: true }).click()
    await page.getByRole('button', { name: 'Xem khung đề', exact: true }).click()
    const dialog = page.getByRole('dialog', {
      name: 'Xem khung đề',
      exact: true,
    })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Chọn khung đề' })).toContainText(blue.name + ' · v1')
    await expect(dialog.getByText(/Phần 1.*Vấn đáp kiến trúc/)).toBeVisible()
    await expect(
      dialog.getByRole('link', { name: 'Chỉnh sửa tại Khung đề thi thật', exact: true }),
    ).toHaveAttribute(
      'href',
      `/department-head/courses/${E2E_IDS.course}?tab=blueprint&sessionId=${sessionId}`,
    )
    await expect.poll(() => dialog.evaluate((e) => e.scrollWidth <= e.clientWidth + 2)).toBe(true)
    await dialog.getByRole('button', { name: 'Đóng', exact: true }).last().click()
    await expect(dialog).toHaveCount(0)
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2),
      )
      .toBe(true)
  })
}
