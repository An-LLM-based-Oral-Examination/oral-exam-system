import { examPreparationService } from '@/services/examPreparation.service'
import type { ExamPreparation } from '@/types/examPreparation.types'
import { distributionDescription } from '@/lib/examDistribution'
import { DialogScope } from '@/design/DialogContext'
import { BackLink } from '@/components/common/BackLink'
import { useContext, useEffect, useRef, useState, type MutableRefObject } from 'react'
import {
  BookOpen,
  BookOpenCheck,
  CalendarDays,
  FileStack,
  GraduationCap,
  Layers,
  Library,
  Settings2,
  Tag,
  UsersRound,
} from 'lucide-react'
import {
  UNSAFE_DataRouterContext,
  useBlocker,
  useParams,
  useSearchParams,
} from 'react-router-dom'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { CourseExamSetBankPanel } from '@/components/official-exams/CourseExamSetBankPanel'
import { CourseQuestionTypesPanel } from '@/components/official-exams/CourseQuestionTypesPanel'
import { OfficialBlueprintEditorPanel } from '@/components/official-exams/OfficialBlueprintEditorPanel'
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
  { id: 'lecturers', label: 'Giảng viên', icon: UsersRound },
  { id: 'clos', label: 'Chuẩn đầu ra CLO', icon: BookOpenCheck },
  { id: 'question-types', label: 'Loại câu hỏi', icon: Tag },
  { id: 'blueprint', label: 'Khung đề thi thật', icon: FileStack },
  { id: 'exam-bank', label: 'Ngân hàng Bộ Đề', icon: Library },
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
  const { courseId = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const hasDataRouter = Boolean(useContext(UNSAFE_DataRouterContext))
  const tab = resolveCourseTab(searchParams.get('tab'))
  const [blueprintDirty, setBlueprintDirty] = useState(false)
  const bypassLeaveBlockRef = useRef(false)
  const [pendingTab, setPendingTab] = useState<{
    id: DepartmentCourseTabId
    focusTab?: boolean
  } | null>(null)

  function applyTabChange(nextId: DepartmentCourseTabId, focusTab = false) {
    bypassLeaveBlockRef.current = true
    const params = new URLSearchParams(searchParams)
    params.set('tab', nextId)
    setSearchParams(params, { replace: true })
    if (focusTab) {
      document.getElementById(`course-tab-${nextId}`)?.focus()
    }
  }

  function requestTabChange(nextId: DepartmentCourseTabId, focusTab = false) {
    if (nextId === tab) return
    if (tab === 'blueprint' && blueprintDirty) {
      setPendingTab({ id: nextId, focusTab })
      return
    }
    applyTabChange(nextId, focusTab)
  }

  const sessionId = tab === 'blueprint' ? searchParams.get('sessionId') : null
  const [request, setRequest] = useState<ExamPreparation>()
  useEffect(() => {
    if (!sessionId) return
    const controller = new AbortController()
    void examPreparationService.list(sessionId, controller.signal).then((items) => {
      if (!controller.signal.aborted) {
        setRequest(items.find((p) => p.sessionId === sessionId && p.courseId === courseId))
      }
    }).catch(() => {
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
  const [cloRevision, setCloRevision] = useState(0)
  const [assignmentSummary, setAssignmentSummary] = useState<{ key: string; count: number }>()
  const [cloSummary, setCloSummary] = useState<{ key: string; active: number; total: number }>()
  const detail = result?.id === courseId ? result : undefined
  const managedCourseId = detail?.course?.id
  const offerings = termResult?.id === courseId ? termResult.offerings : undefined
  const termError = termResult?.id === courseId ? (termResult.error ?? '') : ''
  const offeringsLoading = Boolean(managedCourseId && termResult?.id !== courseId)
  const semesterCodes = [...new Set(offerings?.map((offering) => offering.semesterCode).filter(Boolean))]
  const requestedSemester = searchParams.get('semester')
  const semester = offerings?.find((offering) => offering.semesterId === requestedSemester) ?? offerings?.[0]
  const semesterId = semester?.semesterId
  const allCourseOfferingIds = [
    ...new Set((offerings ?? []).map((offering) => offering.courseOfferingId).filter(Boolean)),
  ]
  const assignmentKey = `${courseId}:${semesterId}:${assignmentRevision}`
  const cloKey = `${courseId}:${cloRevision}`

  useEffect(() => {
    let active = true
    void courseCloService.getManagedCourses()
      .then((courses) => {
        if (active) setResult({ id: courseId, course: courses.find((course) => course.id === courseId) })
      })
      .catch((failure) => {
        if (active) setResult({ id: courseId, error: userMessage(failure, 'Không tải được thông tin môn học.') })
      })
    return () => { active = false }
  }, [courseId, courseReload])

  useEffect(() => {
    if (!managedCourseId) return
    const controller = new AbortController()
    void lecturerAssignmentService.offerings(controller.signal)
      .then((offerings) => {
        if (controller.signal.aborted) return
        setTermResult({
          id: managedCourseId,
          offerings: offerings.filter((offering) => offering.courseId === managedCourseId && offering.isOfferingEnabled),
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
    void Promise.all(semesterOfferings.map((offering) =>
      lecturerAssignmentService.assignments(offering.courseOfferingId, controller.signal),
    )).then((rows) => {
      if (controller.signal.aborted) return
      const ids = new Set(rows.flat().filter((row) => row.isActive).map((row) => row.lecturerId))
      setAssignmentSummary({ key: assignmentKey, count: ids.size })
    }).catch(() => {
      if (!controller.signal.aborted) setAssignmentSummary(undefined)
    })
    return () => controller.abort()
  }, [assignmentKey, offerings, semesterId])

  useEffect(() => {
    if (!managedCourseId) return
    let active = true
    void courseCloService.list(managedCourseId).then((clos) => {
      if (active) setCloSummary({ key: cloKey, active: clos.filter((clo) => clo.isActive).length, total: clos.length })
    }).catch(() => {
      if (active) setCloSummary(undefined)
    })
    return () => { active = false }
  }, [cloKey, managedCourseId])

  return (
    <DialogScope name={detail?.course?.name}>
      <div lang="vi" className={cn(ds.page, 'space-y-3')}>
      <BackLink
        to={ROUTE_PATHS.departmentHead.courses}>Về danh sách</BackLink>
      {!detail ? (
        <LoadingState label="Đang tải môn học…" className={cn(ds.section, 'p-5')} />
      ) : detail.error ? (
        <div
          role="alert"
          className={cn(ds.section, 'flex flex-wrap items-center justify-between gap-3 p-5 text-sm text-[#9f1239]')}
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
        <div className="space-y-6">
          <section className={ds.section}>
            <div className={cn(ds.sectionHeader, 'space-y-3')}>
              <div className={ds.sectionTitleRow}>
                <span className={ds.sectionIconWrap}><BookOpen className={ds.sectionIcon} /></span>
                <h1 className={ds.sectionTitle}>{detail.course.name}</h1>
                <span className={ds.sectionBadge}>{detail.course.code}</span>
                <button type="button" className={cn(ds.outlineButton, 'ml-auto')} onClick={() => setConfigurationOpen(true)}>
                  <Settings2 className="size-4" aria-hidden="true" /> Cấu hình Luyện tập &amp; Thi thử
                </button>
              </div>
              {detail.course.description?.trim() && (
                <p className={cn(ds.sectionHint, 'leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]')}>{detail.course.description}</p>
              )}
              {(detail.course.academicProgramName || semesterCodes.length > 0) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-[#1E3A5F]">
                  {detail.course.academicProgramName && (
                    <span className="inline-flex items-center gap-1.5">
                      <GraduationCap className="size-4 shrink-0" aria-hidden="true" />
                      {detail.course.academicProgramName}
                    </span>
                  )}
                  {semesterCodes.length > 0 && (
                    <span className="inline-flex items-center gap-1.5">
                      <CalendarDays className="size-4 shrink-0" aria-hidden="true" />
                      Học kỳ mở môn: {semesterCodes.join(', ')}
                    </span>
                  )}
                </div>
              )}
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
              <div className="flex flex-wrap items-center gap-2">
                {detail.course.credits != null && (
                  <span className={ds.infoChip}><Layers className="size-3.5" aria-hidden="true" /> {detail.course.credits} tín chỉ</span>
                )}
                {assignmentSummary?.key === assignmentKey && semester && (
                  <span className={ds.infoChip}>
                    <UsersRound className="size-3.5" aria-hidden="true" /> {assignmentSummary.count} giảng viên
                  </span>
                )}
                {cloSummary?.key === cloKey && (
                  <span className={ds.infoChip}>
                    <BookOpenCheck className="size-3.5" aria-hidden="true" /> {cloSummary.active}/{cloSummary.total} CLO hoạt động
                  </span>
                )}
              </div>
            <div
              role="tablist"
              aria-label="Quản lý môn học"
              className="grid grid-cols-2 gap-1 rounded-2xl border border-[#9EB7D2] bg-white p-1 sm:grid-cols-3 lg:grid-cols-5"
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
                  onClick={() => requestTabChange(id)}
                  onKeyDown={(e) => {
                    let nextIndex: number | null = null
                    if (e.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length
                    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + tabs.length) % tabs.length
                    else if (e.key === 'Home') nextIndex = 0
                    else if (e.key === 'End') nextIndex = tabs.length - 1
                    if (nextIndex === null) return
                    e.preventDefault()
                    requestTabChange(tabs[nextIndex].id, true)
                  }}
                  className={cn(
                    'group inline-flex min-h-10 items-center justify-center gap-1.5 rounded-[14px] border px-2.5 py-2 text-center text-xs leading-tight font-bold transition xl:text-sm',
                    tab === id
                      ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white shadow-[0_6px_14px_rgba(28,77,141,0.26)]'
                      : 'border-transparent bg-[#F4F8FC] text-[#0F2854] hover:border-[#9EB7D2] hover:bg-[#E7F3FB] hover:text-[#0F2854]',
                  )}
                >
                  <Icon className={cn('size-4 shrink-0', tab === id ? 'text-white' : 'text-[#1C4D8D]')} aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
            </div>
          </section>
          <div key={tab} id="course-tab-panel" role="tabpanel" aria-labelledby={`course-tab-${tab}`}>
          {tab === 'lecturers' ? (
            <DepartmentLecturerAssignmentPage
              key={courseId}
              courseId={courseId}
              initialSemesterId={requestedSemester ?? ''}
              onSemesterChange={(value) => {
                const params = new URLSearchParams(searchParams)
                params.set('semester', value)
                setSearchParams(params, { replace: true })
              }}
              onAssignmentsChanged={() => setAssignmentRevision((revision) => revision + 1)}
            />
          ) : tab === 'clos' ? (
            <DepartmentCourseClosPage
              key={courseId}
              managedCourse={detail.course}
              onClosChanged={() => setCloRevision((revision) => revision + 1)}
            />
          ) : tab === 'question-types' ? (
            <CourseQuestionTypesPanel
              key={courseId}
              courseId={detail.course.id}
              courseCode={detail.course.code}
            />
          ) : tab === 'blueprint' ? (
            <>
            {request && request.sessionId === sessionId && request.courseId === courseId && (
              <p className="mb-3 rounded-xl bg-blue-50 px-4 py-3 text-sm text-[#0F2854]">
                {request.title} · Khảo thí yêu cầu <strong>{request.requiredSetCount} bộ đề</strong>.{' '}
                {distributionDescription(request.examDistributionMode)}
              </p>
            )}
            <OfficialBlueprintEditorPanel
              key={courseId}
              courseId={detail.course.id}
              courseCode={detail.course.code}
              onDirtyChange={setBlueprintDirty}
              onOpenQuestionTypesTab={() => requestTabChange('question-types')}
            />
            </>
          ) : (
            <CourseExamSetBankPanel
              key={courseId}
              courseId={detail.course.id}
              courseCode={detail.course.code}
              offeringId={semester?.courseOfferingId}
              offeringIds={allCourseOfferingIds}
              offeringsLoading={offeringsLoading}
            />
          )}
          </div>
        </div>
      )}
      {configurationOpen && detail?.course && (
        <CourseConfigurationDialog key={courseId} courseId={courseId} onClose={() => setConfigurationOpen(false)} />
      )}
      {pendingTab !== null && (
        <ConfirmDialog
          variant="calm"
          tone="warning"
          eyebrow="Cảnh báo thay đổi chưa lưu"
          title="Rời khỏi trình sửa Khung đề?"
          message="Khung đề có thay đổi chưa lưu. Bạn có chắc muốn chuyển tab và bỏ các thay đổi này?"
          confirmLabel="Bỏ thay đổi"
          cancelLabel="Ở lại chỉnh sửa"
          onConfirm={() => {
            const target = pendingTab
            setPendingTab(null)
            setBlueprintDirty(false)
            applyTabChange(target.id, target.focusTab)
          }}
          onCancel={() => setPendingTab(null)}
        />
      )}
      {hasDataRouter && (
        <BlueprintLeaveBlocker
          when={tab === 'blueprint' && blueprintDirty}
          bypassRef={bypassLeaveBlockRef}
          onLeaveConfirmed={() => setBlueprintDirty(false)}
        />
      )}
    </div>
    </DialogScope>
  )
}
