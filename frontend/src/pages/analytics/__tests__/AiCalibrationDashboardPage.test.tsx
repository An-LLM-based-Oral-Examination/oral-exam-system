import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextType } from '@/context/auth-context'
import { AiCalibrationScatterPlot } from '@/components/analytics/AiCalibrationScatterPlot'
import { AiCalibrationDashboardPage } from '@/pages/analytics/AiCalibrationDashboardPage'
import { analyticsService } from '@/services/analytics.service'
import { toast } from '@/components/common/toastStore'
import type {
  AiCalibrationResponse,
  GoldenCalibrationExport,
} from '@/types/aiCalibration.types'
import type { User, UserRole } from '@/types/auth.types'

vi.mock('@/services/analytics.service', () => ({
  analyticsService: {
    getAiCalibration: vi.fn(),
    exportGoldenCalibrationSet: vi.fn(),
  },
}))

function createAuthValue(role: UserRole): AuthContextType {
  const user: User = {
    id: `${role.toLowerCase()}-user-1`,
    email: `${role.toLowerCase()}@fpt.edu.vn`,
    fullName: 'Người dùng kiểm thử',
    role,
    mustChangePassword: false,
  }
  return {
    user,
    token: 'test-token',
    isAuthenticated: true,
    isStudent: role === 'Student',
    isInstructor: role === 'Instructor',
    isDepartmentHead: role === 'DepartmentHead',
    isExaminationOfficer: role === 'ExaminationOfficer',
    isProctor: role === 'Proctor',
    isAdmin: role === 'Admin',
    loginWithPassword: async () => undefined,
    loginWithGoogle: async () => undefined,
    changePassword: async () => undefined,
    logout: async () => undefined,
    hasRole: (roles) => roles.includes(role),
  }
}

function buildSampleResponse(
  overrides?: Partial<AiCalibrationResponse>,
): AiCalibrationResponse {
  return {
    effectiveScope: 'all',
    qwkSampleThreshold: 10,
    driftSampleThreshold: 5,
    availableSemesters: [
      { id: 'sem-fa26', code: 'FA26', name: 'Fall 2026' },
    ],
    availableCourses: [
      { id: 'course-prn', code: 'PRN231', name: 'Lập trình Back-End .NET' },
    ],
    summary: {
      totalAuditedSamples: 24,
      officialSampleCount: 16,
      inClassSampleCount: 8,
      qwk: 0.842,
      mae: 0.48,
      meanBias: 0.25,
      overrideRate: 0.25,
      agreementWithin05Rate: 0.708,
      agreementWithin10Rate: 0.917,
      suspiciousRate: 0.125,
    },
    confidenceBuckets: [
      {
        bucketKey: 'high',
        label: 'Tin cậy cao (≥ 0.85)',
        minConfidence: 0.85,
        maxConfidence: 1,
        sampleCount: 14,
        mae: 0.28,
        overrideRate: 0.1,
      },
      {
        bucketKey: 'medium',
        label: 'Cần lưu ý (0.70–0.84)',
        minConfidence: 0.7,
        maxConfidence: 0.84,
        sampleCount: 6,
        mae: 0.62,
        overrideRate: 0.333,
      },
      {
        bucketKey: 'low',
        label: 'Tin cậy thấp (< 0.70)',
        minConfidence: 0,
        maxConfidence: 0.69,
        sampleCount: 4,
        mae: 1.35,
        overrideRate: 0.75,
      },
    ],
    scatterPoints: [
      {
        submissionId: 'sub-1',
        scope: 'official',
        courseId: 'course-prn',
        courseCode: 'PRN231',
        questionId: 'q-1',
        questionPreview: 'Phân biệt Scoped và Transient trong DI Container.',
        aiScore: 8.5,
        finalScore: 6.5,
        diff: 2.0,
        absDiff: 2.0,
        confidenceScore: 0.62,
        isSuspicious: true,
        overrideReason: 'Sinh viên nhầm lẫn vòng đời Scoped với Singleton trong request HTTP.',
        auditedAtUtc: '2026-12-07T08:30:00Z',
      },
      {
        submissionId: 'sub-2',
        scope: 'in_class',
        courseId: 'course-prn',
        courseCode: 'PRN231',
        questionId: 'q-2',
        questionPreview: 'Giải thích cơ chế Middleware Pipeline trong ASP.NET Core.',
        aiScore: 8.0,
        finalScore: 8.2,
        diff: -0.2,
        absDiff: 0.2,
        confidenceScore: 0.92,
        isSuspicious: false,
        overrideReason: null,
        auditedAtUtc: '2026-12-07T09:15:00Z',
      },
    ],
    rubricDriftAlerts: [
      {
        questionId: 'q-1',
        scope: 'official',
        courseId: 'course-prn',
        courseCode: 'PRN231',
        questionPreview: 'Phân biệt Scoped và Transient trong DI Container.',
        sampleCount: 8,
        mae: 1.42,
        meanBias: 0.95,
        overrideRate: 0.625,
        severity: 'critical',
        topOverrideReasons: ['AI bỏ qua lỗi sai về lifetime scope trong ví dụ thực tế.'],
        criterionDrifts: [
          {
            criterionId: 'crit-1',
            criterionName: 'Phân tích vòng đời dịch vụ',
            sampleCount: 8,
            mae: 0.92,
            meanBias: 0.65,
          },
        ],
      },
    ],
    ...overrides,
  }
}

