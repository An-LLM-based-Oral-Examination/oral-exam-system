import { drawerButtons } from '@/design/drawerButtons'
import { BlueprintRequestSummary } from '@/components/official-exams/BlueprintRequestSummary'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowRight, BookOpen, CalendarClock, Check, ChevronDown, CircleCheck, ClipboardList, Eye, FilePenLine, Hourglass, Library, LockKeyhole, PencilLine, Plus, Send, Trash2, TriangleAlert, X } from 'lucide-react'
import { FormDialog } from '@/design/overlays'
import { useAuth } from '@/hooks/useAuth'
import { useWorkspaceNavigation } from '@/components/layout/WorkspaceNavigation'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { ds, SECTION_LIST_PAGE_SIZE } from '@/design/system'
import { SectionHeader } from '@/design/ui'
import { cn } from '@/lib/utils'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { courseService } from '@/services/course.service'
import { examPreparationService as service } from '@/services/examPreparation.service'
import { examSetBankService } from '@/services/examSetBank.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import { PAPER_LABELS, preparationDate, preparationError } from '@/lib/examPreparation'
import { BlueprintSections } from '@/components/official-exams/BlueprintSections'
import { StatusTabs } from '@/components/common/StatusTabs'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { fieldLabelClass } from '@/components/common/formFieldClasses'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { EmptyState } from '@/components/common/EmptyState'
import { SectionListError, SectionListLoading } from '@/components/common/SectionListState'
import { isNetworkError } from '@/lib/userMessage'
import { DividedList } from '@/components/common/DividedList'
import { ListPagination, RowListPagination } from '@/components/common/ListPagination'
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

const assignedPaperTabs = [
  { value: 'PREPARING', label: 'Đang chuẩn bị', dotClass: 'bg-[#4988C4]' },
  { value: 'PENDING', label: 'Chờ duyệt', dotClass: 'bg-[#663B8F]' },
  { value: 'SUPPLEMENT', label: 'Cần bổ sung', dotClass: 'bg-rose-600' },
  { value: 'CLOSED', label: 'Đã đóng', dotClass: 'bg-slate-500' },
  { value: 'COMPLETE', label: 'Hoàn thành', dotClass: 'bg-[#16836a]' },
  { value: 'ALL', label: 'Tất cả', dotClass: 'bg-[#4988C4]' },
] as const

const independentGroupStatusLabels: Record<string, string> = {
  DRAFT: 'bản nháp',
  SUBMITTED_FOR_REVIEW: 'bộ chờ duyệt',
  NEEDS_REVISION: 'bộ cần chỉnh sửa',
  OFFICIAL: 'bộ đã duyệt',
  REJECTED: 'bộ bị từ chối',
  ALL: 'bộ đề',
}

function paginatePaperGroups(groups: ExamSetBankItemDto[][]) {
  const pages: ExamSetBankItemDto[][] = []
  for (const group of groups) {
    const page = pages.at(-1)
    if (page && page.length + group.length <= SECTION_LIST_PAGE_SIZE) page.push(...group)
    else pages.push([...group])
  }
  return pages
}

