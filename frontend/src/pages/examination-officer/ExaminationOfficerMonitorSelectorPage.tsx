import { useIncidentCount } from '@/hooks/useIncidentCenter'
import { IncidentCenter } from '@/components/examination-officer/IncidentCenter'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, RefreshCw, ScanSearch, Users } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { classService } from '@/services/class.service'
import { officialExamService } from '@/services/officialExam.service'
import type { SemesterOption } from '@/types/class.types'
import type { ExamShift, OfficialExamSession } from '@/types/officialExam.types'
import { eoUi } from '@/components/examination-officer/eoUi'
import { cn } from '@/lib/utils'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { pickCurrentSemester, sortSemestersNewestFirst } from '@/lib/semester'
import { courseCodeTone } from '@/lib/courseCodeTone'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu, type FilterDropMenuOption } from '@/components/common/FilterDropMenu'
import { ListPagination } from '@/components/common/ListPagination'
import { SearchField } from '@/components/common/SearchField'
import { StatusTabs } from '@/components/common/StatusTabs'
import {
  formatEoTimeRange,
  formatRoomLabLabel,
  getShiftStatusMeta,
} from '@/components/examination-officer/eoFormatters'
import { ExamCardsSkeleton } from '@/components/examination-officer/PortalVipPrimitives'
import { userMessage } from '@/lib/userMessage'
import {
  getAcademicProgramFilterOptions,
  matchesAcademicProgram,
} from '@/components/examination-officer/academicProgramFilters'

const SELECTOR_PAGE_SIZE = 12

type MonitorTabValue = 'in_progress' | 'scheduled' | 'completed' | 'cancelled' | 'ALL'

function isDateWithinSemester(
  isoOrDate: string | null | undefined,
  semester: SemesterOption,
): boolean {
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
  if (status === 'cancelled') return 3
  return 4
}

export function ExaminationOfficerMonitorSelectorPage() {
  const [params, setParams] = useSearchParams()
  const pending = useIncidentCount()
  const activeTab = params.get('tab') === 'incidents' ? 'incidents' : 'rooms'
  const selectTab = (tab: string) => {
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      next.delete('incident')
      if (tab === 'incidents') next.set('tab', tab)
      else next.delete('tab')
      return next
    })
  }
  return (
    <div className={eoUi.page}>
      <StatusTabs
        variant="tabs"
        label="Giám sát phòng thi"
        value={activeTab}
        onChange={selectTab}
        options={[
          { value: 'rooms', label: 'Phòng thi', dotClass: 'bg-[#1C4D8D]' },
          { value: 'incidents', label: 'Xử lý sự cố', count: pending, dotClass: 'bg-amber-500' },
        ]}
      />
      {activeTab === 'incidents' ? <IncidentCenter /> : <RoomSelector />}
    </div>
  )
}

