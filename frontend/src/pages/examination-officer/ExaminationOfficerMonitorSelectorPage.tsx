import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowRight, CalendarDays, RefreshCw, ScanSearch, Users } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { officialExamService } from '@/services/officialExam.service'
import type { ExamShift, OfficialExamSession } from '@/types/officialExam.types'
import { PageBanner, SectionHeader } from '@/design/ui'
import { ds } from '@/design/system'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { SearchField } from '@/components/common/SearchField'
import {
  formatEoTimeRange,
  getShiftStatusMeta,
} from '@/components/examination-officer/eoFormatters'
import { userMessage } from '@/lib/userMessage'

export function ExaminationOfficerMonitorSelectorPage() {
  const navigate = useNavigate()
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [sessions, setSessions] = useState<OfficialExamSession[]>([])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const [loadedShifts, loadedSessions] = await Promise.all([
        officialExamService.getShifts(),
        officialExamService.getSessions().catch(() => [] as OfficialExamSession[]),
      ])
      setShifts(loadedShifts)
      setSessions(loadedSessions)
    } catch (loadError) {
      setError(userMessage(loadError, 'Không tải được danh sách ca thi.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) void load()
    })
    return () => {
      active = false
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
      const matchesStatus =
        statusFilter === 'ALL' || shift.status.toLowerCase() === statusFilter
      const matchesSearch =
        !term ||
        [shift.shiftName, shift.roomLab, shift.proctorName, sessionTitle]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(term)
      return matchesStatus && matchesSearch
    })
  }, [search, sessionsById, shifts, statusFilter])

  return (
    <div className={ds.page}>
      <PageBanner
        icon={ScanSearch}
        eyebrow="GIÁM SÁT PHÒNG THI"
        title="Chọn ca thi để giám sát"
        description="Mở màn hình theo dõi điểm danh, thiết bị dự thi, cảnh báo quy chế và xử lý sự cố phòng thi."
      />
      <section className={ds.section}>
        <SectionHeader
          icon={CalendarDays}
          title="Danh sách ca thi"
          badge={filteredShifts.length}
          hint="Lọc nhanh theo tên ca, phòng thi hoặc trạng thái"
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
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Tìm theo tên ca, phòng thi hoặc kỳ thi…"
            />
          </div>
          <select
            aria-label="Lọc trạng thái ca thi"
            className={cn(ds.field, 'w-auto min-w-[170px]')}
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
          >
            <option value="ALL">Tất cả trạng thái</option>
            <option value="in_progress">Đang diễn ra</option>
            <option value="scheduled">Đã lên lịch</option>
            <option value="completed">Đã kết thúc</option>
            <option value="cancelled">Đã hủy</option>
          </select>
        </div>

        <div className="grid gap-3 p-5 md:grid-cols-2 xl:grid-cols-3">
          {filteredShifts.map((shift) => {
            const statusMeta = getShiftStatusMeta(shift.status)
            const sessionTitle = sessionsById.get(shift.sessionId)?.title
            return (
              <article
                key={shift.id}
                onClick={(event) => {
                  if (shouldIgnoreRowClick(event)) return
                  navigate(`/examination-officer/monitor/${shift.id}`)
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
                    <span className={statusMeta.chipClass}>{statusMeta.label}</span>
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
                    {shift.isExamPublished ? (
                      <span className="ml-auto text-[11px] font-bold text-[#146c54]">
                        Đề đã mở
                      </span>
                    ) : null}
                  </p>
                </div>
                <Link to={`/examination-officer/monitor/${shift.id}`} className={cnButton}>
                  <span>Mở giám sát</span>
                  <ArrowRight className="size-4" />
                </Link>
              </article>
            )
          })}
          {!loading && filteredShifts.length === 0 ? (
            <div className="col-span-full">
              <EmptyState
                compact
                icon={ScanSearch}
                title={shifts.length === 0 ? 'Chưa có ca thi' : 'Không tìm thấy ca thi phù hợp'}
                description={
                  shifts.length === 0
                    ? 'Khi có ca thi, bạn có thể mở giám sát tại đây.'
                    : 'Thử thay đổi từ khóa tìm kiếm hoặc trạng thái lọc.'
                }
              />
            </div>
          ) : null}
          {error ? (
            <div
              role="alert"
              className="col-span-full rounded-xl border border-[#f3c2c8] bg-[#fdecec] p-4 text-sm font-semibold text-[#a43d4b]"
            >
              {error}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}

const cnButton =
  'mt-4 inline-flex min-h-10 w-full items-center justify-between gap-2 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-[#1C4D8D]'