function renderDashboard(role: UserRole) {
  return render(
    <AuthContext.Provider value={createAuthValue(role)}>
      <MemoryRouter>
        <AiCalibrationDashboardPage />
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

describe('AiCalibrationDashboardPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders KPIs, confidence buckets, scatter plot, and rubric drift alerts with criterion drifts', async () => {
    vi.mocked(analyticsService.getAiCalibration).mockResolvedValue(buildSampleResponse())

    renderDashboard('Admin')

    expect(await screen.findByText('0.842')).toBeInTheDocument()
    expect(screen.getByText('Rất cao')).toBeInTheDocument()
    expect(screen.getByText('0.48 điểm')).toBeInTheDocument()
    expect(screen.getByText('+0.25 điểm')).toBeInTheDocument()
    expect(screen.getByText('AI chấm rộng tay hơn')).toBeInTheDocument()
    expect(screen.getByText('70.8%')).toBeInTheDocument()
    expect(screen.getByText(/91\.7%/)).toBeInTheDocument()
    expect(screen.getByText('25.0%')).toBeInTheDocument()
    expect(screen.getByText('12.5%')).toBeInTheDocument()

    // Confidence buckets
    expect(screen.getByText('Tin cậy cao (≥ 0.85)')).toBeInTheDocument()
    expect(screen.getByText('Cần lưu ý (0.70–0.84)')).toBeInTheDocument()
    expect(screen.getByText('Tin cậy thấp (< 0.70)')).toBeInTheDocument()

    // Rubric drift alert + criterion drifts
    expect(screen.getByText('Nghiêm trọng')).toBeInTheDocument()
    expect(screen.getByText('Phân tích vòng đời dịch vụ')).toBeInTheDocument()
    expect(
      screen.getByText('AI bỏ qua lỗi sai về lifetime scope trong ví dụ thực tế.'),
    ).toBeInTheDocument()
  })

  it('renders "Chưa đủ mẫu" badge and threshold hint when qwk is null', async () => {
    vi.mocked(analyticsService.getAiCalibration).mockResolvedValue(
      buildSampleResponse({
        qwkSampleThreshold: 12,
        summary: {
          ...buildSampleResponse().summary,
          qwk: null,
        },
      }),
    )

    renderDashboard('Admin')

    expect(await screen.findByText('Chưa đủ mẫu')).toBeInTheDocument()
    expect(
      screen.getByText('(Cần tối thiểu 12 bài có độ phân tán điểm)'),
    ).toBeInTheDocument()
  })

  it('locks scope to official and hides in_class option for ExaminationOfficer', async () => {
    vi.mocked(analyticsService.getAiCalibration).mockResolvedValue(
      buildSampleResponse({ effectiveScope: 'official' }),
    )

    renderDashboard('ExaminationOfficer')

    expect(await screen.findByTestId('eo-locked-scope')).toHaveTextContent('Thi chính thức')
    expect(screen.queryByLabelText('Phạm vi dữ liệu')).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Kiểm tra trên lớp' })).not.toBeInTheDocument()
    expect(analyticsService.getAiCalibration).toHaveBeenCalledWith(
      expect.objectContaining({ scope: 'official' }),
      expect.any(AbortSignal),
    )
  })

  it('shows quick navigation to DepartmentHead question bank in rubric drift section', async () => {
    vi.mocked(analyticsService.getAiCalibration).mockResolvedValue(buildSampleResponse())

    renderDashboard('DepartmentHead')

    const bankLink = await screen.findByRole('link', { name: /Mở ngân hàng câu hỏi/i })
    expect(bankLink).toHaveAttribute('href', '/department-head/question-bank')

    const reviewLink = screen.getByRole('link', { name: /Rà soát Rubric/i })
    expect(reviewLink).toHaveAttribute('href', '/department-head/question-bank')
  })

  it('calls exportGoldenCalibrationSet and downloads JSON when clicking Export Golden Set', async () => {
    const mockExport: GoldenCalibrationExport = {
      exportedAtUtc: '2026-12-08T04:00:00Z',
      schemaVersion: '1.0',
      effectiveScope: 'all',
      totalItems: 24,
      items: [],
    }
    vi.mocked(analyticsService.getAiCalibration).mockResolvedValue(buildSampleResponse())
    vi.mocked(analyticsService.exportGoldenCalibrationSet).mockResolvedValue(mockExport)

    const createObjectUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:golden-set-test')
    const revokeObjectUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined)
    const toastSuccessSpy = vi.spyOn(toast, 'success')

    renderDashboard('Admin')

    const exportButton = await screen.findByRole('button', { name: /Xuất Golden Set \(JSON\)/i })
    await waitFor(() => {
      expect(exportButton).not.toBeDisabled()
    })
    fireEvent.click(exportButton)

    await waitFor(() => {
      expect(analyticsService.exportGoldenCalibrationSet).toHaveBeenCalledWith(
        {
          semesterId: undefined,
          courseId: undefined,
          scope: 'all',
        },
        expect.any(AbortSignal),
      )
    })

    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:golden-set-test')
    expect(toastSuccessSpy).toHaveBeenCalledWith(expect.stringContaining('24 mẫu'))
  })

  it('renders EmptyState and disables export when totalAuditedSamples is 0', async () => {
    vi.mocked(analyticsService.getAiCalibration).mockResolvedValue(
      buildSampleResponse({
        summary: {
          ...buildSampleResponse().summary,
          totalAuditedSamples: 0,
          officialSampleCount: 0,
          inClassSampleCount: 0,
          qwk: null,
        },
        confidenceBuckets: [],
        scatterPoints: [],
        rubricDriftAlerts: [],
      }),
    )

    renderDashboard('Admin')

    expect(
      await screen.findByText('Chưa có dữ liệu bài chấm đã hậu kiểm'),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Xuất Golden Set \(JSON\)/i }),
    ).toBeDisabled()
  })

  it('renders RFC 7807 error alert and retries fetch on button click', async () => {
    vi.mocked(analyticsService.getAiCalibration)
      .mockRejectedValueOnce({
        status: 503,
        title: 'Dịch vụ phân tích tạm gián đoạn',
        detail: 'Hệ thống đang tổng hợp dữ liệu hậu kiểm, vui lòng thử lại sau ít phút.',
      })
      .mockResolvedValueOnce(buildSampleResponse())

    renderDashboard('Admin')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Dịch vụ phân tích tạm gián đoạn')
    expect(alert).toHaveTextContent(
      'Hệ thống đang tổng hợp dữ liệu hậu kiểm, vui lòng thử lại sau ít phút.',
    )

    fireEvent.click(screen.getByRole('button', { name: /Thử lại/i }))

    expect(await screen.findByText('0.842')).toBeInTheDocument()
    expect(analyticsService.getAiCalibration).toHaveBeenCalledTimes(2)
  })

  it('displays overrideReason detail when clicking a point on the scatter plot', async () => {
    vi.mocked(analyticsService.getAiCalibration).mockResolvedValue(buildSampleResponse())

    renderDashboard('Admin')

    const pointButton = await screen.findByRole('button', {
      name: /PRN231: AI 8\.5đ, Giảng viên 6\.5đ/i,
    })
    fireEvent.click(pointButton)

    expect(
      await screen.findByText(
        'Sinh viên nhầm lẫn vòng đời Scoped với Singleton trong request HTTP.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText('AI đã gắn cờ bài chấm này cần ưu tiên rà soát thủ công.'),
    ).toBeInTheDocument()
  })

  it('shows LoadingState instead of a blank gap when refreshing from an empty-samples response', async () => {
    const emptyResponse = buildSampleResponse({
      summary: {
        ...buildSampleResponse().summary,
        totalAuditedSamples: 0,
        officialSampleCount: 0,
        inClassSampleCount: 0,
        qwk: null,
      },
      confidenceBuckets: [],
      scatterPoints: [],
      rubricDriftAlerts: [],
    })

    let resolveRefresh!: (value: AiCalibrationResponse) => void
    const pendingRefresh = new Promise<AiCalibrationResponse>((resolve) => {
      resolveRefresh = resolve
    })

    vi.mocked(analyticsService.getAiCalibration)
      .mockResolvedValueOnce(emptyResponse)
      .mockReturnValueOnce(pendingRefresh)

    renderDashboard('Admin')

    expect(
      await screen.findByText('Chưa có dữ liệu bài chấm đã hậu kiểm'),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Làm mới/i }))

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Đang tải dữ liệu hiệu chuẩn điểm AI…',
    )

    resolveRefresh(buildSampleResponse())
    expect(await screen.findByText('0.842')).toBeInTheDocument()
  })

  it('aborts in-flight export and resets exporting state when filters change', async () => {
    vi.mocked(analyticsService.getAiCalibration).mockResolvedValue(buildSampleResponse())

    let capturedSignal: AbortSignal | undefined
    let resolveExport!: (value: GoldenCalibrationExport) => void
    vi.mocked(analyticsService.exportGoldenCalibrationSet).mockImplementation(
      (_params, signal) => {
        capturedSignal = signal
        return new Promise<GoldenCalibrationExport>((resolve) => {
          resolveExport = resolve
        })
      },
    )

    const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL')
    const toastSuccessSpy = vi.spyOn(toast, 'success')

    renderDashboard('Admin')

    expect(await screen.findByText('0.842')).toBeInTheDocument()
    const exportButton = screen.getByRole('button', { name: /Xuất Golden Set \(JSON\)/i })
    expect(exportButton).not.toBeDisabled()
    fireEvent.click(exportButton)

    await waitFor(() => {
      expect(analyticsService.exportGoldenCalibrationSet).toHaveBeenCalledTimes(1)
    })
    expect(capturedSignal?.aborted).toBe(false)
    expect(screen.getByRole('button', { name: /Đang xuất JSON…/i })).toBeDisabled()

    const semesterSelect = screen.getByLabelText('Học kỳ')
    fireEvent.change(semesterSelect, { target: { value: 'sem-fa26' } })

    expect(capturedSignal?.aborted).toBe(true)
    expect(screen.queryByRole('button', { name: /Đang xuất JSON…/i })).not.toBeInTheDocument()

    resolveExport({
      exportedAtUtc: '2026-12-08T04:00:00Z',
      schemaVersion: '1.0',
      effectiveScope: 'all',
      totalItems: 24,
      items: [],
    })

    await waitFor(() => {
      expect(analyticsService.getAiCalibration).toHaveBeenCalledWith(
        expect.objectContaining({ semesterId: 'sem-fa26' }),
        expect.any(AbortSignal),
      )
    })
    expect(createObjectUrlSpy).not.toHaveBeenCalled()
    expect(toastSuccessSpy).not.toHaveBeenCalled()
  })

  it('syncs scope to official when user hydrates asynchronously as ExaminationOfficer', async () => {
    vi.mocked(analyticsService.getAiCalibration).mockResolvedValue(
      buildSampleResponse({ effectiveScope: 'official' }),
    )

    const unhydratedAuth: AuthContextType = {
      ...createAuthValue('Admin'),
      user: null,
      isAuthenticated: false,
      isAdmin: false,
    }

    const { rerender } = render(
      <AuthContext.Provider value={unhydratedAuth}>
        <MemoryRouter>
          <AiCalibrationDashboardPage />
        </MemoryRouter>
      </AuthContext.Provider>,
    )

    await waitFor(() => {
      expect(analyticsService.getAiCalibration).toHaveBeenCalled()
    })

    rerender(
      <AuthContext.Provider value={createAuthValue('ExaminationOfficer')}>
        <MemoryRouter>
          <AiCalibrationDashboardPage />
        </MemoryRouter>
      </AuthContext.Provider>,
    )

    expect(await screen.findByTestId('eo-locked-scope')).toHaveTextContent('Thi chính thức')
    await waitFor(() => {
      expect(analyticsService.getAiCalibration).toHaveBeenLastCalledWith(
        expect.objectContaining({ scope: 'official' }),
        expect.any(AbortSignal),
      )
    })
  })

  it('clears stale scatter plot selection when points update and offsets overlapping points', () => {
    const samplePoints = buildSampleResponse().scatterPoints
    const overlappingPoints = [
      {
        ...samplePoints[0],
        submissionId: 'overlap-1',
        aiScore: 7.5,
        finalScore: 7.5,
        diff: 0,
        absDiff: 0,
        questionPreview: 'Câu hỏi trùng tọa độ 1',
      },
      {
        ...samplePoints[1],
        submissionId: 'overlap-2',
        aiScore: 7.5,
        finalScore: 7.5,
        diff: 0,
        absDiff: 0,
        questionPreview: 'Câu hỏi trùng tọa độ 2',
      },
    ]

    const { container, rerender } = render(
      <AiCalibrationScatterPlot points={overlappingPoints} />,
    )

    const buttons = screen.getAllByRole('button', { name: /trùng tọa độ/i })
    expect(buttons).toHaveLength(2)

    const pointCircles = Array.from(container.querySelectorAll('g[role="button"] circle:last-of-type'))
    expect(pointCircles).toHaveLength(2)
    const coords = pointCircles.map((circle) => `${circle.getAttribute('cx')},${circle.getAttribute('cy')}`)
    expect(coords[0]).not.toBe(coords[1])

    fireEvent.click(buttons[0])
    expect(buttons[0]).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('Câu hỏi trùng tọa độ 1')).toBeInTheDocument()
    expect(screen.getByText(/bài trùng tọa độ/i)).toBeInTheDocument()

    // Update points so overlap-1 is removed
    rerender(<AiCalibrationScatterPlot points={[overlappingPoints[1]]} />)
    expect(screen.getByText('Chi tiết từng bài chấm')).toBeInTheDocument()
    expect(screen.queryByText('Câu hỏi trùng tọa độ 1')).not.toBeInTheDocument()

    // Re-adding overlap-1 should not resurrect stale selection
    rerender(<AiCalibrationScatterPlot points={overlappingPoints} />)
    const refreshedButtons = screen.getAllByRole('button', { name: /trùng tọa độ/i })
    expect(refreshedButtons[0]).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('Chi tiết từng bài chấm')).toBeInTheDocument()
  })
})
