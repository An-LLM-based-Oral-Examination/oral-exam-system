import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, BookOpenCheck, ChevronDown, ChevronUp, RefreshCw, Search, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { EmptyState } from '@/components/common/EmptyState'
import { ExamCardsSkeleton } from '@/components/examination-officer/PortalVipPrimitives'
import { StatusTabs } from '@/components/common/StatusTabs'
import { eoUi } from '@/components/examination-officer/eoUi'
import { OverdueSlaBadge } from '@/components/examination-officer/OverdueSlaBadge'
import { stripVietnameseDiacritics } from '@/components/examination-officer/eoMotion'
import { appealsService } from '@/services/appeals.service'
import { classService } from '@/services/class.service'
import { officialExamService } from '@/services/officialExam.service'
import type { Appeal } from '@/types/appeal.types'
import type { SemesterOption } from '@/types/class.types'
import type { OfficialExamSession } from '@/types/officialExam.types'
import { FilterDropMenu, type FilterDropMenuOption } from '@/components/common/FilterDropMenu'
import { pickCurrentSemester, sortSemestersNewestFirst } from '@/lib/semester'
import { courseCodeTone } from '@/lib/courseCodeTone'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'
import {
  getAcademicProgramFilterOptions,
  matchesAcademicProgram,
} from '@/components/examination-officer/academicProgramFilters'
import { groupAppealsByCourse, isCancelledAppeal, normalizeAppealStatus } from './eoAppealHelpers'

type CourseStatusFilter = 'ALL' | 'ASSIGNMENT' | 'IN_GRADING' | 'LEGACY' | 'DONE'

const COURSE_STATUS_TAB_DOT_CLASSES: Record<CourseStatusFilter, string> = {
  ALL: 'bg-[#1C4D8D]',
  ASSIGNMENT: 'bg-amber-500',
  IN_GRADING: 'bg-violet-600',
  LEGACY: 'bg-orange-500',
  DONE: 'bg-emerald-600',
}

const APPEAL_STATUS_LABELS: Record<string, string> = {
  SUBMITTED_TO_EXAM_OFFICE: 'Chờ phân công',
  ASSIGNED_TO_LECTURER: 'Đang chấm lại',
  REGRADED_BY_LECTURER: 'Chờ cập nhật điểm',
  APPROVED: 'Đã chấp nhận',
  REJECTED: 'Từ chối',
  CANCELLED: 'Đã hủy',
}

function formatAppealStatusLabel(status: string): string {
  const normalized = normalizeAppealStatus(status)
  return APPEAL_STATUS_LABELS[normalized] ?? (status || 'Chưa rõ')
}

function formatAppealCreatedAt(value: string): string {
  if (!value) return '—'
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString('vi-VN')
}

function getAppealCounts(appeals: Appeal[]) {
  const activeAppeals = appeals.filter((appeal) => !isCancelledAppeal(appeal))
  const waitingAssignment = activeAppeals.filter(
    (appeal) => normalizeAppealStatus(appeal.status) === 'SUBMITTED_TO_EXAM_OFFICE',
  ).length
  const waitingUpdate = activeAppeals.filter(
    (appeal) => normalizeAppealStatus(appeal.status) === 'REGRADED_BY_LECTURER',
  ).length
  const inGrading = activeAppeals.filter(
    (appeal) => normalizeAppealStatus(appeal.status) === 'ASSIGNED_TO_LECTURER',
  ).length
  const completed = activeAppeals.filter((appeal) =>
    ['APPROVED', 'REJECTED'].includes(normalizeAppealStatus(appeal.status)),
  ).length
  return {
    activeCount: activeAppeals.length,
    cancelledCount: appeals.length - activeAppeals.length,
    waitingAssignment,
    waitingUpdate,
    inGrading,
    completed,
  }
}

