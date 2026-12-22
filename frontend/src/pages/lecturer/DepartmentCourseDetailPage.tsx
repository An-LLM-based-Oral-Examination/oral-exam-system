import { ConfirmDialog } from '@/design/ConfirmDialog'
import { examPreparationService } from '@/services/examPreparation.service'
import type { ExamPreparation } from '@/types/examPreparation.types'
import { distributionDescription } from '@/lib/examDistribution'
import { DialogScope } from '@/design/DialogContext'
import { BackLink } from '@/components/common/BackLink'
import { useCallback, useContext, useEffect, useRef, useState, type MutableRefObject } from 'react'
import {
  BookOpen,
  BookOpenCheck,
  FileStack,
  GraduationCap,
  Layers,
  Settings2,
  Tag,
  UsersRound,
} from 'lucide-react'
import { EXAM_PREPARATION_PATH } from '@/lib/examPreparation'
import { UNSAFE_DataRouterContext, useBlocker, Navigate, useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom'
import { classService } from '@/services/class.service'
import { courseCodeTone } from '@/lib/courseCodeTone'
import { pickCurrentSemester } from '@/lib/semester'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { CourseQuestionTypesPanel } from '@/components/official-exams/CourseQuestionTypesPanel'
import { CourseBlueprintList } from '@/components/official-exams/OfficialBlueprintEditorPanel'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import DepartmentCourseClosPage from '@/pages/lecturer/DepartmentCourseClosPage'
import { DepartmentLecturerAssignmentPage } from '@/pages/lecturer/DepartmentLecturerAssignmentPage'
import { CourseConfigurationDialog } from '@/pages/lecturer/CourseConfigurationDialog'
import { ROUTE_PATHS } from '@/routes/routePaths'
import { courseCloService } from '@/services/courseClo.service'
import { lecturerAssignmentService } from '@/services/lecturerAssignment.service'
import type { ManagedCloCourse } from '@/types/courseClo.types'
import type { AssignmentOffering } from '@/types/lecturerAssignment.types'

const tabs = [
  { id: 'lecturers', label: 'Phân công', icon: UsersRound },
  { id: 'clos', label: 'Chuẩn đầu ra', icon: BookOpenCheck },
  { id: 'question-types', label: 'Loại câu hỏi', icon: Tag },
  { id: 'blueprint', label: 'Khung đề', icon: FileStack },
] as const

type DepartmentCourseTabId = (typeof tabs)[number]['id']

function resolveCourseTab(value: string | null): DepartmentCourseTabId {
  return tabs.some((item) => item.id === value) ? (value as DepartmentCourseTabId) : 'lecturers'
}

function BlueprintLeaveBlocker({
  when,
  bypassRef,
  onLeaveConfirmed,
}: {
  when: boolean
  bypassRef: MutableRefObject<boolean>
  onLeaveConfirmed: () => void
}) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (bypassRef.current) {
      bypassRef.current = false
      return false
    }
    return (
      when &&
      (currentLocation.pathname !== nextLocation.pathname ||
        currentLocation.search !== nextLocation.search)
    )
  })

  if (blocker.state !== 'blocked') return null

  return (
    <ConfirmDialog
      variant="calm"
      tone="warning"
      eyebrow="Cảnh báo thay đổi chưa lưu"
      title="Rời khỏi trình sửa Khung đề?"
      message="Khung đề có thay đổi chưa lưu. Bạn có chắc muốn chuyển trang và bỏ các thay đổi này?"
      confirmLabel="Bỏ thay đổi"
      cancelLabel="Ở lại chỉnh sửa"
      onConfirm={() => {
        onLeaveConfirmed()
        blocker.proceed()
      }}
      onCancel={() => blocker.reset()}
    />
  )
}

export default function DepartmentCourseDetailPage() {
  const { courseId } = useParams()
  const [params] = useSearchParams()
  if (courseId && params.get('tab') === 'exam-bank') {
    const query = new URLSearchParams({ view: 'bank', bankCourse: courseId })
    return <Navigate replace to={EXAM_PREPARATION_PATH + '?' + query} />
  }
  return <CourseDetail />
}

