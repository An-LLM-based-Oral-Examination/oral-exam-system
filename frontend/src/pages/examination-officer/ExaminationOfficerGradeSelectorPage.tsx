import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, CalendarDays, FileBarChart2, LoaderCircle, RefreshCw, Users } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { officialExamService } from '@/services/officialExam.service'
import type { ExamShift, OfficialExamSession } from '@/types/officialExam.types'
import { PageBanner, SectionHeader } from '@/design/ui'
import { ds } from '@/design/system'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { ListPagination } from '@/components/common/ListPagination'
import { SearchField } from '@/components/common/SearchField'
import {
  formatEoTimeRange,
  getShiftStatusMeta,
} from '@/components/examination-officer/eoFormatters'
import { userMessage } from '@/lib/userMessage'

const SELECTOR_PAGE_SIZE = 12

export function ExaminationOfficerGradeSelectorPage() {
  const navigate = useNavigate()
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [sessions, setSessions] = useState<OfficialExamSession[]>([])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [pageNumber, setPageNumber] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [sessionsWarning, setSessionsWarning] = useState('')
  const [referenceNowMs, setReferenceNowMs] = useState(() => Date.now())
  const loadEpochRef = useRef(0)

  const load = useCallback(async () => {
    const epoch = ++loadEpochRef.current
    setLoading(true)
    setError('')
    setSessionsWarning('')
    const [shiftsResult, sessionsResult] = await Promise.allSettled([
      officialExamService.getShifts(),
      officialExamService.getSessions(),
    ])
    if (epoch !== loadEpochRef.current) return

    setReferenceNowMs(Date.now())

    if (shiftsResult.status === 'fulfilled') {
      setShifts(shiftsResult.value)
    } else {
      setError(userMessage(shiftsResult.reason, 'Không tải được danh sách ca thi.'))
    }

    if (sessionsResult.status === 'fulfilled') {
      setSessions(sessionsResult.value)
    } else if (shiftsResult.status === 'fulfilled') {
      setSessionsWarning(
        'Chưa tải được tên đợt thi kèm theo. Danh sách ca thi vẫn hiển thị đầy đủ.',
      )
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
    }
  }, [load])

  const sessionsById = useMemo(
    () => new Map(sessions.map((item) => [item.id, item])),
    [sessions],
  )

  const filteredShifts = useMemo(() => {
    const term = search.trim().toLowerCase()
    return shifts.filter((shift) => {
      const sessionTitle = sessionsById.get(shift.sessionId)?.title ?? ''
      const normalizedStatus = shift.status.toLowerCase()
      const endMs = Date.parse(shift.endTime)
      const isReadyUnpublished =
        !shift.isGradesPublished &&
        (normalizedStatus === 'completed' ||
          (normalizedStatus === 'in_progress' && Number.isFinite(endMs) && endMs <= referenceNowMs))
      const matchesStatus =
        statusFilter === 'ALL'
          ? true
          : statusFilter === 'published'
            ? Boolean(shift.isGradesPublished)
            : statusFilter === 'unpublished'
              ? isReadyUnpublished
              : normalizedStatus === statusFilter
      const matchesSearch =
        !term ||
        [shift.shiftName, shift.roomLab, sessionTitle]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(term)
      return matchesStatus && matchesSearch
    })
  }, [referenceNowMs, search, sessionsById, shifts, statusFilter])

  const pageCount = Math.max(1, Math.ceil(filteredShifts.length / SELECTOR_PAGE_SIZE))
  const safePageNumber = Math.min(pageNumber, pageCount)
  const pagedShifts = useMemo(
    () =>
      filteredShifts.slice(
        (safePageNumber - 1) * SELECTOR_PAGE_SIZE,
        safePageNumber * SELECTOR_PAGE_SIZE,
      ),
    [filteredShifts, safePageNumber],
  )

  return (
    <div className={ds.page}>
      <PageBanner
        icon={FileBarChart2}
        eyebrow="CÔNG BỐ ĐIỂM"
        title="Chọn ca thi để công bố điểm"
        description="Kiểm tra kết quả hậu kiểm, khóa điểm chính thức và tải biên bản Excel hoặc PDF."
      />
      <section className={ds.section}>
        <SectionHeader
          icon={CalendarDays}
          title="Danh sách ca thi"
          badge={filteredShifts.length}
          hint="Chọn ca đã kết thúc hoặc đã quá giờ thi để kiểm tra và công bố điểm"
          action={
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className={ds.outlineButton}
            >
              <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} /> Làm mới
            </button>
          }
        />

        <div className="flex flex-wrap items-center gap-2.5 border-b border-[#CBD8E6] px-5 py-3">
          <div className="min-w-[220px] flex-1">
            <SearchField
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                setPageNumber(1)
              }}
              placeholder="Tìm theo tên ca, phòng thi hoặc kỳ thi…"
            />
          </div>
          <select
            aria-label="Lọc trạng thái công bố điểm"
            className={cn(ds.field, 'w-auto min-w-[190px]')}
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value)
              setPageNumber(1)
            }}
          >
            <option value="ALL">Tất cả ca thi</option>
            <option value="unpublished">Sẵn sàng · Chờ công bố</option>
            <option value="published">Đã công bố điểm</option>
            <option value="in_progress">Đang diễn ra</option>
            <option value="scheduled">Đã lên lịch</option>
          </select>
        </div>

        {sessionsWarning ? (
          <div
            role="status"
            className="mx-5 mt-4 rounded-xl border border-[#f2d091] bg-[#fff9eb] px-4 py-2.5 text-xs font-semibold text-[#8c5a00]"
          >
            {sessionsWarning}
          </div>
        ) : null}

        <div className="grid gap-3 p-5 md:grid-cols-2 xl:grid-cols-3">
          {loading && shifts.length === 0 ? (
            <div className="col-span-full flex items-center justify-center gap-2 py-10 text-sm font-semibold text-[#1E3A5F]">
              <LoaderCircle className="size-5 animate-spin text-[#1C4D8D]" aria-hidden="true" />
              Đang tải danh sách ca thi…
            </div>
          ) : null}
          {pagedShifts.map((shift) => {
            const statusMeta = getShiftStatusMeta(shift.status)
            const sessionTitle = sessionsById.get(shift.sessionId)?.title
            return (
              <article
                key={shift.id}
                onClick={(event) => {
                  if (shouldIgnoreRowClick(event)) return
                  navigate(`/examination-officer/grades/${shift.id}`)
                }}
                className="flex cursor-pointer flex-col justify-between rounded-xl border border-[#9EB7D2] bg-[#F8FBFD] p-4 transition hover:border-[#4988C4] hover:bg-[#EDF6FD]"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate font-bold text-[#0F2854]">
                        {shift.shiftName || shift.id}
                      </h3>
                      {sessionTitle ? (
                        <p className="mt-0.5 truncate text-xs font-semibold text-[#1C4D8D]">
                          {sessionTitle}
                        </p>
                      ) : null}
                    </div>
                    <span className={shift.isGradesPublished ? ds.successChip : statusMeta.chipClass}>
                      {shift.isGradesPublished ? 'Đã công bố' : statusMeta.label}
                    </span>
                  </div>
                  <p className="mt-2 text-xs font-medium text-[#1E3A5F]">
                    Phòng <strong className="text-[#0F2854]">{shift.roomLab}</strong> ·{' '}
                    {formatEoTimeRange(shift.startTime, shift.endTime)}
                  </p>
                  <p className="mt-1 flex items-center gap-1.5 text-xs font-medium text-[#1E3A5F]">
                    <Users className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
                    <span>
                      {shift.assignedTicketsCount ?? 0}/{shift.maxSeats ?? 24} sinh viên
                    </span>
                  </p>
                </div>
                <Link to={`/examination-officer/grades/${shift.id}`} className={cnButton}>
                  <span>{shift.isGradesPublished ? 'Xem bảng điểm & xuất file' : 'Mở công bố điểm'}</span>
                  <ArrowRight className="size-4" />
                </Link>
              </article>
            )
          })}
          {!loading && !error && filteredShifts.length === 0 ? (
            <div className="col-span-full">
              <EmptyState
                compact
                icon={FileBarChart2}
                title={shifts.length === 0 ? 'Chưa có ca thi' : 'Không tìm thấy ca thi phù hợp'}
                description={
                  shifts.length === 0
                    ? 'Các ca thi sẽ xuất hiện sau khi được tạo.'
                    : 'Thử thay đổi bộ lọc hoặc từ khóa tìm kiếm.'
                }
              />
            </div>
          ) : null}
          {error ? (
            <div
              role="alert"
              className="col-span-full flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f3c2c8] bg-[#fdecec] p-4 text-sm font-semibold text-[#a43d4b]"
            >
              <span>{error}</span>
              <button type="button" onClick={() => void load()} className={ds.outlineButton}>
                <RefreshCw className="size-4" /> Thử lại
              </button>
            </div>
          ) : null}
        </div>
        {pageCount > 1 ? (
          <ListPagination
            label="Phân trang danh sách ca công bố điểm"
            page={safePageNumber}
            pageCount={pageCount}
            onPageChange={setPageNumber}
          />
        ) : null}
      </section>
    </div>
  )
}

const cnButton =
  'mt-4 inline-flex min-h-10 w-full items-center justify-between gap-2 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-[#1C4D8D]'