function CourseCard({ group }: { group: ReturnType<typeof groupAppealsByCourse>['groups'][number] }) {
  const overdueAppeals = group.appeals.filter((appeal) => appeal.isOverdueSla)
  const counts = getAppealCounts(group.appeals)
  const progress = counts.activeCount > 0 ? Math.round((counts.completed / counts.activeCount) * 100) : 0
  const badge =
    counts.waitingAssignment > 0
      ? { label: `Chờ phân công: ${counts.waitingAssignment}`, className: eoUi.pillWarning }
      : counts.waitingUpdate > 0
        ? { label: `Đơn cũ chờ cập nhật: ${counts.waitingUpdate}`, className: eoUi.pillBrand }
        : counts.activeCount === 0
          ? { label: `Đã hủy: ${counts.cancelledCount}`, className: eoUi.pillDanger }
          : counts.inGrading > 0
            ? { label: `Đang chấm lại: ${counts.inGrading}`, className: eoUi.pillBrand }
            : counts.completed === counts.activeCount
              ? { label: 'Đã hoàn tất', className: eoUi.pillSuccess }
              : { label: 'Đang xử lý', className: eoUi.pillNeutral }

  return (
    <Link
      to={`/examination-officer/appeals/courses/${encodeURIComponent(group.courseId)}?semesterId=${encodeURIComponent(group.semesterId)}`}
      className={cn(eoUi.softCard, eoUi.softCardShadow, eoUi.softCardHover, 'group min-h-48')}
    >
      <div className={eoUi.softCardAccentWrap} aria-hidden="true">
        <div className={eoUi.softCardAccentGlow} />
        <div className={eoUi.softCardAccentLine} />
      </div>
      <div className="relative z-10 flex flex-1 flex-col p-4 sm:p-5">
        <div className="flex flex-wrap items-start gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              className={cn(
                'inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-bold',
                courseCodeTone(group.courseCode),
              )}
            >
              {group.courseCode}
            </span>
            <span className={cn(eoUi.pillNeutral, 'py-1')}>{group.semesterCode}</span>
          </div>
          <span className={cn(badge.className, 'ml-auto shrink-0')}>{badge.label}</span>
        </div>
        <h3 className="mt-3 line-clamp-2 min-h-[2.75rem] text-base leading-snug font-bold text-[#0F2854]">
          {group.courseName}
        </h3>
        {overdueAppeals.length > 0 ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-[#B8344B]">
            <OverdueSlaBadge
              isOverdue
              pendingHours={Math.max(...overdueAppeals.map((appeal) => appeal.pendingHours ?? 48))}
            />
            <span>{overdueAppeals.length} đơn</span>
          </div>
        ) : null}
        <div className="mt-auto pt-3">
          <p className="text-xs font-medium text-[#314D70]">
            {counts.activeCount === 0
              ? `${counts.cancelledCount} đơn đã hủy`
              : `Đã hoàn tất ${counts.completed} / ${counts.activeCount} đơn`}
          </p>
          {counts.activeCount > 0 ? (
            <div
              className="mt-2 overflow-hidden rounded-full progress-track"
              role="progressbar"
              aria-label={`Tiến độ hoàn tất phúc khảo ${group.courseCode}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
            >
              <div
                className="h-full rounded-full progress-fill transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${progress}%` }}
              />
            </div>
          ) : null}
          <div className="mt-4 flex items-center justify-between border-t border-[#D6E4F2] pt-3 text-sm font-semibold text-[#1C4D8D]">
            <span>{counts.waitingAssignment > 0 ? 'Phân công chấm lại' : 'Xem danh sách đơn'}</span>
            <ArrowRight className={cn('size-4', eoUi.arrowGlide)} aria-hidden="true" />
          </div>
        </div>
      </div>
    </Link>
  )
}

