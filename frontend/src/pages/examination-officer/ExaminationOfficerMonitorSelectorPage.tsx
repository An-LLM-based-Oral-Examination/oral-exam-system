import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, CalendarDays, LoaderCircle, RefreshCw, ScanSearch, Users } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { classService } from '@/services/class.service'
import { officialExamService } from '@/services/officialExam.service'
import type { SemesterOption } from '@/types/class.types'
import type { ExamShift, OfficialExamSession } from '@/types/officialExam.types'
import { PageBanner, SectionHeader } from '@/design/ui'
import { ds } from '@/design/system'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { pickCurrentSemester, sortSemestersNewestFirst } from '@/lib/semester'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu, type FilterDropMenuOption } from '@/components/common/FilterDropMenu'
import { ListPagination } from '@/components/common/ListPagination'
import { SearchField } from '@/components/common/SearchField'
import { StatusTabs } from '@/components/common/StatusTabs'
import {
  formatEoTimeRange,
  getShiftStatusMeta,
} from '@/components/examination-officer/eoFormatters'
import { userMessage } from '@/lib/userMessage'

const SELECTOR_PAGE_SIZE = 12

type MonitorTabValue = 'in_progress' | 'scheduled' | 'completed' | 'ALL'

function isDateWithinSemester(isoOrDate: string | null | undefined, semester: SemesterOption): boolean {
  if (!isoOrDate || !semester.startDate || !semester.endDate) return false
  const datePart = isoOrDate.slice(0, 10)
  return datePart >= semester.startDate.slice(0, 10) && datePart <= semester.endDate.slice(0, 10)
}

function shiftMatchesSemester(
  shift: ExamShift,
  semester: SemesterOption,
  sessionsById: ReadonlyMap<string, OfficialExamSession>,
): boolean {
  const session = sessionsById.get(shift.sessionId)
  if (session?.semesterId) {
    return session.semesterId === semester.id
  }
  return (
    isDateWithinSemester(session?.examDate, semester) ||
    isDateWithinSemester(shift.startTime, semester)
  )
}

function getMonitorPriorityRank(shift: ExamShift): number {
  const status = shift.status.trim().toLowerCase()
  if (status === 'in_progress') return 0
  if (status === 'scheduled') return 1
  if (status === 'completed') return 2
  return 3
}

export function ExaminationOfficerMonitorSelectorPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [semesters, setSemesters] = useState<SemesterOption[]>([])
  const [semesterFilter, setSemesterFilter] = useState<string>('ALL')
  const [semesterFallbackNotice, setSemesterFallbackNotice] = useState('')
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [sessions, setSessions] = useState<OfficialExamSession[]>([])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<MonitorTabValue>('ALL')
  const [pageNumber, setPageNumber] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [sessionsWarning, setSessionsWarning] = useState('')
  const [referenceNowMs, setReferenceNowMs] = useState(() => Date.now())
  const loadEpochRef = useRef(0)
  const initialSemesterParamRef = useRef(searchParams.get('semester')?.trim() ?? '')
  const semesterFilterRef = useRef<string>('ALL')
  const userPickedSemesterRef = useRef(false)
  const userPickedTabRef = useRef(false)

  useEffect(() => {
    semesterFilterRef.current = semesterFilter
  }, [semesterFilter])

  const load = useCallback(async () => {
    const epoch = ++loadEpochRef.current
    setLoading(true)
    setError('')
    setSessionsWarning('')
    const semestersPromise =
      typeof classService.listSemesters === 'function'
        ? classService.listSemesters()
        : Promise.resolve([] as SemesterOption[])

    const [shiftsResult, sessionsResult, semestersResult] = await Promise.allSettled([
      officialExamService.getShifts(),
      officialExamService.getSessions(),
      semestersPromise,
    ])
    if (epoch !== loadEpochRef.current) return

    setReferenceNowMs(Date.now())

    const loadedShifts = shiftsResult.status === 'fulfilled' ? shiftsResult.value : []
    const loadedSessions = sessionsResult.status === 'fulfilled' ? sessionsResult.value : []
    const sortedSemesters =
      semestersResult.status === 'fulfilled'
        ? sortSemestersNewestFirst(semestersResult.value)
        : []

    if (shiftsResult.status === 'fulfilled') {
      setShifts(loadedShifts)
    } else {
      setError(userMessage(shiftsResult.reason, 'Không tải được danh sách ca thi.'))
    }

    if (sessionsResult.status === 'fulfilled') {
      setSessions(loadedSessions)
    } else if (shiftsResult.status === 'fulfilled') {
      setSessionsWarning(
        'Chưa tải được tên đợt thi kèm theo. Danh sách ca thi vẫn hiển thị đầy đủ.',
      )
    }

    setSemesters(sortedSemesters)

    const sessionMap = new Map(loadedSessions.map((item) => [item.id, item]))
    let resolvedSemesterFilter = semesterFilterRef.current

    if (!userPickedSemesterRef.current) {
      const requested = initialSemesterParamRef.current
      const currentSemester = pickCurrentSemester(sortedSemesters)
      if (requested.toUpperCase() === 'ALL') {
        resolvedSemesterFilter = 'ALL'
        setSemesterFallbackNotice('')
      } else if (requested) {
        const matched = sortedSemesters.find(
          (item) =>
            item.id === requested || item.code.toLowerCase() === requested.toLowerCase(),
        )
        if (matched) {
          resolvedSemesterFilter = matched.id
          setSemesterFallbackNotice('')
        } else if (currentSemester) {
          const hasInCurrent = loadedShifts.some((shift) =>
            shiftMatchesSemester(shift, currentSemester, sessionMap),
          )
          if (hasInCurrent || loadedShifts.length === 0) {
            resolvedSemesterFilter = currentSemester.id
            setSemesterFallbackNotice('')
          } else {
            resolvedSemesterFilter = 'ALL'
            setSemesterFallbackNotice(
              `Kỳ ${currentSemester.code} chưa có ca thi — đang hiển thị tất cả học kỳ.`,
            )
          }
        }
      } else if (currentSemester) {
        const hasInCurrent = loadedShifts.some((shift) =>
          shiftMatchesSemester(shift, currentSemester, sessionMap),
        )
        if (hasInCurrent || loadedShifts.length === 0) {
          resolvedSemesterFilter = currentSemester.id
          setSemesterFallbackNotice('')
        } else {
          resolvedSemesterFilter = 'ALL'
          setSemesterFallbackNotice(
            `Kỳ ${currentSemester.code} chưa có ca thi — đang hiển thị tất cả học kỳ.`,
          )
        }
      }
      setSemesterFilter(resolvedSemesterFilter)
    }

    if (!userPickedTabRef.current && shiftsResult.status === 'fulfilled') {
      const activeSem =
        resolvedSemesterFilter === 'ALL'
          ? undefined
          : sortedSemesters.find((item) => item.id === resolvedSemesterFilter)
      const scopedForTab = activeSem
        ? loadedShifts.filter((shift) => shiftMatchesSemester(shift, activeSem, sessionMap))
        : loadedShifts
      const hasInProgress = scopedForTab.some(
        (shift) => shift.status.trim().toLowerCase() === 'in_progress',
      )
      setStatusFilter(hasInProgress ? 'in_progress' : 'ALL')
      userPickedTabRef.current = true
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

  const activeSemester = useMemo(
    () =>
      semesterFilter === 'ALL'
        ? undefined
        : semesters.find((item) => item.id === semesterFilter),
    [semesterFilter, semesters],
  )

  const semesterOptions = useMemo<FilterDropMenuOption[]>(
    () => [
      { value: 'ALL', label: 'Tất cả học kỳ' },
      ...semesters.map((semester) => ({
        value: semester.id,
        label: `${semester.code} · ${semester.name}`,
      })),
    ],
    [semesters],
  )

  const semesterScopedShifts = useMemo(() => {
    if (!activeSemester) return shifts
    return shifts.filter((shift) => shiftMatchesSemester(shift, activeSemester, sessionsById))
  }, [activeSemester, sessionsById, shifts])

  const tabCounts = useMemo(() => {
    let inProgress = 0
    let scheduled = 0
    let completed = 0
    for (const shift of semesterScopedShifts) {
      const status = shift.status.trim().toLowerCase()
      if (status === 'in_progress') inProgress += 1
      else if (status === 'scheduled') scheduled += 1
      else if (status === 'completed') completed += 1
    }
    return {
      inProgress,
      scheduled,
      completed,
      all: semesterScopedShifts.length,
    }
  }, [semesterScopedShifts])

  const filteredShifts = useMemo(() => {
    const term = search.trim().toLowerCase()
    const matched = semesterScopedShifts.filter((shift) => {
      const sessionTitle = sessionsById.get(shift.sessionId)?.title ?? ''
      const matchesStatus =
        statusFilter === 'ALL' || shift.status.trim().toLowerCase() === statusFilter
      const matchesSearch =
        !term ||
        [shift.shiftName, shift.roomLab, shift.proctorName, sessionTitle]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(term)
      return matchesStatus && matchesSearch
    })

    return [...matched].sort((a, b) => {
      const rankA = getMonitorPriorityRank(a)
      const rankB = getMonitorPriorityRank(b)
      if (rankA !== rankB) return rankA - rankB
      const startA = Date.parse(a.startTime)
      const startB = Date.parse(b.startTime)
      const validA = Number.isFinite(startA)
      const validB = Number.isFinite(startB)
      if (!validA && !validB) return 0
      if (!validA) return 1
      if (!validB) return -1
      if (rankA === 1) {
        return Math.abs(startA - referenceNowMs) - Math.abs(startB - referenceNowMs)
      }
      if (rankA === 0) {
        return startA - startB
      }
      return startB - startA
    })
  }, [referenceNowMs, search, semesterScopedShifts, sessionsById, statusFilter])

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

  const handleSemesterChange = (nextSemesterId: string) => {
    userPickedSemesterRef.current = true
    setSemesterFilter(nextSemesterId)
    setSemesterFallbackNotice('')
    setPageNumber(1)
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        next.set('semester', nextSemesterId)
        return next
      },
      { replace: true },
    )
  }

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
          hint="Ưu tiên ca đang diễn ra và ca sắp bắt đầu gần nhất lên đầu danh sách"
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

        <div className="space-y-3 border-b border-[#CBD8E6] px-5 pt-3 pb-3">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <SearchField
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value)
                  setPageNumber(1)
                }}
                placeholder="Tìm theo tên ca, phòng thi hoặc kỳ thi…"
              />
            </div>
            {semesters.length > 0 ? (
              <FilterDropMenu
                label="Lọc theo học kỳ"
                value={semesterFilter}
                options={semesterOptions}
                onChange={handleSemesterChange}
                className="w-full shrink-0 sm:w-56"
                menuMinWidth={220}
              />
            ) : null}
          </div>
          <StatusTabs
            label="Lọc trạng thái ca thi"
            value={statusFilter}
            onChange={(nextStatus) => {
              userPickedTabRef.current = true
              setStatusFilter(nextStatus)
              setPageNumber(1)
            }}
            options={[
              {
                value: 'in_progress',
                label: 'Đang diễn ra',
                count: tabCounts.inProgress,
                dotClass: 'bg-amber-500',
              },
              {
                value: 'scheduled',
                label: 'Đã lên lịch',
                count: tabCounts.scheduled,
                dotClass: 'bg-[#1C4D8D]',
              },
              {
                value: 'completed',
                label: 'Đã kết thúc',
                count: tabCounts.completed,
                dotClass: 'bg-emerald-600',
              },
              {
                value: 'ALL',
                label: 'Tất cả',
                count: tabCounts.all,
              },
            ]}
          />
        </div>

        {semesterFallbackNotice ? (
          <div
            role="status"
            className="mx-5 mt-4 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] px-4 py-2.5 text-xs font-semibold text-[#1C4D8D]"
          >
            {semesterFallbackNotice}
          </div>
        ) : null}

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
                  navigate(`/examination-officer/monitor/${shift.id}`)
                }}
                className="flex min-w-0 cursor-pointer flex-col justify-between rounded-xl border border-[#9EB7D2] bg-[#F8FBFD] p-4 transition hover:border-[#4988C4] hover:bg-[#EDF6FD]"
              >
                <div className="min-w-0">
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
                    <span className={`${statusMeta.chipClass} shrink-0`}>{statusMeta.label}</span>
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
          {!loading && !error && filteredShifts.length === 0 ? (
            <div className="col-span-full">
              <EmptyState
                compact
                icon={ScanSearch}
                title={shifts.length === 0 ? 'Chưa có ca thi' : 'Không tìm thấy ca thi phù hợp'}
                description={
                  shifts.length === 0
                    ? 'Khi có ca thi, bạn có thể mở giám sát tại đây.'
                    : 'Thử chuyển tab trạng thái, học kỳ hoặc từ khóa tìm kiếm.'
                }
                action={
                  shifts.length > 0 && (statusFilter !== 'ALL' || semesterFilter !== 'ALL') ? (
                    <button
                      type="button"
                      onClick={() => {
                        userPickedTabRef.current = true
                        setStatusFilter('ALL')
                        if (semesterFilter !== 'ALL') handleSemesterChange('ALL')
                        setPageNumber(1)
                      }}
                      className={ds.outlineButton}
                    >
                      Xem tất cả ca thi
                    </button>
                  ) : undefined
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
            label="Phân trang danh sách ca giám sát"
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