function RoomSelector() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [semesters, setSemesters] = useState<SemesterOption[]>([])
  const [semesterFilter, setSemesterFilter] = useState<string>('ALL')
  const [semesterFallbackNotice, setSemesterFallbackNotice] = useState('')
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [sessions, setSessions] = useState<OfficialExamSession[]>([])
  const academicProgramFilter = searchParams.get('program')?.trim() || 'ALL'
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
      semestersResult.status === 'fulfilled' ? sortSemestersNewestFirst(semestersResult.value) : []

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
          (item) => item.id === requested || item.code.toLowerCase() === requested.toLowerCase(),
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

  const sessionsById = useMemo(() => new Map(sessions.map((item) => [item.id, item])), [sessions])

  const activeSemester = useMemo(
    () =>
      semesterFilter === 'ALL' ? undefined : semesters.find((item) => item.id === semesterFilter),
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

  const academicProgramOptions = useMemo(
    () => getAcademicProgramFilterOptions(sessions),
    [sessions],
  )

  const programScopedShifts = useMemo(
    () =>
      semesterScopedShifts.filter((shift) => {
        const session = sessionsById.get(shift.sessionId)
        return session
          ? matchesAcademicProgram(session, academicProgramFilter)
          : academicProgramFilter === 'ALL'
      }),
    [academicProgramFilter, semesterScopedShifts, sessionsById],
  )

  const tabCounts = useMemo(() => {
    let inProgress = 0
    let scheduled = 0
    let completed = 0
    let cancelled = 0
    for (const shift of programScopedShifts) {
      const status = shift.status.trim().toLowerCase()
      if (status === 'in_progress') inProgress += 1
      else if (status === 'scheduled') scheduled += 1
      else if (status === 'completed') completed += 1
      else if (status === 'cancelled') cancelled += 1
    }
    return {
      inProgress,
      scheduled,
      completed,
      cancelled,
      all: programScopedShifts.length,
    }
  }, [programScopedShifts])

  const filteredShifts = useMemo(() => {
    const term = search.trim().toLowerCase()
    const matched = programScopedShifts.filter((shift) => {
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
  }, [programScopedShifts, referenceNowMs, search, sessionsById, statusFilter])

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

  const handleAcademicProgramChange = (nextProgramId: string) => {
    setPageNumber(1)
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (nextProgramId === 'ALL') next.delete('program')
        else next.set('program', nextProgramId)
        return next
      },
      { replace: true },
    )
  }

  return (
    <div className={eoUi.page}>
      <section className={eoUi.card}>
        <div className={cn(eoUi.cardHeader, 'space-y-3')}>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className={eoUi.contentPageIconWrap}>
                <ScanSearch className={eoUi.contentPageIcon} aria-hidden="true" />
              </span>
              <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                <h2 className={eoUi.contentPageTitle}>Chọn ca thi để giám sát</h2>
                <span className={eoUi.contentPagePill}>{filteredShifts.length} ca</span>
              </div>
            </div>
            <p className={eoUi.contentPageSubtitle}>Theo dõi điểm danh, thiết bị dự thi và cảnh báo quy chế theo ca.</p>
          </div>
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1">
              <SearchField
                aria-label="Tìm kiếm ca thi"
                className={eoUi.inputField}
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
                matchTriggerWidth
                followTrigger
                wrapOptions
                buttonClassName={eoUi.filterButton}
              />
            ) : null}
            {academicProgramOptions.length > 1 ? (
              <FilterDropMenu
                label="Lọc theo ngành"
                value={academicProgramFilter}
                options={academicProgramOptions}
                onChange={handleAcademicProgramChange}
                className="w-full shrink-0 sm:w-60"
                matchTriggerWidth
                followTrigger
                wrapOptions
                buttonClassName={eoUi.filterButton}
              />
            ) : null}
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className={eoUi.contentPageActionOutline}
            >
              <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} /> Làm mới
            </button>
          </div>
        </div>
        <div className="border-b border-[#CBD8E6] bg-white px-4 py-2 sm:px-5">
          <StatusTabs
            variant="tabs"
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
                dotClass: 'bg-emerald-600',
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
                dotClass: 'bg-[#8DA6C2]',
              },
              {
                value: 'cancelled',
                label: 'Đã hủy',
                count: tabCounts.cancelled,
                dotClass: 'bg-rose-600',
              },
              {
                value: 'ALL',
                label: 'Tất cả',
                count: tabCounts.all,
                dotClass: 'bg-[#1C4D8D]',
              },
            ]}
          />
        </div>

        {semesterFallbackNotice ? (
          <div
            role="status"
            className="mx-5 mt-4 rounded-xl border border-blue-200/80 bg-blue-50/60 px-4 py-2.5 text-xs font-medium text-[#1C4D8D]"
          >
            {semesterFallbackNotice}
          </div>
        ) : null}

        {sessionsWarning ? (
          <div
            role="status"
            className="mx-5 mt-4 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs font-medium text-amber-800"
          >
            {sessionsWarning}
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="mx-5 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-700"
          >
            <span>{error}</span>
            <button type="button" onClick={() => void load()} className={eoUi.btnOutline}>
              <RefreshCw className="size-4" /> Thử lại
            </button>
          </div>
        ) : null}

        <div
          key={`${statusFilter}-${semesterFilter}-${academicProgramFilter}-${safePageNumber}`}
          className={cn(eoUi.cardGridWell, 'grid gap-3.5 md:grid-cols-2 xl:grid-cols-3')}
        >
          {loading && shifts.length === 0 ? (
            <div className="col-span-full">
              <ExamCardsSkeleton count={6} label="Đang tải danh sách ca thi…" />
            </div>
          ) : null}
          {pagedShifts.map((shift) => {
            const statusMeta = getShiftStatusMeta(shift.status)
            const session = sessionsById.get(shift.sessionId)
            const sessionTitle = session?.title
            const courseCode = session?.courseCode?.trim()
            const normalizedStatus = shift.status.trim().toLowerCase()
            const isLive = normalizedStatus === 'in_progress'
            const actionLabel =
              normalizedStatus === 'in_progress'
                ? 'Mở giám sát'
                : normalizedStatus === 'scheduled'
                  ? 'Xem phòng thi'
                  : 'Xem chi tiết'
            const assignedCount = shift.assignedTicketsCount ?? 0
            const maxSeats = shift.maxSeats ?? 24
            const fillRatio = Math.min(
              100,
              Math.round((assignedCount / Math.max(1, maxSeats)) * 100),
            )
            return (
              <article
                key={shift.id}
                onClick={(event) => {
                  if (shouldIgnoreRowClick(event)) return
                  navigate(`/examination-officer/monitor/${shift.id}`)
                }}
                className={cn(
                  eoUi.softCard,
                  eoUi.softCardShadow,
                  eoUi.softCardHover,
                  'group min-w-0 cursor-pointer',
                  isLive && eoUi.focusReady,
                )}
              >
                <div className={eoUi.softCardAccentWrap} aria-hidden="true">
                  <div className={eoUi.softCardAccentGlow} />
                  <div className={eoUi.softCardAccentLine} />
                </div>
                <div className="relative z-10 flex min-w-0 flex-1 flex-col p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      {courseCode ? (
                        <span
                          className={cn(
                            'inline-flex max-w-full items-center truncate rounded-lg px-2.5 py-1 text-xs font-bold',
                            courseCodeTone(courseCode),
                          )}
                        >
                          {courseCode}
                        </span>
                      ) : null}
                      <h3 className="mt-2 truncate text-[15px] font-bold text-[#0F2854]">
                        {shift.shiftName || shift.id}
                      </h3>
                      {sessionTitle ? (
                        <p className="mt-0.5 truncate text-xs font-semibold text-[#1C4D8D]">
                          {sessionTitle}
                        </p>
                      ) : null}
                    </div>
                    <span className={`${statusMeta.chipClass} shrink-0`}>
                      {isLive ? (
                        <span
                          aria-hidden="true"
                          className="eo-live-ring size-1.5 rounded-full bg-emerald-600 text-emerald-600"
                        />
                      ) : null}
                      {statusMeta.label}
                    </span>
                  </div>
                  <p className="mt-3 text-xs text-[#416084] tabular-nums">
                    <strong className="font-semibold text-[#0F2854]">
                      {formatRoomLabLabel(shift.roomLab)}
                    </strong>{' '}
                    · {formatEoTimeRange(shift.startTime, shift.endTime)}
                  </p>
                  <div className="mt-3 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs text-[#416084] tabular-nums">
                      <Users className="size-3.5 text-[#0E6B84]" aria-hidden="true" />
                      <span className="font-medium">
                        {assignedCount}/{maxSeats} sinh viên
                      </span>
                      {shift.isExamPublished ? (
                        <span className={cn(eoUi.pillSuccess, 'ml-auto py-0 text-[11px]')}>
                          Đề đã mở
                        </span>
                      ) : null}
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full progress-track">
                      <div
                        className="h-full rounded-full progress-fill transition-[width] duration-300"
                        style={{ width: `${fillRatio}%` }}
                      />
                    </div>
                  </div>
                  <div className="mt-auto pt-3">
                    <Link
                      to={`/examination-officer/monitor/${shift.id}`}
                      className={cn(
                        isLive ? eoUi.btnPrimary : eoUi.btnOutline,
                        'flex h-9 w-full items-center justify-between text-xs',
                      )}
                    >
                      <span>{actionLabel}</span>
                      <ArrowRight className={cn('size-4', eoUi.arrowGlide)} />
                    </Link>
                  </div>
                </div>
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
              />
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
