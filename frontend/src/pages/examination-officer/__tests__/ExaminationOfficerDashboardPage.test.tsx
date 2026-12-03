import { MemoryRouter } from 'react-router-dom'
import { render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ExaminationOfficerDashboardPage } from '../ExaminationOfficerDashboardPage'
import { officialExamService } from '@/services/officialExam.service'
import { appealsService } from '@/services/appeals.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'

vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'eo-1', role: 'ExaminationOfficer', fullName: 'Cán bộ Khảo thí' },
  }),
}))

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getSessions: vi.fn(),
    getShifts: vi.fn(),
  },
}))

vi.mock('@/services/appeals.service', () => ({
  appealsService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/deadLetterQueue.service', () => ({
  deadLetterQueueService: {
    listForExaminationOfficer: vi.fn(),
  },
}))

describe('ExaminationOfficerDashboardPage M4-2 appeal assignment status', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(officialExamService.getSessions).mockResolvedValue([])
    vi.mocked(officialExamService.getShifts).mockResolvedValue([])
    vi.mocked(deadLetterQueueService.listForExaminationOfficer).mockResolvedValue([])
  })

  it('counts SUBMITTED_TO_EXAM_OFFICE or null assignedTo as Chưa phân công and ASSIGNED_TO_LECTURER as Đã phân công', async () => {
    vi.mocked(appealsService.list).mockResolvedValue([
      {
        id: 'appeal-step1-null',
        ticketId: 't-1',
        studentId: 's-1',
        studentCode: 'SE170001',
        studentName: 'Nguyen Van A',
        sessionId: 'sess-1',
        sessionTitle: 'PRN231 FE',
        submissionId: null,
        reason: 'Chưa phân công bước 1 (null)',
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
        createdAt: '2026-11-20T08:00:00Z',
        updatedAt: '2026-11-20T08:00:00Z',
        resolvedAt: null,
      },
      {
        id: 'appeal-step1-stale',
        ticketId: 't-2',
        studentId: 's-2',
        studentCode: 'SE170002',
        studentName: 'Tran Thi B',
        sessionId: 'sess-1',
        sessionTitle: 'PRN231 FE',
        submissionId: null,
        reason: 'Chưa phân công trạng thái bước 1',
        status: 'SUBMITTED_TO_EXAM_OFFICE',
        assignedTo: 'legacy-officer-id',
        assignedToName: '',
        reviewedBy: null,
        reviewedByName: null,
        decision: null,
        originalScore: 6.5,
        proposedScore: null,
        reviewNotes: null,
        decisionNotes: null,
        createdAt: '2026-11-20T08:05:00Z',
        updatedAt: '2026-11-20T08:05:00Z',
        resolvedAt: null,
      },
      {
        id: 'appeal-step3',
        ticketId: 't-3',
        studentId: 's-3',
        studentCode: 'SE170003',
        studentName: 'Le Van C',
        sessionId: 'sess-1',
        sessionTitle: 'PRN231 FE',
        submissionId: null,
        reason: 'Đã giao giảng viên',
        status: 'ASSIGNED_TO_LECTURER',
        assignedTo: 'lec-2',
        assignedToName: 'GV Độc Lập',
        reviewedBy: null,
        reviewedByName: null,
        decision: null,
        originalScore: 5.5,
        proposedScore: null,
        reviewNotes: null,
        decisionNotes: null,
        createdAt: '2026-11-20T08:10:00Z',
        updatedAt: '2026-11-20T08:10:00Z',
        resolvedAt: null,
      },
      {
        id: 'appeal-step4-regraded',
        ticketId: 't-4',
        studentId: 's-4',
        studentCode: 'SE170004',
        studentName: 'Pham Van D',
        sessionId: 'sess-1',
        sessionTitle: 'PRN231 FE',
        submissionId: null,
        reason: 'Đã chấm lại chờ duyệt',
        status: 'REGRADED_BY_LECTURER',
        assignedTo: 'lec-2',
        assignedToName: 'GV Độc Lập',
        reviewedBy: 'lec-2',
        reviewedByName: 'GV Độc Lập',
        decision: null,
        originalScore: 5.5,
        proposedScore: 7.0,
        reviewNotes: 'Cập nhật điểm',
        decisionNotes: null,
        createdAt: '2026-11-20T08:15:00Z',
        updatedAt: '2026-11-20T08:20:00Z',
        resolvedAt: null,
      },
    ])

    render(
      <MemoryRouter>
        <ExaminationOfficerDashboardPage />
      </MemoryRouter>,
    )

    await waitFor(() => expect(screen.getByText('2 đơn chưa phân công')).toBeInTheDocument())
    expect(screen.getByText(/Chưa phân công bước 1 \(null\) · Chưa phân công/)).toBeInTheDocument()
    expect(screen.getByText(/Chưa phân công trạng thái bước 1 · Chưa phân công/)).toBeInTheDocument()
    expect(screen.getByText(/Đã giao giảng viên · Đã phân công/)).toBeInTheDocument()
    expect(screen.getByText(/Đã chấm lại chờ duyệt · Chờ Khảo thí duyệt/)).toBeInTheDocument()
  })
})
