import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import axios from 'axios'
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Gauge,
  RefreshCw,
  Scale,
  ShieldAlert,
  SlidersHorizontal,
  Target,
} from 'lucide-react'
import { AiCalibrationScatterPlot } from '@/components/analytics/AiCalibrationScatterPlot'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { toast } from '@/components/common/toastStore'
import { ds } from '@/design/system'
import { BannerFact, PageBanner, SectionPanel } from '@/design/ui'
import { useAuth } from '@/hooks/useAuth'
import { extractProblemDetails, type NormalizedProblem } from '@/lib/problemDetails'
import { cn } from '@/lib/utils'
import { canonicalRole } from '@/routes/routeAccess'
import { ROUTE_PATHS } from '@/routes/routePaths'
import { analyticsService } from '@/services/analytics.service'
import type {
  AiCalibrationResponse,
  CalibrationScope,
  ConfidenceCalibrationBucket,
  RubricDriftAlert,
} from '@/types/aiCalibration.types'

function isAbortedError(error: unknown): boolean {
  if (axios.isCancel(error)) return true
  if (typeof error === 'object' && error !== null) {
    const candidate = error as { code?: unknown; name?: unknown }
    return (
      candidate.code === 'ERR_CANCELED' ||
      candidate.name === 'CanceledError' ||
      candidate.name === 'AbortError'
    )
  }
  return false
}

function normalizeRatePercent(rate: number): number {
  if (!Number.isFinite(rate) || rate < 0) return 0
  const scaled = rate <= 1 ? rate * 100 : rate
  return Math.min(100, Math.max(0, scaled))
}

function formatRatePercent(rate: number): string {
  return `${normalizeRatePercent(rate).toFixed(1)}%`
}

function formatSignedBias(value: number): string {
  const safe = Number.isFinite(value) ? value : 0
  const prefix = safe > 0 ? '+' : ''
  return `${prefix}${safe.toFixed(2)} điểm`
}

function describeQwk(qwk: number): { label: string; badgeClass: string } {
  if (qwk >= 0.8) {
    return { label: 'Rất cao', badgeClass: ds.successChip }
  }
  if (qwk >= 0.6) {
    return { label: 'Khá tốt', badgeClass: ds.infoChip }
  }
  return {
    label: 'Cần hiệu chỉnh',
    badgeClass:
      'inline-flex items-center gap-1 rounded-full border border-[#f3ddb0] bg-[#fff8eb] px-2.5 py-1 text-xs font-bold text-[#92400e]',
  }
}

function describeMeanBias(meanBias: number): { label: string; toneClass: string } {
  if (meanBias > 0.1) {
    return { label: 'AI chấm rộng tay hơn', toneClass: 'text-[#92400e]' }
  }
  if (meanBias < -0.1) {
    return { label: 'AI chấm chặt hơn', toneClass: 'text-[#1C4D8D]' }
  }
  return { label: 'Cân bằng', toneClass: 'text-[#14765e]' }
}

function formatScopeLabel(scope: string): string {
  if (scope === 'official') return 'Thi chính thức'
  if (scope === 'in_class') return 'Kiểm tra trên lớp'
  return 'Tất cả phạm vi'
}

function resolveBucketMeta(bucket: ConfidenceCalibrationBucket): {
  label: string
  barClass: string
  dotClass: string
} {
  if (bucket.bucketKey === 'high') {
    return {
      label: bucket.label || 'Tin cậy cao (≥ 0.85)',
      barClass: 'bg-[#14765e]',
      dotClass: 'bg-[#14765e]',
    }
  }
  if (bucket.bucketKey === 'medium') {
    return {
      label: bucket.label || 'Cần lưu ý (0.70 – <0.85)',
      barClass: 'bg-[#D97706]',
      dotClass: 'bg-[#D97706]',
    }
  }
  if (bucket.bucketKey === 'low') {
    return {
      label: bucket.label || 'Tin cậy thấp (< 0.70)',
      barClass: 'bg-[#E11D48]',
      dotClass: 'bg-[#E11D48]',
    }
  }
  return {
    label: bucket.label || 'Chưa ghi nhận độ tin cậy',
    barClass: 'bg-[#4988C4]',
    dotClass: 'bg-[#4988C4]',
  }
}

