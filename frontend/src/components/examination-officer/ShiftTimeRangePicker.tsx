import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Zap } from 'lucide-react'
import { cn } from '@/lib/utils'
import { eoUi } from './eoUi'
import {
  addMinutesToLocalDateTime,
  computeDurationMinutes,
  formatLocalDateTimeInput,
  getLocalTodayDate,
  getBlueprintDurationError,
  shiftEndPreservingDuration,
  toVietnamDateYmd,
} from './shiftStaffHelpers'

const DURATION_PRESETS = [30, 45, 60, 90, 120] as const
const CLOCK_PRESETS = [
  { label: '07:30', hour: 7, minute: 30 },
  { label: '09:30', hour: 9, minute: 30 },
  { label: '13:30', hour: 13, minute: 30 },
  { label: '15:30', hour: 15, minute: 30 },
] as const

export interface ShiftTimeRangePickerProps {
  startId?: string
  endId?: string
  startLabel?: string
  endLabel?: string
  startAriaLabel?: string
  endAriaLabel?: string
  startTime: string
  endTime: string
  originalStartTime?: string
  originalEndTime?: string
  mode?: 'create' | 'edit'
  hasPapers?: boolean
  minDurationMinutes?: number | null
  recommendedDurationMinutes?: number | null
  requiredDurationMinutes?: number | null
  semesterBounds?: {
    startDate?: string
    endDate?: string
    code?: string
  }
  disabled?: boolean
  onChange: (nextStartTime: string, nextEndTime: string) => void
}

function pad2(n: number) {
  return String(n).padStart(2, '0')
}

function resolveDatePart(startTime: string, semesterBounds?: ShiftTimeRangePickerProps['semesterBounds']) {
  if (/^\d{4}-\d{2}-\d{2}/.test(startTime)) {
    return startTime.slice(0, 10)
  }
  const today = getLocalTodayDate()
  const semStart = semesterBounds?.startDate?.slice(0, 10)
  const semEnd = semesterBounds?.endDate?.slice(0, 10)
  if (semStart && today < semStart) return semStart
  if (semEnd && today > semEnd) return semEnd
  return today
}

function buildLocalDateFromYmd(ymd: string, hour: number, minute: number): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!match) return null
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), hour, minute, 0, 0)
}

