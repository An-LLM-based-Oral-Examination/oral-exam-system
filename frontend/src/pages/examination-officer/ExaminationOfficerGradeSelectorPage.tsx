import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, CalendarDays, FileBarChart2, RefreshCw, Users } from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { classService } from '@/services/class.service'
import { officialExamService } from '@/services/officialExam.service'
import type { SemesterOption } from '@/types/class.types'
import type { ExamShift, OfficialExamSession } from '@/types/officialExam.types'
import { cn } from '@/lib/utils'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { pickCurrentSemester, sortSemestersNewestFirst } from '@/lib/semester'
import { courseCodeTone } from '@/lib/courseCodeTone'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu, type FilterDropMenuOption } from '@/components/common/FilterDropMenu'
import {
  getAcademicProgramFilterOptions,
  matchesAcademicProgram,
} from '@/components/examination-officer/academicProgramFilters'
import { ListPagination } from '@/components/common/ListPagination'
import { SearchField } from '@/components/common/SearchField'
import { StatusTabs } from '@/components/common/StatusTabs'
import { formatEoTimeRange, formatRoomLabLabel } from '@/components/examination-officer/eoFormatters'
import { eoUi } from '@/components/examination-officer/eoUi'
import { OverdueSlaBadge } from '@/components/examination-officer/OverdueSlaBadge'
import { ExamCardsSkeleton } from '@/components/examination-officer/PortalVipPrimitives'
import { userMessage } from '@/lib/userMessage'

const SELECTOR_PAGE_SIZE = 12

type GradeCategory =
  | 'ready_to_publish'
  | 'post_review'
  | 'in_progress'
  | 'scheduled'
  | 'published'
  | 'cancelled'
  | 'other'

type GradeTabValue = GradeCategory | 'ALL'

type GradeTabCounts = Record<GradeCategory, number> & { all: number }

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

function getGradeCategory(shift: ExamShift): GradeCategory {
  if (shift.isGradesPublished) return 'published'

  const status = shift.status.trim().toLowerCase()
  if (status === 'completed') {
    return shift.gradingFinalizedAt ? 'ready_to_publish' : 'post_review'
  }
  if (status === 'in_progress') return 'in_progress'
  if (status === 'scheduled') return 'scheduled'
  if (status === 'cancelled') return 'cancelled'
  return 'other'
}

function getGradePriorityRank(shift: ExamShift): number {
  const ranks: Record<GradeCategory, number> = {
    ready_to_publish: 0,
    post_review: 1,
    in_progress: 2,
    scheduled: 3,
    published: 4,
    cancelled: 5,
    other: 6,
  }
  return ranks[getGradeCategory(shift)]
}

function getPublicationBadge(shift: ExamShift): { label: string; className: string } {
  const category = getGradeCategory(shift)
  if (category === 'published') {
    return { label: 'Đã công bố', className: eoUi.pillSuccess }
  }
  if (category === 'ready_to_publish') {
    return { label: 'Chờ công bố', className: eoUi.pillWarning }
  }
  if (category === 'post_review') {
    return { label: 'Chờ hậu kiểm', className: eoUi.pillBrand }
  }
  if (category === 'in_progress') {
    return {
      label: 'Đang thi',
      className: eoUi.pillBrand,
    }
  }
  if (category === 'cancelled') {
    return { label: 'Đã hủy', className: eoUi.pillDanger }
  }
  if (category === 'scheduled') {
    return { label: 'Đã lên lịch', className: eoUi.pillNeutral }
  }
  return { label: 'Trạng thái khác', className: eoUi.pillNeutral }
}

export function ExaminationOfficerGradeSelectorPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [semesters, setSemesters] = useState<SemesterOption[]>([])
  const [semesterFilter, setSemesterFilter] = useState<string>('ALL')
  const [academicProgramFilter, setAcademicProgramFilter] = useState('ALL')
  const [semesterFallbackNotice, setSemesterFallbackNotice] = useState('')
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [sessions, setSessions] = useState<OfficialExamSession[]>([])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<GradeTabValue>('ALL')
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

    const nowMs = Date.now()
    setReferenceNowMs(nowMs)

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
      const hasReadyToPublish = scopedForTab.some(
        (shift) => getGradeCategory(shift) === 'ready_to_publish',
      )
      const hasPostReview = scopedForTab.some(
        (shift) => getGradeCategory(shift) === 'post_review',
      )
      setStatusFilter(hasReadyToPublish ? 'ready_to_publish' : hasPostReview ? 'post_review' : 'ALL')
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

  const academicProgramOptions = useMemo(
    () => getAcademicProgramFilterOptions(sessions),
    [sessions],
  )

  const semesterScopedShifts = useMemo(() => {
    if (!activeSemester) return shifts
    return shifts.filter((shift) => shiftMatchesSemester(shift, activeSemester, sessionsById))
  }, [activeSemester, sessionsById, shifts])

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

  const tabCounts = useMemo<GradeTabCounts>(() => {
    const counts: GradeTabCounts = {
      ready_to_publish: 0,
      post_review: 0,
      in_progress: 0,
      scheduled: 0,
      published: 0,
      cancelled: 0,
      other: 0,
      all: programScopedShifts.length,
    }
    for (const shift of programScopedShifts) {
      counts[getGradeCategory(shift)] += 1
    }
    return counts
  }, [programScopedShifts])

  const secondaryStatusOptions = useMemo<FilterDropMenuOption[]>(
    () =>
      [
        { value: 'in_progress', label: `Đang thi · ${tabCounts.in_progress}`, count: tabCounts.in_progress },
        { value: 'scheduled', label: `Đã lên lịch · ${tabCounts.scheduled}`, count: tabCounts.scheduled },
        { value: 'cancelled', label: `Đã hủy · ${tabCounts.cancelled}`, count: tabCounts.cancelled },
        { value: 'other', label: `Trạng thái khác · ${tabCounts.other}`, count: tabCounts.other },
      ]
        .filter((option) => option.count > 0)
        .map(({ value, label }) => ({ value, label })),
    [tabCounts],
  )
  const isSecondaryStatusSelected =
    statusFilter === 'in_progress' ||
    statusFilter === 'scheduled' ||
    statusFilter === 'cancelled' ||
    statusFilter === 'other'

  const filteredShifts = useMemo(() => {
    const term = search.trim().toLowerCase()
    const matched = programScopedShifts.filter((shift) => {
      const sessionTitle = sessionsById.get(shift.sessionId)?.title ?? ''
      const matchesStatus =
        statusFilter === 'ALL'
          ? true
          : getGradeCategory(shift) === statusFilter
      const matchesSearch =
        !term ||
        [shift.shiftName, shift.roomLab, sessionTitle]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(term)
      return matchesStatus && matchesSearch
    })

    return [...matched].sort((a, b) => {
      const rankDiff = getGradePriorityRank(a) - getGradePriorityRank(b)
      if (rankDiff !== 0) return rankDiff
      const startA = Date.parse(a.startTime)
      const startB = Date.parse(b.startTime)
      const validA = Number.isFinite(startA)
      const validB = Number.isFinite(startB)
      if (!validA && !validB) return 0
      if (!validA) return 1
      if (!validB) return -1
      if (getGradePriorityRank(a) === 2) {
        return Math.abs(startA - referenceNowMs) - Math.abs(startB - referenceNowMs)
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

  return (
    <div className={eoUi.page}>
      <section className={eoUi.card}>
        <div className={cn(eoUi.cardHeader, 'space-y-3')}>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className={eoUi.contentPageIconWrap}>
                <FileBarChart2 className={eoUi.contentPageIcon} aria-hidden="true" />
              </span>
              <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                <h2 className={eoUi.contentPageTitle}>Chọn ca thi để công bố điểm</h2>
                <span className={eoUi.contentPagePill}>{filteredShifts.length} ca</span>
              </div>
            </div>
            <p className={eoUi.contentPageSubtitle}>Kiểm tra hậu kiểm, khóa điểm chính thức và xuất biên bản.</p>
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
                onChange={(nextProgramId) => {
                  setAcademicProgramFilter(nextProgramId)
                  setPageNumber(1)
                }}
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
              className={cn(eoUi.contentPageActionOutline, 'shrink-0')}
            >
              <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} /> Làm mới
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-b border-[#CBD8E6] bg-white px-4 py-2 sm:px-5">
          <div className="min-w-0 flex-1">
            <StatusTabs
              variant="tabs"
              label="Lọc trạng thái công bố điểm"
              value={isSecondaryStatusSelected ? 'ALL' : statusFilter}
              onChange={(nextStatus) => {
                userPickedTabRef.current = true
                setStatusFilter(nextStatus)
                setPageNumber(1)
              }}
              options={[
                {
                  value: 'ready_to_publish',
                  label: 'Chờ công bố',
                  count: tabCounts.ready_to_publish,
                  dotClass: 'bg-amber-500',
                },
                {
                  value: 'post_review',
                  label: 'Chờ hậu kiểm',
                  count: tabCounts.post_review,
                  dotClass: 'bg-sky-600',
                },
                {
                  value: 'published',
                  label: 'Đã công bố',
                  count: tabCounts.published,
                  dotClass: 'bg-emerald-600',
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
          {secondaryStatusOptions.length > 0 ? (
            <FilterDropMenu
              label="Trạng thái khác"
              value={isSecondaryStatusSelected ? statusFilter : ''}
              options={secondaryStatusOptions}
              onChange={(nextStatus) => {
                userPickedTabRef.current = true
                setStatusFilter(nextStatus as GradeCategory)
                setPageNumber(1)
              }}
              className="w-full shrink-0 sm:w-52"
              buttonClassName={eoUi.filterButton}
              matchTriggerWidth
              followTrigger
            />
          ) : null}
        </div>

        {semesterFallbackNotice ? (
          <div
            role="status"
            className="mx-5 mt-4 rounded-xl border border-[#4988C4]/32 bg-[#F1F8FE] px-4 py-2.5 text-xs font-medium text-[#1C4D8D]"
          >
            {semesterFallbackNotice}
          </div>
        ) : null}

        {sessionsWarning ? (
          <div
            role="status"
            className="mx-5 mt-4 rounded-xl border border-amber-500/35 bg-[#FFF9EB] px-4 py-2.5 text-xs font-medium text-[#8A5307]"
          >
            {sessionsWarning}
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="mx-5 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-500/30 bg-[#FDF0F2] p-4 text-sm font-medium text-[#B8344B]"
          >
            <span>{error}</span>
            <button type="button" onClick={() => void load()} className={eoUi.btnOutline}>
              <RefreshCw className="size-4" /> Thử lại
            </button>
          </div>
        ) : null}

        <div
          key={`${statusFilter}-${semesterFilter}-${safePageNumber}`}
          className={cn(eoUi.cardGridWell, 'grid gap-3.5 md:grid-cols-2 xl:grid-cols-3')}
        >
          {loading && shifts.length === 0 ? (
            <div className="col-span-full">
              <ExamCardsSkeleton count={6} label="Đang tải danh sách ca thi…" />
            </div>
          ) : null}
          {pagedShifts.map((shift) => {
            const pubBadge = getPublicationBadge(shift)
            const session = sessionsById.get(shift.sessionId)
            const sessionTitle = session?.title
            const courseCode = session?.courseCode?.trim()
            const category = getGradeCategory(shift)
            const isReady = category === 'ready_to_publish'
            const assignedCount = shift.assignedTicketsCount ?? 0
            return (
              <article
                key={shift.id}
                onClick={(event) => {
                  if (shouldIgnoreRowClick(event)) return
                  navigate(`/examination-officer/grades/${shift.id}`)
                }}
                className={cn(
                  eoUi.softCard,
                  eoUi.softCardShadow,
                  eoUi.softCardHover,
                  isReady && eoUi.focusReady,
                  'group min-w-0 cursor-pointer',
                )}
              >
                <div className={eoUi.softCardAccentWrap} aria-hidden="true">
                  <div className={eoUi.softCardAccentGlow} />
                  <div className={eoUi.softCardAccentLine} />
                </div>
                <div className="relative z-10 flex min-w-0 flex-1 flex-col p-4">
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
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
                    </div>
                    <span className={`${pubBadge.className} shrink-0`}>{pubBadge.label}</span>
                  </div>
                  <h3
                    className="mt-2 min-h-10 line-clamp-2 text-[15px] leading-5 font-bold text-[#0F2854]"
                    title={shift.shiftName || shift.id}
                  >
                    {shift.shiftName || shift.id}
                  </h3>
                  {sessionTitle ? (
                    <p className="mt-0.5 truncate text-xs font-medium text-[#526D8F]" title={sessionTitle}>
                      {sessionTitle}
                    </p>
                  ) : null}
                  <OverdueSlaBadge
                    isOverdue={shift.isOverdueSla}
                    pendingHours={shift.pendingHours}
                    className="mt-2 self-start"
                  />
                  <div className="mt-3 flex min-w-0 items-center justify-between gap-2 text-xs text-[#416084]">
                    <p className="min-w-0 truncate">
                      <strong className="font-semibold text-[#0F2854]">
                        {formatRoomLabLabel(shift.roomLab)}
                      </strong>
                    </p>
                    <div className="flex shrink-0 items-center gap-1.5 font-medium">
                      <Users className="size-3.5 text-[#0E6B84]" aria-hidden="true" />
                      <span className="tabular-nums">{assignedCount} thí sinh đã xếp</span>
                    </div>
                  </div>
                  <p className="mt-1.5 flex items-center gap-1.5 text-xs text-[#416084] tabular-nums">
                    <CalendarDays className="size-3.5 shrink-0 text-[#0E6B84]" aria-hidden="true" />
                    <span>{formatEoTimeRange(shift.startTime, shift.endTime)}</span>
                  </p>
                  <div className="mt-auto pt-3">
                    <Link
                      to={`/examination-officer/grades/${shift.id}`}
                      className={cn(
                        isReady ? eoUi.btnPrimary : eoUi.btnOutline,
                        'flex h-9 w-full items-center justify-between text-xs shadow-none enabled:hover:translate-y-0 enabled:hover:shadow-none [&:any-link]:hover:translate-y-0 [&:any-link]:hover:shadow-none',
                      )}
                    >
                      <span>
                        {category === 'published'
                          ? 'Xem bảng điểm & xuất file'
                          : isReady
                            ? 'Mở công bố điểm'
                            : category === 'post_review'
                              ? 'Xem tiến độ hậu kiểm'
                              : category === 'in_progress'
                                ? 'Xem tiến độ thi'
                                : 'Xem chi tiết'}
                      </span>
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
                icon={FileBarChart2}
                title={shifts.length === 0 ? 'Chưa có ca thi' : 'Không tìm thấy ca thi phù hợp'}
                description={
                  shifts.length === 0
                    ? 'Các ca thi sẽ xuất hiện sau khi được tạo.'
                    : 'Thử chuyển tab trạng thái, học kỳ hoặc từ khóa tìm kiếm.'
                }
              />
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
