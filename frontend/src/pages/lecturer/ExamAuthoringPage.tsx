import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, Eye, FilePenLine, Library, Plus, Send, Trash2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { useSearchInput } from '@/hooks/useSearchInput'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { ds } from '@/design/system'
import { SectionHeader } from '@/design/ui'
import { cn } from '@/lib/utils'
import { classService } from '@/services/class.service'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { courseService } from '@/services/course.service'
import { examPreparationService as service } from '@/services/examPreparation.service'
import { examSetBankService } from '@/services/examSetBank.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import { pickCurrentSemester } from '@/lib/semester'
import { preparationDate, preparationError } from '@/lib/examPreparation'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { SearchField } from '@/components/common/SearchField'
import { StatusTabs } from '@/components/common/StatusTabs'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { DividedList } from '@/components/common/DividedList'
import { ListPagination } from '@/components/common/ListPagination'
import { ProgressBar } from '@/components/common/ProgressBar'
import { toast } from '@/components/common/toastStore'
import { ExamPaperAuthoringDialog } from '@/components/official-exams/ExamPaperAuthoringDialog'
import { ExamPaperReviewDrawer } from '@/components/official-exams/ExamPaperReviewDrawer'
import {
  ExamLoadError,
  ExamRefreshButton,
  ExamStatusBadge,
} from '@/components/official-exams/ExamPreparationShared'
import type { CourseClo } from '@/types/courseClo.types'
import type {
  ExamAuthoringAssignment,
  ExamBlueprint,
  ExamPaper,
  ExamPreparation,
} from '@/types/examPreparation.types'
import type {
  CourseAuthoringAssignmentDto,
  CourseQuestionTypeDto,
  ExamSetBankItemDto,
  OfficialBlueprintDto,
} from '@/types/mf04V3.types'
import type { SemesterOption } from '@/types/class.types'

const root = '/lecturer/exam-authoring'

type AuthoringTab = 'assignments' | 'proactive'

const PROACTIVE_PAGE_SIZE = 10

function toLegacyBlueprint(bp: OfficialBlueprintDto, clos: CourseClo[]): ExamBlueprint {
  const allSlots = bp.sections.flatMap((sec) => sec.slots)
  const hasOpenCloSlot = allSlots.length === 0 || allSlots.some((slot) => !slot.cloId)
  const slotCloIds = allSlots
    .map((slot) => slot.cloId)
    .filter((id): id is string => Boolean(id))
  const uniqueCloIds = [...new Set(slotCloIds)]
  return {
    id: bp.id,
    name: bp.name,
    totalQuestions: bp.totalQuestions,
    durationMinutes: bp.durationMinutes,
    easyCount: bp.easyCount,
    mediumCount: bp.mediumCount,
    hardCount: bp.hardCount,
    cloIds:
      !hasOpenCloSlot && uniqueCloIds.length > 0
        ? uniqueCloIds
        : clos.filter((c) => c.isActive).map((c) => c.id),
  }
}

function toBankExamAuthoringAssignment(
  assignment: CourseAuthoringAssignmentDto,
  courseCode: string,
  blueprint: ExamBlueprint,
): ExamAuthoringAssignment {
  return {
    id: assignment.id,
    lecturerId: assignment.lecturerId,
    lecturerName: assignment.lecturerName,
    structureId: assignment.structureId ?? blueprint.id,
    sessionId: null,
    courseId: assignment.courseId,
    courseCode,
    setCount: assignment.setCount,
    deadline: assignment.deadline,
    notes: assignment.notes,
    assignedAt: assignment.assignedAt,
    blueprint,
    draft: assignment.draft,
    pending: assignment.pending,
    needsRevision: assignment.needsRevision,
    rejected: assignment.rejected,
    approved: assignment.approved,
    handedOver: 0,
  }
}

