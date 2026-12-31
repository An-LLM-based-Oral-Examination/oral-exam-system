import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExamAuthoringPage } from '../ExamAuthoringPage'
import { courseService } from '@/services/course.service'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { examSetBankService } from '@/services/examSetBank.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'lec-1', role: 'Instructor', fullName: 'Giảng viên 1' },
  }),
}))

vi.mock('@/services/course.service', () => ({
  courseService: { getLecturerCourses: vi.fn() },
}))
vi.mock('@/services/courseClo.service', () => ({
  courseCloService: { list: vi.fn() },
}))
vi.mock('@/services/courseQuestionType.service', () => ({
  courseQuestionTypeService: { list: vi.fn() },
}))
vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: { list: vi.fn() },
}))
vi.mock('@/services/examSetBank.service', () => ({
  examSetBankService: { list: vi.fn(), listAuthoringAssignments: vi.fn() },
}))
vi.mock('@/services/officialBlueprint.service', () => ({
  officialBlueprintService: { getActive: vi.fn() },
}))

describe('ExamAuthoringPage DRAFT vs NEEDS_REVISION sync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(courseService.getLecturerCourses).mockResolvedValue([
      { id: 'c-1', code: 'PRN231', name: 'Cross-Platform .NET' },
    ])
    vi.mocked(courseCloService.list).mockResolvedValue([])
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([])
    vi.mocked(examPreparationService.list).mockResolvedValue([])
    vi.mocked(examSetBankService.listAuthoringAssignments).mockResolvedValue([])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: {
        id: 'bp-1',
        courseId: 'c-1',
        courseCode: 'PRN231',
        name: 'Khung v1',
        structureKind: 'OFFICIAL',
        version: 1,
        parentStructureId: null,
        totalQuestions: 2,
        durationMinutes: 20,
        easyCount: 1,
        mediumCount: 1,
        hardCount: 0,
        requiredSetCount: 2,
        isActive: true,
        isReferenced: false,
        createdBy: 'dh-1',
        createdAt: '2026-10-01T08:00:00Z',
        sections: [],
      },
    } as never)
    vi.mocked(examSetBankService.list).mockResolvedValue({
      items: [
        {
          id: 'set-draft',
          courseId: 'c-1',
          structureId: 'bp-1',
          structureVersion: 1,
          assignmentId: null,
          setCode: 'SET-DRAFT-01',
          status: 'DRAFT',
          questionCount: 2,
          expectedQuestionCount: 2,
          isSampleSet: false,
          isActive: true,
          createdBy: 'lec-1',
          createdByName: 'Giảng viên 1',
          approvedBy: null,
          approvedAt: null,
          usedInCurrentSemester: false,
          currentSemesterSessionTitle: null,
          pastUsageCount: 0,
          pastSemesterCodes: [],
          handedOverToCurrentSession: false,
          sessionSetId: null,
          canRevokeFromCurrentSession: false,
        },
        {
          id: 'set-needs-rev',
          courseId: 'c-1',
          structureId: 'bp-1',
          structureVersion: 1,
          assignmentId: null,
          setCode: 'SET-NEEDS-REV-02',
          status: 'NEEDS_REVISION',
          questionCount: 2,
          expectedQuestionCount: 2,
          isSampleSet: false,
          isActive: true,
          createdBy: 'lec-1',
          createdByName: 'Giảng viên 1',
          approvedBy: null,
          approvedAt: null,
          usedInCurrentSemester: false,
          currentSemesterSessionTitle: null,
          pastUsageCount: 0,
          pastSemesterCodes: [],
          handedOverToCurrentSession: false,
          sessionSetId: null,
          canRevokeFromCurrentSession: false,
        },
      ],
      totalCount: 2,
      pageNumber: 1,
      pageSize: 100,
      totalPages: 1,
    })
  })

  it('allows selecting DRAFT paper for direct submission while blocking NEEDS_REVISION until re-saved as draft', async () => {
    render(
      <MemoryRouter initialEntries={['/lecturer/exam-authoring']}>
        <Routes>
          <Route path="/lecturer/exam-authoring" element={<ExamAuthoringPage />} />
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('tab', { name: /Đề chủ động/i }))
    expect(await screen.findByText('SET-DRAFT-01')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Chọn bộ đề SET-DRAFT-01' })).toBeEnabled()

    fireEvent.click(screen.getByRole('tab', { name: /Cần chỉnh sửa/i }))
    expect(await screen.findByText('SET-NEEDS-REV-02')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Chọn bộ đề SET-NEEDS-REV-02' })).toBeNull()
    await waitFor(() =>
      expect(
        screen.getByText(/Bộ đề cần chỉnh sửa: hãy mở Chỉnh sửa và lưu nháp trước khi gửi duyệt lại/i),
      ).toBeInTheDocument(),
    )
  })

  it('shows outdated blueprint assignments as closed instead of overdue after the active blueprint changes', async () => {
    vi.mocked(examPreparationService.list).mockResolvedValue([
      {
        id: 'prep-1',
        sessionId: 'session-1',
        title: 'Đợt thi PRN231',
        courseId: 'c-1',
        courseCode: 'PRN231',
        semesterId: 'semester-1',
        semesterCode: 'FA26',
        examStructureId: 'bp-v1',
        activeCourseBlueprintId: 'bp-v2',
        activeCourseBlueprintVersion: 2,
        isUsingOutdatedBlueprint: true,
        status: 'IN_PROGRESS',
        requiredSetCount: 1,
        approvedSetCount: 0,
        handedOverSetCount: 0,
        deadline: '2020-01-01T00:00:00Z',
        requestedAt: '2019-12-01T00:00:00Z',
        handedOverAt: null,
        notes: null,
        assignments: [
          {
            id: 'assignment-old',
            lecturerId: 'lec-1',
            lecturerName: 'Giảng viên 1',
            structureId: 'bp-v1',
            sessionId: 'session-1',
            courseId: 'c-1',
            setCount: 1,
            deadline: '2020-01-01T00:00:00Z',
            notes: null,
            assignedAt: '2019-12-01T00:00:00Z',
            blueprint: { name: 'Khung v1', version: 1 },
            draft: 0,
            pending: 0,
            needsRevision: 0,
            rejected: 0,
            approved: 0,
            handedOver: 0,
          },
        ],
      },
    ] as never)

    render(
      <MemoryRouter initialEntries={['/lecturer/exam-authoring']}>
        <Routes>
          <Route path="/lecturer/exam-authoring" element={<ExamAuthoringPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(await screen.findByRole('heading', { name: 'Đã đóng' })).toBeInTheDocument()
    expect(screen.getByText('Đợt thi PRN231')).toBeInTheDocument()
    expect(screen.queryByText(/quá hạn/i)).toBeNull()
  })
})
