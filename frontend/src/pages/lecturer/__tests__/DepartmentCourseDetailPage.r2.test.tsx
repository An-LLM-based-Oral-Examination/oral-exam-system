import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DepartmentCourseDetailPage from '../DepartmentCourseDetailPage'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { examSetBankService } from '@/services/examSetBank.service'
import { lecturerAssignmentService } from '@/services/lecturerAssignment.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'head-1', role: 'DepartmentHead', fullName: 'Trưởng BM', email: 'head@fpt.edu.vn' },
    isAuthenticated: true,
  }),
}))

vi.mock('@/services/courseClo.service', () => ({
  courseCloService: {
    getManagedCourses: vi.fn(),
    list: vi.fn(),
  },
}))

vi.mock('@/services/lecturerAssignment.service', () => ({
  lecturerAssignmentService: {
    offerings: vi.fn(),
    assignments: vi.fn(),
  },
}))

vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/courseQuestionType.service', () => ({
  courseQuestionTypeService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/officialBlueprint.service', () => ({
  officialBlueprintService: {
    getActive: vi.fn(),
    listVersions: vi.fn(),
  },
}))

vi.mock('@/services/examSetBank.service', () => ({
  examSetBankService: {
    list: vi.fn(),
  },
}))

describe('DepartmentCourseDetailPage blueprint dirty navigation guards', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(courseCloService.getManagedCourses).mockResolvedValue([
      {
        id: 'course-1',
        code: 'SWP391',
        name: 'Software Development Project',
        credits: 3,
        description: null,
        academicProgramId: 'prog-1',
        academicProgramName: 'Software Engineering',
        departmentHeadUserId: 'head-1',
        isActive: true,
      } as never,
    ])
    vi.mocked(courseCloService.list).mockResolvedValue([])
    vi.mocked(lecturerAssignmentService.offerings).mockResolvedValue([])
    vi.mocked(lecturerAssignmentService.assignments).mockResolvedValue([])
    vi.mocked(examPreparationService.list).mockResolvedValue([])
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      {
        id: 'qt-1',
        courseId: 'course-1',
        code: 'ORAL',
        name: 'Vấn đáp chuẩn',
        archetypeCode: 'ORAL_STANDARD',
        description: null,
        displayOrder: 1,
        isActive: true,
        usageCount: 0,
        createdBy: 'head-1',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ])
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: {
        id: 'bp-1',
        courseId: 'course-1',
        courseCode: 'SWP391',
        name: 'Khung đề SWP391',
        structureKind: 'OFFICIAL',
        version: 1,
        parentStructureId: null,
        totalQuestions: 1,
        easyCount: 0,
        mediumCount: 1,
        hardCount: 0,
        durationMinutes: 20,
        requiredSetCount: 5,
        isActive: true,
        isReferenced: false,
        createdBy: 'head-1',
        createdAt: '2026-12-01T00:00:00Z',
        sections: [
          {
            id: 'sec-1',
            orderIndex: 1,
            title: 'Phần 1',
            description: null,
            durationMinutes: 20,
            slots: [
              {
                id: 'slot-1',
                sectionId: 'sec-1',
                slotOrderInSection: 1,
                globalOrderIndex: 1,
                questionTypeId: 'qt-1',
                questionTypeName: 'Vấn đáp chuẩn',
                cloId: null,
                cloCode: null,
                difficulty: 'medium',
                bloomLevel: 'Apply',
                maxPoints: 10,
                inputMode: 'VoiceWithTranscriptEdit',
                transcriptBufferSeconds: null,
                hasFollowUp: false,
                maxFollowUpQuestions: 0,
              },
            ],
          },
        ],
      },
    })
    vi.mocked(examSetBankService.list).mockResolvedValue({
      items: [],
      totalCount: 0,
      pageNumber: 1,
      pageSize: 10,
      totalPages: 1,
    })
  })

  afterEach(cleanup)

  it('warns before switching tabs or leaving the route when blueprint editor is dirty', async () => {
    const router = createMemoryRouter(
      [
        {
          path: '/department-head/courses/:courseId',
          element: <DepartmentCourseDetailPage />,
        },
        {
          path: '/department-head/courses',
          element: <div>Danh sách môn học</div>,
        },
      ],
      { initialEntries: ['/department-head/courses/course-1?tab=blueprint'] },
    )

    render(<RouterProvider router={router} />)

    fireEvent.click(await screen.findByRole('button', { name: 'Tạo khung đề' }))
    const sectionTitle = await screen.findByLabelText('Tên Phần 1')
    fireEvent.change(sectionTitle, { target: { value: 'Phần 1 đã chỉnh sửa' } })

    // 1. Tab switch shows dirty confirmation dialog
    fireEvent.click(screen.getByRole('tab', { name: /Chuẩn đầu ra/i }))
    expect(await screen.findByText('Bỏ thay đổi khung đề?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục sửa' }))
    await waitFor(() =>
      expect(screen.queryByText('Bỏ thay đổi khung đề?')).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('tab', { name: /Khung đề/i })).toHaveAttribute(
      'aria-selected',
      'true',
    )

    // 2. Route navigation triggers useBlocker confirmation dialog
    fireEvent.click(screen.getByRole('link', { name: /Môn học của bộ môn/i }))
    expect(await screen.findByText('Bỏ thay đổi khung đề?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tiếp tục sửa' }))
    await waitFor(() =>
      expect(screen.queryByText('Bỏ thay đổi khung đề?')).not.toBeInTheDocument(),
    )

    fireEvent.click(screen.getByRole('link', { name: /Môn học của bộ môn/i }))
    expect(await screen.findByText('Bỏ thay đổi khung đề?')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ thay đổi' }))
    expect(await screen.findByText('Danh sách môn học')).toBeInTheDocument()
  })
})
