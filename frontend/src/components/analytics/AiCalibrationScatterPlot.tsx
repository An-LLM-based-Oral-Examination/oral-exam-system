import { formatViDateTime } from '@/lib/formatViDateTime'
import { useMemo, useState, type KeyboardEvent } from 'react'
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { CalibrationScatterPoint } from '@/types/aiCalibration.types'

interface AiCalibrationScatterPlotProps {
  points: CalibrationScatterPoint[]
}

const VIEWBOX_WIDTH = 440
const VIEWBOX_HEIGHT = 360
const MARGIN = { top: 20, right: 20, bottom: 48, left: 50 } as const
const PLOT_WIDTH = VIEWBOX_WIDTH - MARGIN.left - MARGIN.right
const PLOT_HEIGHT = VIEWBOX_HEIGHT - MARGIN.top - MARGIN.bottom
const AXIS_TICKS = [0, 2, 4, 6, 8, 10] as const

function clampScore(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(10, Math.max(0, value))
}

function toX(score: number): number {
  return MARGIN.left + (clampScore(score) / 10) * PLOT_WIDTH
}

function toY(score: number): number {
  return MARGIN.top + (1 - clampScore(score) / 10) * PLOT_HEIGHT
}

function getPointTone(absDiff: number): {
  fill: string
  label: string
  badgeClass: string
} {
  const safeAbs = Math.abs(absDiff)
  if (safeAbs <= 0.5) {
    return {
      fill: '#1C4D8D',
      label: 'Đồng thuận cao (≤ 0,5đ)',
      badgeClass: 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]',
    }
  }
  if (safeAbs <= 1.5) {
    return {
      fill: '#D97706',
      label: 'Chênh nhẹ (0,5–1,5đ)',
      badgeClass: 'border-[#f3ddb0] bg-[#fff8eb] text-[#92400e]',
    }
  }
  return {
    fill: '#E11D48',
    label: 'Lệch lớn (> 1,5đ)',
    badgeClass: 'border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]',
  }
}

function formatScopeLabel(scope: string): string {
  if (scope === 'official') return 'Thi chính thức'
  if (scope === 'in_class') return 'Kiểm tra trên lớp'
  return scope
}

function formatSignedScore(diff: number): string {
  const rounded = Number.isFinite(diff) ? diff : 0
  const prefix = rounded > 0 ? '+' : ''
  return `${prefix}${rounded.toFixed(2)} điểm`
}

function formatConfidence(score: number | null): string {
  if (score === null || !Number.isFinite(score)) return 'Chưa có'
  const ratio = score > 1 ? score / 100 : score
  return `${ratio.toFixed(2)} (${Math.round(ratio * 100)}%)`
}