function requestDeadlineDistance(milliseconds: number) {
  const minutes = Math.floor(Math.abs(milliseconds) / 60_000)
  if (minutes < 1) return 'dưới 1 phút'
  if (minutes < 60) return `${minutes} phút`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} giờ`
  const extraHours = hours % 24
  return `${Math.floor(hours / 24)} ngày${extraHours ? ` ${extraHours} giờ` : ''}`
}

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
    sessionId: assignment.sessionId,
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
  const setAuthoring = useWorkspaceNavigation()?.setAuthoring
  const { user } = useAuth()
  const { sessionId, assignmentId } = useParams()
  const navigate = useNavigate()
  const allowed = user?.role === 'Instructor'
  const [requestsExpanded, setRequestsExpanded] = useState(false)
  const [requestPage, setRequestPage] = useState(1)
  const [detailRequest, setDetailRequest] = useState<CourseAuthoringAssignmentDto | null>(null)
  const [requestBlueprint, setRequestBlueprint] = useState<OfficialBlueprintDto | null>(null)
  const [requestBlueprintState, setRequestBlueprintState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [createOpen, setCreateOpen] = useState(false)
  const [createRequestId, setCreateRequestId] = useState('choose')
  const [createBlueprintId, setCreateBlueprintId] = useState('')
  const [submitRequestId, setSubmitRequestId] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const [resource, setResource] = useState<{
    preparations: ExamPreparation[]
    courses: { id: string; code: string; name: string; academicProgramCode?: string | null }[]
    bankAssignments: CourseAuthoringAssignmentDto[]
    bankLoadError: string
  }>()
  const [error, setError] = useState('')
  const [assignmentActionError, setAssignmentActionError] = useState('')
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  // Shared authoring workspace for assigned and independent papers.
  const [proactiveCourseId, setProactiveCourseId] = useState('')
  const [proactiveLoading, setProactiveLoading] = useState(false)
  const [proactiveLoadFailed, setProactiveLoadFailed] = useState(false)
  const [proactiveError, setProactiveError] = useState('')
  const [courseBlueprints, setCourseBlueprints] = useState<Record<string, Pick<OfficialBlueprintDto, 'id' | 'name' | 'version' | 'totalQuestions' | 'isActive'>[]>>({})
  const [proactiveClos, setProactiveClos] = useState<CourseClo[]>([])
  const [proactiveQuestionTypes, setProactiveQuestionTypes] = useState<CourseQuestionTypeDto[]>([])
  const [proactiveItems, setProactiveItems] = useState<ExamSetBankItemDto[]>([])
  const [proactivePage, setProactivePage] = useState(1)
  const [requestStatus, setRequestStatus] = useState('')
  const [paperStatus, setPaperStatus] = useState('DRAFT')
  const [paperScope, setPaperScope] = useState<'assigned' | 'independent'>('assigned')
  const [paperCourseId, setPaperCourseId] = useState('')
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
  const [confirmSubmitItems, setConfirmSubmitItems] = useState<ExamSetBankItemDto[]>([])
  const [submissionOrigin, setSubmissionOrigin] = useState<ExamSetBankItemDto[]>([])
  const [mixedSubmissionRequestId, setMixedSubmissionRequestId] = useState<string | null>(null)
  const [selectedPaperIds, setSelectedPaperIds] = useState<string[]>([])
  const [paperGroupExpansion, setPaperGroupExpansion] = useState<Record<string, boolean>>({})
  const [submitError, setSubmitError] = useState('')
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<ExamSetBankItemDto | null>(null)
  const submittingProactiveRef = useRef(false)
  const openPaperEpochRef = useRef(0)
  const requestEpochRef = useRef(0)


  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!allowed) return
    const controller = new AbortController()
    void (async () => {
      try {
        const [preparations, courses] = await Promise.all([
          service.list(undefined, controller.signal),
          courseService.getLecturerCourses(),
        ])
        if (controller.signal.aborted) return
        const bankAssignmentGroups =
          typeof examSetBankService.listAuthoringAssignments === 'function' && courses.length > 0
            ? await Promise.allSettled(
                courses.map((c) =>
                  examSetBankService.listAuthoringAssignments(c.id, { bankOnly: true }, controller.signal),
                ),
              )
            : []
        if (controller.signal.aborted) return
        const bankAssignments = bankAssignmentGroups
          .flatMap((result) => result.status === 'fulfilled' ? result.value : [])
          .filter(
            (a) => a.lecturerId === user?.id && (a.isBankAssignment || a.sessionId === null),
          )
        const failedBank = bankAssignmentGroups.find((result) => result.status === 'rejected')
        const bankLoadError = failedBank ? preparationError(failedBank.reason) : ''
        setResource({ preparations, courses, bankAssignments, bankLoadError })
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

  const courses = resource?.courses
  const loadProactiveBank = useCallback(
    async (signal?: AbortSignal) => {
      if (!allowed || !courses?.length) return
      setProactiveLoading(true)
      setProactiveLoadFailed(false)
      setProactiveError('')
      try {
        const results = await Promise.all(courses.map(async ({ id }) => {
          const [active, first] = await Promise.all([
            officialBlueprintService.listVersions
              ? officialBlueprintService.listVersions(id, signal)
              : officialBlueprintService.getActive(id, signal).then(r => r.blueprint ? [r.blueprint] : []),
            examSetBankService.list(id, { pageNumber: 1, pageSize: 100 }, signal),
          ])
          const items = [...first.items]
          for (let page = 2; page <= first.totalPages && !signal?.aborted; page++) {
            const result = await examSetBankService.list(id, { pageNumber: page, pageSize: 100 }, signal)
            items.push(...result.items)
          }
          return { id, blueprint: active, items }
        }))
        if (signal?.aborted) return
        setCourseBlueprints(Object.fromEntries(results.map(({ id, blueprint }) => [id, blueprint])))
        setProactiveItems(results.flatMap(({ items }) => items).filter((item) => !item.isSampleSet && item.createdBy === user?.id))
      } catch {
        if (!signal?.aborted) setProactiveLoadFailed(true)
      } finally {
        if (!signal?.aborted) setProactiveLoading(false)
      }
    },
    [allowed, courses, user?.id],
  )

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => void loadProactiveBank(controller.signal), 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [loadProactiveBank])

  async function openAssignedAuthoring(bankAssign: CourseAuthoringAssignmentDto) {
    const requestEpoch = ++openPaperEpochRef.current
    setBankAssignBusyId(bankAssign.id)
    setAssignmentActionError('')
    setProactiveError('')
    try {
      const targetCourse = (resource?.courses ?? []).find((c) => c.id === bankAssign.courseId)
      const [bp, cloList, qtList] = await Promise.all([
        bankAssign.structureId && typeof officialBlueprintService.getVersion === 'function'
          ? officialBlueprintService.getVersion(bankAssign.courseId, bankAssign.structureId)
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
        setAssignmentActionError(msg)
        setProactiveError(msg)
        return
      }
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
      setCreateOpen(false)
    } catch (err) {
      if (openPaperEpochRef.current === requestEpoch) {
        if (!isNetworkError(err)) {
          const msg = preparationError(err)
          setAssignmentActionError(msg)
          setProactiveError(msg)
        }
      }
    } finally {
      if (openPaperEpochRef.current === requestEpoch) {
        setBankAssignBusyId(null)
      }
    }
  }

  async function openProactivePaper(item: ExamSetBankItemDto, mode: 'edit' | 'view') {
    const requestEpoch = ++openPaperEpochRef.current
    setProactiveActionBusyId(item.id)
    setProactiveError('')
    try {
      const detail = await service.paperById(item.id)
      if (openPaperEpochRef.current !== requestEpoch) return
      if (mode === 'view') {
        const clos = await courseCloService.list(item.courseId)
        if (openPaperEpochRef.current !== requestEpoch) return
        setProactiveClos(clos.filter((clo) => clo.isActive))
        setProactiveViewingPaper(detail)
        return
      }
      const [blueprint, clos, types] = await Promise.all([
        officialBlueprintService.getVersion(item.courseId, detail.structureId),
        courseCloService.list(item.courseId),
        courseQuestionTypeService.list(item.courseId, false),
      ])
      if (openPaperEpochRef.current !== requestEpoch) return
      setProactiveClos(clos.filter((clo) => clo.isActive))
      setProactiveQuestionTypes(types.filter((type) => type.isActive))
      setProactiveEditingAssignment(requests.find((request) => request.id === item.assignmentId) ?? null)
      setProactiveEditingCourse(courses?.find((course) => course.id === item.courseId) ?? null)
      setProactiveEditingBlueprint(blueprint)
      setProactiveViewingPaper(null)
      setProactiveEditingPaper(detail)
    } catch (err) {
      if (openPaperEpochRef.current === requestEpoch && !isNetworkError(err)) setProactiveError(preparationError(err))
    } finally {
      if (openPaperEpochRef.current === requestEpoch) setProactiveActionBusyId(null)
    }
  }

  async function submitSelectedPapers() {
    const first = confirmSubmitItems[0]
    if (!first || submittingProactiveRef.current || !canConfirmSubmission) return
    submittingProactiveRef.current = true
    setProactiveActionBusyId(first.id)
    setSubmitError('')
    const submittedIds: string[] = []
    try {
      if (submitRequestId) {
        const ids = confirmSubmitItems.map((paper) => paper.id)
        await service.submitAssignment(submitRequestId, ids, true)
        submittedIds.push(...ids)
      } else {
        const batchId = crypto.randomUUID?.() ??
          Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('')
        for (const paper of confirmSubmitItems) {
          await service.submitSinglePaper(paper.id, null, batchId)
          submittedIds.push(paper.id)
        }
      }
      toast.success(`Đã gửi duyệt ${submittedIds.length} bộ đề.`)
      closeSubmission()
    } catch (err) {
      setConfirmSubmitItems(confirmSubmitItems.filter((paper) => !submittedIds.includes(paper.id)))
      const prefix = submittedIds.length ? `Đã gửi ${submittedIds.length} bộ. ` : ''
      setSubmitError(prefix + preparationError(err))
    } finally {
      if (submittedIds.length > 0) {
        setSelectedPaperIds((ids) => ids.filter((id) => !submittedIds.includes(id)))
        setProactiveItems((items) => items.map((paper) => submittedIds.includes(paper.id)
          ? { ...paper, status: 'SUBMITTED_FOR_REVIEW', assignmentId: submitRequestId || null }
          : paper))
        setRevision((value) => value + 1)
        void loadProactiveBank()
      }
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
      toast.success(`Đã thu hồi bộ đề "${item.setCode}".`)
      setProactiveViewingPaper((paper) => paper?.id === item.id ? null : paper)
      setConfirmDeleteItem(null)
      setRevision((n) => n + 1)
      void loadProactiveBank()
    } catch (err) {
      setConfirmDeleteItem(null)
      if (!isNetworkError(err)) setProactiveError(preparationError(err))
    } finally {
      submittingProactiveRef.current = false
      setProactiveActionBusyId(null)
    }
  }

  const requests = [
    ...(resource?.preparations ?? []).flatMap((prep) => prep.assignments
      .filter((assignment) => assignment.lecturerId === user?.id)
      .map((assignment): CourseAuthoringAssignmentDto => ({
        ...assignment, courseId: prep.courseId, sessionId: prep.sessionId,
        sessionTitle: prep.title, isBankAssignment: false, structureName: assignment.blueprint?.name ?? null,
        structureVersion: assignment.blueprint?.version ?? null, assignedBy: '',
        approved: Math.max(assignment.approved, assignment.handedOver),
      }))),
    ...(resource?.bankAssignments ?? []),
  ]
  const remaining = (a: CourseAuthoringAssignmentDto) => Math.max(0, a.setCount - a.approved - a.pending)
  const preparationFor = (a: CourseAuthoringAssignmentDto) =>
    a.sessionId
      ? (resource?.preparations ?? []).find((preparation) => preparation.sessionId === a.sessionId)
      : undefined
  const isClosedRequest = (a: CourseAuthoringAssignmentDto) => {
    const preparation = preparationFor(a)
    if (!preparation) return false
    return preparation.status === 'HANDED_OVER' || Boolean(
      preparation.isUsingOutdatedBlueprint ||
      (preparation.activeCourseBlueprintId && a.structureId &&
        preparation.activeCourseBlueprintId !== a.structureId) ||
      (preparation.activeCourseBlueprintVersion != null && a.structureVersion != null &&
        preparation.activeCourseBlueprintVersion !== a.structureVersion),
    )
  }
  const acceptsPapers = (a: CourseAuthoringAssignmentDto) => remaining(a) > 0 &&
    Boolean(a.structureId) && Date.parse(a.deadline) > now &&
    !isClosedRequest(a)
  const todo = requests.filter(acceptsPapers).sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline))
  const selectedCreateRequest = todo.find((request) => request.id === createRequestId)
  const isDueSoon = (a: CourseAuthoringAssignmentDto) => Date.parse(a.deadline) - now <= 72 * 3600000
  const dueSoonCount = todo.filter(isDueSoon).length
  const overdueRequests = requests.filter((request) => remaining(request) > 0 && !isClosedRequest(request) && Date.parse(request.deadline) <= now)
  const expectedQuestions = (item: ExamSetBankItemDto) => {
    if (item.expectedQuestionCount !== undefined) return item.expectedQuestionCount
    const blueprint = courseBlueprints[item.courseId]?.find(v => v.id === item.structureId)
    return blueprint?.id === item.structureId ? blueprint?.totalQuestions ?? null : null
  }
  const hasCompleteQuestionCount = (item: ExamSetBankItemDto) => {
    const expected = expectedQuestions(item)
    return expected !== null && expected > 0 && item.questionCount === expected
  }
  const requestsById = new Map(requests.map(request => [request.id, request]))
  const authoredByRequest = new Map(requests.map(request => [request.id, request.approved + request.pending]))
  for (const paper of proactiveItems) {
    const request = paper.assignmentId && requestsById.get(paper.assignmentId)
    if (!request || paper.status !== 'DRAFT' || !hasCompleteQuestionCount(paper) ||
      paper.courseId !== request.courseId || paper.structureId !== request.structureId) continue
    authoredByRequest.set(request.id, (authoredByRequest.get(request.id) ?? 0) + 1)
  }
  const requestStates = {
    SUPPLEMENT: { label: 'Cần bổ sung', tone: 'text-rose-800', Icon: TriangleAlert },
    OPEN: { label: 'Còn thiếu', tone: 'text-[#1C4D8D]', Icon: ClipboardList },
    READY: { label: 'Chờ gửi duyệt', tone: 'text-amber-800', Icon: Send },
    PENDING: { label: 'Chờ duyệt', tone: 'text-[#663B8F]', Icon: Hourglass },
    COMPLETE: { label: 'Hoàn thành', tone: 'text-[#17654C]', Icon: CircleCheck },
    OVERDUE: { label: 'Quá hạn', tone: 'text-rose-800', Icon: TriangleAlert },
    CLOSED: { label: 'Đã đóng', tone: 'text-[#4C6077]', Icon: LockKeyhole },
  }
  function statusOfRequest(request: CourseAuthoringAssignmentDto): keyof typeof requestStates {
    if (request.approved >= request.setCount) return 'COMPLETE'
    if (remaining(request) === 0) return 'PENDING'
    if (isClosedRequest(request)) return 'CLOSED'
    if (Date.parse(request.deadline) <= now) return 'OVERDUE'
    if (!acceptsPapers(request)) return 'CLOSED'
    if ((authoredByRequest.get(request.id) ?? 0) >= request.setCount) return 'READY'
    return request.hasReturnedPapers || request.needsRevision > 0 || request.rejected > 0 ? 'SUPPLEMENT' : 'OPEN'
  }
  const orderedRequests = requests.map(request => {
    const status = statusOfRequest(request)
    const group = status === 'OPEN' || status === 'READY' ? 'PREPARING'
      : status === 'OVERDUE' ? 'CLOSED' : status
    const active = group === 'PREPARING' || group === 'SUPPLEMENT'
    const urgent = active && isDueSoon(request)
    const timeToDeadline = Date.parse(request.deadline) - now
    const deadlineStatus = status === 'OVERDUE' ? `Quá hạn ${requestDeadlineDistance(timeToDeadline)}`
      : active ? `Còn ${requestDeadlineDistance(timeToDeadline)}` : null
    const priority = urgent ? -1 : assignedPaperTabs.findIndex((tab) => tab.value === group)
    return { request, status, group, ...requestStates[status], deadlineStatus, priority,
      heading: urgent ? 'Sắp đến hạn' : assignedPaperTabs[priority].label,
      deadlineOrder: active ? timeToDeadline : 0 }
  }).sort((a, b) => a.priority - b.priority || a.deadlineOrder - b.deadlineOrder)
  useEffect(() => {
    setAuthoring?.(todo.length + overdueRequests.length)
  }, [setAuthoring, todo.length, overdueRequests.length])
  const requestTitle = (a: CourseAuthoringAssignmentDto) => a.sessionTitle || a.structureName || 'Bổ sung Kho môn'
  const requestOptions = (courseId: string, structureIds: Set<string>) => [
    { value: '', label: 'Không theo yêu cầu' },
    ...todo.filter((a) => a.courseId === courseId && a.structureId && structureIds.has(a.structureId))
      .map((a) => ({ value: a.id, label: `${requestTitle(a)} · còn thiếu ${remaining(a)} bộ · ${preparationDate(a.deadline)}` })),
  ]
  const requestPages = Math.max(1, Math.ceil(orderedRequests.length / SECTION_LIST_PAGE_SIZE))
  const currentRequestPage = Math.min(requestPage, requestPages)
  const showRequestPagination = requestsExpanded && requestPages > 1
  const visibleRequests = requestsExpanded
    ? orderedRequests.slice((currentRequestPage - 1) * SECTION_LIST_PAGE_SIZE, currentRequestPage * SECTION_LIST_PAGE_SIZE)
    : orderedRequests.slice(0, 2)

  async function openRequest(a: CourseAuthoringAssignmentDto) {
    const epoch = ++requestEpochRef.current
    setDetailRequest(a)
    setRequestBlueprint(null)
    setRequestBlueprintState(a.structureId ? 'loading' : 'ready')
    if (!a.structureId) return
    try {
      const blueprint = await officialBlueprintService.getVersion(a.courseId, a.structureId)
      if (epoch !== requestEpochRef.current) return
      setRequestBlueprint(blueprint)
      setRequestBlueprintState('ready')
    } catch {
      if (epoch === requestEpochRef.current) setRequestBlueprintState('error')
    }
  }

  const hasResource = Boolean(resource)
  const openLinkedRequest = useEffectEvent((linkedSessionId: string, linkedAssignmentId: string) => {
    const request = requests.find((a) => a.id === linkedAssignmentId && a.sessionId === linkedSessionId)
    if (request) void openRequest(request)
    else toast.error('Không tìm thấy yêu cầu soạn đề.')
  })

  useEffect(() => {
    if (!hasResource || !sessionId || !assignmentId) return
    const timer = window.setTimeout(() => openLinkedRequest(sessionId, assignmentId), 0)
    return () => window.clearTimeout(timer)
  }, [hasResource, sessionId, assignmentId])

  const selectedProactiveCourse = (resource?.courses ?? []).find((c) => c.id === proactiveCourseId)
  const availableBlueprints = (courseBlueprints[proactiveCourseId] ?? []).filter(v => v.isActive)
  const proactiveBlueprint = availableBlueprints.find(v => v.id === createBlueprintId)
  const effectiveEditingCourse = proactiveEditingCourse
  const effectiveEditingBlueprint = proactiveEditingBlueprint
  const displayPaperStatus = (item: ExamSetBankItemDto) =>
    item.status === 'OFFICIAL' && item.handedOverToCurrentSession ? 'HANDED_OVER' : item.status
  const requestRank = new Map(orderedRequests.map(({ request }, index) => [request.id, index]))
  const paperRank = (item: ExamSetBankItemDto) =>
    requestRank.get(item.assignmentId ?? '') ?? orderedRequests.length
  const assignedPapers = proactiveItems
    .filter((item) => Boolean(item.assignmentId))
    .sort((a, b) => paperRank(a) - paperRank(b))
  const independentPapers = proactiveItems.filter((item) => !item.assignmentId)
  const isAssignedScope = paperScope === 'assigned'
  const scopePapers = isAssignedScope ? assignedPapers : independentPapers
  const courseCodes = new Map(courses?.map((course) => [course.id, course.code]))
  const scopeCourseIds = new Set(scopePapers.map((paper) => paper.courseId))
  const showPaperCourseFilter = scopeCourseIds.size > 1
  const activePaperCourseId = showPaperCourseFilter && scopeCourseIds.has(paperCourseId) ? paperCourseId : ''
  const courseScopedPapers = activePaperCourseId
    ? scopePapers.filter((paper) => paper.courseId === activePaperCourseId) : scopePapers
  const assignedGroup = (item: ExamSetBankItemDto) => orderedRequests[paperRank(item)]?.group ?? 'CLOSED'
  const scopeStatus = isAssignedScope
    ? requestStatus || (courseScopedPapers.length ? assignedGroup(courseScopedPapers[0]) : 'PREPARING')
    : paperStatus
  const matchesScopeStatus = (item: ExamSetBankItemDto, status: string) => {
    if (status === 'ALL') return true
    if (isAssignedScope) return assignedGroup(item) === status
    const displayed = displayPaperStatus(item)
    return displayed === status || (status === 'OFFICIAL' && displayed === 'HANDED_OVER')
  }
  const filteredPapers = courseScopedPapers.filter((item) => matchesScopeStatus(item, scopeStatus))
  function changePaperScope(scope: typeof paperScope) {
    setPaperScope(scope)
    setPaperCourseId('')
    setSelectedPaperIds([])
    setProactivePage(1)
  }
  const isDraft = (item: ExamSetBankItemDto) =>
    item.createdBy === user?.id && item.status === 'DRAFT'
  const authoringProgressLabel = (request: CourseAuthoringAssignmentDto) => {
    const missing = request.setCount - (authoredByRequest.get(request.id) ?? 0)
    return missing > 0 ? `Cần soạn thêm ${missing} bộ` : 'Đã soạn đủ'
  }
  const canSelectPaper = (item: ExamSetBankItemDto) => {
    const request = item.assignmentId ? requestsById.get(item.assignmentId) : undefined
    const expected = expectedQuestions(item)
    return isDraft(item) && (!request || acceptsPapers(request)) &&
      (expected === null ? !request && item.questionCount > 0 : hasCompleteQuestionCount(item))
  }
  const canWithdrawPaper = (item: ExamSetBankItemDto) =>
    item.createdBy === user?.id && ['DRAFT', 'NEEDS_REVISION', 'REJECTED'].includes(item.status)
  const canEditPaper = (item: ExamSetBankItemDto) =>
    canWithdrawPaper(item) && item.status !== 'REJECTED'
  const viewedItem = proactiveItems.find((item) => item.id === proactiveViewingPaper?.id)
  const groupKey = (item: ExamSetBankItemDto) => item.assignmentId
    ? `request:${item.assignmentId}`
    : `independent:${item.courseId}`
  const selectedPapers = filteredPapers.filter((item) => selectedPaperIds.includes(item.id) && canSelectPaper(item))
  const activeGroup = selectedPapers[0] ? groupKey(selectedPapers[0]) : undefined
  const confirmSubmitItem = confirmSubmitItems[0]
  const submissionAnchor = submissionOrigin[0]
  const mixedSubmissionRequest = requestsById.get(mixedSubmissionRequestId ?? submitRequestId)
  const submissionCandidates = (request: CourseAuthoringAssignmentDto) => proactiveItems.filter((paper) =>
    (paper.assignmentId === request.id || paper.assignmentId === null) && paper.courseId === request.courseId &&
    paper.structureId === request.structureId && canSelectPaper(paper) && hasCompleteQuestionCount(paper))
  const mixedCandidates = mixedSubmissionRequest ? submissionCandidates(mixedSubmissionRequest) : []
  const mixedRequiredCount = mixedSubmissionRequest ? remaining(mixedSubmissionRequest) : 0
  const submissionOptions = submissionAnchor
    ? requestOptions(submissionAnchor.courseId, new Set(submissionOrigin.map((paper) => paper.structureId))) : []
  const canConfirmSubmission = mixedSubmissionRequestId || submitRequestId
    ? Boolean(mixedSubmissionRequest && acceptsPapers(mixedSubmissionRequest) && mixedRequiredCount > 0 &&
      confirmSubmitItems.length === mixedRequiredCount &&
      confirmSubmitItems.every((paper) => mixedCandidates.some((candidate) => candidate.id === paper.id)))
    : confirmSubmitItems.length > 0 && submissionOptions.some((option) => option.value === '')

  function closeSubmission() {
    setMixedSubmissionRequestId(null)
    setSubmissionOrigin([])
    setConfirmSubmitItems([])
  }

  function changeSubmissionRequest(id: string) {
    setSubmitRequestId(id)
    setSubmitError('')
    const request = requestsById.get(id)
    const candidates = request ? submissionCandidates(request) : proactiveItems.filter(canSelectPaper)
    const candidateIds = new Set(candidates.map((paper) => paper.id))
    setConfirmSubmitItems(submissionOrigin.filter((paper) => candidateIds.has(paper.id)))
  }

  function openMixedSubmission(request: CourseAuthoringAssignmentDto, papers: ExamSetBankItemDto[]) {
    setMixedSubmissionRequestId(request.id)
    setSubmitRequestId(request.id)
    setSubmitError('')
    setConfirmSubmitItems(papers)
  }

  function openGroupSubmission(papers: ExamSetBankItemDto[]) {
    const first = papers[0]
    if (!first) return
    const sameStructure = papers.every((paper) => paper.structureId === first.structureId)
    const original = todo.find((request) => request.id === first.assignmentId &&
      request.courseId === first.courseId && request.structureId === first.structureId &&
      remaining(request) === papers.length)
    setSubmitRequestId(first.assignmentId === null ? '' : original && sameStructure ? original.id : 'choose')
    setSubmitError('')
    setSubmissionOrigin(papers)
    setConfirmSubmitItems(papers)
  }
  const papersByRequest = new Map<string, ExamSetBankItemDto[]>()
  for (const paper of filteredPapers) {
    const key = groupKey(paper)
    const group = papersByRequest.get(key)
    if (group) group.push(paper)
    else papersByRequest.set(key, [paper])
  }
  const paperGroups = [...papersByRequest.values()]
  const orderedGroups = isAssignedScope ? paperGroups : paperGroups.sort(([a], [b]) =>
    (courseCodes.get(a.courseId) ?? '').localeCompare(courseCodes.get(b.courseId) ?? '', 'vi', { numeric: true })
      || a.courseId.localeCompare(b.courseId),
  ).map((papers) => [...papers].sort((a, b) => a.structureVersion - b.structureVersion))
  const paperPages = paginatePaperGroups(orderedGroups)
  const proactiveTotalPages = Math.max(1, paperPages.length)
  const currentProactivePage = Math.min(proactivePage, proactiveTotalPages)
  const visibleProactiveItems = paperPages[currentProactivePage - 1] ?? []
  const viewingIndex = visibleProactiveItems.findIndex(item => item.id === proactiveViewingPaper?.id)
  const firstVisibleGroup = visibleProactiveItems[0] ? groupKey(visibleProactiveItems[0]) : undefined

  if (!allowed) return <ExamLoadError message="Bạn không có quyền soạn đề thi." />

  return (
    <div className="space-y-4">
      <section
        aria-labelledby="authoring-requests-heading"
        className="overflow-hidden rounded-2xl border border-[#AFC4DC] bg-[#EDF3FA] shadow-sm"
      >
          <div className="flex flex-wrap items-center justify-between gap-2 bg-[#E1ECF8] px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#CBDEF1] text-[#1C4D8D]">
                  <FilePenLine className="size-4" aria-hidden="true" />
                </span>
                <h2 id="authoring-requests-heading" className="text-base font-bold text-[#0F2854]">Yêu cầu soạn đề</h2>
                {todo.length > 0 && <span className={ds.infoChip}>{todo.length} cần làm</span>}
                {!requestsExpanded && dueSoonCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900">
                    <CalendarClock className="size-3.5" aria-hidden="true" /> {dueSoonCount} sắp đến hạn
                  </span>
                )}
                {!requestsExpanded && overdueRequests.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-white px-2.5 py-1 text-xs font-semibold text-rose-800">
                    <TriangleAlert className="size-3.5" aria-hidden="true" /> {overdueRequests.length} quá hạn
                  </span>
                )}
              </div>
              {!loading && !error && !resource?.bankLoadError && !requests.length && (
                <p className="mt-1 text-xs text-[#1E3A5F]">Chưa có yêu cầu soạn đề.</p>
              )}
            </div>
            {!loading && requests.length > 0 && (
              <button type="button" className={cn(ds.outlineButton, ds.listRowAction, 'ml-auto shrink-0')}
                aria-controls="authoring-request-list" aria-expanded={requestsExpanded} onClick={() => setRequestsExpanded(!requestsExpanded)}>
                {requestsExpanded ? 'Thu gọn' : 'Xem tất cả yêu cầu'}
                <ChevronDown className={cn('size-4 transition-transform motion-reduce:transition-none', requestsExpanded && 'rotate-180')} aria-hidden="true" />
              </button>
            )}
          </div>
          {loading ? <SectionListLoading label="Đang tải yêu cầu…" /> : (error || resource?.bankLoadError) ? <SectionListError title="Không tải được yêu cầu soạn đề" onRetry={() => { setLoading(true); setRevision((n) => n + 1) }} /> : null}
          <div id="authoring-request-list">
            <div className={cn(visibleRequests.length > 0 && 'space-y-2 border-t border-[#AFC4DC] px-4 pt-2 sm:px-5',
              visibleRequests.length > 0 && !showRequestPagination && 'pb-3')}>
            {visibleRequests.map(({ request: a, label, tone, Icon, deadlineStatus, heading }, index) => {
              const showAuthored = acceptsPapers(a)
              const approved = Math.min(a.approved, a.setCount)
              const submitted = Math.min(a.approved + a.pending, a.setCount)
              const authored = authoredByRequest.get(a.id) ?? 0
              const progressCount = showAuthored ? Math.min(authored, a.setCount) : submitted
              const approvedPercent = (approved / a.setCount) * 100
              const pendingPercent = ((submitted - approved) / a.setCount) * 100
              const courseCode = resource?.courses.find((c) => c.id === a.courseId)?.code
              return (
                <div key={a.id}>
                  {heading !== visibleRequests[index - 1]?.heading && (
                    <h3 className="px-1 pt-1 pb-1.5 text-xs font-bold text-[#1E3A5F]">{heading}</h3>
                  )}
                  <div className="grid gap-2 rounded-xl border border-[#AEC4DB] bg-[#F8FBFD] px-3 py-2.5 shadow-[0_2px_7px_rgba(15,40,84,0.08)] transition-colors hover:bg-[#F0F6FC] lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-x-4">
                  <div className="min-w-0 space-y-1">
                    <h4 className="wrap-anywhere text-sm font-bold text-[#0F2854]">{requestTitle(a)}</h4>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#1E3A5F]">
                      <span className="font-semibold text-[#1C4D8D]">{a.isBankAssignment ? 'Kho môn' : 'Theo kỳ thi'}</span>
                      {courseCode && <span>{courseCode}</span>}
                      <span className="inline-flex items-center gap-1">
                        <CalendarClock className="size-3.5 shrink-0" aria-hidden="true" />
                        Hạn {preparationDate(a.deadline)}
                      </span>
                      {deadlineStatus && <span className={cn('font-semibold', tone)}>{deadlineStatus}</span>}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-10 lg:justify-end">
                    <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border border-current bg-[color-mix(in_srgb,currentColor_11%,white)] px-2.5 py-1 text-xs font-bold', tone)}>
                      <Icon className="size-3.5 shrink-0" aria-hidden="true" /> {label}
                    </span>
                  <div className="w-36 max-w-full space-y-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs text-[#1E3A5F]">
                      <span className="font-semibold">{showAuthored ? 'Đã soạn' : 'Đã nộp'} {progressCount}/{a.setCount} bộ</span>
                      {authored > a.setCount && <span className={ds.infoChip}>+{authored - a.setCount} dự phòng</span>}
                    </div>
                    <div role="progressbar" aria-label={showAuthored ? 'Tiến độ soạn bộ đề' : 'Tiến độ nộp bộ đề'} aria-valuemin={0}
                      aria-valuemax={a.setCount} aria-valuenow={Math.min(progressCount, a.setCount)}
                      aria-valuetext={showAuthored ? `${authored} bộ đủ câu, chỉ tiêu ${a.setCount} bộ`
                        : `${a.approved} đã duyệt, ${a.pending} chờ duyệt, chỉ tiêu ${a.setCount} bộ`}
                      className="flex overflow-hidden rounded-full progress-track">
                      {showAuthored ? (
                        <span className="progress-fill" style={{ width: `${Math.min(authored / a.setCount, 1) * 100}%` }} />
                      ) : (
                        <>
                          <span className="progress-fill" style={{ width: `${approvedPercent}%` }} />
                          <span className="bg-[#6C9ED0]" style={{ width: `${pendingPercent}%` }} />
                        </>
                      )}
                    </div>
                  </div>
                    <button type="button" className={cn(ds.outlineButton, ds.listRowAction, 'shrink-0')} onClick={() => void openRequest(a)}>
                      <BookOpen className="size-4" aria-hidden="true" />
                      Xem khung đề
                    </button>
                  </div>
                  </div>
                </div>
              )
            })}
            </div>
            {showRequestPagination && (
              <div className="[&>div]:bg-transparent">
                <ListPagination compact label="Phân trang yêu cầu" page={currentRequestPage} pageCount={requestPages} onPageChange={setRequestPage} />
              </div>
            )}
          </div>
      </section>

        <section className={ds.section}>
          <SectionHeader
            icon={Library}
            title="Bộ đề của tôi"
            badge={`${proactiveItems.length} bộ đề`}
            hint="Soạn và gửi duyệt bộ đề theo yêu cầu hoặc chủ động đóng góp vào Kho môn."
            action={
              <div className="flex flex-wrap items-center gap-2">
                {showPaperCourseFilter && (
                  <FilterDropMenu label="Lọc theo môn học" value={activePaperCourseId}
                    className={cn(ds.filterCourse, 'w-full min-w-0 sm:w-56')}
                    menuMinWidth={ds.filterMenuMinWidth} wrapOptions
                    options={[
                      { value: '', label: 'Tất cả môn' },
                      ...[...scopeCourseIds].map((id) => {
                        const course = courses?.find((item) => item.id === id)
                        return { value: id, label: [course?.code, course?.name].filter(Boolean).join(' · ') || id }
                      })
                        .sort((a, b) => a.label.localeCompare(b.label, 'vi', { numeric: true })),
                    ]}
                    onChange={(id) => {
                      setPaperCourseId(id)
                      if (isAssignedScope) setRequestStatus('')
                      setSelectedPaperIds([])
                      setProactivePage(1)
                    }} />
                )}
                <button
                  type="button"
                  className={ds.primaryButton}
                  disabled={loading || !courses?.length}
                  onClick={() => {
                    setCreateRequestId('choose')
                    setProactiveCourseId('')
                    setCreateBlueprintId('')
                    setAssignmentActionError('')
                    setCreateOpen(true)
                  }}
                >
                  <Plus className="size-4" aria-hidden="true" />
                  Tạo bộ đề
                </button>
                <ExamRefreshButton busy={proactiveLoading} onClick={() => void loadProactiveBank()} />
              </div>
            }
          />

          <div className="border-b border-[#9EB7D2] bg-[#E7F3FC] px-5 py-3">
            <StatusTabs
              variant="pills"
              className="grid w-full grid-cols-2 border-[#9EB7D2] bg-white [&>button]:min-h-10 [&>button]:justify-center [&>button]:rounded-[14px] [&>button]:text-sm [&>button]:font-bold [&>button]:whitespace-normal [&>button[aria-selected=true]]:bg-[#1C4D8D] [&>button[aria-selected=true]]:bg-none"
              label="Phân loại bộ đề"
              value={paperScope}
              onChange={changePaperScope}
              options={[
                { value: 'assigned', label: <><ClipboardList className="size-4 shrink-0" aria-hidden="true" /> Đề theo yêu cầu</> },
                { value: 'independent', label: <><FilePenLine className="size-4 shrink-0" aria-hidden="true" /> Đề chủ động</> },
              ]}
            />
          </div>
          <div className={ds.listFilters}>
            <StatusTabs
              label={isAssignedScope ? 'Trạng thái yêu cầu soạn đề' : 'Trạng thái bộ đề chủ động'}
              value={scopeStatus}
              onChange={(value) => {
                if (isAssignedScope) setRequestStatus(value)
                else setPaperStatus(value)
                setSelectedPaperIds([])
                setProactivePage(1)
              }}
              options={(isAssignedScope ? assignedPaperTabs : [
                { value: 'DRAFT', label: PAPER_LABELS.DRAFT, dotClass: 'bg-[#7a8aa0]' },
                { value: 'SUBMITTED_FOR_REVIEW', label: PAPER_LABELS.SUBMITTED_FOR_REVIEW, dotClass: 'bg-[#d99a10]' },
                { value: 'NEEDS_REVISION', label: PAPER_LABELS.NEEDS_REVISION, dotClass: 'bg-[#c2415b]' },
                { value: 'REJECTED', label: PAPER_LABELS.REJECTED, dotClass: 'bg-[#a84070]' },
                { value: 'OFFICIAL', label: PAPER_LABELS.OFFICIAL, dotClass: 'bg-[#16836a]' },
                { value: 'ALL', label: 'Tất cả', dotClass: 'bg-[#4988C4]' },
              ]).map(({ value, label, dotClass }) => ({
                value,
                label,
                dotClass,
                count: courseScopedPapers.filter((item) => matchesScopeStatus(item, value)).length,
              }))}
            />
          </div>
          {proactiveError && (
            <p role="alert" className="px-5 pt-4 text-sm font-medium text-rose-800">{proactiveError}</p>
          )}
          {proactiveLoading ? (
            <SectionListLoading label="Đang tải bộ đề chủ động…" />
          ) : proactiveLoadFailed ? (
            <SectionListError title="Không tải được danh sách bộ đề" onRetry={() => void loadProactiveBank()} />
          ) : filteredPapers.length === 0 ? (
            <div className={ds.listState}>
              <EmptyState
                icon={Library}
                title={scopePapers.length ? 'Chưa có bộ đề phù hợp' : isAssignedScope ? 'Chưa có đề theo yêu cầu' : 'Chưa có đề chủ động'}
                description={activePaperCourseId ? 'Chọn môn hoặc trạng thái khác để xem bộ đề.'
                  : scopePapers.length ? 'Chọn trạng thái khác để xem bộ đề.' : 'Bấm Tạo bộ đề để bắt đầu soạn.'}
              />
            </div>
          ) : (
            <>
              <DividedList as="div" className={ds.rowList}>
                {visibleProactiveItems.map((item, index) => {
                  const key = groupKey(item)
                  const startsGroup = index === 0 || groupKey(visibleProactiveItems[index - 1]) !== key
                  const independent = !item.assignmentId
                  const groupExpanded = paperGroupExpansion[key] ?? (key === firstVisibleGroup)
                  if (!startsGroup && !groupExpanded) return null
                  const request = item.assignmentId ? requestsById.get(item.assignmentId) : undefined
                  const courseCode = courseCodes.get(item.courseId) ?? 'Môn học'
                  const groupTitle = independent ? courseCode
                    : request ? requestTitle(request) : 'Yêu cầu trước đây'
                  const canEdit = canEditPaper(item)
                  const selectable = canSelectPaper(item)
                  const groupLocked = selectedPapers.length > 0 && activeGroup !== key
                  const groupItems = papersByRequest.get(key) ?? []
                  const groupPapers = groupItems.filter(canSelectPaper)
                  const groupSelection = selectedPapers.filter((paper) => groupKey(paper) === key)
                  const requestOpen = Boolean(request && acceptsPapers(request))
                  const timing = request ? orderedRequests[paperRank(item)] : undefined
                  const missingEligiblePapers = request && requestOpen
                    ? Math.max(0, remaining(request) - submissionCandidates(request).length) : 0
                  const showGroupSelection = !groupLocked && groupPapers.length > 0 && missingEligiblePapers === 0
                  const authoredCount = item.assignmentId ? authoredByRequest.get(item.assignmentId) ?? 0
                    : groupItems.filter(hasCompleteQuestionCount).length
                  const showAuthored = !request || acceptsPapers(request)
                  const progressCount = showAuthored ? Math.min(authoredCount, request?.setCount ?? authoredCount)
                    : Math.min(request.approved + request.pending, request.setCount)
                  const statusLabel = independent ? independentGroupStatusLabels[paperStatus] : undefined
                  const groupBadge = statusLabel ? `${groupItems.length} ${statusLabel}`
                    : `${showAuthored ? 'Đã soạn' : 'Đã nộp'} ${progressCount}${request ? `/${request.setCount}` : ''} bộ`
                  const canSubmitGroup = request
                    ? requestOpen && !groupLocked && missingEligiblePapers === 0 && (groupSelection.length > 0 || groupPapers.length === 0)
                    : groupSelection.length > 0
                  const allSelected = groupPapers.length > 0 && groupSelection.length === groupPapers.length
                  const expectedTotalQuestions = expectedQuestions(item)
                  const isBusy = proactiveActionBusyId === item.id
                  return (
                    <div key={item.id}>
                      {startsGroup && (
                        <div className={cn('flex items-center justify-between gap-2 border-b-2 border-[#8FAFCD] px-4 py-2 sm:px-5',
                          independent ? 'bg-[#F4F8FC]' : 'bg-[#E7F3FB]')}>
                          <button type="button" aria-expanded={groupExpanded}
                            onClick={() => setPaperGroupExpansion((groups) => ({ ...groups, [key]: !groupExpanded }))}
                            className="flex min-h-9 min-w-0 items-center gap-2 text-left font-bold text-[#0F2854] transition hover:text-[#1C4D8D]">
                              <ChevronDown className={cn('size-4 shrink-0 text-[#1C4D8D] transition-transform motion-reduce:transition-none', !groupExpanded && '-rotate-90')} aria-hidden="true" />
                              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                                <span className="min-w-0 wrap-anywhere text-[15px]">{groupTitle}</span>
                                {timing && (
                                  <span className={cn('shrink-0 rounded-full border border-current bg-white px-2 py-0.5 text-xs font-semibold', timing.tone)}>
                                    {timing.label}
                                  </span>
                                )}
                                {timing?.deadlineStatus && (
                                  <span className={cn('inline-flex items-center gap-1 whitespace-nowrap text-sm font-semibold', timing.tone)}>
                                    <CalendarClock className="size-4" aria-hidden="true" />
                                    {timing.deadlineStatus}
                                  </span>
                                )}
                                <span className={cn(ds.infoChip, 'shrink-0 whitespace-nowrap bg-white')}>
                                  {groupBadge}
                                </span>
                                {request && authoredCount > request.setCount && (
                                  <span className={ds.infoChip}>+{authoredCount - request.setCount} dự phòng</span>
                                )}
                              </span>
                          </button>
                          {missingEligiblePapers > 0 && (
                            <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
                              <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
                              Cần hoàn thiện thêm {missingEligiblePapers} bộ đề để gửi duyệt
                            </span>
                          )}
                          {groupExpanded && (showGroupSelection || canSubmitGroup) && (
                            <div role="group"
                              aria-label={`Thao tác nhóm ${groupTitle}`}
                              className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                              {showGroupSelection && <button type="button" className={cn(ds.outlineButton, ds.listRowAction, 'whitespace-nowrap text-[#1E3A5F]')}
                                disabled={Boolean(proactiveActionBusyId)}
                                onClick={() => setSelectedPaperIds(allSelected ? [] : groupPapers.map((paper) => paper.id))}>
                                {allSelected ? <X className="size-3.5" aria-hidden="true" /> : <Check className="size-3.5" aria-hidden="true" />}
                                {allSelected ? 'Bỏ chọn' : 'Chọn tất cả'}
                              </button>}
                              {canSubmitGroup && (
                                <button type="button" className={cn(ds.primaryButton, ds.listRowAction, 'gap-1.5 whitespace-nowrap')}
                                  disabled={Boolean(proactiveActionBusyId)} onClick={() => request
                                    ? openMixedSubmission(request, groupSelection) : openGroupSubmission(groupSelection)}>
                                  <Send className="size-3.5" aria-hidden="true" />
                                  Gửi duyệt{groupSelection.length > 0 && ` (${groupSelection.length})`}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    <div
                      role="group"
                      aria-label={`Bộ đề ${item.setCode}`}
                      className={cn(
                        ds.dividedListRow,
                        'cursor-pointer gap-x-4 gap-y-3 pl-10 transition sm:pl-11 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center',
                        groupExpanded ? 'grid' : 'hidden',
                        proactiveViewingPaper?.id === item.id
                          ? ds.listRowViewing
                          : selectedPaperIds.includes(item.id)
                            ? ds.listRowSelected
                            : ds.listRowHover,
                      )}
                      onClick={(event) => {
                        if (isBusy || (event.target instanceof Element && event.target.closest('button, input, a, label'))) return
                        if (proactiveViewingPaper?.id !== item.id) void openProactivePaper(item, 'view')
                      }}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        {selectable && showGroupSelection && (
                          <input type="checkbox" className="size-4 shrink-0 accent-[#1C4D8D]"
                            aria-label={`Chọn bộ đề ${item.setCode}`} checked={selectedPaperIds.includes(item.id)}
                            disabled={Boolean(proactiveActionBusyId)}
                            onChange={(event) => setSelectedPaperIds(event.target.checked
                              ? [...selectedPaperIds, item.id]
                              : selectedPaperIds.filter((id) => id !== item.id))} />
                        )}
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <strong className="wrap-anywhere text-base leading-tight text-[#0F2854]">{item.setCode}</strong>
                            <ExamStatusBadge status={displayPaperStatus(item)} />
                          </div>
                          {item.createdBy === user?.id && item.status === 'NEEDS_REVISION' && (
                            <p className="text-xs font-medium text-amber-800">
                              Bộ đề cần chỉnh sửa: hãy mở Chỉnh sửa và lưu nháp trước khi gửi duyệt lại.
                            </p>
                          )}
                          <ul className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#1E3A5F]">
                            <li>
                              <span className={ds.infoChip}>{courses?.find((course) => course.id === item.courseId)?.code ?? 'Môn học'}</span>
                            </li>
                    <li>{courseBlueprints[item.courseId]?.find(v => v.id === item.structureId)?.name ?? 'Khung'} · v{item.structureVersion}</li>
                            <li className="whitespace-nowrap border-l border-[#C5D6E7] pl-2">
                              <span className="font-semibold tabular-nums">
                                {expectedTotalQuestions === null ? item.questionCount : `${item.questionCount} / ${expectedTotalQuestions}`}
                              </span> câu
                            </li>
                            {item.approvedAt && (
                              <li className="whitespace-nowrap border-l border-[#C5D6E7] pl-2">
                                Duyệt lúc {preparationDate(item.approvedAt)}
                              </li>
                            )}
                          </ul>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                        {canEdit && (
                          <button
                            type="button"
                            disabled={isBusy}
                            className={cn(ds.outlineButton, ds.listRowAction)}
                            onClick={() => void openProactivePaper(item, 'edit')}
                          >
                            <PencilLine className="size-4" aria-hidden="true" />
                            Chỉnh sửa
                          </button>
                        )}
                        {canWithdrawPaper(item) && (
                          <button
                            type="button"
                            disabled={isBusy}
                            className={cn(
                              ds.dangerOutlineButton,
                              ds.listRowAction,
                            )}
                            onClick={() => setConfirmDeleteItem(item)}
                          >
                            <Trash2 className="size-4" aria-hidden="true" />
                            Thu hồi
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          className={cn(ds.outlineButton, ds.listRowAction)}
                          aria-pressed={proactiveViewingPaper?.id === item.id}
                          onClick={() => void openProactivePaper(item, 'view')}
                        >
                          <Eye className="size-4" aria-hidden="true" />
                          Xem đề
                        </button>
                      </div>
                    </div>
                    </div>
                  )
                })}
              </DividedList>
                {proactiveTotalPages > 1 && <RowListPagination
                  label="Phân trang bộ đề"
                  page={currentProactivePage}
                  pageCount={proactiveTotalPages}
                  onPageChange={setProactivePage}
                />}
            </>
          )}
        </section>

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
                academicProgramCode: courses?.find((course) => course.id === effectiveEditingCourse.id)?.academicProgramCode,
                title: proactiveEditingAssignment
                  ? requestTitle(proactiveEditingAssignment)
                  : `Kho đề ${effectiveEditingCourse.code} (Chủ động)`,
                sessionId: resolvedAssignment?.sessionId ?? proactiveEditingPaper?.sessionId ?? null,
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
                changePaperScope(resolvedAssignment || proactiveEditingPaper?.assignmentId ? 'assigned' : 'independent')
                setRequestStatus('')
                setPaperStatus('DRAFT')
                setProactiveEditingPaper(undefined)
                setProactiveEditingBlueprint(null)
                setProactiveEditingAssignment(null)
                setProactiveEditingCourse(null)
                setRevision((n) => n + 1)
                void loadProactiveBank()
              }}
            />
          )
        })()}

      {detailRequest && (
        <FormDialog title="Xem khung đề" eyebrow="Yêu cầu soạn đề" icon={BookOpen} size="lg" align="center"
          onClose={() => {
            requestEpochRef.current += 1
            setDetailRequest(null)
            if (assignmentId) navigate('/lecturer/exam-authoring', { replace: true })
          }}>
          <div className="space-y-3">
            <BlueprintRequestSummary
              blueprint={requestBlueprint}
              courseCode={requestBlueprint?.courseCode || courseCodes.get(detailRequest.courseId) || 'Môn học'}
              sessionTitle={detailRequest.isBankAssignment ? 'Kho môn' : detailRequest.sessionTitle || 'Theo kỳ thi'}
              name={requestBlueprint?.name || detailRequest.structureName || requestTitle(detailRequest)}
              deadline={detailRequest.deadline}
              setCount={detailRequest.setCount}
              notes={detailRequest.notes}
            />
            {requestBlueprintState === 'loading' ? <SectionListLoading label="Đang tải khung đề…" /> :
              requestBlueprintState === 'error' ? <SectionListError title="Không tải được khung đề" onRetry={() => void openRequest(detailRequest)} /> :
              !requestBlueprint ? <EmptyState compact icon={BookOpen} title="Chưa có khung đề" /> : (
                <BlueprintSections key={requestBlueprint.id} blueprint={requestBlueprint} courseCode={courseCodes.get(detailRequest.courseId)} />
              )}
          </div>
        </FormDialog>
      )}

      {createOpen && (
        <FormDialog title="Tạo bộ đề" eyebrow="Bộ đề của tôi" icon={FilePenLine}
          size="md" align="center" busy={Boolean(bankAssignBusyId)}
          onClose={() => setCreateOpen(false)}
          footer={<SubmitDialogFooter form="create-exam-paper" label="Tiếp tục" busyLabel="Đang mở form…"
            icon={ArrowRight} onCancel={() => setCreateOpen(false)} busy={Boolean(bankAssignBusyId)}
            disabled={createRequestId === '' ? !createBlueprintId || createBlueprintId !== proactiveBlueprint?.id
              : !selectedCreateRequest} />}
        >
          <form id="create-exam-paper" className="space-y-3" onSubmit={(event) => {
                event.preventDefault()
                if (bankAssignBusyId) return
                if (selectedCreateRequest) { void openAssignedAuthoring(selectedCreateRequest); return }
                if (createRequestId !== '' || !proactiveBlueprint || createBlueprintId !== proactiveBlueprint.id || !selectedProactiveCourse) return
                const course = selectedProactiveCourse
                setBankAssignBusyId(course.id)
                setAssignmentActionError('')
                void Promise.all([courseCloService.list(course.id), courseQuestionTypeService.list(course.id, false),
                  officialBlueprintService.getVersion(course.id, proactiveBlueprint.id)])
                  .then(([clos, types, blueprint]) => {
                    setProactiveClos(clos.filter((clo) => clo.isActive))
                    setProactiveQuestionTypes(types.filter((type) => type.isActive))
                    setProactiveEditingAssignment(null)
                    setProactiveEditingCourse(course)
                    setProactiveEditingBlueprint(blueprint)
                    setProactiveEditingPaper(null)
                    setCreateOpen(false)
                  })
                  .catch((err) => setAssignmentActionError(preparationError(err)))
                  .finally(() => setBankAssignBusyId(null))
          }}>
            <div className="space-y-1.5">
              <span className={fieldLabelClass(false)}>Yêu cầu soạn đề</span>
              <FilterDropMenu label="Chọn yêu cầu soạn đề" value={createRequestId}
                options={[{ value: '', label: 'Không theo yêu cầu' }, ...todo.map((request) => ({
                  value: request.id,
                  label: `${courses?.find((course) => course.id === request.courseId)?.code ?? ''} · ${requestTitle(request)}`,
                  description: authoringProgressLabel(request),
                }))]} onChange={(value) => {
                  setCreateRequestId(value)
                  setProactiveCourseId('')
                  setCreateBlueprintId('')
                  setAssignmentActionError('')
                }} expandBeyondDialogBody wrapOptions className="w-full" buttonClassName="min-h-11" disabled={Boolean(bankAssignBusyId)} />
              {selectedCreateRequest && (
                <p className={cn(ds.infoChip, 'mt-1')}>
                  {authoringProgressLabel(selectedCreateRequest)}
                </p>
              )}
            </div>
            {createRequestId === '' && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <span className={fieldLabelClass(false)}>Môn học</span>
                  <FilterDropMenu label="Chọn môn học" value={proactiveCourseId}
                    options={(courses ?? []).map((course) => ({ value: course.id, label: `${course.code} · ${course.name}` }))}
                    onChange={(value) => { setProactiveCourseId(value); setCreateBlueprintId(''); setAssignmentActionError('') }}
                    expandBeyondDialogBody wrapOptions className="w-full" buttonClassName="min-h-11" disabled={Boolean(bankAssignBusyId)} />
                </div>
                <div className="min-w-0 space-y-1.5">
                  <span className={fieldLabelClass(false)}>Khung đề</span>
                  <FilterDropMenu label="Chọn khung đề" value={createBlueprintId}
                      options={availableBlueprints.map(v => ({ value: v.id, label: v.name + ' · v' + v.version }))}
                    onChange={setCreateBlueprintId} expandBeyondDialogBody wrapOptions className="w-full" buttonClassName="min-h-11" disabled={Boolean(bankAssignBusyId)}
                    emptyText={proactiveCourseId ? 'Không có khung đề đang hoạt động' : 'Chọn môn học trước'} />
                </div>
              </div>
            )}
            {assignmentActionError && <p role="alert" className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-3 py-2.5 text-xs font-semibold text-[#b8344b]">{assignmentActionError}</p>}
          </form>
        </FormDialog>
      )}

      {(submissionAnchor || mixedSubmissionRequestId) && (
        <FormDialog title="Gửi duyệt bộ đề" eyebrow="Bộ đề của tôi" icon={Send} size="md" align="center"
          busy={Boolean(proactiveActionBusyId)} onClose={closeSubmission}
          footer={<SubmitDialogFooter form="submit-exam-papers" label="Gửi duyệt" busyLabel="Đang gửi duyệt…"
            icon={Send} onCancel={closeSubmission} busy={Boolean(proactiveActionBusyId)}
            disabled={!canConfirmSubmission} />}>
          <form id="submit-exam-papers" className="space-y-3" onSubmit={(event) => {
            event.preventDefault()
            void submitSelectedPapers()
          }}>
            {submissionAnchor && (
              <div>
                <span className={fieldLabelClass(false)}>Yêu cầu soạn đề</span>
                <FilterDropMenu label="Yêu cầu soạn đề" value={submitRequestId} options={submissionOptions}
                  onChange={changeSubmissionRequest} wrapOptions className="mt-1.5 w-full" disabled={Boolean(proactiveActionBusyId)} />
              </div>
            )}
            {mixedSubmissionRequest ? (
              <>
                <div className="space-y-1 rounded-xl border border-[#C5D9EB] bg-[#EAF4FC] px-3 py-2 text-sm text-[#0F2854]">
                  <p className="wrap-anywhere font-semibold">{requestTitle(mixedSubmissionRequest)}</p>
                  <p role="status" className="text-xs font-bold text-[#1C4D8D]">Đã chọn {confirmSubmitItems.length}/{mixedRequiredCount} bộ cần nộp</p>
                </div>
                {mixedCandidates.length < mixedRequiredCount && (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                    Cần hoàn thiện thêm {mixedRequiredCount - mixedCandidates.length} bộ đề để gửi duyệt.
                  </p>
                )}
                {[
                  { label: 'Đề theo yêu cầu', papers: mixedCandidates.filter((paper) => paper.assignmentId) },
                  { label: 'Đề chủ động phù hợp', papers: mixedCandidates.filter((paper) => !paper.assignmentId) },
                ].map(({ label, papers }) => (
                  <fieldset key={label}>
                    <legend className={fieldLabelClass(false)}>{label}</legend>
                    {papers.length === 0 ? <p className="mt-1 text-xs text-[#1E3A5F]">Chưa có bộ đề đủ điều kiện.</p> : (
                      <div className={cn(ds.dividedRows, 'mt-1.5 rounded-xl border border-[#CBD8E6] bg-white')}>
                        {papers.map((paper) => {
                          const checked = confirmSubmitItems.some((selected) => selected.id === paper.id)
                          return (
                            <label key={paper.id} className="flex items-center gap-3 px-3 py-2 text-sm text-[#0F2854]">
                              <input type="checkbox" checked={checked} className="size-4 shrink-0 accent-[#1C4D8D]"
                                disabled={Boolean(proactiveActionBusyId) || (!checked && confirmSubmitItems.length >= mixedRequiredCount)}
                                onChange={(event) => setConfirmSubmitItems(event.target.checked
                                  ? [...confirmSubmitItems, paper] : confirmSubmitItems.filter((selected) => selected.id !== paper.id))} />
                              <span className="min-w-0 flex-1 wrap-anywhere font-semibold">{paper.setCode}</span>
                              <span className="shrink-0 text-xs text-[#1E3A5F]">{paper.questionCount} câu</span>
                            </label>
                          )
                        })}
                      </div>
                    )}
                  </fieldset>
                ))}
              </>
            ) : (
              <>
                {confirmSubmitItem && <p className="wrap-anywhere rounded-xl border border-[#C5D9EB] bg-[#EAF4FC] px-3 py-2 text-sm font-semibold text-[#0F2854]">
                  {confirmSubmitItems.length === 1 ? confirmSubmitItem.setCode : `${confirmSubmitItems.length} bộ đề đã chọn`}
                </p>}
                {submitRequestId && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">Chọn một yêu cầu đang mở để tiếp tục.</p>}
              </>
            )}
            {submitError && <p role="alert" className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-3 py-2.5 text-xs font-semibold text-[#b8344b]">{submitError}</p>}
          </form>
        </FormDialog>
      )}

      {confirmDeleteItem && (
        <ConfirmDialog
          tone="danger"
          eyebrow="Bộ đề của tôi"
          title="Thu hồi bộ đề?"
          confirmLabel="Thu hồi"
          confirmIcon={Trash2}
          cancelLabel="Hủy"
          pending={proactiveActionBusyId === confirmDeleteItem.id}
          onConfirm={() => void deleteProactivePaper(confirmDeleteItem)}
          onCancel={() => setConfirmDeleteItem(null)}
        >
          <div className="space-y-2.5">
            <p className="wrap-anywhere rounded-xl border border-[#C5D9EB] bg-[#EAF4FC] px-3 py-2 text-sm font-semibold text-[#0F2854]">{confirmDeleteItem.setCode}</p>
            <p className="text-sm leading-relaxed text-[#1E3A5F]">Thu hồi bộ đề sẽ giải phóng lượt sử dụng các câu hỏi đã chọn. Lịch sử đối soát vẫn được lưu giữ.</p>
          </div>
        </ConfirmDialog>
      )}

      {proactiveViewingPaper && (
        <ExamPaperReviewDrawer
          academicProgramCode={courses?.find((course) => course.id === proactiveViewingPaper.courseId)?.academicProgramCode}
          key={proactiveViewingPaper.id}
          paper={proactiveViewingPaper}
          position={viewingIndex >= 0 ? (viewingIndex + 1) + '/' + visibleProactiveItems.length : undefined}
          onPrevious={viewingIndex > 0 && !proactiveActionBusyId
            ? () => void openProactivePaper(visibleProactiveItems[viewingIndex - 1], 'view')
            : undefined}
          onNext={viewingIndex >= 0 && viewingIndex + 1 < visibleProactiveItems.length && !proactiveActionBusyId
            ? () => void openProactivePaper(visibleProactiveItems[viewingIndex + 1], 'view')
            : undefined}
          courseCode={
            proactiveViewingPaper.courseCode ??
            courseCodes.get(proactiveViewingPaper.courseId) ??
            undefined
          }
          sidePanel
          sidePanelActions={viewedItem && canWithdrawPaper(viewedItem) ? (
            <>
              {canEditPaper(viewedItem) && (
                <button type="button" className={drawerButtons.secondary}
                  disabled={Boolean(proactiveActionBusyId)} onClick={() => void openProactivePaper(viewedItem, 'edit')}>
                  <PencilLine className="size-4" aria-hidden="true" />
                  Chỉnh sửa
                </button>
              )}
              <button type="button" className={drawerButtons.danger}
                disabled={Boolean(proactiveActionBusyId)} onClick={() => {
                  setProactiveViewingPaper(null)
                  setConfirmDeleteItem(viewedItem)
                }}>
                <Trash2 className="size-4" aria-hidden="true" />
                Thu hồi
              </button>
            </>
          ) : null}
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