export function ExaminationOfficerAppealCoursesPage() {
  const [appeals, setAppeals] = useState<Appeal[]>([])
  const [sessions, setSessions] = useState<OfficialExamSession[]>([])
  const [semesters, setSemesters] = useState<SemesterOption[]>([])
  const [search, setSearch] = useState('')
  const [semesterFilter, setSemesterFilter] = useState('ALL')
  const [academicProgramFilter, setAcademicProgramFilter] = useState('ALL')
  const userPickedSemesterRef = useRef(false)
  const [statusFilter, setStatusFilter] = useState<CourseStatusFilter>('ALL')
  const [showUnmatchedDetails, setShowUnmatchedDetails] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const loadVersion = useRef(0)

  const load = useCallback(async () => {
    const version = ++loadVersion.current
    setLoading(true)
    setError('')
    const [appealsResult, sessionsResult, semestersResult] = await Promise.allSettled([
      appealsService.list(),
      officialExamService.getSessions(),
      classService.listSemesters(),
    ])
    if (version !== loadVersion.current) return

    if (appealsResult.status === 'rejected' || sessionsResult.status === 'rejected') {
      setError(
        userMessage(
          appealsResult.status === 'rejected' ? appealsResult.reason : sessionsResult.status === 'rejected' ? sessionsResult.reason : null,
          'Không tải được danh sách phúc khảo hoặc kỳ thi. Vui lòng thử lại.',
        ),
      )
      setLoading(false)
      return
    }

    const loadedAppeals = appealsResult.value
    const loadedSessions = sessionsResult.value
    const loadedSemesters =
      semestersResult.status === 'fulfilled'
        ? sortSemestersNewestFirst(semestersResult.value)
        : []

    setAppeals(loadedAppeals)
    setSessions(loadedSessions)
    setSemesters(loadedSemesters)
    if (!userPickedSemesterRef.current) {
      const currentSemester = pickCurrentSemester(loadedSemesters)
      const hasAppealsInCurrentSemester = currentSemester
        ? groupAppealsByCourse(loadedAppeals, loadedSessions, loadedSemesters).groups.some(
            (group) => group.semesterId === currentSemester.id,
          )
        : false
      setSemesterFilter(
        currentSemester && hasAppealsInCurrentSemester ? currentSemester.id : 'ALL',
      )
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    void Promise.resolve().then(load)
    return () => {
      loadVersion.current += 1
    }
  }, [load])

  const academicProgramOptions = useMemo(
    () => getAcademicProgramFilterOptions(appeals),
    [appeals],
  )

  const programScopedAppeals = useMemo(
    () => appeals.filter((appeal) => matchesAcademicProgram(appeal, academicProgramFilter)),
    [academicProgramFilter, appeals],
  )

  const grouped = useMemo(
    () => groupAppealsByCourse(programScopedAppeals, sessions, semesters),
    [programScopedAppeals, sessions, semesters],
  )

  const semesterScopedGroups = useMemo(
    () =>
      semesterFilter === 'ALL'
        ? grouped.groups
        : grouped.groups.filter((group) => group.semesterId === semesterFilter),
    [grouped.groups, semesterFilter],
  )

  const statusCounts = useMemo(
    () =>
      semesterScopedGroups.reduce(
        (counts, group) => {
          const appealCounts = getAppealCounts(group.appeals)
          if (appealCounts.waitingAssignment > 0) counts.assignment += 1
          if (appealCounts.inGrading > 0) counts.inGrading += 1
          if (appealCounts.waitingUpdate > 0) counts.legacy += 1
          if (
            appealCounts.activeCount > 0 &&
            appealCounts.completed === appealCounts.activeCount
          ) {
            counts.done += 1
          }
          return counts
        },
        { all: semesterScopedGroups.length, assignment: 0, inGrading: 0, legacy: 0, done: 0 },
      ),
    [semesterScopedGroups],
  )

  const filteredGroups = useMemo(() => {
    const normalizedSearch = stripVietnameseDiacritics(search)
    return semesterScopedGroups.filter((group) => {
      const counts = getAppealCounts(group.appeals)
      if (statusFilter === 'ASSIGNMENT' && counts.waitingAssignment === 0) return false
      if (statusFilter === 'IN_GRADING' && counts.inGrading === 0) return false
      if (statusFilter === 'LEGACY' && counts.waitingUpdate === 0) return false
      if (
        statusFilter === 'DONE' &&
        (counts.activeCount === 0 || counts.completed !== counts.activeCount)
      ) {
        return false
      }
      if (!normalizedSearch) return true
      const haystack = stripVietnameseDiacritics(`${group.courseCode} ${group.courseName} ${group.semesterCode}`)
      return haystack.includes(normalizedSearch)
    })
  }, [search, semesterScopedGroups, statusFilter])

  const semesterOptions = useMemo<FilterDropMenuOption[]>(() => {
    const orderedSemesters = sortSemestersNewestFirst(semesters)
    const knownSemesterIds = new Set(orderedSemesters.map((semester) => semester.id))
    const fallbackSemesters = new Map<string, string>()
    for (const group of grouped.groups) {
      if (!knownSemesterIds.has(group.semesterId)) {
        fallbackSemesters.set(group.semesterId, group.semesterCode)
      }
    }
    return [
      { value: 'ALL', label: 'Tất cả học kỳ' },
      ...orderedSemesters.map((semester) => ({
        value: semester.id,
        label: `${semester.code} · ${semester.name}`,
      })),
      ...[...fallbackSemesters]
        .sort((left, right) => right[1].localeCompare(left[1], 'vi', { numeric: true }))
        .map(([id, label]) => ({ value: id, label })),
    ]
  }, [grouped.groups, semesters])

  const semesterWaitingAssignmentCount = semesterScopedGroups.reduce(
    (total, group) => total + getAppealCounts(group.appeals).waitingAssignment,
    0,
  )
  const otherSemesterPendingGroups = useMemo(
    () =>
      semesterFilter === 'ALL'
        ? 0
        : grouped.groups.filter((group) => {
            if (group.semesterId === semesterFilter) return false
            const counts = getAppealCounts(group.appeals)
            return counts.waitingAssignment > 0 || counts.waitingUpdate > 0 || counts.inGrading > 0
          }).length,
    [grouped.groups, semesterFilter],
  )

  return (
    <div className={eoUi.page}>
      {error ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 sm:flex-row sm:items-center sm:justify-between">
          <span>{error}</span>
          <button type="button" className={eoUi.btnOutline} onClick={() => void load()}>
            Thử lại
          </button>
        </div>
      ) : null}

      {grouped.unmatchedAppeals.length > 0 ? (
        <section
          role="status"
          aria-label="Đơn phúc khảo chưa đối chiếu được môn hoặc học kỳ"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                Có {grouped.unmatchedAppeals.length} đơn chưa đối chiếu được môn hoặc học kỳ. Các
                đơn này được tách riêng để tránh phân công nhầm.
              </span>
            </div>
            {grouped.groups.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowUnmatchedDetails((prev) => !prev)}
                aria-expanded={showUnmatchedDetails}
                className="inline-flex shrink-0 items-center gap-1 self-start rounded-lg border border-amber-400/80 bg-white/80 px-2.5 py-1 text-xs font-semibold text-amber-950 transition-colors hover:bg-white sm:self-auto"
              >
                {showUnmatchedDetails ? (
                  <>
                    Thu gọn <ChevronUp className="size-3.5" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    Xem danh sách ({grouped.unmatchedAppeals.length}){' '}
                    <ChevronDown className="size-3.5" aria-hidden="true" />
                  </>
                )}
              </button>
            ) : null}
          </div>
          {showUnmatchedDetails || grouped.groups.length === 0 ? (
            <div className="mt-3 overflow-x-auto rounded-lg border border-amber-200 bg-white">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-amber-200/80 bg-amber-50/70 text-[#5C3A06]">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Sinh viên</th>
                    <th className="px-3 py-2 font-semibold">Đợt thi</th>
                    <th className="px-3 py-2 font-semibold">Trạng thái</th>
                    <th className="px-3 py-2 font-semibold">Ngày gửi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-amber-100 text-[#0F2854]">
                  {grouped.unmatchedAppeals.map((appeal) => (
                    <tr key={appeal.id}>
                      <td className="px-3 py-2 font-semibold">
                        {[appeal.studentCode, appeal.studentName].filter(Boolean).join(' · ') ||
                          appeal.studentId}
                      </td>
                      <td className="px-3 py-2 text-[#314D70]">
                        {appeal.sessionTitle || appeal.sessionId || 'Không xác định'}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className={eoUi.pillWarning}>
                          {formatAppealStatusLabel(appeal.status)}
                        </span>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap text-[#526D8F] tabular-nums">
                        {formatAppealCreatedAt(appeal.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className={eoUi.card} aria-label="Tìm và lọc môn học có đơn phúc khảo">
        <div className={cn(eoUi.cardHeader, 'space-y-3')}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className={eoUi.contentPageIconWrap}>
                  <BookOpenCheck className={eoUi.contentPageIcon} aria-hidden="true" />
                </span>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <h2 className={eoUi.contentPageTitle}>Phúc khảo theo môn học</h2>
                  <span className={eoUi.contentPagePill}>
                    {statusCounts.all} môn · {semesterWaitingAssignmentCount} đơn chờ phân công
                  </span>
                </div>
              </div>
              <p className={eoUi.contentPageSubtitle}>
                Chọn môn để xem danh sách sinh viên và phân công giảng viên chấm lại.
              </p>
            </div>
            <button
              type="button"
              className={cn(eoUi.contentPageActionOutline, 'shrink-0 self-start sm:self-auto')}
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} aria-hidden="true" />
              <span className="hidden sm:inline">Làm mới</span>
              <span className="sr-only sm:hidden">Làm mới danh sách</span>
            </button>
          </div>
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
            <label className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#314D70]" aria-hidden="true" />
              <span className="sr-only">Tìm mã môn hoặc tên môn</span>
              <input
                className={cn(eoUi.inputField, 'pl-9')}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Tìm mã môn hoặc tên môn..."
              />
            </label>
            <FilterDropMenu
              label="Lọc theo học kỳ"
              value={semesterFilter}
              options={semesterOptions}
              onChange={(nextSemester) => {
                userPickedSemesterRef.current = true
                setSemesterFilter(nextSemester)
                setStatusFilter('ALL')
              }}
              className="w-full shrink-0 sm:w-56"
              matchTriggerWidth
              followTrigger
              wrapOptions
              buttonClassName={eoUi.filterButton}
            />
            {academicProgramOptions.length > 1 ? (
              <FilterDropMenu
                label="Lọc theo ngành"
                value={academicProgramFilter}
                options={academicProgramOptions}
                onChange={(nextProgramId) => {
                  setAcademicProgramFilter(nextProgramId)
                  setStatusFilter('ALL')
                }}
                className="w-full shrink-0 sm:w-60"
                matchTriggerWidth
                followTrigger
                wrapOptions
                buttonClassName={eoUi.filterButton}
              />
            ) : null}
          </div>
        </div>
        <div className="space-y-2 border-b border-[#CBD8E6] bg-white px-4 py-3 sm:px-5">
          <StatusTabs
            label="Lọc trạng thái phúc khảo"
            value={statusFilter}
            onChange={setStatusFilter}
            variant="tabs"
            options={[
              {
                value: 'ALL',
                label: 'Tất cả',
                count: statusCounts.all,
                dotClass: COURSE_STATUS_TAB_DOT_CLASSES.ALL,
              },
              {
                value: 'ASSIGNMENT',
                label: 'Chờ phân công',
                count: statusCounts.assignment,
                dotClass: COURSE_STATUS_TAB_DOT_CLASSES.ASSIGNMENT,
              },
              {
                value: 'IN_GRADING',
                label: 'Đang chấm lại',
                count: statusCounts.inGrading,
                dotClass: COURSE_STATUS_TAB_DOT_CLASSES.IN_GRADING,
              },
              ...(statusCounts.legacy > 0 || statusFilter === 'LEGACY'
                ? [
                    {
                      value: 'LEGACY' as const,
                      label: 'Đơn cũ chờ cập nhật',
                      count: statusCounts.legacy,
                      dotClass: COURSE_STATUS_TAB_DOT_CLASSES.LEGACY,
                    },
                  ]
                : []),
              {
                value: 'DONE',
                label: 'Đã hoàn tất',
                count: statusCounts.done,
                dotClass: COURSE_STATUS_TAB_DOT_CLASSES.DONE,
              },
            ]}
          />
          <p className="text-xs text-[#526D8F]">
            Số đếm là số môn; một môn có thể xuất hiện ở nhiều trạng thái.
          </p>
          {otherSemesterPendingGroups > 0 ? (
            <p role="status" className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[#526D8F]">
              Còn {otherSemesterPendingGroups} môn có đơn cần xử lý ở học kỳ khác.
              <button
                type="button"
                onClick={() => {
                  userPickedSemesterRef.current = true
                  setSemesterFilter('ALL')
                  setStatusFilter('ALL')
                }}
                className="font-semibold text-[#1C4D8D] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
              >
                Xem tất cả học kỳ
              </button>
            </p>
          ) : null}
        </div>
      </section>

      {loading ? <ExamCardsSkeleton count={4} label="Đang tải danh sách môn học" /> : null}
      {!loading && !error && filteredGroups.length === 0 ? (
        <EmptyState
          icon={BookOpenCheck}
          title={
            grouped.groups.length === 0
              ? grouped.unmatchedAppeals.length > 0
                ? 'Chưa có môn học nào khớp với đơn phúc khảo'
                : 'Chưa có đơn phúc khảo'
              : 'Không tìm thấy môn phù hợp'
          }
          description={
            grouped.groups.length === 0
              ? grouped.unmatchedAppeals.length > 0
                ? 'Toàn bộ đơn hiện có đang nằm trong danh sách chưa đối chiếu môn hoặc học kỳ phía trên.'
                : 'Các môn có đơn mới sẽ xuất hiện tại đây.'
              : 'Thử đổi từ khóa hoặc bộ lọc để xem thêm môn học.'
          }
          compact
        />
      ) : null}
      {!loading && !error && filteredGroups.length > 0 ? (
        <section className={cn(eoUi.cardGridWell, 'grid grid-cols-1 gap-3.5 rounded-2xl sm:grid-cols-2 xl:grid-cols-3')} aria-label="Danh sách môn học có đơn phúc khảo">
          {filteredGroups.map((group) => <CourseCard key={group.key} group={group} />)}
        </section>
      ) : null}
    </div>
  )
}