function formatDateTimeVi(raw: string): string {
  if (!raw) return '—'
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return raw
  return formatViDateTime(parsed, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

const GOLDEN_ANGLE_RAD = Math.PI * (3 - Math.sqrt(5))
const PLOT_MIN_X = MARGIN.left + 4
const PLOT_MAX_X = MARGIN.left + PLOT_WIDTH - 4
const PLOT_MIN_Y = MARGIN.top + 4
const PLOT_MAX_Y = MARGIN.top + PLOT_HEIGHT - 4

interface PlottedScatterPoint {
  point: CalibrationScatterPoint
  cx: number
  cy: number
  tone: ReturnType<typeof getPointTone>
  ariaLabel: string
  coincidentCount: number
}

function clampPixel(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function computePlottedPoints(points: CalibrationScatterPoint[]): PlottedScatterPoint[] {
  const coordinateGroups = new Map<string, number[]>()
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]
    const key = `${clampScore(point.aiScore).toFixed(2)}|${clampScore(point.finalScore).toFixed(2)}`
    const group = coordinateGroups.get(key)
    if (group) {
      group.push(index)
    } else {
      coordinateGroups.set(key, [index])
    }
  }

  const result: PlottedScatterPoint[] = new Array(points.length)
  for (const groupIndices of coordinateGroups.values()) {
    const groupSize = groupIndices.length
    for (let idx = 0; idx < groupSize; idx += 1) {
      const pointIndex = groupIndices[idx]
      const point = points[pointIndex]
      const baseX = toX(point.aiScore)
      const baseY = toY(point.finalScore)

      let offsetX = 0
      let offsetY = 0
      if (groupSize > 1) {
        const radius =
          groupSize <= 6 ? 5.25 : Math.min(14, 4 + Math.sqrt(idx) * 1.45)
        const angle =
          groupSize <= 6
            ? (2 * Math.PI * idx) / groupSize - Math.PI / 2
            : idx * GOLDEN_ANGLE_RAD
        offsetX = Math.cos(angle) * radius
        offsetY = Math.sin(angle) * radius
      }

      const cx = clampPixel(baseX + offsetX, PLOT_MIN_X, PLOT_MAX_X)
      const cy = clampPixel(baseY + offsetY, PLOT_MIN_Y, PLOT_MAX_Y)
      const tone = getPointTone(point.absDiff)
      const baseLabel = `${point.courseCode}: AI ${point.aiScore.toFixed(1)}đ, Giảng viên ${point.finalScore.toFixed(1)}đ, chênh lệch ${formatSignedScore(point.diff)}`
      const ariaLabel =
        groupSize > 1 ? `${baseLabel} (${groupSize} bài trùng tọa độ)` : baseLabel

      result[pointIndex] = {
        point,
        cx,
        cy,
        tone,
        ariaLabel,
        coincidentCount: groupSize,
      }
    }
  }

  return result
}

const TOLERANCE_BAND_POINTS = [
  [0, 0],
  [0, 1],
  [9, 10],
  [10, 10],
  [10, 9],
  [1, 0],
]
  .map(([x, y]) => `${toX(x).toFixed(1)},${toY(y).toFixed(1)}`)
  .join(' ')

export function AiCalibrationScatterPlot({ points }: AiCalibrationScatterPlotProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [prevPoints, setPrevPoints] = useState(points)

  const plottedPoints = useMemo(() => computePlottedPoints(points), [points])

  const plottedById = useMemo(() => {
    const map = new Map<string, PlottedScatterPoint>()
    for (const item of plottedPoints) {
      map.set(item.point.submissionId, item)
    }
    return map
  }, [plottedPoints])

  if (prevPoints !== points) {
    setPrevPoints(points)
    if (selectedId !== null && !plottedById.has(selectedId)) {
      setSelectedId(null)
    }
    if (hoveredId !== null && !plottedById.has(hoveredId)) {
      setHoveredId(null)
    }
  }

  const activePlottedPoint =
    (hoveredId ? plottedById.get(hoveredId) : undefined) ??
    (selectedId ? plottedById.get(selectedId) : undefined) ??
    null
  const activePoint = activePlottedPoint?.point ?? null

  const handlePointKeyDown = (event: KeyboardEvent<SVGGElement>, submissionId: string) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      setSelectedId(submissionId)
    }
  }

  if (points.length === 0) {
    return (
      <div className="flex min-h-60 flex-col items-center justify-center rounded-xl border border-dashed border-[#9EB7D2] bg-[#F4FBFD] px-5 py-8 text-center">
        <Info className="size-8 text-[#4988C4]" aria-hidden="true" />
        <p className="mt-2 text-sm font-bold text-[#0F2854]">Chưa có điểm phân tán để hiển thị</p>
        <p className="mt-1 max-w-sm text-xs text-[#1E3A5F]">
          Khi có bài chấm đã được giảng viên hậu kiểm, biểu đồ so sánh điểm AI và điểm chốt sẽ hiển
          thị tại đây.
        </p>
      </div>
    )
  }

  const activeTone = activePoint ? getPointTone(activePoint.absDiff) : null

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.35fr)_minmax(240px,1fr)] lg:items-start">
      <div className="min-w-0 space-y-3">
        <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-2.5 sm:p-3">
          <svg
            viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
            role="img"
            aria-label="Biểu đồ phân tán so sánh điểm AI và điểm Giảng viên chốt trên thang 0 đến 10"
            className="h-auto w-full select-none"
          >
            {/* Vùng nền biểu đồ */}
            <rect
              x={MARGIN.left}
              y={MARGIN.top}
              width={PLOT_WIDTH}
              height={PLOT_HEIGHT}
              fill="#FFFFFF"
              stroke="#CBD8E6"
              strokeWidth={1}
              rx={4}
            />

            {/* Lưới tọa độ ngang và dọc */}
            {AXIS_TICKS.map((tick) => {
              const x = toX(tick)
              const y = toY(tick)
              return (
                <g key={tick}>
                  <line
                    x1={MARGIN.left}
                    y1={y}
                    x2={MARGIN.left + PLOT_WIDTH}
                    y2={y}
                    stroke="#E5EFF7"
                    strokeWidth={1}
                  />
                  <line
                    x1={x}
                    y1={MARGIN.top}
                    x2={x}
                    y2={MARGIN.top + PLOT_HEIGHT}
                    stroke="#E5EFF7"
                    strokeWidth={1}
                  />
                  <text
                    x={x}
                    y={MARGIN.top + PLOT_HEIGHT + 18}
                    textAnchor="middle"
                    fill="#1E3A5F"
                    fontSize={11}
                    fontWeight={600}
                  >
                    {tick}
                  </text>
                  <text
                    x={MARGIN.left - 10}
                    y={y + 4}
                    textAnchor="end"
                    fill="#1E3A5F"
                    fontSize={11}
                    fontWeight={600}
                  >
                    {tick}
                  </text>
                </g>
              )
            })}

            {/* Dải dung sai ±1.0 điểm */}
            <polygon
              points={TOLERANCE_BAND_POINTS}
              fill="#BDE8F5"
              fillOpacity={0.45}
              aria-hidden="true"
            />

            {/* Đường chéo đồng thuận tuyệt đối y = x */}
            <line
              x1={toX(0)}
              y1={toY(0)}
              x2={toX(10)}
              y2={toY(10)}
              stroke="#1C4D8D"
              strokeWidth={1.75}
              strokeDasharray="6 4"
              aria-hidden="true"
            />

            {/* Nhãn trục X & Y */}
            <text
              x={MARGIN.left + PLOT_WIDTH / 2}
              y={VIEWBOX_HEIGHT - 8}
              textAnchor="middle"
              fill="#0F2854"
              fontSize={12}
              fontWeight={700}
            >
              Điểm AI (0–10)
            </text>
            <text
              x={16}
              y={MARGIN.top + PLOT_HEIGHT / 2}
              textAnchor="middle"
              fill="#0F2854"
              fontSize={12}
              fontWeight={700}
              transform={`rotate(-90 16 ${MARGIN.top + PLOT_HEIGHT / 2})`}
            >
              Điểm Giảng viên chốt (0–10)
            </text>

            {/* Các điểm dữ liệu */}
            {plottedPoints.map(({ point, cx, cy, tone, ariaLabel }) => {
              const isSelected = activePoint?.submissionId === point.submissionId

              return (
                <g
                  key={point.submissionId}
                  role="button"
                  tabIndex={0}
                  aria-label={ariaLabel}
                  aria-pressed={selectedId === point.submissionId}
                  className="cursor-pointer focus:outline-none"
                  onClick={() => setSelectedId(point.submissionId)}
                  onKeyDown={(event) => handlePointKeyDown(event, point.submissionId)}
                  onMouseEnter={() => setHoveredId(point.submissionId)}
                  onMouseLeave={() => setHoveredId((prev) => (prev === point.submissionId ? null : prev))}
                  onFocus={() => setSelectedId(point.submissionId)}
                >
                  {/* Vùng bấm mở rộng hỗ trợ chuột và cảm ứng */}
                  <circle cx={cx} cy={cy} r={11} fill="transparent" />
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isSelected ? 6.5 : 5}
                    fill={tone.fill}
                    fillOpacity={isSelected ? 1 : 0.85}
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                    className="transition-[r] duration-150 motion-reduce:transition-none"
                  />
                </g>
              )
            })}
            {activePlottedPoint ? (
              <circle
                cx={activePlottedPoint.cx}
                cy={activePlottedPoint.cy}
                r={9.5}
                fill="none"
                stroke="#0F2854"
                strokeWidth={2}
                pointerEvents="none"
              />
            ) : null}
          </svg>
        </div>

        {/* Chú giải biểu đồ */}
        <div
          className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-[#CBD8E6] bg-white px-3.5 py-2.5 text-xs font-medium text-[#1E3A5F]"
          aria-label="Chú giải biểu đồ phân tán"
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-[#1C4D8D]" aria-hidden="true" />
            ≤ 0,5đ (Đồng thuận cao)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-[#D97706]" aria-hidden="true" />
            0,5–1,5đ (Chênh nhẹ)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-[#E11D48]" aria-hidden="true" />
            &gt; 1,5đ (Lệch lớn)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block h-2.5 w-4 rounded-sm border border-[#4988C4]/50 bg-[#BDE8F5]/70"
              aria-hidden="true"
            />
            Dải dung sai ±1,0đ
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block w-4 border-t-2 border-dashed border-[#1C4D8D]"
              aria-hidden="true"
            />
            Đường y = x
          </span>
        </div>
      </div>

      {/* Bảng chi tiết điểm được chọn */}
      <aside
        aria-label="Chi tiết bài chấm được chọn"
        className="rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] p-4"
      >
        {activePoint && activeTone ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded-md bg-[#0F2854] px-2 py-0.5 text-xs font-bold text-white">
                  {activePoint.courseCode}
                </span>
                <span className="rounded-md border border-[#9EB7D2] bg-white px-2 py-0.5 text-xs font-semibold text-[#1C4D8D]">
                  {formatScopeLabel(activePoint.scope)}
                </span>
              </div>
              <span
                className={cn(
                  'rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
                  activeTone.badgeClass,
                )}
              >
                {activeTone.label}
              </span>
            </div>

            <div>
              <p className="text-[11px] font-bold tracking-[0.04em] text-[#1C4D8D] uppercase">
                Trích đoạn câu hỏi
              </p>
              <p className="mt-1 text-sm leading-snug font-semibold text-[#0F2854]">
                {activePoint.questionPreview}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-[#CBD8E6] bg-white px-3 py-2">
                <p className="text-[11px] font-semibold text-[#1E3A5F]">Điểm AI</p>
                <p className="mt-0.5 text-lg font-extrabold text-[#1C4D8D] tabular-nums">
                  {activePoint.aiScore.toFixed(2)}
                </p>
              </div>
              <div className="rounded-lg border border-[#CBD8E6] bg-white px-3 py-2">
                <p className="text-[11px] font-semibold text-[#1E3A5F]">Điểm Giảng viên</p>
                <p className="mt-0.5 text-lg font-extrabold text-[#0F2854] tabular-nums">
                  {activePoint.finalScore.toFixed(2)}
                </p>
              </div>
            </div>

            <dl className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="font-medium text-[#1E3A5F]">Độ lệch (AI − GV):</dt>
                <dd className="font-bold text-[#0F2854] tabular-nums">
                  {formatSignedScore(activePoint.diff)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="font-medium text-[#1E3A5F]">Độ tin cậy AI:</dt>
                <dd className="font-bold text-[#0F2854] tabular-nums">
                  {formatConfidence(activePoint.confidenceScore)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="font-medium text-[#1E3A5F]">Thời điểm hậu kiểm:</dt>
                <dd className="font-semibold text-[#1E3A5F] tabular-nums">
                  {formatDateTimeVi(activePoint.auditedAtUtc)}
                </dd>
              </div>
            </dl>

            {activePlottedPoint && activePlottedPoint.coincidentCount > 1 ? (
              <div className="flex items-start gap-2 rounded-lg border border-[#9EB7D2] bg-white px-3 py-2 text-xs font-medium text-[#1C4D8D]">
                <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>
                  Có <strong>{activePlottedPoint.coincidentCount}</strong> bài trùng tọa độ (AI{' '}
                  {activePoint.aiScore.toFixed(1)}đ · GV {activePoint.finalScore.toFixed(1)}đ); các
                  điểm được tách nhẹ quanh tọa độ gốc để dễ chọn.
                </span>
              </div>
            ) : null}

            {activePoint.isSuspicious ? (
              <div className="flex items-start gap-2 rounded-lg border border-[#f3ddb0] bg-[#fff8eb] px-3 py-2 text-xs font-semibold text-[#92400e]">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>AI đã gắn cờ bài chấm này cần ưu tiên rà soát thủ công.</span>
              </div>
            ) : null}

            <div className="rounded-lg border border-[#CBD8E6] bg-white p-3">
              <p className="text-[11px] font-bold tracking-[0.04em] text-[#1C4D8D] uppercase">
                Lý do chỉnh điểm của Giảng viên
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[#0F2854]">
                {activePoint.overrideReason?.trim()
                  ? activePoint.overrideReason
                  : 'Không có ghi chú chỉnh sửa điểm cho bài chấm này.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="flex min-h-56 flex-col items-center justify-center text-center">
            <span className="flex size-10 items-center justify-center rounded-xl bg-white text-[#1C4D8D] shadow-sm">
              <CheckCircle2 className="size-5" aria-hidden="true" />
            </span>
            <p className="mt-3 text-sm font-bold text-[#0F2854]">Chi tiết từng bài chấm</p>
            <p className="mt-1 text-xs leading-relaxed text-[#1E3A5F]">
              Nhấp, di chuột hoặc dùng phím Tab + Enter vào một điểm trên biểu đồ để xem điểm AI,
              điểm chốt, độ tin cậy và lý do chỉnh điểm của giảng viên.
            </p>
          </div>
        )}
      </aside>
    </div>
  )
}