function formatIsoDateForFilename(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function triggerJsonDownload(filename: string, payload: unknown): void {
  const serialized = JSON.stringify(payload, null, 2)
  const blob = new Blob([serialized], { type: 'application/json;charset=utf-8' })
  const objectUrl = URL.createObjectURL(blob)
  try {
    const anchor = document.createElement('a')
    anchor.href = objectUrl
    anchor.download = filename
    document.body.appendChild(anchor)
    anchor.click()
    document.body.removeChild(anchor)
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export function AiCalibrationDashboardPage() {
  const { user } = useAuth()
  const role = user ? canonicalRole(user.role) : null
  const isExaminationOfficer = role === 'ExaminationOfficer'
  const isDepartmentHead = role === 'DepartmentHead'

  const [semesterId, setSemesterId] = useState('')
  const [courseId, setCourseId] = useState('')
  const [selectedScope, setSelectedScope] = useState<CalibrationScope>(() =>
    isExaminationOfficer ? 'official' : 'all',
  )
  const [prevIsExaminationOfficer, setPrevIsExaminationOfficer] = useState(isExaminationOfficer)
  const [data, setData] = useState<AiCalibrationResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<NormalizedProblem | null>(null)
  const [exporting, setExporting] = useState(false)
  const requestSeqRef = useRef(0)
  const loadAbortRef = useRef<AbortController | null>(null)
  const exportAbortRef = useRef<AbortController | null>(null)

  if (prevIsExaminationOfficer !== isExaminationOfficer) {
    setPrevIsExaminationOfficer(isExaminationOfficer)
    setSelectedScope(isExaminationOfficer ? 'official' : 'all')
  }

  const effectiveRequestScope: CalibrationScope = isExaminationOfficer ? 'official' : selectedScope

  const abortInFlightExport = useCallback(() => {
    if (exportAbortRef.current) {
      exportAbortRef.current.abort()
      exportAbortRef.current = null
    }
    setExporting(false)
  }, [])

  const loadCalibration = useCallback(
    async (signal?: AbortSignal) => {
      const requestSeq = ++requestSeqRef.current
      setLoading(true)
      setError(null)

      try {
        const result = await analyticsService.getAiCalibration(
          {
            semesterId: semesterId || undefined,
            courseId: courseId || undefined,
            scope: effectiveRequestScope,
          },
          signal,
        )
        if (signal?.aborted || requestSeq !== requestSeqRef.current) return
        setData(result)
      } catch (err) {
        if (signal?.aborted || isAbortedError(err) || requestSeq !== requestSeqRef.current) return
        setError(
          extractProblemDetails(
            err,
            'Không thể tải dữ liệu hiệu chuẩn điểm AI. Vui lòng thử lại.',
          ),
        )
      } finally {
        if (!signal?.aborted && requestSeq === requestSeqRef.current) {
          setLoading(false)
        }
      }
    },
    [semesterId, courseId, effectiveRequestScope],
  )

  useEffect(() => {
    const controller = new AbortController()
    loadAbortRef.current?.abort()
    loadAbortRef.current = controller
    const timer = window.setTimeout(() => {
      void loadCalibration(controller.signal)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
      if (loadAbortRef.current === controller) {
        loadAbortRef.current = null
      }
      requestSeqRef.current += 1
    }
  }, [loadCalibration])

  useEffect(() => {
    return () => {
      exportAbortRef.current?.abort()
      exportAbortRef.current = null
    }
  }, [])

  useEffect(() => {
    if (exportAbortRef.current) {
      exportAbortRef.current.abort()
      exportAbortRef.current = null
      const timer = window.setTimeout(() => {
        setExporting(false)
      }, 0)
      return () => window.clearTimeout(timer)
    }
    return undefined
  }, [isExaminationOfficer])

  const handleRefresh = () => {
    loadAbortRef.current?.abort()
    const controller = new AbortController()
    loadAbortRef.current = controller
    void loadCalibration(controller.signal)
  }

  const handleResetFilters = () => {
    abortInFlightExport()
    setSemesterId('')
    setCourseId('')
    if (!isExaminationOfficer) {
      setSelectedScope('all')
    }
  }

  const handleExportGoldenSet = async () => {
    if (exporting || loading || !data || data.summary.totalAuditedSamples === 0) return
    exportAbortRef.current?.abort()
    const controller = new AbortController()
    exportAbortRef.current = controller
    setExporting(true)
    try {
      const exportPayload = await analyticsService.exportGoldenCalibrationSet(
        {
          semesterId: semesterId || undefined,
          courseId: courseId || undefined,
          scope: effectiveRequestScope,
        },
        controller.signal,
      )
      if (controller.signal.aborted) return
      const filename = `ai-calibration-golden-set-${formatIsoDateForFilename(new Date())}.json`
      triggerJsonDownload(filename, exportPayload)
      toast.success(
        `Đã xuất bộ dữ liệu chuẩn (${exportPayload.totalItems} mẫu) thành công.`,
      )
    } catch (err) {
      if (controller.signal.aborted || isAbortedError(err)) return
      const problem = extractProblemDetails(
        err,
        'Không thể xuất bộ dữ liệu chuẩn. Vui lòng thử lại.',
      )
      toast.error(problem.detail)
    } finally {
      if (exportAbortRef.current === controller) {
        exportAbortRef.current = null
        setExporting(false)
      }
    }
  }

  const eyebrowLabel = isExaminationOfficer
    ? 'CÁN BỘ KHẢO THÍ'
    : isDepartmentHead
      ? 'TRƯỞNG BỘ MÔN'
      : 'QUẢN TRỊ HỆ THỐNG'

  const hasActiveFilter =
    Boolean(semesterId) || Boolean(courseId) || (!isExaminationOfficer && selectedScope !== 'all')

  const totalSamples = data?.summary.totalAuditedSamples ?? 0
  const maxBucketMae = Math.max(
    1,
    ...(data?.confidenceBuckets.map((bucket) => bucket.mae) ?? [1]),
  )

  return (
    <div className={ds.page}>
      <PageBanner
        compact
        eyebrow={eyebrowLabel}
        icon={Activity}
        title="Hiệu chuẩn điểm AI"
        description="Theo dõi độ đồng thuận giữa điểm AI và điểm giảng viên chốt, kiểm định độ tin cậy và phát hiện sớm câu hỏi lệch tiêu chí chấm."
        extras={
          data ? (
            <>
              <BannerFact icon={Gauge} tone="blue">
                {totalSamples} bài đã hậu kiểm
              </BannerFact>
              <BannerFact icon={Target} tone="green">
                Phạm vi: {formatScopeLabel(data.effectiveScope)}
              </BannerFact>
            </>
          ) : null
        }
      />

      {/* Thanh bộ lọc và thao tác */}
      <section
        aria-label="Bộ lọc hiệu chuẩn điểm AI"
        className="rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_1px_0_#fff_inset,0_4px_12px_rgba(15,40,84,0.08)]"
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="grid flex-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1">
              <label
                htmlFor="calibration-semester-filter"
                className="block text-xs font-bold text-[#0F2854]"
              >
                Học kỳ
              </label>
              <select
                id="calibration-semester-filter"
                value={semesterId}
                onChange={(event) => {
                  abortInFlightExport()
                  setSemesterId(event.target.value)
                }}
                className={ds.field}
                disabled={loading && !data}
              >
                <option value="">Tất cả học kỳ</option>
                {(data?.availableSemesters ?? []).map((semester) => (
                  <option key={semester.id} value={semester.id}>
                    {semester.code} — {semester.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="calibration-course-filter"
                className="block text-xs font-bold text-[#0F2854]"
              >
                Môn học
              </label>
              <select
                id="calibration-course-filter"
                value={courseId}
                onChange={(event) => {
                  abortInFlightExport()
                  setCourseId(event.target.value)
                }}
                className={ds.field}
                disabled={loading && !data}
              >
                <option value="">Tất cả môn học</option>
                {(data?.availableCourses ?? []).map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.code} — {course.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              {isExaminationOfficer ? (
                <>
                  <span className="block text-xs font-bold text-[#0F2854]">Phạm vi dữ liệu</span>
                  <div
                    data-testid="eo-locked-scope"
                    className="flex min-h-10 items-center justify-between gap-2 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] px-3 text-sm font-bold text-[#1C4D8D]"
                  >
                    <span>Thi chính thức</span>
                    <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1E3A5F]">
                      Cố định
                    </span>
                  </div>
                </>
              ) : (
                <>
                  <label
                    htmlFor="calibration-scope-filter"
                    className="block text-xs font-bold text-[#0F2854]"
                  >
                    Phạm vi dữ liệu
                  </label>
                  <select
                    id="calibration-scope-filter"
                    value={selectedScope}
                    onChange={(event) => {
                      abortInFlightExport()
                      setSelectedScope(event.target.value as CalibrationScope)
                    }}
                    className={ds.field}
                    disabled={loading && !data}
                  >
                    <option value="all">Tất cả</option>
                    <option value="official">Thi chính thức</option>
                    <option value="in_class">Kiểm tra trên lớp</option>
                  </select>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading}
              className={ds.outlineButton}
            >
              <RefreshCw
                className={cn('size-4', loading && 'animate-spin motion-reduce:animate-none')}
                aria-hidden="true"
              />
              Làm mới
            </button>

            <button
              type="button"
              onClick={() => void handleExportGoldenSet()}
              disabled={loading || exporting || totalSamples === 0}
              className={ds.primaryButton}
            >
              <Download className="size-4" aria-hidden="true" />
              {exporting ? 'Đang xuất JSON…' : 'Xuất Golden Set (JSON)'}
            </button>
          </div>
        </div>
      </section>

      {/* Trạng thái đang tải lần đầu hoặc làm mới từ trạng thái rỗng */}
      {loading && (!data || data.summary.totalAuditedSamples === 0) ? (
        <div className={ds.section}>
          <LoadingState label="Đang tải dữ liệu hiệu chuẩn điểm AI…" className="min-h-64" />
        </div>
      ) : null}

      {/* Trạng thái lỗi RFC 7807 */}
      {error ? (
        <section
          role="alert"
          className="rounded-2xl border border-[#f3c2c8] bg-[#fdecec] p-5 text-[#9f1239]"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <h2 className="text-base font-bold text-[#7f1d1d]">{error.title}</h2>
                <p className="text-sm text-[#9f1239]">{error.detail}</p>
                {error.traceId ? (
                  <p className="text-xs text-[#9f1239]/80">Mã tra cứu: {error.traceId}</p>
                ) : null}
              </div>
            </div>
            <button
              type="button"
              onClick={handleRefresh}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#9f1239] bg-white px-4 text-sm font-bold text-[#9f1239] transition hover:bg-[#fff5f5] focus-visible:outline-2 focus-visible:outline-[#9f1239]"
            >
              <RefreshCw className="size-4" aria-hidden="true" />
              Thử lại
            </button>
          </div>
        </section>
      ) : null}

      {/* Trạng thái rỗng khi chưa có bài hậu kiểm */}
      {!loading && !error && data && data.summary.totalAuditedSamples === 0 ? (
        <EmptyState
          icon={Activity}
          title="Chưa có dữ liệu bài chấm đã hậu kiểm"
          description="Chưa ghi nhận bài thi nào được giảng viên hậu kiểm trong phạm vi bộ lọc hiện tại. Hãy đổi bộ lọc hoặc quay lại sau khi hoàn tất hậu kiểm."
          action={
            hasActiveFilter ? (
              <button type="button" onClick={handleResetFilters} className={ds.outlineButton}>
                Xóa bộ lọc
              </button>
            ) : null
          }
        />
      ) : null}

      {/* Nội dung phân tích chính */}
      {!error && data && data.summary.totalAuditedSamples > 0 ? (
        <div className={cn('space-y-6', loading && 'opacity-70 transition-opacity')}>
          {/* 5 Thẻ KPI chính */}
          <section
            aria-label="Chỉ số hiệu chuẩn điểm AI"
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5"
          >
            {/* 1. QWK */}
            <article className="flex flex-col justify-between rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_6px_18px_rgba(15,40,84,0.06)]">
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-bold tracking-[0.04em] text-[#1C4D8D] uppercase">
                  Hệ số đồng thuận QWK
                </span>
                <Gauge className="size-4 shrink-0 text-[#4988C4]" aria-hidden="true" />
              </div>
              <div className="mt-3">
                {data.summary.qwk !== null ? (
                  <div className="flex flex-wrap items-baseline gap-2">
                    <strong className="text-2xl font-black tracking-[-0.03em] text-[#0F2854] tabular-nums">
                      {data.summary.qwk.toFixed(3)}
                    </strong>
                    <span className={describeQwk(data.summary.qwk).badgeClass}>
                      {describeQwk(data.summary.qwk).label}
                    </span>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <span className="inline-flex items-center rounded-full border border-[#f3ddb0] bg-[#fff8eb] px-2.5 py-1 text-xs font-bold text-[#92400e]">
                      Chưa đủ mẫu
                    </span>
                    <p className="text-xs leading-snug text-[#1E3A5F]">
                      (Cần tối thiểu {data.qwkSampleThreshold} bài có độ phân tán điểm)
                    </p>
                  </div>
                )}
              </div>
              {data.summary.qwk !== null ? (
                <p className="mt-2 text-xs text-[#1E3A5F]">
                  Ngưỡng tốt ≥ 0,80 · Khá tốt 0,60–0,79
                </p>
              ) : null}
            </article>

            {/* 2. MAE */}
            <article className="flex flex-col justify-between rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_6px_18px_rgba(15,40,84,0.06)]">
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-bold tracking-[0.04em] text-[#1C4D8D] uppercase">
                  Sai số trung bình (MAE)
                </span>
                <Target className="size-4 shrink-0 text-[#4988C4]" aria-hidden="true" />
              </div>
              <div className="mt-3">
                <strong className="text-2xl font-black tracking-[-0.03em] text-[#0F2854] tabular-nums">
                  {data.summary.mae.toFixed(2)} điểm
                </strong>
              </div>
              <p className="mt-2 text-xs text-[#1E3A5F]">
                Trên {data.summary.totalAuditedSamples} bài đã hậu kiểm
                {!isExaminationOfficer && data.effectiveScope === 'all'
                  ? ` (${data.summary.officialSampleCount} thi chính thức · ${data.summary.inClassSampleCount} trên lớp)`
                  : ''}
              </p>
            </article>

            {/* 3. Mean Bias */}
            <article className="flex flex-col justify-between rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_6px_18px_rgba(15,40,84,0.06)]">
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-bold tracking-[0.04em] text-[#1C4D8D] uppercase">
                  Độ lệch hệ thống
                </span>
                <Scale className="size-4 shrink-0 text-[#4988C4]" aria-hidden="true" />
              </div>
              <div className="mt-3">
                <strong className="text-2xl font-black tracking-[-0.03em] text-[#0F2854] tabular-nums">
                  {formatSignedBias(data.summary.meanBias)}
                </strong>
              </div>
              <p className={cn('mt-2 text-xs font-bold', describeMeanBias(data.summary.meanBias).toneClass)}>
                {describeMeanBias(data.summary.meanBias).label}
              </p>
            </article>

            {/* 4. Agreement ±0.5 / ±1.0 */}
            <article className="flex flex-col justify-between rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_6px_18px_rgba(15,40,84,0.06)]">
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-bold tracking-[0.04em] text-[#1C4D8D] uppercase">
                  Đồng thuận ±0,5đ / ±1,0đ
                </span>
                <CheckCircle2 className="size-4 shrink-0 text-[#14765e]" aria-hidden="true" />
              </div>
              <div className="mt-3 flex flex-wrap items-baseline gap-2">
                <strong className="text-2xl font-black tracking-[-0.03em] text-[#0F2854] tabular-nums">
                  {formatRatePercent(data.summary.agreementWithin05Rate)}
                </strong>
                <span className="text-xs font-semibold text-[#1E3A5F]">(±0,5đ)</span>
              </div>
              <p className="mt-2 text-xs font-semibold text-[#14765e] tabular-nums">
                Trong biên ±1,0đ: {formatRatePercent(data.summary.agreementWithin10Rate)}
              </p>
            </article>

            {/* 5. Override Rate & Suspicious Rate */}
            <article className="flex flex-col justify-between rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_6px_18px_rgba(15,40,84,0.06)]">
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-bold tracking-[0.04em] text-[#1C4D8D] uppercase">
                  Tỷ lệ sửa điểm
                </span>
                <SlidersHorizontal className="size-4 shrink-0 text-[#4988C4]" aria-hidden="true" />
              </div>
              <div className="mt-3">
                <strong className="text-2xl font-black tracking-[-0.03em] text-[#0F2854] tabular-nums">
                  {formatRatePercent(data.summary.overrideRate)}
                </strong>
              </div>
              <p className="mt-2 text-xs text-[#1E3A5F] tabular-nums">
                AI gắn cờ nghi ngờ: <strong>{formatRatePercent(data.summary.suspiciousRate)}</strong>
              </p>
            </article>
          </section>

          {/* Khu vực 2 cột: Biểu đồ phân tán + Kiểm định Độ tin cậy AI */}
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
            <SectionPanel
              icon={Activity}
              title="So sánh điểm AI và điểm Giảng viên"
              badge={`${data.scatterPoints.length} mẫu`}
              hint="Mỗi điểm biểu diễn một bài chấm đã hậu kiểm. Càng gần đường chéo y = x, mức đồng thuận càng cao."
            >
              <AiCalibrationScatterPlot points={data.scatterPoints} />
            </SectionPanel>

            <SectionPanel
              icon={ShieldAlert}
              title="Kiểm định độ tin cậy AI"
              badge={`${data.confidenceBuckets.length} nhóm`}
              hint="So sánh sai số (MAE) và tỷ lệ giảng viên sửa điểm theo từng mức độ tin cậy AI tự đánh giá."
            >
              {data.confidenceBuckets.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#9EB7D2] bg-[#F4FBFD] px-4 py-8 text-center text-sm text-[#1E3A5F]">
                  Chưa có dữ liệu phân nhóm độ tin cậy AI.
                </div>
              ) : (
                <div className="space-y-3.5">
                  {data.confidenceBuckets.map((bucket) => {
                    const meta = resolveBucketMeta(bucket)
                    const overridePct = normalizeRatePercent(bucket.overrideRate)
                    const maeBarPct = Math.min(100, Math.round((bucket.mae / maxBucketMae) * 100))

                    return (
                      <div
                        key={bucket.bucketKey}
                        className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2 text-sm font-bold text-[#0F2854]">
                            <span className={cn('size-2.5 rounded-full', meta.dotClass)} aria-hidden="true" />
                            {meta.label}
                          </span>
                          <span className="rounded-full border border-[#9EB7D2] bg-white px-2.5 py-0.5 text-xs font-bold text-[#1C4D8D] tabular-nums">
                            {bucket.sampleCount} bài
                          </span>
                        </div>

                        <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-[#1E3A5F]">Sai số MAE</span>
                              <span className="font-bold text-[#0F2854] tabular-nums">
                                {bucket.mae.toFixed(2)} điểm
                              </span>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-[#DCEBF7]">
                              <div
                                className={cn('h-full rounded-full', meta.barClass)}
                                style={{ width: `${maeBarPct}%` }}
                              />
                            </div>
                          </div>

                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-[#1E3A5F]">Tỷ lệ sửa điểm</span>
                              <span className="font-bold text-[#0F2854] tabular-nums">
                                {overridePct.toFixed(1)}%
                              </span>
                            </div>
                            <div className="h-2 overflow-hidden rounded-full bg-[#DCEBF7]">
                              <div
                                className="h-full rounded-full bg-[#1C4D8D]"
                                style={{ width: `${overridePct}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })}

                  <p className="rounded-xl border border-[#BDE8F5] bg-[#F4FBFD] px-3.5 py-2.5 text-xs leading-relaxed text-[#1E3A5F]">
                    Khi nhóm <strong>Tin cậy thấp</strong> có sai số và tỷ lệ sửa điểm cao hơn rõ
                    rệt so với nhóm <strong>Tin cậy cao</strong>, chỉ số độ tin cậy AI đang hỗ trợ
                    giảng viên ưu tiên đúng bài cần hậu kiểm.
                  </p>
                </div>
              )}
            </SectionPanel>
          </div>

          {/* Bảng Cảnh báo Lệch Rubric */}
          <SectionPanel
            icon={AlertTriangle}
            title="Cảnh báo câu hỏi lệch tiêu chí chấm"
            badge={`${data.rubricDriftAlerts.length} cảnh báo`}
            hint={`Các câu hỏi có từ ${data.driftSampleThreshold} bài hậu kiểm trở lên với sai số hoặc tần suất sửa điểm cao.`}
            action={
              isDepartmentHead ? (
                <Link to={ROUTE_PATHS.departmentHead.questionBank} className={ds.outlineButton}>
                  Mở ngân hàng câu hỏi
                  <ArrowUpRight className="size-4" aria-hidden="true" />
                </Link>
              ) : null
            }
          >
            {data.rubricDriftAlerts.length === 0 ? (
              <div className="flex items-center gap-3 rounded-xl border border-[#b7e4cf] bg-[#e8f8f1] px-4 py-4 text-sm font-semibold text-[#14765e]">
                <CheckCircle2 className="size-5 shrink-0" aria-hidden="true" />
                <span>
                  Chưa phát hiện câu hỏi nào có dấu hiệu lệch tiêu chí chấm vượt ngưỡng cảnh báo.
                </span>
              </div>
            ) : (
              <div className="space-y-4">
                {data.rubricDriftAlerts.map((alert) => (
                  <RubricDriftAlertCard
                    key={`${alert.scope}-${alert.questionId}`}
                    alert={alert}
                    canOpenQuestionBank={isDepartmentHead}
                  />
                ))}
              </div>
            )}
          </SectionPanel>
        </div>
      ) : null}
    </div>
  )
}

function RubricDriftAlertCard({
  alert,
  canOpenQuestionBank,
}: {
  alert: RubricDriftAlert
  canOpenQuestionBank: boolean
}) {
  const isCritical = alert.severity === 'critical'

  return (
    <article
      className={cn(
        'rounded-xl border p-4',
        isCritical
          ? 'border-[#f3c2c8] bg-[#fffafb]'
          : 'border-[#f3ddb0] bg-[#fffdf7]',
      )}
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={
                isCritical
                  ? ds.dangerChip
                  : 'inline-flex items-center gap-1 rounded-full border border-[#f3ddb0] bg-[#fff8eb] px-2.5 py-1 text-xs font-bold text-[#92400e]'
              }
            >
              {isCritical ? 'Nghiêm trọng' : 'Cảnh báo'}
            </span>
            <span className="rounded-md bg-[#0F2854] px-2 py-0.5 text-xs font-bold text-white">
              {alert.courseCode}
            </span>
            <span className="rounded-md border border-[#9EB7D2] bg-white px-2 py-0.5 text-xs font-semibold text-[#1C4D8D]">
              {formatScopeLabel(alert.scope)}
            </span>
          </div>

          <p className="text-sm leading-snug font-bold text-[#0F2854]">{alert.questionPreview}</p>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[#1E3A5F] tabular-nums">
            <span>
              Số mẫu: <strong className="text-[#0F2854]">{alert.sampleCount}</strong>
            </span>
            <span>
              MAE: <strong className="text-[#0F2854]">{alert.mae.toFixed(2)} điểm</strong>
            </span>
            <span>
              Độ lệch: <strong className="text-[#0F2854]">{formatSignedBias(alert.meanBias)}</strong>
            </span>
            <span>
              Tỷ lệ sửa: <strong className="text-[#0F2854]">{formatRatePercent(alert.overrideRate)}</strong>
            </span>
          </div>
        </div>

        {canOpenQuestionBank ? (
          <Link
            to={ROUTE_PATHS.departmentHead.questionBank}
            className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition hover:border-[#1C4D8D] hover:bg-[#F4FBFD] focus-visible:outline-2 focus-visible:outline-[#1C4D8D]"
          >
            Rà soát Rubric
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        ) : null}
      </div>

      {/* Lý do chỉnh điểm phổ biến & Tiêu chí lệch */}
      <div className="mt-3 grid gap-3 border-t border-[#CBD8E6]/70 pt-3 lg:grid-cols-2">
        <div>
          <p className="text-[11px] font-bold tracking-[0.04em] text-[#1C4D8D] uppercase">
            Lý do Giảng viên sửa điểm phổ biến
          </p>
          {alert.topOverrideReasons.length > 0 ? (
            <ul className="mt-1.5 list-disc space-y-1 pl-4 text-xs text-[#0F2854]">
              {alert.topOverrideReasons.map((reason, index) => (
                <li key={`${alert.questionId}-reason-${index}`}>{reason}</li>
              ))}
            </ul>
          ) : (
            <p className="mt-1.5 text-xs text-[#1E3A5F]">Chưa có ghi chú lý do nổi bật.</p>
          )}
        </div>

        <div>
          <p className="text-[11px] font-bold tracking-[0.04em] text-[#1C4D8D] uppercase">
            Tiêu chí chấm bị lệch
          </p>
          {alert.criterionDrifts.length > 0 ? (
            <div className="mt-1.5 space-y-1.5">
              {alert.criterionDrifts.map((criterion) => (
                <div
                  key={criterion.criterionId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#CBD8E6] bg-white px-3 py-1.5 text-xs"
                >
                  <span className="font-semibold text-[#0F2854]">{criterion.criterionName}</span>
                  <span className="text-[#1E3A5F] tabular-nums">
                    {criterion.sampleCount} mẫu · MAE{' '}
                    <strong className="text-[#0F2854]">{criterion.mae.toFixed(2)}</strong> · Lệch{' '}
                    <strong className="text-[#0F2854]">{formatSignedBias(criterion.meanBias)}</strong>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-1.5 text-xs text-[#1E3A5F]">Chưa có dữ liệu chi tiết theo từng tiêu chí.</p>
          )}
        </div>
      </div>
    </article>
  )
}
