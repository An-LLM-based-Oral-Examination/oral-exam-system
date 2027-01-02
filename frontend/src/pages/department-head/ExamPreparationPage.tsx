import { notifyLoadFailure } from '@/components/common/usePageRefresh'
import { useEffect, useState } from 'react'
import { ArrowRight, CalendarDays, Database, FileCheck2 } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { useWorkspaceNavigation } from '@/components/layout/WorkspaceNavigation'
import { useSearchInput } from '@/hooks/useSearchInput'
import { SectionHeader } from '@/design/ui'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { SearchField } from '@/components/common/SearchField'
import { StatusTabs } from '@/components/common/StatusTabs'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { DividedList } from '@/components/common/DividedList'
import { RowListPagination } from '@/components/common/ListPagination'
import { ProgressBar } from '@/components/common/ProgressBar'
import {
  ExamLoadError,
  ExamRefreshButton,
  ExamStatusBadge,
} from '@/components/official-exams/ExamPreparationShared'
import { examPreparationService } from '@/services/examPreparation.service'
import { officialExamService } from '@/services/officialExam.service'
import { classService } from '@/services/class.service'
import { courseCloService } from '@/services/courseClo.service'
import { pickCurrentSemester } from '@/lib/semester'
import {
  EXAM_PREPARATION_PATH,
  preparationDate,
  preparationError,
  getHandedOverSetIds,
  departmentPreparationStatus,
  preparationMatches as matchesTab,
} from '@/lib/examPreparation'
import type { ExamPreparation } from '@/types/examPreparation.types'
import type { OfficialExamSession } from '@/types/officialExam.types'
import type { SemesterOption } from '@/types/class.types'
import type { ManagedCloCourse } from '@/types/courseClo.types'
import { CourseExamSetBankPanel } from '@/components/official-exams/CourseExamSetBankPanel'
import { lecturerAssignmentService } from '@/services/lecturerAssignment.service'
import { ArrowLeft } from 'lucide-react'
import { CourseBankCurationPanel } from '@/components/official-exams/CourseBankCurationPanel'

const filters = [
  { value: 'REQUESTED', label: 'Chưa phân công', dotClass: 'bg-[#d99a10]' },
  { value: 'PREPARING', label: 'Đang chuẩn bị', dotClass: 'bg-[#4988C4]' },
  { value: 'HANDED_OVER', label: 'Đã bàn giao', dotClass: 'bg-[#16836a]' },
  { value: '', label: 'Tất cả', dotClass: 'bg-[#4988C4]' },
]