function CourseDetail() {
  const { courseId = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const hasDataRouter = Boolean(useContext(UNSAFE_DataRouterContext))
  const tab = resolveCourseTab(searchParams.get('tab'))
  const bypassLeaveBlockRef = useRef(false)
  const sessionId = tab === 'blueprint' ? searchParams.get('sessionId') : null
  const [request, setRequest] = useState<ExamPreparation>()
  useEffect(() => {
    if (!sessionId) return
    const controller = new AbortController()
    void examPreparationService
      .list(sessionId, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) {
          setRequest(items.find((p) => p.sessionId === sessionId && p.courseId === courseId))
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setRequest(undefined)
      })
    return () => controller.abort()
  }, [sessionId, courseId])
  const [configurationOpen, setConfigurationOpen] = useState(false)
  const [courseReload, setCourseReload] = useState(0)
  const [termReload, setTermReload] = useState(0)
  const [result, setResult] = useState<{ id: string; course?: ManagedCloCourse; error?: string }>()
  const [termResult, setTermResult] = useState<{
    id: string
    offerings: AssignmentOffering[]
    error?: string
  }>()
  const [assignmentRevision, setAssignmentRevision] = useState(0)
  const [assignmentSummary, setAssignmentSummary] = useState<{ key: string; count: number }>()
  const [cloSummary, setCloSummary] = useState<{ key: string; active: number; total: number }>()
  const detail = result?.id === courseId ? result : undefined
  const managedCourseId = detail?.course?.id
  const offerings = termResult?.id === courseId ? termResult.offerings : undefined
  const termError = termResult?.id === courseId ? (termResult.error ?? '') : ''
  const offeringsLoading = Boolean(managedCourseId && termResult?.id !== courseId)
  const { state } = useLocation()
  const requestedSemester = searchParams.get('semester')
  const semester =
    offerings?.find((offering) => offering.semesterId === requestedSemester) ?? offerings?.[0]
  const semesterId = semester?.semesterId
  const assignmentKey = `${courseId}:${semesterId}:${assignmentRevision}`
  const cloKey = courseId
  const updateCloSummary = useCallback(
    (active: number, total: number) => {
      setCloSummary({ key: cloKey, active, total })
    },
    [cloKey],
  )
  const updateAssignmentCount = useCallback(
    (count: number) => {
      setAssignmentSummary({ key: assignmentKey, count })
    },
    [assignmentKey],
  )
  const rosterVisible = tab === 'lecturers'
  const closVisible = tab === 'clos'

  useEffect(() => {
    let active = true
    void courseCloService
      .getManagedCourses()
      .then((courses) => {
        if (active)
          setResult({ id: courseId, course: courses.find((course) => course.id === courseId) })
      })
      .catch((failure) => {
        if (active)
          setResult({
            id: courseId,
            error: userMessage(failure, 'Không tải được thông tin môn học.'),
          })
      })
    return () => {
      active = false
    }
  }, [courseId, courseReload])

  useEffect(() => {
    if (!managedCourseId) return
    const controller = new AbortController()
    void Promise.all([
      lecturerAssignmentService.offerings(controller.signal),
      classService.listSemesters().catch(() => []),
    ])
      .then(([offerings, terms]) => {
        const enabled = offerings.filter(
          (row) => row.courseId === managedCourseId && row.isOfferingEnabled,
        )
        const current = pickCurrentSemester(
          terms.filter((term) => enabled.some((row) => row.semesterId === term.id)),
        )
        if (controller.signal.aborted) return
        setTermResult({
          id: managedCourseId,
          offerings: enabled.sort(
            (a, b) => Number(b.semesterId === current?.id) - Number(a.semesterId === current?.id),
          ),
        })
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setTermResult({
            id: managedCourseId,
            offerings: [],
            error: userMessage(failure, 'Không tải được danh sách học kỳ mở môn.'),
          })
        }
      })
    return () => controller.abort()
  }, [managedCourseId, termReload])

  useEffect(() => {
    if (!offerings || !semesterId) return
    const controller = new AbortController()
    const semesterOfferings = offerings.filter((offering) => offering.semesterId === semesterId)
    if (rosterVisible && semesterOfferings.length === 1) return
    void Promise.all(
      semesterOfferings.map((offering) =>
        lecturerAssignmentService.assignments(offering.courseOfferingId, controller.signal),
      ),
    )
      .then((rows) => {
        if (controller.signal.aborted) return
        const ids = new Set(
          rows
            .flat()
            .filter((row) => row.isActive)
            .map((row) => row.lecturerId),
        )
        setAssignmentSummary({ key: assignmentKey, count: ids.size })
      })
      .catch(() => {
        if (!controller.signal.aborted) setAssignmentSummary(undefined)
      })
    return () => controller.abort()
  }, [assignmentKey, offerings, semesterId, rosterVisible])

  useEffect(() => {
    if (!managedCourseId || closVisible) return
    let active = true
    void courseCloService
      .list(managedCourseId)
      .then((clos) => {
        if (active)
          setCloSummary({
            key: cloKey,
            active: clos.filter((clo) => clo.isActive).length,
            total: clos.length,
          })
      })
      .catch(() => {
        if (active) setCloSummary(undefined)
      })
    return () => {
      active = false
    }
  }, [cloKey, managedCourseId, closVisible])

  const navigate = useNavigate()
  const [dirty, setDirty] = useState(false)
  const [destination, setDestination] = useState<DepartmentCourseTabId | 'back'>()
  function goTo(target: DepartmentCourseTabId | 'back', discard = false) {
    if (tab === target) return
    if (tab === 'blueprint' && dirty && !discard) {
      setDestination(target)
      return
    }
    bypassLeaveBlockRef.current = discard
    setDirty(false)
    setDestination(undefined)
    if (target === 'back') {
      navigate(ROUTE_PATHS.departmentHead.courses, { state })
      return
    }
    const params = new URLSearchParams(searchParams)
    params.set('tab', target)
    setSearchParams(params, { replace: true, state })
    document.getElementById('course-tab-' + target)?.focus()
  }
  return (
    <DialogScope name={detail?.course?.name}>
      <div lang="vi" className={cn(ds.page, 'space-y-3')}>
        <BackLink
          state={state}
          to={ROUTE_PATHS.departmentHead.courses}
          onClick={(event) => {
            if (dirty && tab === 'blueprint') {
              event.preventDefault()
              goTo('back')
            }
          }}
        >
          Môn học của bộ môn
        </BackLink>
        {destination && (
          <ConfirmDialog
            title="Bỏ thay đổi khung đề?"
            message="Các chỉnh sửa chưa lưu sẽ bị mất nếu bạn rời khung đề."
            confirmLabel="Bỏ thay đổi"
            cancelLabel="Tiếp tục sửa"
            onConfirm={() => goTo(destination, true)}
            onCancel={() => setDestination(undefined)}
          />
        )}
        {!detail ? (
          <LoadingState label="Đang tải môn học…" className={cn(ds.section, 'p-5')} />
        ) : detail.error ? (
          <div
            role="alert"
            className={cn(
              ds.section,
              'flex flex-wrap items-center justify-between gap-3 p-5 text-sm text-[#9f1239]',
            )}
          >
            <span>{detail.error}</span>
            <button
              type="button"
              className={ds.outlineButton}
              onClick={() => {
                setResult(undefined)
                setCourseReload((count) => count + 1)
              }}
            >
              Thử lại
            </button>
          </div>
        ) : !detail.course ? (
          <EmptyState icon={BookOpen} title="Không tìm thấy môn học thuộc bộ môn" />
        ) : (
          <div className="space-y-4">
            <header className={cn(ds.section, ds.sectionHeader, 'space-y-3 py-4')}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className={cn(ds.sectionHeading, 'flex-1 basis-80')}>
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className={ds.sectionIconWrap}>
                      <BookOpen className={ds.sectionIcon} />
                    </span>
                    <h1 className={cn(ds.sectionTitle, 'min-w-0 wrap-anywhere')}>
                      {detail.course.name}
                    </h1>
                    <span
                      className={cn(
                        'shrink-0 rounded-lg border border-current/25 px-2.5 py-1 text-xs font-black whitespace-nowrap',
                        courseCodeTone(detail.course.code),
                      )}
                    >
                      {detail.course.code}
                    </span>
                  </div>
                  {(detail.course.academicProgramName || detail.course.credits != null) && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-[#1E3A5F]">
                      {detail.course.academicProgramName && (
                        <span className="inline-flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere] [&>svg]:shrink-0 [&>svg]:text-[#1C4D8D]">
                          <GraduationCap className="size-4" />
                          {detail.course.academicProgramName}
                        </span>
                      )}
                      {detail.course.credits != null && (
                        <span className="inline-flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere] [&>svg]:shrink-0 [&>svg]:text-[#1C4D8D]">
                          <Layers className="size-3.5" aria-hidden="true" /> {detail.course.credits}{' '}
                          tín chỉ
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  aria-label="Cấu hình môn học · Cấu hình Luyện tập & Thi thử"
                  className={ds.outlineButton}
                  onClick={() => setConfigurationOpen(true)}
                >
                  <Settings2 className="size-4" aria-hidden="true" /> Cấu hình môn học
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 empty:hidden">
                {assignmentSummary?.key === assignmentKey && semester && (
                  <span className={ds.infoChip}>
                    <UsersRound className="size-3.5" aria-hidden="true" />
                    {assignmentSummary.count} giảng viên · {semester.semesterCode}
                  </span>
                )}
                {cloSummary?.key === cloKey && (
                  <span className={ds.infoChip}>
                    <BookOpenCheck className="size-3.5" aria-hidden="true" />
                    {cloSummary.active}/{cloSummary.total} CLO hoạt động
                  </span>
                )}
                {detail.course.description?.trim() && (
                  <details className="min-w-0 text-sm text-[#1E3A5F] open:basis-full">
                    <summary className="w-fit cursor-pointer font-semibold text-[#1C4D8D] hover:underline">
                      Mô tả môn học
                    </summary>
                    <p className="mt-2 leading-relaxed wrap-anywhere whitespace-pre-wrap">
                      {detail.course.description}
                    </p>
                  </details>
                )}
              </div>
              {termError && (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-3.5 py-2.5 text-xs font-semibold text-[#9f1239]"
                >
                  <span>{termError}</span>
                  <button
                    type="button"
                    className={cn(ds.outlineButton, 'h-8 px-3 text-xs')}
                    onClick={() => {
                      setTermResult(undefined)
                      setTermReload((count) => count + 1)
                    }}
                  >
                    Thử lại
                  </button>
                </div>
              )}
              <div
                role="tablist"
                aria-label="Quản lý môn học"
                className="grid grid-cols-2 gap-1 rounded-2xl border border-[#9EB7D2] bg-white p-1 shadow-sm lg:grid-cols-4"
              >
                {tabs.map(({ id, label, icon: Icon }, index) => (
                  <button
                    key={id}
                    type="button"
                    id={`course-tab-${id}`}
                    role="tab"
                    aria-selected={tab === id}
                    aria-controls="course-tab-panel"
                    tabIndex={tab === id ? 0 : -1}
                    onClick={() => goTo(id)}
                    onKeyDown={(e) => {
                      let nextIndex: number | null = null
                      if (e.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length
                      else if (e.key === 'ArrowLeft')
                        nextIndex = (index - 1 + tabs.length) % tabs.length
                      else if (e.key === 'Home') nextIndex = 0
                      else if (e.key === 'End') nextIndex = tabs.length - 1
                      if (nextIndex === null) return
                      e.preventDefault()
                      goTo(tabs[nextIndex].id)
                    }}
                    className={cn(
                      'group inline-flex min-h-10 items-center justify-center gap-2 rounded-[14px] px-2 py-2 text-[15px] font-bold transition duration-200',
                      tab === id
                        ? 'bg-[#1C4D8D] text-white shadow-[0_8px_18px_rgba(28,77,141,0.28)]'
                        : 'text-[#1E3A5F] hover:bg-[#F4FBFD] hover:text-[#0F2854]',
                    )}
                  >
                    <Icon
                      className={cn(
                        'size-4 shrink-0',
                        tab === id ? 'text-white' : 'text-[#1C4D8D]',
                      )}
                      aria-hidden="true"
                    />
                    {label}
                  </button>
                ))}
              </div>
            </header>
            <div
              key={tab}
              id="course-tab-panel"
              role="tabpanel"
              aria-labelledby={`course-tab-${tab}`}
            >
              {tab === 'lecturers' ? (
                offeringsLoading ? (
                  <LoadingState />
                ) : (
                  !termError && (
                    <DepartmentLecturerAssignmentPage
                      key={courseId + semesterId}
                      courseOfferings={offerings}
                      courseId={courseId}
                      initialSemesterId={semesterId}
                      onCountChange={updateAssignmentCount}
                      onAssignmentsChanged={() => {
                        if (offerings?.filter((row) => row.semesterId === semesterId).length !== 1)
                          setAssignmentRevision((revision) => revision + 1)
                      }}
                    />
                  )
                )
              ) : tab === 'clos' ? (
                <DepartmentCourseClosPage
                  key={courseId}
                  managedCourse={detail.course}
                  onSummaryChange={updateCloSummary}
                />
              ) : tab === 'question-types' ? (
                <CourseQuestionTypesPanel
                  key={courseId}
                  courseId={detail.course.id}
                  courseCode={detail.course.code}
                />
              ) : (
                <>
                  {request && request.sessionId === sessionId && request.courseId === courseId && (
                    <p className="mb-3 rounded-xl bg-blue-50 px-4 py-3 text-sm text-[#0F2854]">
                      {request.title} · Khảo thí yêu cầu{' '}
                      <strong>{request.requiredSetCount} bộ đề</strong>.{' '}
                      {distributionDescription(request.examDistributionMode)}
                    </p>
                  )}
                  <CourseBlueprintList
                    key={courseId}
                    courseId={detail.course.id}
                    courseCode={detail.course.code}
                    startInOverview
                    onDirtyChange={setDirty}
                    onOpenClosTab={() => goTo('clos')}
                    onOpenQuestionTypesTab={() => goTo('question-types')}
                  />
                </>
              )}
            </div>
          </div>
        )}
        {configurationOpen && detail?.course && (
          <CourseConfigurationDialog
            key={courseId}
            courseId={courseId}
            onClose={() => setConfigurationOpen(false)}
          />
        )}
{hasDataRouter && <BlueprintLeaveBlocker when={tab === "blueprint" && dirty} bypassRef={bypassLeaveBlockRef} onLeaveConfirmed={()=>setDirty(false)} />}
</div>
    </DialogScope>
  )
}
