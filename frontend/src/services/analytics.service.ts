import apiClient from './api.client'
import type {
  AiCalibrationQueryParams,
  AiCalibrationResponse,
  GoldenCalibrationExport,
  GoldenCalibrationExportQueryParams,
} from '@/types/aiCalibration.types'

function buildQueryParams(
  params?: GoldenCalibrationExportQueryParams,
): Record<string, string | number> | undefined {
  if (!params) return undefined

  const cleaned: Record<string, string | number> = {}
  if (params.semesterId?.trim()) cleaned.semesterId = params.semesterId.trim()
  if (params.courseId?.trim()) cleaned.courseId = params.courseId.trim()
  if (params.scope) cleaned.scope = params.scope
  if (typeof params.maxItems === 'number' && Number.isFinite(params.maxItems) && params.maxItems > 0) {
    cleaned.maxItems = Math.floor(params.maxItems)
  }

  return Object.keys(cleaned).length > 0 ? cleaned : undefined
}

export const analyticsService = {
  async getAiCalibration(
    params?: AiCalibrationQueryParams,
    signal?: AbortSignal,
  ): Promise<AiCalibrationResponse> {
    const response = await apiClient.get<AiCalibrationResponse>('/analytics/ai-calibration', {
      params: buildQueryParams(params),
      signal,
    })
    return response.data
  },

  async exportGoldenCalibrationSet(
    params?: GoldenCalibrationExportQueryParams,
    signal?: AbortSignal,
  ): Promise<GoldenCalibrationExport> {
    const response = await apiClient.get<GoldenCalibrationExport>(
      '/analytics/ai-calibration/golden-export',
      {
        params: buildQueryParams(params),
        signal,
        timeout: 60_000,
      },
    )
    return response.data
  },
}