interface PageData {
  preparations: ExamPreparation[]
  sessions: OfficialExamSession[]
  semesters: SemesterOption[]
  courses: ManagedCloCourse[]
}
export function ExamPreparationPage() {
  const setPreparation = useWorkspaceNavigation()?.setPreparation
  const { user } = useAuth()
  const allowed = user?.role === 'DepartmentHead'
  const [params, setParams] = useSearchParams()
  const curating = params.get('view') === 'curation'
  const activeView = curating || params.get('view') === 'bank' ? 'bank' : 'preparations'

  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!allowed || activeView !== 'preparations') return
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [activeView, allowed])
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState<{ revision: number; data?: PageData; error?: string }>()
  const search = useSearchInput((query) => change('q', query), params.get('q') ?? '')
  function change(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value || key === 'status') next.set(key, value)
    else next.delete(key)
    next.delete('page')
    setParams(next, { replace: true })
  }
  function switchView(view: 'preparations' | 'bank') {
    const next = new URLSearchParams(params)
    if (view === 'preparations') next.delete('view')
    else next.set('view', view)
    setParams(next, { replace: true })
  }
  useEffect(() => {
    if (!allowed || activeView !== 'preparations') return
    const controller = new AbortController()
    void Promise.all([
      examPreparationService.list(undefined, controller.signal),
      officialExamService.getSessions({}, controller.signal),
      classService.listSemesters(),
      courseCloService.getManagedCourses(),
    ])
      .then(([preparations, sessions, semesters, courses]) => {
        if (!controller.signal.aborted)
          setResult({ revision, data: { preparations, sessions, semesters, courses } })
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        notifyLoadFailure()
        setResult(current => ({ revision, data: current?.data, error: preparationError(error) }))
      })
    return () => controller.abort()
  }, [activeView, allowed, revision])
  const loading = result?.revision !== revision
  const data = result?.data
  const requestedSemester = params.get('semester')
  const hasRequestedSemester = Boolean(
    requestedSemester && data?.semesters.some((s) => s.id === requestedSemester),
  )
  const semesterId = hasRequestedSemester
    ? (requestedSemester ?? '')
    : (pickCurrentSemester(data?.semesters ?? [])?.id ?? '')
  const courseId = params.get('course') ?? ''
  const rawStatus = params.get('status')
  const requestedStatus = rawStatus === 'CONFIGURED' ? 'REQUESTED' : rawStatus
  const status = requestedStatus === 'READY_FOR_HANDOVER'
    ? 'PREPARING'
    : filters.find((item) => item.value === requestedStatus)?.value ?? filters[0].value
  const termRows = (data?.preparations ?? []).filter((p) => p.semesterId === semesterId)
  useEffect(() => {
    if (!allowed || activeView !== 'preparations' || !data) return
    setPreparation?.(
      data.preparations.filter(
        (p) =>
          p.semesterId === semesterId &&
          departmentPreparationStatus(p) !== 'HANDED_OVER',
      ).length,
    )
  }, [activeView, allowed, data, setPreparation, semesterId])
  if (!allowed) return <ExamLoadError message="Bạn không có quyền quản lý chuẩn bị đề thi." />
  const courseRows = termRows.filter(
    (p) =>
      (!courseId || p.courseId === courseId) &&
      `${p.title} ${p.courseCode} ${data?.courses.find((c) => c.id === p.courseId)?.name ?? ''}`
        .toLocaleLowerCase('vi-VN')
        .includes(search.query.toLocaleLowerCase('vi-VN')),
  )
  const rows = courseRows.filter((p) => matchesTab(p, status))
  const pageCount = Math.max(1, Math.ceil(rows.length / 8))
  const page = Math.min(Math.max(1, Math.trunc(Number(params.get('page')) || 1)), pageCount)
  const courseOptions = (data?.courses ?? [])
    .filter((c) => termRows.some((p) => p.courseId === c.id))
    .map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))
  return (
    <div className="min-w-0 space-y-4">
      {activeView === 'bank' ? (
        <div id="dh-exam-panel-bank" className="eo-panel-swap">
          {curating ? (
            <div className="space-y-3">
              <button type="button" className={ds.outlineButton} onClick={() => switchView('bank')}>
                <ArrowLeft className="size-4" /> Về ngân hàng đề
              </button>
              <CourseBankCurationPanel courses={data?.courses} />
            </div>
          ) : (
            <DepartmentExamBank />
          )}
        </div>
      ) : (
        <section id="dh-exam-panel-preparations" className={cn(ds.section, 'eo-panel-swap')}>
          <SectionHeader
            icon={FileCheck2}
            title="Chuẩn bị đề thi"
            badge={`${termRows.length} yêu cầu`}
            hint="Cấu hình khung đề, phân công soạn đề và bàn giao cho Khảo thí."
            action={
              <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
                <FilterDropMenu
                  label="Học kỳ"
                  value={semesterId}
                  options={(data?.semesters ?? []).map((s) => ({ value: s.id, label: s.name }))}
                  onChange={(v) => {
                    const next = new URLSearchParams(params)
                    next.set('semester', v)
                    next.delete('course')
                    next.delete('page')
                    setParams(next, { replace: true })
                  }}
                  className={ds.filterSemester}
                  menuMinWidth={0}
                  disabled={loading}
                />
                <FilterDropMenu
                  label="Tất cả môn"
                  value={courseId}
                  options={[{ value: '', label: 'Tất cả môn' }, ...courseOptions]}
                  onChange={(v) => change('course', v)}
                  className={ds.filterCourse}
                  menuMinWidth={0}
                  wrapOptions
                  disabled={loading}
                />
                <div className={cn('relative', ds.searchControl)}>
                  <SearchField
                    aria-label="Tìm kỳ thi"
                    placeholder="Tìm kỳ thi, môn học..."
                    value={search.draft}
                    onChange={(e) => search.change(e.target.value)}
                    onKeyDown={search.onKeyDown}
                  />
                </div>
                <ExamRefreshButton onClick={() => setRevision((n) => n + 1)} busy={loading} />
              </div>
            }
          />
          <div className="bg-white px-4 pt-2 sm:px-5">
            <StatusTabs
              label="Trạng thái chuẩn bị đề"
              value={status}
              options={filters.map((f) => ({
                ...f,
                count: courseRows.filter((p) => matchesTab(p, f.value)).length,
              }))}
              onChange={(v) => change('status', v)}
            />
          </div>
          {loading ? (
            <LoadingState />
          ) : result?.error && !data ? (
            <div className="p-5">
              <EmptyState compact title="Chưa thể hiển thị dữ liệu" />
            </div>
          ) : !rows.length ? (
            <div className="p-5">
              <EmptyState
                icon={FileCheck2}
                title={termRows.length ? 'Chưa có yêu cầu phù hợp' : 'Chưa có yêu cầu chuẩn bị đề'}
                description={
                  termRows.length
                    ? 'Thử đổi bộ lọc hoặc nội dung tìm kiếm.'
                    : 'Yêu cầu chuẩn bị đề do Khảo thí gửi sẽ xuất hiện tại đây.'
                }
              />
            </div>
          ) : (
            <>
              <DividedList as="div" className={cn(ds.rowList, '@container')}>
                {rows.slice((page - 1) * 8, page * 8).map((item) => {
                  const session = data?.sessions.find((s) => s.id === item.sessionId)
                  const delivered = Math.max(item.handedOverSetCount, getHandedOverSetIds(item).size)
                  const stage = departmentPreparationStatus(item)
                  const finished = stage === 'HANDED_OVER'
                  // OFFICIAL includes sets already handed over. Only count pending delivery here.
                  const approved = finished ? delivered : (item.assignments ?? [])
                    .filter((assignment) => assignment.structureId === item.examStructureId)
                    .reduce((sum, assignment) => sum + Math.max(0, assignment.approved - assignment.handedOver), 0)
                  const late = !finished && Date.parse(item.deadline) < now
                  return (
                    <Link
                      key={item.id}
                      to={`${EXAM_PREPARATION_PATH}/${item.sessionId}`}
                      state={{ backTo: `${EXAM_PREPARATION_PATH}?${params.toString()}` }}
                      className={cn(
                        ds.dividedListRow,
                        ds.listRowHover,
                        'grid min-w-0 items-center gap-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1C4D8D] @lg:grid-cols-2 @lg:gap-x-5 @min-[54rem]:grid-cols-[minmax(0,1fr)_11rem_clamp(10rem,17cqw,13rem)_max-content] @min-[68rem]:gap-x-7',
                      )}
                    >
                      <div className="min-w-0 @lg:col-span-2 @min-[54rem]:col-span-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[#1C4D8D]">
                            {item.courseCode}
                          </span>
                          <ExamStatusBadge status={stage} preparation />
                          {late && <span className={ds.dangerChip}>Đã quá hạn</span>}
                        </div>
                        <h3 className="mt-1 text-base font-bold wrap-anywhere text-[#0F2854]">
                          {item.title}
                        </h3>
                        <p className="mt-1 text-xs wrap-anywhere text-[#1E3A5F]">
                          {data?.courses.find((c) => c.id === item.courseId)?.name ??
                            item.courseCode}{' '}
                          · {item.semesterCode}
                          {session &&
                            (session.examAttemptType === 'RE' ? ' · Thi lại' : ' · Cuối kỳ')}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-[#1E3A5F]">Hạn bàn giao</p>
                        <p
                          className={cn(
                            'mt-1 text-sm font-semibold',
                            late ? 'text-[#9f1239]' : 'text-[#0F2854]',
                          )}
                        >
                          <CalendarDays className="mr-1 inline size-3.5" />
                          {preparationDate(item.deadline)}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="mb-2 flex flex-wrap items-center justify-between gap-1 text-xs font-semibold text-[#1E3A5F]">
                          {finished ? 'Đã bàn giao' : 'Đã duyệt'}
                          <strong className="text-sm text-[#0F2854] tabular-nums">
                            {approved}/{item.requiredSetCount} bộ
                          </strong>
                        </p>
                        <ProgressBar
                          value={approved}
                          max={Math.max(1, item.requiredSetCount)}
                          aria-label={`Tiến độ ${item.title}`}
                        />
                      </div>
                      <span
                        className={cn(
                          ds.outlineButton,
                          ds.listRowAction,
                          'justify-self-end @lg:col-span-2 @min-[54rem]:col-span-1',
                        )}
                      >
                        Chi tiết
                        <ArrowRight className="size-3.5" aria-hidden="true" />
                      </span>
                    </Link>
                  )
                })}
              </DividedList>
              {pageCount > 1 && (
                <RowListPagination
                  label="Phân trang yêu cầu chuẩn bị đề"
                  page={page}
                  pageCount={pageCount}
                  onPageChange={(n) => {
                    const next = new URLSearchParams(params)
                    next.set('page', String(n))
                    setParams(next, { replace: true })
                  }}
                />
              )}
            </>
          )}
        </section>
      )}
    </div>
  )
}

