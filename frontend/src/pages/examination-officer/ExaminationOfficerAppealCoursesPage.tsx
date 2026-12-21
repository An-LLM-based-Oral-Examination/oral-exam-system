import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, BookOpenCheck, ChevronDown, ChevronUp, RefreshCw, Search, TriangleAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { EmptyState } from '@/components/common/EmptyState'
import { ExamCardsSkeleton } from '@/components/examination-officer/PortalVipPrimitives'
import { eoUi } from '@/components/examination-officer/eoUi'
import { stripVietnameseDiacritics } from '@/components/examination-officer/eoMotion'
import { appealsService } from '@/services/appeals.service'
import { classService } from '@/services/class.service'
import { officialExamService } from '@/services/officialExam.service'
import type { Appeal } from '@/types/appeal.types'
import type { SemesterOption } from '@/types/class.types'
import type { OfficialExamSession } from '@/types/officialExam.types'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'
import { groupAppealsByCourse, isCancelledAppeal, normalizeAppealStatus } from './eoAppealHelpers'

type CourseStatusFilter = 'ALL' | 'ASSIGNMENT' | 'IN_GRADING' | 'LEGACY' | 'DONE'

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
  const assigned = activeAppeals.filter((appeal) =>
    ['ASSIGNED_TO_LECTURER', 'REGRADED_BY_LECTURER', 'APPROVED', 'REJECTED'].includes(
      normalizeAppealStatus(appeal.status),
    ),
  ).length
  const inGrading = activeAppeals.filter(
    (appeal) => normalizeAppealStatus(appeal.status) === 'ASSIGNED_TO_LECTURER',
  ).length
  return {
    activeCount: activeAppeals.length,
    cancelledCount: appeals.length - activeAppeals.length,
    waitingAssignment,
    waitingUpdate,
    assigned,
    inGrading,
  }
}

