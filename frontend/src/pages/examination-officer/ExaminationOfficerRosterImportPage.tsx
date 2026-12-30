import { formatViDateTime } from '@/lib/formatViDateTime'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, FileText, RefreshCw } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { officialExamService } from '@/services/officialExam.service'
import type { ExamSet, ExamShift, OfficialExamSession } from '@/types/officialExam.types'
import { formatRoomLabLabel } from '@/components/examination-officer/eoFormatters'
import { eoUi } from '@/components/examination-officer/eoUi'
import { userMessage } from '@/lib/userMessage'
import { getShiftCapacityMetrics } from '@/lib/shiftCapacity'
import { BulkTicketImportPanel } from './BulkTicketImportPanel'

function formatDateTime(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value

  return formatViDateTime(date, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

export function ExaminationOfficerRosterImportPage() {
  const { shiftId = '' } = useParams<{ shiftId: string }>()
  const [shift, setShift] = useState<ExamShift | null>(null)
  const [session, setSession] = useState<OfficialExamSession | null>(null)
  const [handedOverSets, setHandedOverSets] = useState<ExamSet[]>([])
  const [examSetsWarning, setExamSetsWarning] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const loadEpochRef = useRef(0)

  const loadShift = useCallback(async () => {
    const epoch = ++loadEpochRef.current
    if (!shiftId) {
      setIsLoading(false)
      setError('Không tìm thấy mã ca thi.')
      return
    }

    setIsLoading(true)
    setError('')
    setExamSetsWarning('')
    try {
      const [shifts, sessions] = await Promise.all([
        officialExamService.getShifts(),
        officialExamService.getSessions(),
      ])
      if (epoch !== loadEpochRef.current) return
      const currentShift = shifts.find((item) => item.id === shiftId) ?? null
      const currentSession = currentShift
        ? (sessions.find((item) => item.id === currentShift.sessionId) ?? null)
        : null
      let loadedSets: ExamSet[] = []
      let setsLoadWarning = ''
      if (currentSession && typeof officialExamService.getExamSets === 'function') {
        try {
          loadedSets = await officialExamService.getExamSets({
            courseId: currentSession.courseId,
            sessionId: currentSession.id,
            status: 'HANDED_OVER',
          })
        } catch (examSetsError) {
          loadedSets = []
          const detail = userMessage(examSetsError, '')
          setsLoadWarning = detail
            ? `Không thể tải danh sách bộ đề đã bàn giao (${detail}). Số lượng bộ đề hiển thị tạm thời chưa xác định.`
            : 'Không thể tải danh sách bộ đề đã bàn giao. Số lượng bộ đề hiển thị tạm thời chưa xác định.'
        }
        if (epoch !== loadEpochRef.current) return
      }
      setShift(currentShift)
      setSession(currentSession)
      setHandedOverSets(loadedSets)
      setExamSetsWarning(setsLoadWarning)
      if (!currentShift) setError('Không tìm thấy ca thi được chọn.')
    } catch (loadError) {
      if (epoch !== loadEpochRef.current) return
      setError(userMessage(loadError, 'Không tải được thông tin ca thi.'))
    } finally {
      if (epoch === loadEpochRef.current) {
        setIsLoading(false)
      }
    }
  }, [shiftId])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) void loadShift()
    })
    return () => {
      active = false
      loadEpochRef.current += 1
    }
  }, [loadShift])

  const shiftDescription = useMemo(() => {
    if (!shift) return isLoading ? 'Đang tải thông tin ca thi' : 'Chưa có thông tin ca thi'

    return [
      session?.title,
      shift.roomLab ? formatRoomLabLabel(shift.roomLab) : null,
      `${formatDateTime(shift.startTime)} – ${formatDateTime(shift.endTime)}`,
    ]
      .filter(Boolean)
      .join(' · ')
  }, [isLoading, session, shift])

  const resolvedSessionId = session?.id ?? shift?.sessionId ?? ''
  const backHref = resolvedSessionId
    ? `/examination-officer/exams/${encodeURIComponent(resolvedSessionId)}`
    : '/examination-officer/exams'

  return (
    <div className={eoUi.page}>
      <header className={eoUi.contentPageHeader}>
        <div className="min-w-0 space-y-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className={eoUi.contentPageIconWrap}>
              <FileText className={eoUi.contentPageIcon} aria-hidden="true" />
            </span>
            <h2 className={eoUi.contentPageTitle}>Nhập danh sách và phát vé hàng loạt</h2>
          </div>
          <p className={eoUi.contentPageSubtitle}>{shiftDescription}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={backHref} className={eoUi.contentPageActionOutline}>
            <ArrowLeft className="size-4" />{' '}
            {resolvedSessionId ? 'Quay lại chi tiết đợt thi' : 'Quay lại danh sách kỳ thi'}
          </Link>
          <button
            type="button"
            onClick={() => void loadShift()}
            disabled={isLoading}
            className={eoUi.contentPageActionOutline}
          >
            <RefreshCw className={isLoading ? 'size-4 animate-spin' : 'size-4'} /> Làm mới ca thi
          </button>
        </div>
      </header>

      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
        >
          {error}
        </div>
      ) : null}

      {examSetsWarning ? (
        <div
          role="alert"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-800"
        >
          {examSetsWarning}
        </div>
      ) : null}

      {shift ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(() => {
              const capacity = getShiftCapacityMetrics(shift)
              return [
                ['Sức chứa tối đa', capacity.maxSeats ?? '—'],
                ['Số vé đã phát', capacity.assignedTicketsCount],
                ['Số chỗ còn lại', capacity.remainingSeats ?? '—'],
                ['Bộ đề đã bàn giao', examSetsWarning ? '—' : handedOverSets.length],
              ].map(([label, value]) => (
                <div key={String(label)} className={eoUi.statCardStatic}>
                  <span className="block text-xs font-semibold text-[#3A5A80]">{label}</span>
                  <strong className="mt-1 block text-2xl leading-tight font-bold tracking-[-0.02em] text-[#0F2854] tabular-nums">
                    {value}
                  </strong>
                </div>
              ))
            })()}
          </section>
          <BulkTicketImportPanel
            key={shift.id}
            shiftId={shift.id}
            shift={shift}
            availableHandedOverSetCount={examSetsWarning ? null : handedOverSets.length}
            onRefreshShift={loadShift}
          />
        </>
      ) : null}
    </div>
  )
}