export function ExamAuthoringPage() {
  const { user } = useAuth()
  const allowed = user?.role === 'Instructor'
  const [activeTab, setActiveTab] = useState<AuthoringTab>('assignments')
  const [resource, setResource] = useState<{
    preparations: ExamPreparation[]
    semesters: SemesterOption[]
    courses: { id: string; code: string; name: string }[]
    bankAssignments: CourseAuthoringAssignmentDto[]
  }>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [semester, setSemester] = useState('')
  const [course, setCourse] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const search = useSearchInput(() => setPage(1))

  // Proactive Bank Authoring (assignmentId = null or TBM bank assignment with sessionId = null) state
  const [proactiveCourseId, setProactiveCourseId] = useState('')
  const [proactiveLoading, setProactiveLoading] = useState(false)
  const [proactiveError, setProactiveError] = useState('')
  const [proactiveBlueprint, setProactiveBlueprint] = useState<OfficialBlueprintDto | null>(null)
  const [proactiveClos, setProactiveClos] = useState<CourseClo[]>([])
  const [proactiveQuestionTypes, setProactiveQuestionTypes] = useState<CourseQuestionTypeDto[]>([])
  const [proactiveBankAssignments, setProactiveBankAssignments] = useState<
    CourseAuthoringAssignmentDto[]
  >([])
  const [proactiveItems, setProactiveItems] = useState<ExamSetBankItemDto[]>([])
  const [proactivePage, setProactivePage] = useState(1)
  const [proactiveEditingPaper, setProactiveEditingPaper] = useState<ExamPaper | null | undefined>(
    undefined,
  )
  const [proactiveEditingBlueprint, setProactiveEditingBlueprint] =
    useState<OfficialBlueprintDto | null>(null)
  const [proactiveEditingAssignment, setProactiveEditingAssignment] =
    useState<CourseAuthoringAssignmentDto | null>(null)
  const [proactiveEditingCourse, setProactiveEditingCourse] = useState<{
    id: string
    code: string
    name: string
  } | null>(null)
  const [bankAssignBusyId, setBankAssignBusyId] = useState<string | null>(null)
  const [proactiveViewingPaper, setProactiveViewingPaper] = useState<ExamPaper | null>(null)
  const [proactiveActionBusyId, setProactiveActionBusyId] = useState<string | null>(null)
  const [confirmSubmitItem, setConfirmSubmitItem] = useState<ExamSetBankItemDto | null>(null)
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<ExamSetBankItemDto | null>(null)
  const submittingProactiveRef = useRef(false)
  const proactiveCourseIdRef = useRef(proactiveCourseId)
  const openPaperEpochRef = useRef(0)

  useEffect(() => {
    proactiveCourseIdRef.current = proactiveCourseId
  }, [proactiveCourseId])

  useEffect(() => {
    if (!allowed) return
    const controller = new AbortController()
    void (async () => {
      try {
        const [preparations, semesters, courses] = await Promise.all([
          service.list(undefined, controller.signal),
          classService.listSemesters(),
          courseService.getLecturerCourses(),
        ])
        if (controller.signal.aborted) return
        const bankAssignmentGroups =
          typeof examSetBankService.listAuthoringAssignments === 'function' && courses.length > 0
            ? await Promise.all(
                courses.map((c) =>
                  examSetBankService
                    .listAuthoringAssignments(c.id, { bankOnly: true }, controller.signal)
                    .catch(() => [] as CourseAuthoringAssignmentDto[]),
                ),
              )
            : []
        if (controller.signal.aborted) return
        const bankAssignments = bankAssignmentGroups
          .flat()
          .filter(
            (a) => a.lecturerId === user?.id && (a.isBankAssignment || a.sessionId === null),
          )
        setResource({ preparations, semesters, courses, bankAssignments })
        setProactiveCourseId((current) => current || courses[0]?.id || '')
        setError('')
        setLoading(false)
      } catch (failure) {
        if (!controller.signal.aborted) {
          setError(preparationError(failure))
          setLoading(false)
        }
      }
    })()
    return () => controller.abort()
  }, [allowed, revision, user?.id])

  const loadProactiveBank = useCallback(
    async (signal?: AbortSignal) => {
      if (!allowed || !proactiveCourseId) return
      const targetCourseId = proactiveCourseId
      setProactiveLoading(true)
      setProactiveError('')
      try {
        const [bpRes, cloList, qtList, firstBankPage, courseBankAssignments] = await Promise.all([
          officialBlueprintService.getActive(targetCourseId, signal),
          courseCloService.list(targetCourseId),
          courseQuestionTypeService.list(targetCourseId, false, signal),
          examSetBankService.list(targetCourseId, { pageNumber: 1, pageSize: 100 }, signal),
          typeof examSetBankService.listAuthoringAssignments === 'function'
            ? examSetBankService
                .listAuthoringAssignments(targetCourseId, { bankOnly: true }, signal)
                .catch(() => [] as CourseAuthoringAssignmentDto[])
            : Promise.resolve([] as CourseAuthoringAssignmentDto[]),
        ])
        const allBankItems = [...firstBankPage.items]
        for (let next = 2; next <= firstBankPage.totalPages; next += 4) {
          if (signal?.aborted) return
          const batch = await Promise.all(
            Array.from(
              { length: Math.min(4, firstBankPage.totalPages - next + 1) },
              (_, offset) =>
                examSetBankService.list(
                  targetCourseId,
                  { pageNumber: next + offset, pageSize: 100 },
                  signal,
                ),
            ),
          )
          allBankItems.push(...batch.flatMap((pageData) => pageData.items))
        }
        if (signal?.aborted || proactiveCourseIdRef.current !== targetCourseId) return
        const myCourseBankAssignments = courseBankAssignments.filter(
          (a) => a.lecturerId === user?.id && (a.isBankAssignment || a.sessionId === null),
        )
        const myBankAssignmentIds = new Set(myCourseBankAssignments.map((a) => a.id))
        setProactiveBlueprint(bpRes.hasBlueprint ? bpRes.blueprint : null)
        setProactiveClos(cloList.filter((c) => c.isActive))
        setProactiveQuestionTypes(qtList.filter((qt) => qt.isActive))
        setProactiveBankAssignments(myCourseBankAssignments)
        setProactiveItems(
          allBankItems.filter(
            (item) =>
              (item.assignmentId === null || myBankAssignmentIds.has(item.assignmentId)) &&
              !item.isSampleSet &&
              item.createdBy === user?.id,
          ),
        )
      } catch (err) {
        if (!signal?.aborted && proactiveCourseIdRef.current === targetCourseId) {
          setProactiveError(preparationError(err))
        }
      } finally {
        if (!signal?.aborted && proactiveCourseIdRef.current === targetCourseId) {
          setProactiveLoading(false)
        }
      }
    },
    [allowed, proactiveCourseId, user?.id],
  )

  useEffect(() => {
    if (activeTab !== 'proactive' || !proactiveCourseId) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void loadProactiveBank(controller.signal)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [activeTab, loadProactiveBank, proactiveCourseId])

  async function openBankAssignmentAuthoring(bankAssign: CourseAuthoringAssignmentDto) {
    const requestEpoch = ++openPaperEpochRef.current
    setBankAssignBusyId(bankAssign.id)
    setError('')
    setProactiveError('')
    try {
      const targetCourse = (resource?.courses ?? []).find((c) => c.id === bankAssign.courseId)
      const [bp, cloList, qtList] = await Promise.all([
        bankAssign.structureId && typeof officialBlueprintService.getVersion === 'function'
          ? officialBlueprintService
              .getVersion(bankAssign.courseId, bankAssign.structureId)
              .catch(async () => {
                const activeRes = await officialBlueprintService.getActive(bankAssign.courseId)
                return activeRes.hasBlueprint ? activeRes.blueprint : null
              })
          : officialBlueprintService
              .getActive(bankAssign.courseId)
              .then((res) => (res.hasBlueprint ? res.blueprint : null)),
        courseCloService.list(bankAssign.courseId),
        courseQuestionTypeService.list(bankAssign.courseId, false),
      ])
      if (openPaperEpochRef.current !== requestEpoch) return
      if (!bp) {
        const msg =
          'Môn học chưa có Khung đề thi thật (Official Blueprint) hợp lệ để soạn bộ đề vào kho.'
        setError(msg)
        setProactiveError(msg)
        toast.error(msg)
        return
      }
      setProactiveCourseId(bankAssign.courseId)
      setProactiveClos(cloList.filter((c) => c.isActive))
      setProactiveQuestionTypes(qtList.filter((qt) => qt.isActive))
      setProactiveEditingBlueprint(bp)
      setProactiveEditingAssignment(bankAssign)
      setProactiveEditingCourse(
        targetCourse ?? {
          id: bankAssign.courseId,
          code: bp.courseCode || bankAssign.courseId,
          name: bp.courseCode || bankAssign.courseId,
        },
      )
      setProactiveEditingPaper(null)
    } catch (err) {
      if (openPaperEpochRef.current === requestEpoch) {
        const msg = preparationError(err)
        setError(msg)
        setProactiveError(msg)
        toast.error(msg)
      }
    } finally {
      if (openPaperEpochRef.current === requestEpoch) {
        setBankAssignBusyId(null)
      }
    }
  }

  async function openProactivePaper(item: ExamSetBankItemDto, mode: 'edit' | 'view') {
    const requestCourseId = proactiveCourseId
    const requestEpoch = ++openPaperEpochRef.current
    setProactiveActionBusyId(item.id)
    setProactiveError('')
    try {
      const detail = await service.paperById(item.id)
      if (
        openPaperEpochRef.current !== requestEpoch ||
        proactiveCourseIdRef.current !== requestCourseId
      ) {
        return
      }
      if (mode === 'edit') {
        let targetBp = proactiveBlueprint
        if (detail.structureId && detail.structureId !== proactiveBlueprint?.id) {
          targetBp = await officialBlueprintService.getVersion(
            requestCourseId,
            detail.structureId,
          )
          if (
            openPaperEpochRef.current !== requestEpoch ||
            proactiveCourseIdRef.current !== requestCourseId
          ) {
            return
          }
        }
        const matchedBankAssign = item.assignmentId
          ? (proactiveBankAssignments.find((a) => a.id === item.assignmentId) ?? null)
          : null
        const targetCourse =
          (resource?.courses ?? []).find((c) => c.id === requestCourseId) ?? null
        setProactiveEditingAssignment(matchedBankAssign)
        setProactiveEditingCourse(targetCourse)
        setProactiveEditingBlueprint(targetBp)
        setProactiveEditingPaper(detail)
      } else {
        setProactiveViewingPaper(detail)
      }
    } catch (err) {
      if (
        openPaperEpochRef.current === requestEpoch &&
        proactiveCourseIdRef.current === requestCourseId
      ) {
        const msg = preparationError(err)
        setProactiveError(msg)
        toast.error(msg)
      }
    } finally {
      if (openPaperEpochRef.current === requestEpoch) {
        setProactiveActionBusyId(null)
      }
    }
  }

  async function submitProactivePaper(item: ExamSetBankItemDto) {
    if (submittingProactiveRef.current) return
    submittingProactiveRef.current = true
    setProactiveActionBusyId(item.id)
    setProactiveError('')
    try {
      await service.submitSinglePaper(item.id)
      toast.success(`Đã gửi bộ đề chủ động "${item.setCode}" lên Trưởng Bộ Môn duyệt.`)
      setConfirmSubmitItem(null)
      void loadProactiveBank()
    } catch (err) {
      const message = preparationError(err)
      setConfirmSubmitItem(null)
      setProactiveError(message)
      toast.error(message)
    } finally {
      submittingProactiveRef.current = false
      setProactiveActionBusyId(null)
    }
  }

  async function deleteProactivePaper(item: ExamSetBankItemDto) {
    if (submittingProactiveRef.current) return
    submittingProactiveRef.current = true
    setProactiveActionBusyId(item.id)
    setProactiveError('')
    try {
      await service.archiveDraftPaper(item.id)
      toast.success(`Đã xóa bản nháp chủ động "${item.setCode}".`)
      setConfirmDeleteItem(null)
      void loadProactiveBank()
    } catch (err) {
      const message = preparationError(err)
      setConfirmDeleteItem(null)
      setProactiveError(message)
      toast.error(message)
    } finally {
      submittingProactiveRef.current = false
      setProactiveActionBusyId(null)
    }
  }

  if (!allowed) return <ExamLoadError message="Bạn không có quyền soạn đề thi." />

  const semesterId = semester || pickCurrentSemester(resource?.semesters ?? [])?.id || ''
  const rows = (resource?.preparations ?? [])
    .filter((p) => p.semesterId === semesterId)
    .flatMap((p) =>
      p.assignments
        .filter((a) => a.lecturerId === user?.id)
        .map((a) => {
          const approvedCount = Math.max(a.approved, a.handedOver)
          return {
            preparation: p,
            assignment: a,
            state:
              approvedCount >= a.setCount
                ? 'complete'
                : a.pending + approvedCount >= a.setCount
                  ? 'pending'
                  : 'working',
          }
        }),
    )
  const matching = rows.filter(
    ({ preparation: p }) =>
      (!course || p.courseId === course) &&
      `${p.title} ${p.courseCode}`.toLowerCase().includes(search.query.toLowerCase()),
  )
  const filtered = matching.filter((r) => !status || r.state === status)
  const pages = Math.max(1, Math.ceil(filtered.length / 8))
  const current = Math.min(page, pages)

  const courseMap = new Map((resource?.courses ?? []).map((c) => [c.id, c]))
  const bankRows = (resource?.bankAssignments ?? []).map((a) => {
    const courseInfo = courseMap.get(a.courseId)
    return {
      assignment: a,
      courseCode: courseInfo?.code ?? a.courseId,
      courseName: courseInfo?.name ?? '',
      state:
        a.approved >= a.setCount
          ? 'complete'
          : a.pending + a.approved >= a.setCount
            ? 'pending'
            : 'working',
    }
  })
  const matchingBankRows = bankRows.filter(
    ({ assignment: a, courseCode, courseName }) =>
      (!course || a.courseId === course) &&
      `${courseCode} ${courseName} ${a.structureName ?? ''} ${a.notes ?? ''}`
        .toLowerCase()
        .includes(search.query.toLowerCase()),
  )
  const filteredBankRows = matchingBankRows.filter((r) => !status || r.state === status)

  const selectedProactiveCourse = (resource?.courses ?? []).find((c) => c.id === proactiveCourseId)
  const effectiveEditingCourse = proactiveEditingCourse ?? selectedProactiveCourse ?? null
  const effectiveEditingBlueprint = proactiveEditingBlueprint ?? proactiveBlueprint
  const proactiveTotalPages = Math.max(1, Math.ceil(proactiveItems.length / PROACTIVE_PAGE_SIZE))
  const currentProactivePage = Math.min(proactivePage, proactiveTotalPages)
  const visibleProactiveItems = proactiveItems.slice(
    (currentProactivePage - 1) * PROACTIVE_PAGE_SIZE,
    currentProactivePage * PROACTIVE_PAGE_SIZE,
  )

  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Chế độ soạn đề thi thật"
        className="grid grid-cols-2 gap-1 rounded-2xl border border-[#9EB7D2] bg-white p-1"
      >
        {(
          [
            { id: 'assignments', label: 'Phân công soạn đề', icon: FilePenLine },
            { id: 'proactive', label: 'Bộ đề chủ động vào Kho môn', icon: Library },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            onClick={() => setActiveTab(id)}
            className={cn(
              'inline-flex min-h-10 items-center justify-center gap-2 rounded-[14px] px-3 py-2 text-sm font-bold transition',
              activeTab === id
                ? 'bg-[#1C4D8D] text-white shadow-[0_8px_18px_rgba(28,77,141,0.28)]'
                : 'text-[#1E3A5F] hover:bg-[#F4FBFD] hover:text-[#0F2854]',
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'assignments' ? (
        <div className="space-y-4">
          <section className={ds.section}>
            <SectionHeader
              icon={FilePenLine}
              title="Phân công soạn đề"
              badge={`${rows.length} phân công`}
              hint="Soạn bộ đề theo cấu trúc được giao"
              action={
                <div className="flex min-w-0 flex-wrap justify-end gap-2">
                  <FilterDropMenu
                    label="Học kỳ"
                    value={semesterId}
                    options={(resource?.semesters ?? []).map((s) => ({ value: s.id, label: s.name }))}
                    onChange={(v) => {
                      setSemester(v)
                      setCourse('')
                      setPage(1)
                    }}
                    className={ds.filterSemester}
                    menuMinWidth={0}
                  />
                  <FilterDropMenu
                    label="Môn học"
                    value={course}
                    options={[
                      { value: '', label: 'Tất cả môn' },
                      ...(resource?.courses ?? [])
                        .filter(
                          (c) =>
                            rows.some((r) => r.preparation.courseId === c.id) ||
                            bankRows.some((r) => r.assignment.courseId === c.id),
                        )
                        .map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` })),
                    ]}
                    onChange={(v) => {
                      setCourse(v)
                      setPage(1)
                    }}
                    className={ds.filterCourse}
                    menuMinWidth={0}
                    wrapOptions
                  />
                <div className={ds.searchControl}>
                  <SearchField
                    aria-label="Tìm phân công"
                    placeholder="Tên kỳ thi hoặc mã môn"
                    value={search.draft}
                    onChange={(e) => search.change(e.target.value)}
                    onKeyDown={search.onKeyDown}
                  />
                </div>
                <ExamRefreshButton
                  busy={loading}
                  onClick={() => {
                    setLoading(true)
                    setRevision((n) => n + 1)
                  }}
                />
              </div>
            }
          />
          <div className="px-4 pt-3 sm:px-5">
            <StatusTabs
              label="Trạng thái phân công"
              value={status}
              onChange={(v) => {
                setStatus(v)
                setPage(1)
              }}
              options={[
                { value: '', label: 'Tất cả' },
                { value: 'working', label: 'Cần soạn / chỉnh sửa' },
                { value: 'pending', label: 'Chờ duyệt' },
                { value: 'complete', label: 'Hoàn thành' },
              ].map((t) => ({
                ...t,
                count: matching.filter((r) => !t.value || r.state === t.value).length,
                dotClass: t.value === 'complete' ? 'bg-[#16836a]' : 'bg-[#4988C4]',
              }))}
            />
          </div>
          {error && (
            <div className="p-5">
              <ExamLoadError
                message={error}
                onRetry={() => {
                  setLoading(true)
                  setRevision((n) => n + 1)
                }}
              />
            </div>
          )}
          {loading ? (
            <LoadingState />
          ) : !error && !filtered.length ? (
            <div className="p-5">
              <EmptyState
                icon={FilePenLine}
                title="Chưa có phân công phù hợp"
                description="Các kỳ thi được giao soạn đề sẽ xuất hiện tại đây."
              />
            </div>
          ) : (
            !error && (
              <>
                <DividedList as="div" className="px-4 sm:px-5">
                  {filtered
                    .slice((current - 1) * 8, current * 8)
                    .map(({ preparation: p, assignment: a }) => (
                      <Link
                        key={a.id}
                        to={`${root}/${p.sessionId}/${a.id}`}
                        className="grid min-w-0 items-center gap-4 py-5 focus-visible:outline-2 focus-visible:outline-[#1C4D8D] md:grid-cols-[minmax(0,1fr)_125px_160px_auto]"
                      >
                        <div className="min-w-0">
                          <div className="mb-2 flex flex-wrap gap-2">
                            <span className={ds.infoChip}>{p.courseCode}</span>
                            <span className={ds.infoChip}>{p.semesterCode}</span>
                            {a.structureId !== p.examStructureId && (
                              <span className={ds.dangerChip}>Cấu trúc cũ</span>
                            )}
                          </div>
                          <h3 className="text-base font-bold wrap-anywhere text-[#0F2854]">
                            {p.title}
                          </h3>
                          {a.notes && (
                            <p className="mt-1 line-clamp-2 text-sm wrap-anywhere text-[#1E3A5F]">
                              {a.notes}
                            </p>
                          )}
                        </div>
                        <div>
                          <p className="text-xs text-[#1E3A5F]">Hạn nộp</p>
                          <p className="mt-1 text-sm font-semibold text-[#0F2854]">
                            {preparationDate(a.deadline)}
                          </p>
                        </div>
                        <div>
                          <ProgressBar
                            value={Math.max(a.approved, a.handedOver)}
                            max={a.setCount}
                            aria-label={`Tiến độ ${p.courseCode}`}
                          />
                          <p className="mt-2 text-xs font-semibold text-[#1E3A5F]">
                            {Math.max(a.approved, a.handedOver)}/{a.setCount} đã duyệt · {a.pending}{' '}
                            chờ duyệt
                            {a.handedOver > 0 ? ` · ${a.handedOver} đã bàn giao` : ''}
                          </p>
                        </div>
                        <span className={cn(ds.outlineButton, 'justify-self-end')}>
                          Soạn đề
                          <ArrowRight className="size-4" />
                        </span>
                      </Link>
                    ))}
                </DividedList>
                <ListPagination
                  label="Phân trang phân công"
                  page={current}
                  pageCount={pages}
                  onPageChange={setPage}
                />
              </>
            )
          )}
          </section>

          {!loading && bankRows.length > 0 && (
            <section className={ds.section}>
              <SectionHeader
                icon={Library}
                title="Phân công soạn đề vào Kho môn"
                badge={`${filteredBankRows.length} phân công`}
                hint="Đợt phân công từ Trưởng Bộ Môn để nạp bộ đề vào Kho môn (không gắn kỳ thi)"
              />
              {filteredBankRows.length === 0 ? (
                <div className="p-5">
                  <EmptyState
                    icon={Library}
                    title="Không có phân công kho môn khớp bộ lọc"
                    description="Thử thay đổi bộ lọc môn học, trạng thái hoặc từ khóa tìm kiếm."
                  />
                </div>
              ) : (
                <DividedList as="div" className="px-4 sm:px-5">
                  {filteredBankRows.map(({ assignment: a, courseCode, courseName }) => {
                    const isOpening = bankAssignBusyId === a.id
                    return (
                      <div
                        key={a.id}
                        className="grid min-w-0 items-center gap-4 py-5 md:grid-cols-[minmax(0,1fr)_125px_175px_auto]"
                      >
                        <div className="min-w-0">
                          <div className="mb-2 flex flex-wrap gap-2">
                            <span className={ds.infoChip}>{courseCode}</span>
                            <span className={ds.mutedChip}>Kho môn · Không gắn kỳ thi</span>
                            {a.structureVersion ? (
                              <span className={ds.infoChip}>Khung v{a.structureVersion}</span>
                            ) : null}
                          </div>
                          <h3 className="text-base font-bold wrap-anywhere text-[#0F2854]">
                            {a.structureName
                              ? `${courseCode} · ${a.structureName}`
                              : `${courseCode}${courseName ? ` · ${courseName}` : ''}`}
                          </h3>
                          {a.notes && (
                            <p className="mt-1 line-clamp-2 text-sm wrap-anywhere text-[#1E3A5F]">
                              {a.notes}
                            </p>
                          )}
                        </div>
                        <div>
                          <p className="text-xs text-[#1E3A5F]">Hạn nộp</p>
                          <p className="mt-1 text-sm font-semibold text-[#0F2854]">
                            {a.deadline ? preparationDate(a.deadline) : 'Không giới hạn'}
                          </p>
                        </div>
                        <div>
                          <ProgressBar
                            value={a.approved}
                            max={a.setCount}
                            aria-label={`Tiến độ kho ${courseCode}`}
                          />
                          <p className="mt-2 text-xs font-semibold text-[#1E3A5F]">
                            {a.approved}/{a.setCount} đã duyệt · {a.pending} chờ duyệt
                            {a.draft > 0 ? ` · ${a.draft} nháp` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={isOpening}
                          className={cn(ds.primaryButton, 'justify-self-end')}
                          onClick={() => void openBankAssignmentAuthoring(a)}
                        >
                          <Plus className="size-4" aria-hidden="true" />
                          {isOpening ? 'Đang mở…' : 'Soạn ngay vào kho'}
                        </button>
                      </div>
                    )
                  })}
                </DividedList>
              )}
            </section>
          )}
        </div>
      ) : (
        <section className={ds.section}>
          <SectionHeader
            icon={Library}
            title="Bộ đề chủ động vào Kho môn"
            badge={`${proactiveItems.length} bộ đề`}
            hint="Chủ động đóng góp bộ đề thi thật theo Khung đề đang hoạt động của môn (không cần chờ phân công kỳ thi)."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <FilterDropMenu
                  label="Chọn môn học"
                  value={proactiveCourseId}
                  options={(resource?.courses ?? []).map((c) => ({
                    value: c.id,
                    label: `${c.code} · ${c.name}`,
                  }))}
                  onChange={(val) => {
                    openPaperEpochRef.current += 1
                    setProactiveCourseId(val)
                    setProactivePage(1)
                    setProactiveItems([])
                    setProactiveBankAssignments([])
                    setProactiveBlueprint(null)
                    setProactiveError('')
                    setConfirmSubmitItem(null)
                    setConfirmDeleteItem(null)
                    setProactiveEditingPaper(undefined)
                    setProactiveEditingBlueprint(null)
                    setProactiveEditingAssignment(null)
                    setProactiveEditingCourse(null)
                    setProactiveViewingPaper(null)
                  }}
                  className={ds.filterCourse}
                  menuMinWidth={0}
                  wrapOptions
                />
                <ExamRefreshButton
                  busy={proactiveLoading}
                  onClick={() => void loadProactiveBank()}
                />
                <button
                  type="button"
                  className={ds.primaryButton}
                  disabled={proactiveLoading || !proactiveBlueprint || !selectedProactiveCourse}
                  title={
                    proactiveBlueprint
                      ? 'Soạn bộ đề mới nạp vào Ngân hàng Bộ Đề môn'
                      : 'Môn học chưa có Khung đề thi thật (Official Blueprint) đang hoạt động'
                  }
                  onClick={() => {
                    setProactiveEditingAssignment(null)
                    setProactiveEditingCourse(selectedProactiveCourse ?? null)
                    setProactiveEditingBlueprint(proactiveBlueprint)
                    setProactiveEditingPaper(null)
                  }}
                >
                  <Plus className="size-4" aria-hidden="true" />
                  Tạo bộ đề chủ động
                </button>
              </div>
            }
          />

          {proactiveBlueprint && (
            <div className="border-b border-[#E2ECF5] bg-[#F8FBFD] px-4 py-3 text-xs text-[#1E3A5F] sm:px-5">
              <strong className="text-[#0F2854]">
                Khung đề hiện tại v{proactiveBlueprint.version}: {proactiveBlueprint.name}
              </strong>{' '}
              · {proactiveBlueprint.sections.length} Phần · {proactiveBlueprint.totalQuestions} câu
              · {proactiveBlueprint.durationMinutes} phút
            </div>
          )}

          {!proactiveLoading && proactiveBankAssignments.length > 0 && (
            <div className="border-b border-[#CBD8E6] bg-[#F4FBFD] px-4 py-3.5 sm:px-5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold tracking-[0.04em] text-[#1C4D8D] uppercase">
                  Phân công soạn đề vào Kho môn ({proactiveBankAssignments.length})
                </p>
                <span className="text-xs text-[#1E3A5F]">
                  Trưởng Bộ Môn giao nạp trực tiếp vào Kho bộ đề môn học
                </span>
              </div>
              <div className="space-y-2">
                {proactiveBankAssignments.map((bankAssign) => {
                  const isOpening = bankAssignBusyId === bankAssign.id
                  return (
                    <div
                      key={bankAssign.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#9EB7D2] bg-white px-3.5 py-3"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="text-sm text-[#0F2854]">
                            {bankAssign.structureName || 'Phân công nạp kho môn'}
                          </strong>
                          {bankAssign.structureVersion ? (
                            <span className={ds.infoChip}>Khung v{bankAssign.structureVersion}</span>
                          ) : null}
                          <span className={ds.infoChip}>
                            {bankAssign.approved}/{bankAssign.setCount} đã duyệt
                          </span>
                          {bankAssign.deadline ? (
                            <span className="text-xs font-semibold text-[#1E3A5F]">
                              Hạn: {preparationDate(bankAssign.deadline)}
                            </span>
                          ) : null}
                        </div>
                        {bankAssign.notes && (
                          <p className="text-xs text-[#1E3A5F]">{bankAssign.notes}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={isOpening}
                        className={ds.primaryButton}
                        onClick={() => void openBankAssignmentAuthoring(bankAssign)}
                      >
                        <Plus className="size-4" aria-hidden="true" />
                        {isOpening ? 'Đang mở…' : 'Soạn ngay vào kho'}
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {proactiveError && (
            <div className="p-4">
              <ExamLoadError
                message={proactiveError}
                onRetry={() => void loadProactiveBank()}
              />
            </div>
          )}

          {proactiveLoading ? (
            <LoadingState />
          ) : !proactiveBlueprint ? (
            <div className="p-6">
              <EmptyState
                icon={Library}
                title="Môn học chưa có Khung đề thi thật"
                description="Trưởng Bộ Môn cần cấu hình Khung đề thi thật (Official Blueprint) trước khi giảng viên soạn bộ đề chủ động vào kho môn."
              />
            </div>
          ) : proactiveItems.length === 0 ? (
            <div className="space-y-3 p-6">
              <EmptyState
                icon={Library}
                title="Chưa có bộ đề chủ động nào cho môn học này"
                description="Bấm Tạo bộ đề chủ động để soạn đề theo từng Phần/Slot của Khung đề môn và gửi Trưởng Bộ Môn duyệt nạp kho."
                action={
                  <button
                    type="button"
                    className={ds.primaryButton}
                    onClick={() => {
                      setProactiveEditingAssignment(null)
                      setProactiveEditingCourse(selectedProactiveCourse ?? null)
                      setProactiveEditingBlueprint(proactiveBlueprint)
                      setProactiveEditingPaper(null)
                    }}
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    Tạo bộ đề chủ động
                  </button>
                }
              />
            </div>
          ) : (
            <>
              <DividedList as="div" className="px-4 sm:px-5">
                {visibleProactiveItems.map((item) => {
                  const isOwner = item.createdBy === user?.id
                  const canEdit =
                    isOwner && ['DRAFT', 'NEEDS_REVISION', 'REJECTED'].includes(item.status)
                  const canSubmit = isOwner && ['DRAFT', 'NEEDS_REVISION'].includes(item.status)
                  const canDeleteDraft =
                    isOwner && ['DRAFT', 'NEEDS_REVISION', 'REJECTED'].includes(item.status)
                  const expectedTotalQuestions =
                    item.structureId === proactiveBlueprint.id
                      ? proactiveBlueprint.totalQuestions
                      : null
                  const hasEnoughQuestions =
                    expectedTotalQuestions === null
                      ? item.questionCount > 0
                      : item.questionCount >= expectedTotalQuestions
                  const isBusy = proactiveActionBusyId === item.id
                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-4"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="text-base text-[#0F2854]">{item.setCode}</strong>
                          <ExamStatusBadge status={item.status} />
                          <span className={ds.infoChip}>Khung v{item.structureVersion}</span>
                          {item.assignmentId ? (
                            <span className={ds.infoChip}>Theo phân công kho</span>
                          ) : (
                            <span className={ds.mutedChip}>Chủ động</span>
                          )}
                        </div>
                        <p className="text-xs text-[#1E3A5F]">
                          {item.questionCount} câu
                          {expectedTotalQuestions !== null
                            ? ` / ${expectedTotalQuestions} câu`
                            : ''}
                          {item.approvedAt ? ` · Duyệt lúc ${preparationDate(item.approvedAt)}` : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {canEdit && (
                          <button
                            type="button"
                            disabled={isBusy}
                            className={ds.outlineButton}
                            onClick={() => void openProactivePaper(item, 'edit')}
                          >
                            Chỉnh sửa
                          </button>
                        )}
                        {canSubmit && (
                          <button
                            type="button"
                            disabled={isBusy || !hasEnoughQuestions}
                            title={
                              !hasEnoughQuestions
                                ? 'Cần soạn đủ số câu theo Khung đề trước khi gửi duyệt.'
                                : undefined
                            }
                            className={ds.primaryButton}
                            onClick={() => setConfirmSubmitItem(item)}
                          >
                            <Send className="size-4" aria-hidden="true" />
                            Gửi duyệt
                          </button>
                        )}
                        {canDeleteDraft && (
                          <button
                            type="button"
                            disabled={isBusy}
                            className={cn(
                              ds.outlineButton,
                              'border-[#c2415b] text-[#9f1239] hover:border-[#9f1239] hover:bg-[#fff1f3]',
                            )}
                            onClick={() => setConfirmDeleteItem(item)}
                          >
                            <Trash2 className="size-4" aria-hidden="true" />
                            Xóa nháp
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          className={ds.outlineButton}
                          onClick={() => void openProactivePaper(item, 'view')}
                        >
                          <Eye className="size-4" aria-hidden="true" />
                          Xem đề
                        </button>
                      </div>
                    </div>
                  )
                })}
              </DividedList>
              {proactiveTotalPages > 1 && (
                <ListPagination
                  label="Phân trang bộ đề chủ động"
                  page={currentProactivePage}
                  pageCount={proactiveTotalPages}
                  onPageChange={setProactivePage}
                />
              )}
            </>
          )}
        </section>
      )}

      {proactiveEditingPaper !== undefined &&
        effectiveEditingBlueprint &&
        effectiveEditingCourse && (() => {
          const legacyBp = toLegacyBlueprint(effectiveEditingBlueprint, proactiveClos)
          const resolvedAssignment = proactiveEditingAssignment
            ? toBankExamAuthoringAssignment(
                proactiveEditingAssignment,
                effectiveEditingCourse.code,
                legacyBp,
              )
            : null
          return (
            <ExamPaperAuthoringDialog
              key={`${proactiveEditingPaper?.id ?? proactiveEditingAssignment?.id ?? 'new-proactive'}-${effectiveEditingBlueprint.id}`}
              preparation={{
                courseId: effectiveEditingCourse.id,
                courseCode: effectiveEditingCourse.code,
                title: resolvedAssignment
                  ? `Kho đề ${effectiveEditingCourse.code} (Phân công)`
                  : `Kho đề ${effectiveEditingCourse.code} (Chủ động)`,
                sessionId: null,
              }}
              assignment={resolvedAssignment}
              blueprint={legacyBp}
              officialBlueprint={effectiveEditingBlueprint}
              questionTypes={proactiveQuestionTypes}
              clos={proactiveClos}
              paper={proactiveEditingPaper ?? undefined}
              onClose={() => {
                setProactiveEditingPaper(undefined)
                setProactiveEditingBlueprint(null)
                setProactiveEditingAssignment(null)
                setProactiveEditingCourse(null)
              }}
              onSaved={() => {
                setProactiveEditingPaper(undefined)
                setProactiveEditingBlueprint(null)
                setProactiveEditingAssignment(null)
                setProactiveEditingCourse(null)
                setRevision((n) => n + 1)
                if (activeTab === 'proactive') {
                  void loadProactiveBank()
                }
              }}
            />
          )
        })()}

      {confirmSubmitItem && (
        <ConfirmDialog
          variant="calm"
          tone="info"
          eyebrow="GỬI DUYỆT BỘ ĐỀ CHỦ ĐỘNG"
          title={`Gửi duyệt bộ đề "${confirmSubmitItem.setCode}"?`}
          message="Bộ đề chủ động sẽ được chuyển sang trạng thái Chờ Trưởng Bộ Môn duyệt nạp vào Ngân hàng Bộ Đề môn học."
          confirmLabel="Xác nhận gửi duyệt"
          cancelLabel="Hủy"
          pending={proactiveActionBusyId === confirmSubmitItem.id}
          onConfirm={() => void submitProactivePaper(confirmSubmitItem)}
          onCancel={() => setConfirmSubmitItem(null)}
        />
      )}

      {confirmDeleteItem && (
        <ConfirmDialog
          variant="calm"
          tone="danger"
          eyebrow="XÓA BẢN NHÁP CHỦ ĐỘNG"
          title={`Xóa bản nháp "${confirmDeleteItem.setCode}"?`}
          message="Bản nháp sẽ được hủy kích hoạt và giải phóng lượt sử dụng câu hỏi đã chọn. Lịch sử đối soát vẫn được lưu giữ."
          confirmLabel="Xác nhận xóa nháp"
          cancelLabel="Hủy"
          pending={proactiveActionBusyId === confirmDeleteItem.id}
          onConfirm={() => void deleteProactivePaper(confirmDeleteItem)}
          onCancel={() => setConfirmDeleteItem(null)}
        />
      )}

      {proactiveViewingPaper && (
        <ExamPaperReviewDrawer
          key={proactiveViewingPaper.id}
          paper={proactiveViewingPaper}
          author={user?.fullName ?? 'Bạn'}
          clos={proactiveClos}
          readOnly
          reviewer={false}
          onClose={() => setProactiveViewingPaper(null)}
          onReviewed={() => {}}
        />
      )}
    </div>
  )
}