function CourseCard({ group }: { group: ReturnType<typeof groupAppealsByCourse>['groups'][number] }) {
  const counts = getAppealCounts(group.appeals)
  const progress = counts.activeCount > 0 ? Math.round((counts.assigned / counts.activeCount) * 100) : 0
  const badge =
    counts.waitingAssignment > 0
      ? { label: `Chờ phân: ${counts.waitingAssignment}`, className: eoUi.pillWarning }
      : counts.waitingUpdate > 0
        ? { label: `Đơn cũ chờ cập nhật: ${counts.waitingUpdate}`, className: eoUi.pillBrand }
        : counts.activeCount === 0
          ? { label: `Đã hủy: ${counts.cancelledCount}`, className: eoUi.pillDanger }
          : counts.inGrading > 0
            ? { label: `Đang chấm lại: ${counts.inGrading}`, className: eoUi.pillBrand }
            : { label: 'Đã xong', className: eoUi.pillSuccess }

  return (
    <Link
      to={`/examination-officer/appeals/courses/${encodeURIComponent(group.courseId)}?semesterId=${encodeURIComponent(group.semesterId)}`}
      className={cn(eoUi.subCardInteractive, 'group flex min-h-48 flex-col p-4 sm:p-5')}
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <span className={eoUi.pillBrand}>
            {group.courseCode} · {group.semesterCode}
          </span>
          <span className={cn(badge.className, 'shrink-0')}>{badge.label}</span>
        </div>
        <h3 className="mt-3 line-clamp-2 min-h-[2.75rem] text-base leading-snug font-bold text-[#0F2854]">
          {group.courseName}
        </h3>
      </div>
      <div className="mt-auto pt-3">
        <p className="text-xs font-medium text-[#314D70]">
          {counts.activeCount === 0 ? `${counts.cancelledCount} đơn đã hủy` : `Đã phân công ${counts.assigned} / ${counts.activeCount} đơn`}
        </p>
        {counts.activeCount > 0 ? <div
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#DDEAF7]"
          role="progressbar"
          aria-label={`Tiến độ phân công ${group.courseCode}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
        >
          <div
            className="h-full rounded-full bg-[#3478BD] transition-[width] duration-300 motion-reduce:transition-none"
            style={{ width: `${progress}%` }}
          />
        </div> : null}
        <div className="mt-4 flex items-center justify-between border-t border-[#D6E4F2] pt-3 text-sm font-semibold text-[#1C4D8D]">
          <span>{counts.waitingAssignment > 0 ? 'Phân công chấm lại' : 'Xem danh sách đơn'}</span>
          <ArrowRight className={cn('size-4', eoUi.arrowGlide)} aria-hidden="true" />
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

    setAppeals(appealsResult.value)
    setSessions(sessionsResult.value)
    setSemesters(semestersResult.status === 'fulfilled' ? semestersResult.value : [])
    setLoading(false)
  }, [])

  useEffect(() => {
    void Promise.resolve().then(load)
    return () => {
      loadVersion.current += 1
    }
  }, [load])

  const grouped = useMemo(() => groupAppealsByCourse(appeals, sessions, semesters), [appeals, sessions, semesters])

  const filteredGroups = useMemo(() => {
    const normalizedSearch = stripVietnameseDiacritics(search)
    return grouped.groups.filter((group) => {
      if (semesterFilter !== 'ALL' && group.semesterId !== semesterFilter) return false
      const counts = getAppealCounts(group.appeals)
      if (statusFilter === 'ASSIGNMENT' && counts.waitingAssignment === 0) return false
      if (
        statusFilter === 'IN_GRADING' &&
        (counts.waitingAssignment > 0 || counts.waitingUpdate > 0 || counts.inGrading === 0)
      ) {
        return false
      }
      if (statusFilter === 'LEGACY' && counts.waitingUpdate === 0) return false
      if (
        statusFilter === 'DONE' &&
        (counts.waitingAssignment > 0 || counts.waitingUpdate > 0 || counts.inGrading > 0)
      ) {
        return false
      }
      if (!normalizedSearch) return true
      const haystack = stripVietnameseDiacritics(`${group.courseCode} ${group.courseName} ${group.semesterCode}`)
      return haystack.includes(normalizedSearch)
    })
  }, [grouped.groups, search, semesterFilter, statusFilter])

  const semesterOptions = useMemo(() => {
    const options = new Map(semesters.map((semester) => [semester.id, semester.code || semester.name]))
    for (const group of grouped.groups) {
      if (!options.has(group.semesterId)) options.set(group.semesterId, group.semesterCode)
    }
    return [...options].sort((left, right) => left[1].localeCompare(right[1]))
  }, [grouped.groups, semesters])

  const totalWaitingAssignment = grouped.groups.reduce(
    (total, group) => total + getAppealCounts(group.appeals).waitingAssignment,
    0,
  )
  const totalWaitingUpdate = grouped.groups.reduce(
    (total, group) => total + getAppealCounts(group.appeals).waitingUpdate,
    0,
  )

  return (
    <div className={eoUi.page}>
      <header className={eoUi.pageHeader}>
        <div className="min-w-0">
          <h2 className={eoUi.pageTitle}>Phúc khảo theo môn học</h2>
          <p className={eoUi.pageSubtitle}>Chọn môn để xem danh sách sinh viên và phân công giảng viên chấm lại.</p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <span className={eoUi.bannerPill}>{grouped.groups.length} môn · {totalWaitingAssignment} chờ phân công</span>
          <button type="button" className={eoUi.bannerBtnOutline} onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} aria-hidden="true" />
            <span className="hidden sm:inline">Làm mới</span>
            <span className="sr-only sm:hidden">Làm mới danh sách</span>
          </button>
        </div>
      </header>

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

      <section aria-label="Tìm và lọc môn học" className="flex flex-col gap-3 rounded-2xl border-[1.5px] border-[#6392C4] bg-white p-3.5 shadow-[0_4px_14px_-6px_rgba(15,40,84,0.12)] sm:flex-row sm:items-center sm:p-4">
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
        <label className="w-full sm:w-52">
          <span className="sr-only">Lọc theo học kỳ</span>
          <select className={eoUi.selectField} value={semesterFilter} onChange={(event) => setSemesterFilter(event.target.value)}>
            <option value="ALL">Tất cả học kỳ</option>
            {semesterOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc trạng thái phúc khảo">
          {([
            ['ALL', 'Tất cả'],
            ['ASSIGNMENT', 'Chờ phân'],
            ['IN_GRADING', 'Đang chấm lại'],
            ...(totalWaitingUpdate > 0 || statusFilter === 'LEGACY'
              ? ([['LEGACY', 'Đơn cũ chờ cập nhật']] as const)
              : []),
            ['DONE', 'Đã xong'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={statusFilter === value}
              onClick={() => setStatusFilter(value)}
              className={cn(
                'min-h-9 rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
                statusFilter === value
                  ? 'border-[#1C4D8D] bg-[#E4F2FC] text-[#0F2854]'
                  : 'border-[#7EAAD6] bg-white text-[#2B476B] hover:border-[#1C4D8D] hover:bg-[#F3F8FD]',
              )}
            >
              {label}
            </button>
          ))}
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
