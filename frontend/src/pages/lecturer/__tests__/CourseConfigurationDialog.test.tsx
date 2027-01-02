import api from '@/services/api.client'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CourseConfigurationDialog } from '../CourseConfigurationDialog'
import { courseService } from '@/services/course.service'

vi.mock('@/services/course.service', () => ({
  courseService: {
    getConfiguration: vi.fn(),
    updateConfiguration: vi.fn(),
  },
}))

describe('CourseConfigurationDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(courseService.getConfiguration).mockResolvedValue({
      courseId: 'course-1',
      courseCode: 'PRN231',
      courseName: 'Building Cross-Platform Back-End',
      isActive: true,
      transcriptBufferSeconds: 60,
      maxFollowUpQuestions: 2,
      hasFollowUp: true,
      examInputMode: 'VoiceWithTranscriptEdit',
      mockExamDurationMinutes: 20,
      mockExamTotalQuestions: 5,
      mockExamDifficultyDistribution: '{"easy":2,"medium":2,"hard":1}',
    })
    vi.spyOn(api, 'get').mockResolvedValue({ data: [] })
    vi.spyOn(courseQuestionTypeService, 'list').mockResolvedValue([
      {
        id: 'oral',
        code: 'MOCK_STD',
        name: 'Vấn đáp',
        courseId: 'course-1',
        displayOrder: 1,
        isActive: true,
        description: null,
        usageCount: 0,
        createdBy: null,
        createdAt: '',
        updatedAt: '',
      },
    ])
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('opens the mock editor directly with legacy values and saves only the blueprint', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { version: 1 } })
    render(<CourseConfigurationDialog courseId="course-1" onClose={vi.fn()} />)
    expect(await screen.findAllByLabelText('Điểm')).toHaveLength(5)
    expect(screen.getByText(/5 câu · 20 phút/)).toBeVisible()
    expect(screen.getByText('Cấu hình thi thử')).toBeVisible()
    expect(screen.queryByRole('tab')).toBeNull()
    expect(
      screen.queryByText(
        /Kiểm tra nhận diện|Chế độ nhập câu trả lời|Câu hỏi phụ tối đa|Cho phép đặt câu hỏi phụ/,
      ),
    ).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Lưu khung đề' }))
    await waitFor(() =>
      expect(post).toHaveBeenCalledWith(
        '/exam-structures',
        expect.objectContaining({ courseId: 'course-1', totalQuestions: 5, durationMinutes: 20 }),
      ),
    )
    expect(courseService.updateConfiguration).not.toHaveBeenCalled()
  })
})