function DepartmentExamBank() {
  const [params, setParams] = useSearchParams()
  const [revision, setRevision] = useState(0)
  const [courses, setCourses] = useState<ManagedCloCourse[]>()
  const [offerings, setOfferings] =
    useState<Awaited<ReturnType<typeof lecturerAssignmentService.offerings>>>()
  const [error, setError] = useState('')
  const [offeringError, setOfferingError] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void courseCloService
      .getManagedCourses()
      .then((rows) => {
        if (!signal.aborted)
          setCourses([...rows].sort((a, b) => a.code.localeCompare(b.code, 'vi')))
      })
      .catch(() => {
        if (!signal.aborted) setError('Không tải được danh sách môn học.')
      })
    void lecturerAssignmentService
      .offerings(signal)
      .then((rows) => {
        if (!signal.aborted) setOfferings(rows)
      })
      .catch(() => {
        if (!signal.aborted) setOfferingError(true)
      })
    return () => controller.abort()
  }, [revision])

  function retry() {
    setError('')
    setOfferingError(false)
    setRevision((value) => value + 1)
  }
  if (error) return (
    <section className={ds.section}>
      <SectionHeader icon={Database} title="Ngân hàng đề" />
      <div className="p-4"><ExamLoadError message={error} onRetry={retry} /></div>
    </section>
  )
  if (!courses) return <LoadingState label="Đang tải danh sách môn học…" />
  const requested = params.get('bankCourse')
  const course = courses.find((row) => row.id === requested) ?? (requested ? undefined : courses[0])
  if (!courses.length) return <EmptyState icon={Database} title="Chưa có môn học được phân công" />
  return (
      <CourseExamSetBankPanel
        offeringError={offeringError && (
          <div className="p-4">
            <ExamLoadError message="Không tải được phân công giảng viên của môn học." onRetry={retry} />
          </div>
        )}
        courseId={requested ? (course?.id ?? '') : ''}
        courseCode={course?.code ?? ''}
        courses={courses.map((row) => ({
          ...row,
          offeringIds: offerings
            ?.filter((o) => o.courseId === row.id && o.isOfferingEnabled)
            .map((o) => o.courseOfferingId),
        }))}
        pendingQueue={params.get('queue') === 'pending'}
        offeringsLoading={!offerings && !offeringError}
        detailId={params.get('request') ?? ''}
        onDetail={(id) => {
          const next = new URLSearchParams(params)
          if (id) next.set('request', id)
          else next.delete('request')
          setParams(next, { replace: !id })
        }}
      />
  )
}
