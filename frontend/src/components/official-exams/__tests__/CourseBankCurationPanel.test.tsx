import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CourseBankCurationPanel } from '../CourseBankCurationPanel'
import { courseCloService } from '@/services/courseClo.service'
import { examPreparationService } from '@/services/examPreparation.service'

vi.mock('@/services/courseClo.service', () => ({
  courseCloService: {
    getManagedCourses: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    getBankCurationCandidates: vi.fn(),
    decideBankCuration: vi.fn(),
  },
}))

describe('CourseBankCurationPanel — direct ?view=curation error handling', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(cleanup)

  it('surfaces getManagedCourses() failures via ExamLoadError instead of empty state and recovers on retry', async () => {
    vi.mocked(courseCloService.getManagedCourses)
      .mockRejectedValueOnce(new Error('Không tải được danh sách môn phụ trách'))
      .mockResolvedValueOnce([{ id: 'course-1', code: 'PRN231', name: 'Backend Development' }])

    vi.mocked(examPreparationService.getBankCurationCandidates).mockResolvedValue({
      courseId: 'course-1',
      courseCode: 'PRN231',
      totalPendingCount: 0,
      redCount: 0,
      yellowCount: 0,
      clearCount: 0,
      items: [],
    })

    render(<CourseBankCurationPanel />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Không tải được danh sách môn phụ trách')
    expect(screen.queryByText('Chưa có môn học được phân công')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))

    await waitFor(() => expect(courseCloService.getManagedCourses).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(examPreparationService.getBankCurationCandidates).toHaveBeenCalledWith(
        'course-1',
        'ALL',
        expect.any(AbortSignal),
      ),
    )
    expect(await screen.findByText('Không có câu hỏi chờ lọc')).toBeInTheDocument()
  })

  it('M3-5: formats 79.9% with one decimal instead of rounding up to 80% for YELLOW_70_79', async () => {
    vi.mocked(courseCloService.getManagedCourses).mockResolvedValue([
      { id: 'course-1', code: 'PRN231', name: 'Backend Development' },
    ])

    vi.mocked(examPreparationService.getBankCurationCandidates).mockResolvedValue({
      courseId: 'course-1',
      courseCode: 'PRN231',
      totalPendingCount: 1,
      redCount: 0,
      yellowCount: 1,
      clearCount: 0,
      items: [
        {
          questionId: 'q-inline-799',
          title: 'Phân tích Dependency Injection',
          content: 'Trình bày vòng đời của Scoped và Transient trong ASP.NET Core.',
          difficulty: 'medium',
          bloomLevel: 'Understand',
          cloId: 'clo-2',
          cloCode: 'CLO2',
          approvalStatus: 'APPROVED',
          bankCurationStatus: 'PENDING_CURATION',
          submittedBy: 'lec-1',
          submittedByName: 'Giảng viên A',
          sourceSetCodes: ['SET-01'],
          highestBand: 'YELLOW_70_79',
          maxSimilarityScore: 0.799,
          maxSimilarityPercent: 79.9,
          createdAt: '2026-11-29T08:00:00Z',
          matches: [
            {
              comparedQuestionId: 'q-bank-1',
              title: 'Vòng đời DI Container',
              content: 'So sánh Scoped, Transient và Singleton.',
              difficulty: 'medium',
              bloomLevel: 'Understand',
              bankCurationStatus: 'CURATED_INTO_BANK',
              similarityScore: 0.799,
              similarityPercent: 79.9,
              band: 'YELLOW_70_79',
              isFromExistingBank: true,
              sourceSetCodes: [],
            },
          ],
        },
      ],
    })

    render(<CourseBankCurationPanel />)

    expect(await screen.findByText('Cần đối chiếu (70%–79%) · 79.9%')).toBeInTheDocument()
    expect(screen.getByText('79.9%')).toBeInTheDocument()
    expect(screen.queryByText('80%')).toBeNull()
    expect(screen.queryByText(/·\s*80%/)).toBeNull()
  })
})