export function ShiftTimeRangePicker({
  startId,
  endId,
  startLabel = 'Bắt đầu *',
  endLabel = 'Kết thúc *',
  startAriaLabel,
  endAriaLabel,
  startTime,
  endTime,
  originalStartTime,
  originalEndTime,
  mode = 'create',
  hasPapers = false,
  minDurationMinutes = null,
  recommendedDurationMinutes = null,
  requiredDurationMinutes = null,
  semesterBounds,
  disabled = false,
  onChange,
}: ShiftTimeRangePickerProps) {
  const [referenceNowMs, setReferenceNowMs] = useState(() => new Date().getTime())

  useEffect(() => {
    const timer = window.setInterval(() => {
      setReferenceNowMs(new Date().getTime())
    }, 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const validMinDuration =
    typeof minDurationMinutes === 'number' &&
    Number.isFinite(minDurationMinutes) &&
    minDurationMinutes > 0
      ? Math.ceil(minDurationMinutes)
      : null
  const validRecommendedDuration =
    typeof recommendedDurationMinutes === 'number' &&
    Number.isFinite(recommendedDurationMinutes) &&
    recommendedDurationMinutes > 0
      ? Math.ceil(recommendedDurationMinutes)
      : null
  const validRequiredDuration =
    typeof requiredDurationMinutes === 'number' &&
    Number.isFinite(requiredDurationMinutes) &&
    requiredDurationMinutes > 0
      ? Math.ceil(requiredDurationMinutes)
      : null

  const currentDuration = useMemo(() => {
    const minutes = computeDurationMinutes(startTime, endTime)
    return minutes && minutes > 0 ? minutes : Math.max(60, validMinDuration ?? 0)
  }, [startTime, endTime, validMinDuration])

  const warnings = useMemo(() => {
    const list: Array<{ tone: 'danger' | 'warning'; text: string }> = []
    if (!startTime || !endTime) return list
    const startDate = new Date(startTime)
    const endDate = new Date(endTime)
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
      list.push({ tone: 'danger', text: 'Định dạng thời gian ca thi chưa hợp lệ.' })
      return list
    }
    if (endDate <= startDate) {
      list.push({ tone: 'danger', text: 'Giờ kết thúc phải sau giờ bắt đầu.' })
      return list
    }
    const mins = Math.floor((endDate.getTime() - startDate.getTime()) / 60_000)
    const requiredDurationError = getBlueprintDurationError(
      startTime,
      endTime,
      validRequiredDuration,
    )
    const originalStartDate = originalStartTime ? new Date(originalStartTime) : null
    const originalEndDate = originalEndTime ? new Date(originalEndTime) : null
    const isKeepingOriginalSchedule =
      mode === 'edit' &&
      originalStartDate !== null &&
      originalEndDate !== null &&
      !Number.isNaN(originalStartDate.getTime()) &&
      !Number.isNaN(originalEndDate.getTime()) &&
      startTime === formatLocalDateTimeInput(originalStartDate) &&
      endTime === formatLocalDateTimeInput(originalEndDate)
    if (validMinDuration !== null && mins < validMinDuration && !isKeepingOriginalSchedule) {
      list.push({
        tone: 'danger',
        text: `Độ dài ca thi (${mins} phút) phải tối thiểu ${validMinDuration} phút.`,
      })
    } else if (requiredDurationError) {
      list.push({
        tone: 'danger',
        text: requiredDurationError,
      })
    } else if (validRecommendedDuration !== null && mins < validRecommendedDuration) {
      list.push({
        tone: 'warning',
        text: `Ca thi hiện có ${mins} phút, ngắn hơn khung đề tham chiếu ${validRecommendedDuration} phút. Có thể tiếp tục thiết lập ở bước này; cần khớp thời lượng trước khi gắn đề. Nên chừa ít nhất 15 phút đệm.`,
      })
    } else if (
      validRecommendedDuration !== null &&
      mins < validRecommendedDuration + 15
    ) {
      list.push({
        tone: 'warning',
        text: `Ca thi khớp Khung đề ${validRecommendedDuration} phút nhưng chỉ còn ${mins - validRecommendedDuration} phút đệm. Khuyến nghị dành ít nhất 15 phút đệm (tổng thời lượng ca từ ${validRecommendedDuration + 15} phút).`,
      })
    }
    if (mode === 'edit') {
      const originalStartDate = originalStartTime ? new Date(originalStartTime) : null
      const isKeepingOriginalStart =
        originalStartDate !== null &&
        !Number.isNaN(originalStartDate.getTime()) &&
        startTime === formatLocalDateTimeInput(originalStartDate)
      const isShorteningEnd =
        originalEndDate !== null &&
        !Number.isNaN(originalEndDate.getTime()) &&
        endDate.getTime() < originalEndDate.getTime()

      if (hasPapers && (!isKeepingOriginalStart || isShorteningEnd)) {
        list.push({
          tone: 'danger',
          text: 'Phòng đã cấp đề: không thể đổi giờ bắt đầu hoặc rút ngắn giờ kết thúc (chỉ có thể gia hạn giờ kết thúc về sau).',
        })
      } else if (hasPapers) {
        list.push({
          tone: 'warning',
          text: 'Phòng đã cấp đề: chỉ có thể giữ nguyên giờ bắt đầu và gia hạn giờ kết thúc về sau.',
        })
      }

      if (endDate.getTime() <= referenceNowMs) {
        list.push({
          tone: 'danger',
          text: 'Giờ kết thúc ca thi phải ở trong tương lai.',
        })
      }

      if (startDate.getTime() <= referenceNowMs) {
        if (!isKeepingOriginalStart) {
          list.push({
            tone: 'danger',
            text: 'Khi cập nhật ca đã lên lịch, giờ bắt đầu mới cần ở trong tương lai.',
          })
        } else if (endDate.getTime() > referenceNowMs) {
          list.push({
            tone: 'warning',
            text: 'Phòng đã qua giờ bắt đầu dự kiến. Hãy dời sang một khung giờ mới trong tương lai để tiếp tục chỉnh sửa.',
          })
        }
      }
    } else if (endDate.getTime() <= referenceNowMs) {
      list.push({
        tone: 'warning',
        text: 'Khung giờ này kết thúc trước thời điểm hiện tại — thí sinh sẽ không thể vào phòng thi.',
      })
    }
    const semStart = semesterBounds?.startDate?.slice(0, 10)
    const semEnd = semesterBounds?.endDate?.slice(0, 10)
    const startYmd = toVietnamDateYmd(startTime)
    const endYmd = toVietnamDateYmd(endTime)
    if ((semStart && startYmd < semStart) || (semEnd && startYmd > semEnd)) {
      list.push({
        tone: 'warning',
        text: `Ngày bắt đầu ca (${startYmd}) đang nằm ngoài học kỳ ${semesterBounds?.code ?? ''} (${semStart ?? '…'} – ${semEnd ?? '…'}).`,
      })
    } else if (semEnd && endYmd > semEnd) {
      list.push({
        tone: 'warning',
        text: `Thời gian kết thúc ca (${endYmd}) vượt quá ngày kết thúc học kỳ ${semesterBounds?.code ?? ''} (${semEnd}).`,
      })
    }
    return list
  }, [
    endTime,
    hasPapers,
    validMinDuration,
    validRecommendedDuration,
    validRequiredDuration,
    mode,
    originalEndTime,
    originalStartTime,
    referenceNowMs,
    semesterBounds?.code,
    semesterBounds?.endDate,
    semesterBounds?.startDate,
    startTime,
  ])

  const applyStartAndKeepDuration = (nextStart: string) => {
    if (!nextStart) {
      onChange('', endTime)
      return
    }
    const nextEnd = shiftEndPreservingDuration(startTime, endTime, nextStart, currentDuration)
    onChange(nextStart, nextEnd)
  }

  const applyNowPreset = () => {
    const now = new Date()
    now.setSeconds(0, 0)
    if (mode === 'edit') {
      now.setMinutes(now.getMinutes() + 10)
    }
    const nextStart = formatLocalDateTimeInput(now)
    const nextEnd = addMinutesToLocalDateTime(nextStart, currentDuration)
    onChange(nextStart, nextEnd)
  }

  const applyClockPreset = (hour: number, minute: number) => {
    const baseYmd = resolveDatePart(startTime, semesterBounds)
    let target = buildLocalDateFromYmd(baseYmd, hour, minute)
    if (!target) return
    const freshNowMs = new Date().getTime()
    setReferenceNowMs(freshNowMs)
    if (mode === 'edit' && target.getTime() <= freshNowMs) {
      const todayTarget = buildLocalDateFromYmd(getLocalTodayDate(new Date(freshNowMs)), hour, minute)
      if (todayTarget) {
        target =
          todayTarget.getTime() > freshNowMs
            ? todayTarget
            : new Date(todayTarget.getTime() + 24 * 60 * 60_000)
      }
    }
    const nextStart = formatLocalDateTimeInput(target)
    const nextEnd = addMinutesToLocalDateTime(nextStart, currentDuration)
    onChange(nextStart, nextEnd)
  }

  const applyDayOffset = (offsetDays: 0 | 1) => {
    const targetDay = new Date()
    targetDay.setDate(targetDay.getDate() + offsetDays)
    const ymd = `${targetDay.getFullYear()}-${pad2(targetDay.getMonth() + 1)}-${pad2(targetDay.getDate())}`
    const timePart = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/.exec(startTime)?.[1] ?? '08:00'
    const nextStart = `${ymd}T${timePart}`
    const nextEnd = addMinutesToLocalDateTime(nextStart, currentDuration)
    onChange(nextStart, nextEnd)
  }

  const applyDurationPreset = (minutes: number) => {
    let baseStart = startTime
    if (!baseStart) {
      const now = new Date()
      now.setSeconds(0, 0)
      if (mode === 'edit') {
        now.setMinutes(now.getMinutes() + 10)
      }
      baseStart = formatLocalDateTimeInput(now)
    }
    const nextEnd = addMinutesToLocalDateTime(baseStart, minutes)
    onChange(baseStart, nextEnd)
  }

  const activeClock = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/.exec(startTime)?.[1] ?? ''
  const exactDuration = computeDurationMinutes(startTime, endTime)
  const disableStartMutation = disabled || (mode === 'edit' && hasPapers)
  const originalEndMs = originalEndTime ? Date.parse(originalEndTime) : Number.NaN
  const startMsForPresets = startTime ? Date.parse(startTime) : Number.NaN

  const durationPresets = useMemo(() => {
    const base: number[] = [...DURATION_PRESETS]
    for (const requiredDuration of [validMinDuration, validRequiredDuration]) {
      if (requiredDuration !== null && !base.includes(requiredDuration)) {
        base.push(requiredDuration)
      }
    }
    if (base.length > DURATION_PRESETS.length) {
      base.sort((a, b) => a - b)
    }
    return base
  }, [validMinDuration, validRequiredDuration])

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={disableStartMutation}
            onClick={applyNowPreset}
            className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 transition-all duration-150 hover:border-emerald-300 hover:bg-emerald-50 active:scale-[0.97] disabled:opacity-50"
          >
            <Zap className="size-3" aria-hidden="true" />
            {mode === 'edit' ? 'Sau 10 phút' : 'Thi ngay'}
          </button>
          {CLOCK_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              disabled={disableStartMutation}
              onClick={() => applyClockPreset(preset.hour, preset.minute)}
              className={cn(
                'rounded-lg border-[1.5px] px-2.5 py-1 text-[11px] font-semibold transition-all duration-150 active:scale-[0.97] disabled:opacity-50',
                activeClock === preset.label
                  ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                  : 'border-[#7AA5D2] bg-white text-[#1E3A5F] hover:border-[#1C4D8D] hover:bg-[#E4F2FC]',
              )}
            >
              {preset.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={disableStartMutation}
            onClick={() => applyDayOffset(0)}
            className="rounded-lg border-[1.5px] border-[#7AA5D2] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1E3A5F] transition-all duration-150 hover:border-[#1C4D8D] hover:bg-[#E4F2FC] hover:text-[#0F2854] active:scale-[0.97] disabled:opacity-50"
          >
            Hôm nay
          </button>
          <button
            type="button"
            disabled={disableStartMutation}
            onClick={() => applyDayOffset(1)}
            className="rounded-lg border-[1.5px] border-[#7AA5D2] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1E3A5F] transition-all duration-150 hover:border-[#1C4D8D] hover:bg-[#E4F2FC] hover:text-[#0F2854] active:scale-[0.97] disabled:opacity-50"
          >
            Ngày mai
          </button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5 text-xs font-semibold text-[#334155]" htmlFor={startId}>
          {startLabel}
          <input
            id={startId}
            required
            type="datetime-local"
            aria-label={startAriaLabel}
            className={eoUi.inputField}
            value={startTime}
            disabled={disableStartMutation}
            onChange={(event) => applyStartAndKeepDuration(event.target.value)}
          />
        </label>
        <label className="grid gap-1.5 text-xs font-semibold text-[#334155]" htmlFor={endId}>
          {endLabel}
          <input
            id={endId}
            required
            type="datetime-local"
            aria-label={endAriaLabel}
            className={eoUi.inputField}
            value={endTime}
            disabled={disabled}
            onChange={(event) => onChange(startTime, event.target.value)}
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="font-semibold text-[#64748B]">Thời lượng:</span>
        {durationPresets.map((minutes) => {
          const belowBlueprint = validMinDuration !== null && minutes < validMinDuration
          const belowRequiredBlueprint =
            validRequiredDuration !== null && minutes < validRequiredDuration
          const shortensWithPapers =
            mode === 'edit' &&
            hasPapers &&
            Number.isFinite(startMsForPresets) &&
            Number.isFinite(originalEndMs) &&
            startMsForPresets + minutes * 60_000 < originalEndMs
          return (
            <button
              key={minutes}
              type="button"
              disabled={disabled || belowBlueprint || belowRequiredBlueprint || shortensWithPapers}
              title={
                belowBlueprint
                  ? `Độ dài ca thi phải tối thiểu ${validMinDuration} phút`
                  : belowRequiredBlueprint
                    ? `Độ dài ca thi phải đạt tối thiểu ${validRequiredDuration} phút theo Khung đề đã gắn`
                  : shortensWithPapers
                    ? 'Phòng đã cấp đề, không thể rút ngắn giờ kết thúc.'
                    : undefined
              }
              onClick={() => applyDurationPreset(minutes)}
              className={cn(
                'rounded-md border-[1.5px] px-2 py-0.5 font-semibold transition-all duration-150 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40',
                exactDuration === minutes
                  ? 'border-[#1C4D8D] bg-[#D8ECFD] text-[#113D75]'
                  : 'border-[#7AA5D2] bg-white text-[#1E3A5F] hover:border-[#1C4D8D] hover:text-[#0F2854]',
              )}
            >
              {minutes}p
            </button>
          )
        })}
        {validMinDuration !== null || validRecommendedDuration !== null ? (
          <span className="text-[11px] font-medium text-[#526781]">
            (
            {[
              validMinDuration !== null
                ? validRecommendedDuration !== null && validRecommendedDuration < validMinDuration
                  ? `ca tối thiểu ${validMinDuration}p gồm điểm danh`
                  : `tối thiểu ${validMinDuration}p`
                : null,
              validRecommendedDuration !== null ? `Khung đề hiện tại ${validRecommendedDuration}p` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
            )
          </span>
        ) : null}
      </div>

      {warnings.length > 0 ? (
        <div className="space-y-1.5">
          {warnings.map((warning) => (
            <div
              key={warning.text}
              role="status"
              className={cn(
                'flex items-start gap-2 rounded-xl border px-3 py-2 text-xs font-medium',
                warning.tone === 'danger'
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : 'border-amber-200 bg-amber-50 text-amber-800',
              )}
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>{warning.text}</span>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
