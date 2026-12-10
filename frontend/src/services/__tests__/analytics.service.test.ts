import { beforeEach, describe, expect, it, vi } from 'vitest'
import apiClient from '../api.client'
import { analyticsService } from '../analytics.service'
import type { AiCalibrationResponse, GoldenCalibrationExport } from '@/types/aiCalibration.types'

describe('analyticsService', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('fetches AI calibration analytics with cleaned query params and AbortSignal', async () => {
    const mockData: AiCalibrationResponse = {
      effectiveScope: 'official',
      qwkSampleThreshold: 10,
      driftSampleThreshold: 5,
      availableSemesters: [{ id: 'sem-1', code: 'FA26', name: 'Fall 2026' }],
      availableCourses: [{ id: 'course-1', code: 'PRN231', name: 'Building Cross-Platform Back-End' }],
      summary: {
        totalAuditedSamples: 20,
        officialSampleCount: 20,
        inClassSampleCount: 0,
        qwk: 0.842,
        mae: 0.45,
        meanBias: 0.12,
        overrideRate: 0.2,
        agreementWithin05Rate: 0.75,
        agreementWithin10Rate: 0.9,
        suspiciousRate: 0.1,
      },
      confidenceBuckets: [],
      scatterPoints: [],
      rubricDriftAlerts: [],
    }
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: mockData })
    const signal = new AbortController().signal

    const result = await analyticsService.getAiCalibration(
      { semesterId: 'sem-1', courseId: '   ', scope: 'official' },
      signal,
    )

    expect(getSpy).toHaveBeenCalledWith('/analytics/ai-calibration', {
      params: { semesterId: 'sem-1', scope: 'official' },
      signal,
    })
    expect(result).toEqual(mockData)
  })

  it('omits params when no filters are supplied to getAiCalibration', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: {} as AiCalibrationResponse })

    await analyticsService.getAiCalibration()

    expect(getSpy).toHaveBeenCalledWith('/analytics/ai-calibration', {
      params: undefined,
      signal: undefined,
    })
  })

  it('exports golden calibration set with 60s timeout and cleaned params', async () => {
    const mockExport: GoldenCalibrationExport = {
      exportedAtUtc: '2026-12-08T04:00:00Z',
      schemaVersion: '1.0',
      effectiveScope: 'all',
      totalItems: 1,
      items: [
        {
          sampleId: 'sample-1',
          scope: 'official',
          courseCode: 'PRN231',
          questionId: 'q-1',
          questionContent: 'Giải thích Dependency Injection trong .NET 8.',
          sampleAnswer: 'Dependency Injection giúp đảo ngược điều khiển phụ thuộc.',
          rubricCriteria: [
            {
              criterionName: 'Định nghĩa DI',
              maxScore: 5,
              description: 'Giải thích rõ cơ chế IoC Container.',
            },
          ],
          studentTranscript: 'DI là kỹ thuật truyền dependency qua constructor.',
          aiScore: 8.5,
          finalScore: 8.0,
          aiConfidenceScore: 0.88,
          overrideReason: 'Thiếu ví dụ về lifetime scope.',
          auditedAtUtc: '2026-12-07T10:00:00Z',
        },
      ],
    }
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValue({ data: mockExport })
    const signal = new AbortController().signal

    const result = await analyticsService.exportGoldenCalibrationSet(
      { semesterId: 'sem-1', courseId: 'course-1', scope: 'all', maxItems: 200 },
      signal,
    )

    expect(getSpy).toHaveBeenCalledWith('/analytics/ai-calibration/golden-export', {
      params: {
        semesterId: 'sem-1',
        courseId: 'course-1',
        scope: 'all',
        maxItems: 200,
      },
      signal,
      timeout: 60_000,
    })
    expect(result.totalItems).toBe(1)
    expect(result.items[0]?.sampleId).toBe('sample-1')
  })

  it('propagates RFC 7807 errors from apiClient', async () => {
    vi.spyOn(apiClient, 'get').mockRejectedValue({
      status: 403,
      title: 'Không đủ quyền',
      detail: 'Bạn không có quyền truy cập báo cáo hiệu chuẩn điểm AI.',
    })

    await expect(analyticsService.getAiCalibration({ scope: 'official' })).rejects.toMatchObject({
      status: 403,
      title: 'Không đủ quyền',
    })
  })
})
