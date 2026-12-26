import { DateField, ClockField } from '@/components/common/DateTimeFields'
import { BlueprintSections } from './BlueprintSections'
import {
  bankRequests,
  bankStates,
  bankPapers,
  isApproved,
  type BankRequest,
} from '@/lib/bankRequests'
import { BackButton } from '@/components/common/BackLink'
import { CalendarClock, ClipboardList, FileText } from 'lucide-react'
import { StatusTabs } from '@/components/common/StatusTabs'
import { RefreshButton } from '@/components/common/RefreshButton'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { BookOpenCheck, Eye, Pencil, Trash2, UserRoundPlus, UsersRound } from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterSwitch } from '@/components/common/FilterSwitch'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { RowListPagination } from '@/components/common/ListPagination'
import { LoadingState } from '@/components/common/LoadingState'
import { ProgressBar } from '@/components/common/ProgressBar'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { TextareaField } from '@/components/common/TextareaField'
import { toast } from '@/components/common/toastStore'
import { ExamPaperReviewDrawer } from '@/components/official-exams/ExamPaperReviewDrawer'
import { ExamStatusBadge } from '@/components/official-exams/ExamPreparationShared'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { SectionHeader } from '@/design/ui'
import {
  localDateTime,
  PAPER_LABELS,
  preparationDate,
  preparationError,
} from '@/lib/examPreparation'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'
import { courseCloService } from '@/services/courseClo.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { examSetBankService } from '@/services/examSetBank.service'
import { lecturerAssignmentService } from '@/services/lecturerAssignment.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import type { CourseClo } from '@/types/courseClo.types'
import type { ExamPaper } from '@/types/examPreparation.types'
import type { AssignedLecturer } from '@/types/lecturerAssignment.types'
import type {
  CourseAuthoringAssignmentDto,
  ExamSetBankItemDto,
  OfficialBlueprintVersionSummaryDto,
} from '@/types/mf04V3.types'

type Course = { id: string; code: string; name: string; offeringIds?: string[] }
type Props = {
  pendingQueue?: boolean
  courseId: string
  courseCode: string
  courses?: Course[]
  offeringsLoading?: boolean
  offeringIds?: string[]
  offeringId?: string
  detailId?: string
  onDetail?: (id: string) => void
}
function isFuture(date: Date) {
  return Number.isFinite(date.getTime()) && date.getTime() > Date.now()
}

function defaultAssignDeadline(): string {
  const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T17:00`
}

export function CourseExamSetBankPanel(props: Props) {
  const { offeringId, offeringsLoading = false } = props
  const courses = props.courses ?? [
    { id: props.courseId, code: props.courseCode, name: '', offeringIds: props.offeringIds },
  ]
  const idsKey = courses.map((c) => c.id).join(',')
  const [filter, setFilter] = useState(props.courseId)
  const [assignCourse, setAssignCourse] = useState('')
  const courseId = assignCourse || filter || courses[0]?.id
  const offeringIds = courses.find((c) => c.id === courseId)?.offeringIds
  const codeOf = (id: string) => courses.find((c) => c.id === id)?.code ?? ''
  const [tab, setTab] = useState('requests')
  const [status, setStatus] = useState(props.pendingQueue ? 'pending' : bankStates[0].value)
  const [source, setSource] = useState('')
  const [unusedOnly, setUnusedOnly] = useState(false)
  const [paperStatus, setPaperStatus] = useState('SUBMITTED_FOR_REVIEW')
  const [detail, setDetail] = useState('')
  const detailId = props.detailId ?? detail
  const [structureFilter, setStructureFilter] = useState('')
  const [page, setPage] = useState(1)
  const [detailPage, setDetailPage] = useState(1)
  const [all, setAll] = useState<ExamSetBankItemDto[]>([])
  const [blueprint, setBlueprint] =
    useState<Awaited<ReturnType<typeof officialBlueprintService.getVersion>>>()
  const [blueprintBusy, setBlueprintBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [versionsLoadedFor, setVersionsLoadedFor] = useState('')
  const [versions, setVersions] = useState<OfficialBlueprintVersionSummaryDto[]>([])
  const [clos, setClos] = useState<CourseClo[]>([])

  const [reviewingPaper, setReviewingPaper] = useState<ExamPaper | null>(null)
  const [reviewingAuthor, setReviewingAuthor] = useState('')
  const [openingPaperId, setOpeningPaperId] = useState<string | null>(null)

  const [assignOpen, setAssignOpen] = useState(false)
  const [assignedLecturers, setAssignedLecturers] = useState<AssignedLecturer[]>([])
  const [lecturersLoading, setLecturersLoading] = useState(false)
  const [lecturersError, setLecturersError] = useState('')
  const [lecturersRetry, setLecturersRetry] = useState(0)
  const [selectedLecturers, setSelectedLecturers] = useState<Record<string, string>>({})
  const [assignDeadline, setAssignDeadline] = useState(defaultAssignDeadline)
  const [assignNotes, setAssignNotes] = useState('')
  const [assignError, setAssignError] = useState('')
  const [metaError, setMetaError] = useState('')
  const [assignBusy, setAssignBusy] = useState(false)

  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000)
    return () => window.clearInterval(timer)
  }, [])
  const [bankAssignments, setBankAssignments] = useState<CourseAuthoringAssignmentDto[]>([])

  const [editingAssignment, setEditingAssignment] = useState<CourseAuthoringAssignmentDto | null>(
    null,
  )
  const [editSetCount, setEditSetCount] = useState('1')
  const [editDeadline, setEditDeadline] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [editError, setEditError] = useState('')
  const [editBusy, setEditBusy] = useState(false)
  const editPendingRef = useRef(false)
  const [deletingAssignment, setDeletingAssignment] = useState<CourseAuthoringAssignmentDto | null>(
    null,
  )
  const [deleteAssignmentError, setDeleteAssignmentError] = useState('')
  const [deleteAssignmentBusy, setDeleteAssignmentBusy] = useState(false)
  const deleteAssignmentPendingRef = useRef(false)
  const assignPendingRef = useRef(false)
  const loadMetaEpochRef = useRef(0)
  const loadMetaControllerRef = useRef<AbortController | null>(null)
  const loadBankControllerRef = useRef<AbortController | null>(null)
  const openDrawerEpochRef = useRef(0)
  const openDrawerControllerRef = useRef<AbortController | null>(null)

  const [assignmentVersion, setAssignmentVersion] = useState('')
  const available = versionsLoadedFor === courseId ? versions.filter((v) => v.isActive) : []
  const activeStructure =
    available.length === 1 ? available[0] : available.find((v) => v.id === assignmentVersion)
  const resolvedOfferingIds = [
    ...new Set([...(offeringIds ?? []), ...(offeringId ? [offeringId] : [])].filter(Boolean)),
  ]
  const resolvedOfferingIdsKey = resolvedOfferingIds.join(',')

  const loadBank = useCallback(async () => {
    loadBankControllerRef.current?.abort()
    const controller = new AbortController()
    loadBankControllerRef.current = controller
    const { signal } = controller
    setLoading(true)
    setError('')
    try {
      const datasets = await Promise.all(
        idsKey.split(',').map(async (id) => {
          const [papers, assignments] = await Promise.all([
            bankPapers(id, signal),
            examSetBankService.listAuthoringAssignments(id, { bankOnly: true }, signal),
          ])
          return { papers, assignments }
        }),
      )
      if (signal.aborted) return
      const papers = datasets
        .flatMap((v) => v.papers)
        .filter((p) => !p.isSampleSet && p.isActive !== false)
      const assignments = datasets.flatMap((v) => v.assignments)
      setAll(papers)
      setBankAssignments(assignments)
      const requests = bankRequests(assignments, papers)
      window.dispatchEvent(
        new CustomEvent('exam-bank-updated', {
          detail: requests.filter((r) => r.state === 'pending').length,
        }),
      )
    } catch (err) {
      if (!signal.aborted) setError(userMessage(err, 'Không tải được ngân hàng đề.'))
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }, [idsKey])
  const loadMeta = useCallback(async () => {
    loadMetaControllerRef.current?.abort()
    const controller = new AbortController()
    loadMetaControllerRef.current = controller
    const epoch = ++loadMetaEpochRef.current

    setMetaError('')
    try {
      const verList = await officialBlueprintService.listVersions(courseId, controller.signal)
      if (!controller.signal.aborted && epoch === loadMetaEpochRef.current) {
        setVersionsLoadedFor(courseId)
        setVersions(verList)
      }
    } catch (err) {
      if (!controller.signal.aborted && epoch === loadMetaEpochRef.current) {
        setMetaError(userMessage(err, 'Không tải được thông tin Khung đề thi thật của môn học.'))
      }
    }
  }, [courseId])
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadMeta()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadMetaControllerRef.current?.abort()
      loadMetaControllerRef.current = null
    }
  }, [loadMeta])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadBank()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadBankControllerRef.current?.abort()
      loadBankControllerRef.current = null
    }
  }, [loadBank])

  useEffect(() => {
    return () => {
      openDrawerControllerRef.current?.abort()
      openDrawerControllerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!assignOpen) return
    if (offeringsLoading) return
    const ids = resolvedOfferingIdsKey ? resolvedOfferingIdsKey.split(',') : []
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      if (ids.length === 0) {
        setAssignedLecturers([])
        setLecturersError('')
        setLecturersLoading(false)
        return
      }
      setLecturersLoading(true)
      setLecturersError('')
      void Promise.all(
        ids.map((id) => lecturerAssignmentService.assignments(id, controller.signal)),
      )
        .then((lists) => {
          if (controller.signal.aborted) return
          const uniqueLecturers = new Map<string, AssignedLecturer>()
          for (const row of lists.flat()) {
            if (row.isActive && !uniqueLecturers.has(row.lecturerId)) {
              uniqueLecturers.set(row.lecturerId, row)
            }
          }
          setAssignedLecturers([...uniqueLecturers.values()])
        })
        .catch((err) => {
          if (!controller.signal.aborted) {
            setAssignedLecturers([])
            setLecturersError(
              userMessage(err, 'Không tải được danh sách giảng viên phụ trách môn.'),
            )
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setLecturersLoading(false)
          }
        })
    }, 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [assignOpen, offeringsLoading, resolvedOfferingIdsKey, lecturersRetry])

  async function openReviewDrawer(item: ExamSetBankItemDto) {
    openDrawerControllerRef.current?.abort()
    const controller = new AbortController()
    openDrawerControllerRef.current = controller
    const epoch = ++openDrawerEpochRef.current

    setOpeningPaperId(item.id)
    try {
      const [detail, courseClos] = await Promise.all([
        examPreparationService.paperById(item.id, controller.signal),
        courseCloService.list(item.courseId),
      ])
      if (!controller.signal.aborted && epoch === openDrawerEpochRef.current) {
        setClos(courseClos)
        const targetPage = Math.floor(visible.findIndex((p) => p.id === item.id) / 5) + 1
        if (targetPage > 0) (selected ? setDetailPage : setPage)(targetPage)
        setReviewingPaper(detail)
        setReviewingAuthor(item.createdByName ?? 'Giảng viên')
      }
    } catch (err) {
      if (!controller.signal.aborted && epoch === openDrawerEpochRef.current) {
        toast.error(userMessage(err, 'Không tải được chi tiết bộ đề.'))
      }
    } finally {
      if (epoch === openDrawerEpochRef.current) {
        setOpeningPaperId(null)
      }
    }
  }

  const [attempted, setAttempted] = useState(false)
  const counts = Object.values(selectedLecturers).map(Number)
  const validCount = (n: number) => Number.isInteger(n) && n >= 1 && n <= 30
  const countsValid = counts.every(validCount)
  const deadlineValid =
    Boolean(assignDeadline.split('T')[1]) && new Date(assignDeadline).getTime() > now
  const deadlineInvalid = attempted && !deadlineValid

  function openAssignDialog() {
    setAttempted(false)
    setAssignError('')
    setLecturersError('')
    setSelectedLecturers({})
    setAssignNotes('')
    setAssignDeadline(defaultAssignDeadline())
    setAssignmentVersion('')
    setAssignCourse(filter || courses[0].id)
    setAssignOpen(true)
  }

  async function submitBankAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (assignPendingRef.current) return
    setAttempted(true)
    setAssignError('')
    const parsedDeadline = new Date(assignDeadline)
    setNow(Date.now)
    if (
      !activeStructure ||
      !counts.length ||
      !countsValid ||
      !deadlineValid ||
      !isFuture(parsedDeadline)
    )
      return
    const lecturersPayload = Object.entries(selectedLecturers).map(([lecturerId, value]) => ({
      lecturerId,
      setCount: Number(value),
    }))

    assignPendingRef.current = true
    setAssignBusy(true)
    try {
      await examSetBankService.createAuthoringAssignments(courseId, {
        structureId: activeStructure.id,
        sessionId: null,
        lecturers: lecturersPayload,
        deadline: parsedDeadline.toISOString(),
        notes: assignNotes.trim() || null,
      })
      toast.success('Đã gửi phân công soạn đề bổ sung vào Ngân hàng môn.')
      setAssignOpen(false)
      setFilter(courseId)
      setTab('requests')
      setStatus('draft')
      setSource('')
      setPage(1)
      void loadBank()
    } catch (err) {
      setAssignError(preparationError(err))
    } finally {
      assignPendingRef.current = false
      setAssignBusy(false)
    }
  }

  function openEditAssignment(assignment: CourseAuthoringAssignmentDto) {
    setEditingAssignment(assignment)
    setEditSetCount(String(assignment.setCount))
    setEditDeadline(localDateTime(assignment.deadline))
    setEditNotes(assignment.notes ?? '')
    setEditError('')
  }

  async function submitEditAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editingAssignment || editPendingRef.current) return
    const parsedCount = Number(editSetCount.trim())
    if (
      !editSetCount.trim() ||
      !Number.isInteger(parsedCount) ||
      parsedCount < 1 ||
      parsedCount > 30
    ) {
      setEditError('Số bộ đề giao phải là số nguyên từ 1 đến 30.')
      return
    }
    const parsedDeadline = new Date(editDeadline)
    if (!isFuture(parsedDeadline)) {
      setEditError('Hạn nộp phải là thời điểm ở tương lai.')
      return
    }
    if (editNotes.length > 2000) {
      setEditError('Ghi chú tối đa 2000 ký tự.')
      return
    }

    editPendingRef.current = true
    setEditBusy(true)
    setEditError('')
    try {
      await examPreparationService.updateAssignment(editingAssignment.id, {
        setCount: parsedCount,
        deadline: parsedDeadline.toISOString(),
        notes: editNotes.trim() || null,
      })
      toast.success(`Đã cập nhật phân công soạn kho của ${editingAssignment.lecturerName}.`)
      setEditingAssignment(null)
      void loadBank()
    } catch (err) {
      setEditError(preparationError(err))
    } finally {
      editPendingRef.current = false
      setEditBusy(false)
    }
  }

  async function confirmDeleteAssignment() {
    if (!deletingAssignment || deleteAssignmentPendingRef.current) return
    deleteAssignmentPendingRef.current = true
    setDeleteAssignmentBusy(true)
    setDeleteAssignmentError('')
    try {
      await examPreparationService.deleteAssignment(deletingAssignment.id)
      toast.success(`Đã gỡ phân công soạn kho của ${deletingAssignment.lecturerName}.`)
      setDeletingAssignment(null)
      selectDetail('')
      void loadBank()
    } catch (err) {
      setDeleteAssignmentError(preparationError(err))
    } finally {
      deleteAssignmentPendingRef.current = false
      setDeleteAssignmentBusy(false)
    }
  }
  function switchCourse(id: string) {
    setAttempted(false)
    setAssignCourse(id)
    setAssignmentVersion('')
    setAssignedLecturers([])
    setSelectedLecturers({})

    setAssignError('')
  }
  const courseOptions = courses.map((c) => ({
    value: c.id,
    label: [c.code, c.name].filter(Boolean).join(' · '),
  }))
  const coursePapers = all.filter((p) => !filter || p.courseId === filter)
  const groups = bankRequests(bankAssignments, all).filter((r) => !filter || r.courseId === filter)
  const selected = groups.find((r) => r.id === detailId)
  const assignment = selected?.assignment
  const library = coursePapers.filter(isApproved)
  const requests = tab === 'requests'
  const candidates = groups.filter(
    (r) => !source || source === (r.assignment ? 'assigned' : 'free'),
  )
  const rows = candidates
    .filter((r) => status === 'all' || r.state === status)
    .sort((a, b) =>
      status === 'draft'
        ? (a.assignment?.deadline ?? '').localeCompare(b.assignment?.deadline ?? '')
        : (b.sent || b.assignment?.assignedAt || '').localeCompare(
            a.sent || a.assignment?.assignedAt || '',
          ),
    )
  const used = (p: ExamSetBankItemDto) =>
    p.usedInCurrentSemester || p.pastUsageCount > 0 || p.handedOverToCurrentSession
  const filtered = library.filter(
    (p) => (!structureFilter || p.structureId === structureFilter) && (!unusedOnly || !used(p)),
  )
  const structures = Array.from(
    new Map(
      library.map((p) => [
        p.structureId,
        {
          value: p.structureId,
          label:
            codeOf(p.courseId) +
            ' · ' +
            (p.structureName || 'Khung đề') +
            ' v' +
            p.structureVersion,
        },
      ]),
    ).values(),
  )
  const detailStatuses = ['SUBMITTED_FOR_REVIEW', 'NEEDS_REVISION', 'OFFICIAL', 'REJECTED', '']
  const byStatus = (value: string) =>
    selected?.sets.filter(
      (p) => !value || (value === 'OFFICIAL' ? isApproved(p) : p.status === value),
    ) ?? []
  const visible = selected ? byStatus(paperStatus) : filtered
  const totalPages = Math.max(
    1,
    Math.ceil((!selected && requests ? rows.length : visible.length) / 5),
  )
  const pageNumber = Math.min(selected ? detailPage : page, totalPages)
  const start = (pageNumber - 1) * 5
  const items = visible.slice(start, start + 5)
  const index = visible.findIndex((p) => p.id === reviewingPaper?.id)
  function selectDetail(id: string) {
    closeReview()
    setDetailPage(1)
    setPaperStatus('SUBMITTED_FOR_REVIEW')
    setDetail(id)
    props.onDetail?.(id)
  }
  const refresh = <RefreshButton busy={loading} onClick={() => void loadBank()} />
  const pending = groups.filter((r) => r.pending > 0).length
  const actionClass = cn(ds.outlineButton, ds.listRowAction)
  const bankRow = cn(
    ds.dividedListRow,
    'grid min-w-0 cursor-pointer items-center gap-3 @lg:grid-cols-2 @lg:gap-x-5 @min-[54rem]:grid-cols-[minmax(0,0.8fr)_minmax(0,1.35fr)_clamp(12rem,20cqw,15rem)_max-content] @min-[68rem]:gap-x-7',
  )
  function identity(courseId: string, assigned: boolean, session = false) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs font-bold text-[#1C4D8D]">{codeOf(courseId)}</span>
        {session ? <span className={ds.mutedChip}>Kỳ thi</span> : origin(assigned)}
      </div>
    )
  }
  const courseFilter = courses.length > 1 && (
    <FilterDropMenu
      label="Lọc theo môn học"
      value={filter}
      className={requests ? 'w-56' : 'w-40'}
      wrapOptions
      options={[{ value: '', label: 'Tất cả môn' }, ...courseOptions]}
      onChange={(id) => {
        setFilter(id)
        setPage(1)
        setStructureFilter('')
      }}
    />
  )
  async function showBlueprint(r: BankRequest) {
    if (!r.structureId) return
    setBlueprintBusy(true)
    try {
      setBlueprint(await officialBlueprintService.getVersion(r.courseId, r.structureId))
    } catch (e) {
      toast.error(userMessage(e, 'Không tải được khung đề.'))
    } finally {
      setBlueprintBusy(false)
    }
  }
  function progress(r: BankRequest) {
    return (
      <div className="min-w-0 space-y-1.5 text-xs text-[#1E3A5F]">
        <div className="flex flex-wrap gap-x-2">
          <strong>
            {r.label} {r.progress}/{r.total} bộ
          </strong>
          {r.pending > 0 && (
            <span className="font-semibold text-[#915005]">{r.pending} chờ duyệt</span>
          )}
        </div>
        <ProgressBar
          aria-label={r.label + ' của ' + r.author}
          value={Math.min(r.total, r.progress)}
          max={Math.max(1, r.total)}
          className="w-full"
        />
        {(r.revision > 0 || r.rejected > 0 || (!r.assignment && r.approved > 0)) && (
          <p>
            {[
              !r.assignment && r.approved > 0 && r.approved + ' đã duyệt',
              r.revision > 0 && r.revision + ' cần sửa',
              r.rejected > 0 && r.rejected + ' từ chối',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
      </div>
    )
  }
  function origin(assigned: boolean) {
    return (
      <span
        className={
          assigned
            ? ds.infoChip
            : 'inline-flex rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-bold text-violet-800'
        }
      >
        {assigned ? 'Phân công' : 'Chủ động'}
      </span>
    )
  }
  function timing(r: BankRequest, detailView = false) {
    const a = r.assignment
    const left = a ? Date.parse(a.deadline) - now : Infinity
    return (
      <span
        className={cn(
          'flex flex-wrap items-center gap-2',
          detailView ? 'text-sm font-semibold text-[#0F2854]' : 'text-xs text-[#49698C]',
        )}
      >
        {a
          ? (detailView ? 'Hạn nộp ' : 'Hạn ') + preparationDate(a.deadline)
          : r.sent
            ? (detailView ? 'Ngày gửi ' : 'Gửi ') + preparationDate(r.sent)
            : detailView
              ? 'Ngày gửi —'
              : null}
        {a && a.pending + a.approved < a.setCount && left <= 72 * 3600000 && (
          <span className={left < 0 ? ds.dangerChip : ds.warningChip}>
            {left < 0 ? 'Quá hạn' : 'Sắp đến hạn'}
          </span>
        )}
      </span>
    )
  }
  function closeReview() {
    openDrawerControllerRef.current?.abort()
    setOpeningPaperId(null)
    setReviewingPaper(null)
  }
  return (
    <div className="space-y-4">
      {detailId ? (
        <BackButton onClick={() => selectDetail('')}>Ngân hàng đề</BackButton>
      ) : (
        <section className={ds.section}>
          <SectionHeader
            icon={BookOpenCheck}
            title="Ngân hàng đề"
            hint="Giao soạn, duyệt và tra cứu bộ đề của bộ môn."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  className={ds.primaryButton}
                  onClick={() => {
                    switchCourse(filter || courses[0].id)
                    openAssignDialog()
                  }}
                >
                  <UserRoundPlus className="size-4" />
                  Giao soạn đề
                </button>
              </div>
            }
          />
          <div className="border-t border-[#9EB7D2] bg-[#E7F3FC] px-4 py-3 sm:px-5">
            <StatusTabs
              variant="pills"
              className="grid w-full grid-cols-2 border-[#9EB7D2] bg-white [&>button]:min-h-10 [&>button]:justify-center [&>button]:rounded-[14px] [&>button]:text-sm [&>button]:font-bold [&>button]:whitespace-normal [&>button[aria-selected=true]]:bg-[#1C4D8D] [&>button[aria-selected=true]]:bg-none"
              label="Ngân hàng đề"
              value={tab}
              onChange={(v) => {
                setTab(v)
                if (v === 'requests') setStatus(bankStates[0].value)
                setPage(1)
                closeReview()
              }}
              options={[
                { value: 'requests', label: 'Bổ sung kho đề', count: pending },
                { value: 'library', label: 'Kho đề đã duyệt', count: library.length },
              ]}
            />
          </div>
        </section>
      )}
      <section className={ds.section}>
        {selected ? (
          <>
            <SectionHeader
              icon={UsersRound}
              className="[&>div:first-child]:flex-1"
              title={selected.author}
              badge={
                <>
                  <span className={ds.sectionBadge}>{codeOf(selected.courseId)}</span>
                  {origin(!!assignment)}

                  <span
                    className={cn(
                      ds.mutedChip,
                      selected.state === 'done' && ds.successChip,
                      selected.state === 'pending' && ds.warningChip,
                      selected.state === 'revision' && ds.dangerChip,
                      selected.state === 'draft' && ds.infoChip,
                    )}
                  >
                    {bankStates.find((st) => st.value === selected.state)?.label}
                  </span>
                </>
              }
              hint={
                <span className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 xl:flex-nowrap">
                  <span className="flex min-w-0 items-center gap-1.5" title={selected.name}>
                    <BookOpenCheck className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                    <span className="truncate">
                      <strong>Khung đề{selected.version ? ' v' + selected.version : ''}</strong> ·{' '}
                      {selected.name}
                    </span>
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1.5">
                    <CalendarClock className="size-4 text-[#1C4D8D]" aria-hidden="true" />
                    {timing(selected, true)}
                  </span>
                  {assignment?.notes?.trim() && (
                    <AssignmentNote key={detail} notes={assignment.notes} />
                  )}
                </span>
              }
              action={
                <div className="flex flex-wrap items-center gap-2 lg:max-w-[48%] lg:shrink-0 lg:justify-end">
                  {selected.structureId && (
                    <button
                      className={actionClass}
                      disabled={blueprintBusy}
                      onClick={() => void showBlueprint(selected)}
                    >
                      <BookOpenCheck className="size-4" />
                      Xem khung đề
                    </button>
                  )}
                  {assignment && selected.state !== 'done' && (
                    <>
                      <button
                        aria-label={'Sửa phân công kho ' + assignment.lecturerName}
                        className={actionClass}
                        onClick={() => openEditAssignment(assignment)}
                      >
                        <Pencil className="size-3.5" />
                        Sửa
                      </button>
                      {!assignment.draft &&
                        !assignment.pending &&
                        !assignment.approved &&
                        !assignment.rejected &&
                        !assignment.needsRevision &&
                        !selected.sets.length && (
                          <button
                            aria-label={'Gỡ phân công kho ' + assignment.lecturerName}
                            className={cn(
                              ds.outlineButton,
                              ds.listRowAction,
                              'border-rose-400 text-rose-700 hover:border-rose-500 hover:bg-rose-50 hover:text-rose-800',
                            )}
                            onClick={() => {
                              setDeleteAssignmentError('')
                              setDeletingAssignment(assignment)
                            }}
                          >
                            <Trash2 className="size-3.5" />
                            Gỡ
                          </button>
                        )}
                    </>
                  )}
                  {refresh}
                </div>
              }
            />

            <div className="flex items-center gap-4 border-b border-[#ABC7E5] bg-[#F7FBFE] px-4 py-2.5 text-sm font-semibold text-[#1E3A5F] tabular-nums sm:px-5">
              <span>
                {selected.label}{' '}
                <strong className="text-[#0F2854]">
                  {selected.progress}/{selected.total} bộ đề
                </strong>
              </span>
              <ProgressBar
                className="min-w-0 flex-1"
                aria-label={selected.label + ' của ' + selected.author}
                value={Math.min(selected.total, selected.progress)}
                max={Math.max(1, selected.total)}
              />
            </div>
            <div className="px-5 pt-2">
              <StatusTabs
                label="Trạng thái bộ đề"
                options={detailStatuses.map((value) => ({
                  value,
                  label: value ? PAPER_LABELS[value as keyof typeof PAPER_LABELS] : 'Tất cả',
                  count: byStatus(value).length,
                }))}
                value={paperStatus}
                onChange={(v) => {
                  setPaperStatus(v)
                  setDetailPage(1)
                  closeReview()
                }}
              />
            </div>
          </>
        ) : (
          !detailId && (
            <>
              <SectionHeader
                icon={requests ? ClipboardList : BookOpenCheck}
                title={requests ? 'Yêu cầu bổ sung kho đề' : 'Kho đề đã duyệt'}
                badge={requests ? candidates.length + ' yêu cầu' : filtered.length + ' bộ đề'}
                hint={
                  requests
                    ? 'Theo dõi phân công và duyệt đề giảng viên gửi vào kho.'
                    : 'Tra cứu bộ đề và lịch sử sử dụng qua các học kỳ.'
                }
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    {requests ? (
                      <>
                        {courseFilter}
                        <FilterDropMenu
                          label="Nguồn đề"
                          value={source}
                          className="w-44"
                          options={[
                            { value: '', label: 'Tất cả nguồn' },
                            { value: 'assigned', label: 'Phân công' },
                            { value: 'free', label: 'Chủ động' },
                          ]}
                          onChange={(v) => {
                            setSource(v)
                            setPage(1)
                          }}
                        />
                      </>
                    ) : (
                      <>
                        {courseFilter}
                        <FilterDropMenu
                          label="Khung đề"
                          value={structureFilter}
                          className="w-48"
                          wrapOptions
                          options={[{ value: '', label: 'Tất cả khung đề' }, ...structures]}
                          onChange={(v) => {
                            setStructureFilter(v)
                            setPage(1)
                          }}
                        />

                        <FilterSwitch
                          checked={unusedOnly}
                          label="Chưa sử dụng"
                          title="Chỉ hiển thị bộ đề chưa sử dụng"
                          onChange={(checked) => {
                            setUnusedOnly(checked)
                            setPage(1)
                          }}
                        />
                      </>
                    )}
                    {refresh}
                  </div>
                }
              />

              {requests && (
                <div className="px-5 pt-2">
                  <StatusTabs
                    label="Trạng thái yêu cầu"
                    value={status}
                    onChange={(v) => {
                      setStatus(v)
                      setPage(1)
                    }}
                    options={bankStates.map((s) => ({
                      ...s,
                      count: candidates.filter((r) => s.value === 'all' || r.state === s.value)
                        .length,
                    }))}
                  />
                </div>
              )}
            </>
          )
        )}
        {error ? (
          <div role="alert" className="flex items-center gap-3 p-5 text-rose-700">
            {error}
            <button className={actionClass} onClick={() => void loadBank()}>
              Thử lại
            </button>
          </div>
        ) : loading ? (
          <LoadingState label="Đang tải ngân hàng đề…" />
        ) : detailId && !selected ? (
          <EmptyState icon={ClipboardList} title="Không tìm thấy yêu cầu" />
        ) : (!selected && requests ? !rows.length : !items.length) ? (
          <div className="p-5">
            <EmptyState
              icon={BookOpenCheck}
              title={
                selected
                  ? selected.sets.length
                    ? 'Không có bộ đề ở trạng thái này'
                    : 'Chưa có bộ đề được gửi duyệt'
                  : requests
                    ? 'Chưa có yêu cầu phù hợp'
                    : 'Không tìm thấy bộ đề phù hợp bộ lọc'
              }
              description={
                selected && !selected.sets.length
                  ? 'Các bộ đề sẽ xuất hiện sau khi giảng viên gửi duyệt.'
                  : undefined
              }
            />
          </div>
        ) : (
          <div className={cn(ds.rowList, '@container')}>
            {!selected && requests
              ? rows.slice(start, start + 5).map((r) => (
                  <div
                    key={r.id}
                    className={cn(bankRow, ds.listRowHover)}
                    onClick={() => selectDetail(r.id)}
                  >
                    <div className="min-w-0 space-y-1">
                      {identity(r.courseId, !!r.assignment)}
                      <h3 className="text-base font-bold wrap-anywhere text-[#0F2854]">
                        {r.author}
                      </h3>
                      {timing(r)}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs font-medium text-[#49698C]">
                        Khung đề{r.version ? ' · v' + r.version : ''}
                      </p>
                      <p
                        className="line-clamp-2 text-sm font-semibold wrap-anywhere text-[#0F2854]"
                        title={r.name}
                      >
                        {r.name}
                      </p>
                    </div>
                    <div className="min-w-0 space-y-1.5">
                      {status === 'all' && (
                        <span
                          className={cn(
                            ds.mutedChip,
                            r.state === 'pending' && ds.warningChip,
                            r.state === 'done' && ds.successChip,
                            r.state === 'revision' && ds.dangerChip,
                            r.state === 'draft' && ds.infoChip,
                          )}
                        >
                          {bankStates.find((s) => s.value === r.state)?.label}
                        </span>
                      )}
                      {progress(r)}
                    </div>
                    <button type="button" className={cn(actionClass, 'justify-self-end')}>
                      <Eye className="size-3.5" />
                      Chi tiết
                    </button>
                  </div>
                ))
              : items.map((item) => (
                  <div
                    key={item.id}
                    className={cn(
                      selected
                        ? cn(
                            ds.dividedListRow,
                            'grid min-w-0 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 @min-[44rem]:grid-cols-[minmax(0,1fr)_clamp(5rem,12cqw,10rem)_clamp(11rem,22cqw,17rem)_max-content] @min-[54rem]:gap-x-6',
                          )
                        : bankRow,
                      reviewingPaper?.id === item.id ? ds.listRowViewing : ds.listRowHover,
                    )}
                    onClick={() => {
                      if (!openingPaperId) void openReviewDrawer(item)
                    }}
                  >
                    {selected ? (
                      <>
                        <div className="col-span-2 flex min-w-0 items-center gap-3 @min-[44rem]:col-span-1">
                          <span className="hidden size-10 shrink-0 items-center justify-center rounded-xl bg-[#E7F3FC] text-[#1C4D8D] @sm:flex">
                            <FileText className="size-5" aria-hidden="true" />
                          </span>
                          <div className="min-w-0 space-y-1">
                            <h3 className="text-base font-bold wrap-anywhere text-[#0F2854]">
                              {item.setCode}
                            </h3>
                            <div className="flex flex-wrap items-center gap-2">
                              <ExamStatusBadge status={item.status} />
                              {item.structureVersion !== selected.version && (
                                <span className="text-xs font-medium text-[#49698C]">
                                  Khung v{item.structureVersion}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className="space-y-1">
                          <p className="text-xs font-medium text-[#49698C]">Số câu</p>
                          <p className="text-base font-bold text-[#0F2854] tabular-nums">
                            {item.questionCount}
                          </p>
                        </div>
                        <div className="space-y-1 text-xs font-medium text-[#49698C]">
                          <p className="flex items-center gap-1.5">
                            <CalendarClock className="size-3.5" aria-hidden="true" />
                            Ngày gửi
                          </p>
                          <p className="text-sm font-semibold text-[#0F2854] tabular-nums">
                            {preparationDate(item.submittedAt)}
                          </p>
                          {item.approvedAt && <p>Đã duyệt · {preparationDate(item.approvedAt)}</p>}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="min-w-0 flex-1 space-y-1">
                          {identity(item.courseId, !!item.assignmentId, item.isSessionAssignment)}
                          <h3 className="text-base font-bold wrap-anywhere text-[#0F2854]">
                            {item.setCode}
                          </h3>
                          <p className="text-xs text-[#49698C]">
                            Khung v{item.structureVersion} · {item.questionCount} câu
                          </p>
                        </div>
                        <div className="min-w-0 space-y-1">
                          <p className="text-xs font-medium text-[#49698C]">Người soạn</p>
                          <p className="text-sm font-semibold wrap-anywhere text-[#0F2854]">
                            {item.createdByName || '—'}
                          </p>
                          {item.approvedAt && (
                            <p className="text-xs text-[#49698C]">
                              Duyệt {preparationDate(item.approvedAt)}
                            </p>
                          )}
                        </div>
                        <div className="min-w-0 space-y-1">
                          <span className={used(item) ? ds.warningChip : ds.successChip}>
                            {used(item) ? 'Đã sử dụng' : 'Chưa sử dụng'}
                          </span>
                          {used(item) && (
                            <p className="text-xs wrap-anywhere text-[#49698C]">
                              {[
                                item.currentSemesterSessionTitle ||
                                  (item.usedInCurrentSemester && 'Đã dùng kỳ này'),
                                item.pastUsageCount > 0 &&
                                  'Kỳ trước: ' +
                                    (item.pastSemesterCodes.join(', ') ||
                                      item.pastUsageCount + ' lần'),
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}
                        </div>
                      </>
                    )}
                    <button
                      type="button"
                      className={cn(
                        actionClass,
                        'justify-self-end',
                        selected && 'col-span-2 @min-[44rem]:col-span-1',
                      )}
                      disabled={!!openingPaperId}
                    >
                      <Eye className="size-3.5" />
                      {openingPaperId === item.id ? 'Đang mở…' : 'Xem đề'}
                    </button>
                  </div>
                ))}
          </div>
        )}
        {!error && !loading && totalPages > 1 && (!detailId || selected) && (
          <RowListPagination
            label="Phân trang ngân hàng đề"
            page={pageNumber}
            pageCount={totalPages}
            onPageChange={selected ? setDetailPage : setPage}
          />
        )}
        {blueprint && (
          <FormDialog
            title="Xem khung đề"
            eyebrow={selected?.name}
            icon={BookOpenCheck}
            size="lg"
            align="center"
            onClose={() => setBlueprint(undefined)}
          >
            <BlueprintSections
              blueprint={blueprint}
              courseCode={selected && codeOf(selected.courseId)}
            />
          </FormDialog>
        )}
        {reviewingPaper && index >= 0 && (!detailId || selected) && (
          <ExamPaperReviewDrawer
            sidePanel
            courseCode={codeOf(reviewingPaper.courseId)}
            onPrevious={
              index > 0 && !openingPaperId
                ? () => void openReviewDrawer(visible[index - 1])
                : undefined
            }
            onNext={
              index >= 0 && index + 1 < visible.length && !openingPaperId
                ? () => void openReviewDrawer(visible[index + 1])
                : undefined
            }
            key={reviewingPaper.id}
            paper={reviewingPaper}
            position={index >= 0 ? index + 1 + '/' + visible.length : undefined}
            author={reviewingAuthor}
            clos={clos}
            reviewer={!reviewingPaper.isSampleSet && reviewingPaper.status !== 'DRAFT'}
            readOnly={reviewingPaper.status !== 'SUBMITTED_FOR_REVIEW'}
            onClose={closeReview}
            onReviewed={() => {
              closeReview()
              void loadBank()
              setPaperStatus('SUBMITTED_FOR_REVIEW')
            }}
          />
        )}
        {assignOpen && (
          <FormDialog
            title="Giao soạn đề"
            eyebrow="Ngân hàng đề"
            align="center"
            bodyClassName="bg-white px-4 py-3.5 sm:px-5"
            icon={UserRoundPlus}
            size="md"
            busy={assignBusy}
            onClose={() => setAssignOpen(false)}
            footer={
              <SubmitDialogFooter
                form="course-bank-assign-form"
                label="Giao soạn đề"
                busyLabel="Đang giao…"
                busy={assignBusy}
                onCancel={() => setAssignOpen(false)}
              />
            }
          >
            <form
              id="course-bank-assign-form"
              noValidate
              onSubmit={(e) => void submitBankAssignment(e)}
              className="space-y-3"
            >
              <div>
                <div className={fieldLabelClass()}>
                  Môn học <span className="text-[#c2415b]">*</span>
                </div>
                <FilterDropMenu
                  label="Môn học"
                  value={courseId}
                  options={courseOptions}
                  onChange={switchCourse}
                  wrapOptions
                  disabled={assignBusy}
                  className="mt-1.5 w-full"
                />
              </div>
              <div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className={fieldLabelClass(attempted && !activeStructure)}>
                    Khung đề <span className="text-[#c2415b]">*</span>
                  </span>
                  {activeStructure && (
                    <span className="text-xs font-semibold text-[#1C4D8D]">
                      {activeStructure.sectionCount} phần · {activeStructure.totalQuestions} câu ·{' '}
                      {activeStructure.durationMinutes} phút
                    </span>
                  )}
                </div>
                <FilterDropMenu
                  label="Chọn khung đề"
                  value={activeStructure?.id ?? ''}
                  options={available.map((v) => ({
                    value: v.id,
                    label: 'v' + v.version + ' · ' + v.name,
                  }))}
                  emptyText={
                    versionsLoadedFor !== courseId && !metaError
                      ? 'Đang tải khung đề…'
                      : 'Chưa có khung đề hoạt động'
                  }
                  onChange={(id) => {
                    setAssignmentVersion(id)
                    setAssignError('')
                  }}
                  wrapOptions
                  disabled={assignBusy}
                  className={cn(
                    'mt-1.5 w-full',
                    attempted && !activeStructure && '[&>button]:border-[#c2415b]',
                  )}
                />
                {metaError ? (
                  <div
                    role="alert"
                    className="mt-1 flex items-center justify-between gap-2 text-xs text-rose-700"
                  >
                    {metaError}
                    <button type="button" className={actionClass} onClick={() => void loadMeta()}>
                      Thử lại
                    </button>
                  </div>
                ) : versionsLoadedFor === courseId && !available.length ? (
                  <p className="mt-1 text-xs text-amber-800">
                    Hãy kích hoạt khung đề trong chi tiết môn học trước khi giao.
                  </p>
                ) : (
                  attempted &&
                  !activeStructure && <FieldError message="Chọn khung đề để giao soạn." />
                )}
              </div>
              <div>
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
                  <span className={fieldLabelClass(attempted && (!counts.length || !countsValid))}>
                    Giảng viên <span className="text-[#c2415b]">*</span>
                  </span>
                  <span
                    aria-live="polite"
                    className="text-xs font-semibold text-[#1C4D8D] tabular-nums"
                  >
                    Đã chọn {counts.length}/{assignedLecturers.length}
                    {countsValid &&
                      counts.length > 0 &&
                      ' · ' + counts.reduce((sum, n) => sum + n, 0) + ' bộ đề'}
                  </span>
                </div>
                {offeringsLoading || lecturersLoading ? (
                  <LoadingState />
                ) : lecturersError ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-3.5 py-2.5 text-sm text-[#9f1239]"
                  >
                    <span>{lecturersError}</span>
                    <button
                      type="button"
                      className={cn(ds.outlineButton, 'h-8 px-3 text-xs')}
                      onClick={() => setLecturersRetry((count) => count + 1)}
                    >
                      Thử lại
                    </button>
                  </div>
                ) : assignedLecturers.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[#ABC7E5] bg-[#F7FBFE] p-3 text-sm text-[#49698C]">
                    Chưa có giảng viên phụ trách môn này.
                  </p>
                ) : (
                  <div className="overflow-hidden rounded-xl border border-[#ABC7E5]">
                    <div
                      className={cn(ds.dividedRows, 'max-h-44 overflow-y-auto overscroll-contain')}
                    >
                      {assignedLecturers.map(({ lecturerId, fullName, email }) => {
                        const checked = Object.hasOwn(selectedLecturers, lecturerId)
                        const count = selectedLecturers[lecturerId] ?? ''
                        const invalid = checked && attempted && !validCount(Number(count))
                        return (
                          <div
                            key={lecturerId}
                            className={cn(
                              'flex items-center gap-3 px-3 transition-colors',
                              checked ? 'bg-[#E7F3FB]' : 'bg-white hover:bg-[#F4FBFD]',
                            )}
                          >
                            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-2">
                              <input
                                type="checkbox"
                                disabled={assignBusy}
                                checked={checked}
                                className="size-4 shrink-0 cursor-pointer accent-[#1C4D8D]"
                                onChange={(e) => {
                                  const enabled = e.currentTarget.checked
                                  setAssignError('')
                                  setSelectedLecturers((prev) => {
                                    const next = { ...prev }
                                    if (enabled) next[lecturerId] = '2'
                                    else delete next[lecturerId]
                                    return next
                                  })
                                }}
                              />
                              <span className="min-w-0">
                                <span
                                  className="block truncate text-sm font-semibold text-[#0F2854]"
                                  title={fullName}
                                >
                                  {fullName}
                                </span>
                                <span
                                  className="block truncate text-xs text-[#49698C]"
                                  title={email}
                                >
                                  {email}
                                </span>
                              </span>
                            </label>
                            {checked && (
                              <div className="flex shrink-0 items-center gap-2 text-xs font-semibold text-[#1E3A5F]">
                                <input
                                  type="number"
                                  min={1}
                                  max={30}
                                  step={1}
                                  value={count}
                                  disabled={assignBusy}
                                  aria-label={'Số bộ đề giao cho ' + fullName}
                                  aria-invalid={invalid}
                                  className={cn(
                                    ds.field,
                                    'h-8 w-16 px-2 text-center tabular-nums',
                                    invalid && fieldInvalidClass,
                                  )}
                                  onChange={(e) => {
                                    const value = e.currentTarget.value
                                    setAssignError('')
                                    setSelectedLecturers((prev) => ({
                                      ...prev,
                                      [lecturerId]: value,
                                    }))
                                  }}
                                />
                                bộ đề
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}
                {attempted && (!counts.length || !countsValid) && (
                  <FieldError
                    message={
                      !counts.length
                        ? 'Chọn ít nhất một giảng viên.'
                        : 'Nhập số nguyên từ 1 đến 30 cho mỗi giảng viên.'
                    }
                  />
                )}
              </div>
              <div>
                <BankDeadlineFields
                  assignDeadline={assignDeadline}
                  deadlineInvalid={deadlineInvalid}
                  onChange={(v) => {
                    setAssignError('')
                    setAssignDeadline(v)
                  }}
                />
                {deadlineInvalid && <FieldError message="Chọn hạn nộp trong tương lai." />}
              </div>
              <TextareaField
                label={
                  <>
                    Ghi chú{' '}
                    <span className="font-normal tracking-normal text-[#49698C] normal-case">
                      (Tùy chọn)
                    </span>
                  </>
                }
                placeholder="Nhập yêu cầu bổ sung cho giảng viên…"
                value={assignNotes}
                maxLength={1000}
                rows={2}
                className="min-h-0 resize-none overflow-y-auto py-2 leading-5"
                disabled={assignBusy}
                onChange={(e) => setAssignNotes(e.target.value)}
              />
              <FieldError message={assignError} />
            </form>
          </FormDialog>
        )}

        {editingAssignment && (
          <FormDialog
            title="Chỉnh sửa phân công soạn kho"
            align="center"
            bodyClassName="bg-white px-4 py-3.5 sm:px-5"
            eyebrow={`${codeOf(editingAssignment.courseId)}${editingAssignment.structureVersion != null ? ` · Khung v${editingAssignment.structureVersion}` : ''}`}
            icon={Pencil}
            size="sm"
            busy={editBusy}
            onClose={() => {
              if (!editPendingRef.current) setEditingAssignment(null)
            }}
            footer={
              <SubmitDialogFooter
                form="course-bank-edit-assignment-form"
                label="Lưu thay đổi"
                busyLabel="Đang lưu…"
                busy={editBusy}
                onCancel={() => setEditingAssignment(null)}
              />
            }
          >
            <form
              id="course-bank-edit-assignment-form"
              noValidate
              onSubmit={(e) => void submitEditAssignment(e)}
              className="space-y-3"
            >
              <div className="rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] px-3.5 py-2.5">
                <p className="text-sm font-bold text-[#0F2854]">{editingAssignment.lecturerName}</p>
                <p className="mt-1 text-xs text-[#1E3A5F]">
                  Hiện có {editingAssignment.approved} đã duyệt · {editingAssignment.pending} chờ
                  duyệt · {editingAssignment.needsRevision} cần sửa · {editingAssignment.draft} nháp
                </p>
              </div>
              <div>
                <label htmlFor="bank-edit-set-count" className={fieldLabelClass()}>
                  Số bộ đề được giao (1–30) <span className="text-[#c2415b]">*</span>
                </label>
                <input
                  id="bank-edit-set-count"
                  type="number"
                  min={1}
                  max={30}
                  step={1}
                  disabled={editBusy}
                  value={editSetCount}
                  onChange={(e) => {
                    setEditSetCount(e.target.value)
                    setEditError('')
                  }}
                  className={cn(ds.field, 'mt-1.5 tabular-nums')}
                />
              </div>
              <fieldset disabled={editBusy}>
                <BankDeadlineFields
                  assignDeadline={editDeadline}
                  onChange={(v) => {
                    setEditError('')
                    setEditDeadline(v)
                  }}
                />
              </fieldset>{' '}
              <TextareaField
                className="min-h-0 resize-none overflow-y-auto py-2 leading-5"
                label="Ghi chú cho giảng viên"
                placeholder="Nhập yêu cầu cụ thể (không bắt buộc)"
                value={editNotes}
                maxLength={2000}
                rows={2}
                disabled={editBusy}
                onChange={(e) => {
                  setEditNotes(e.target.value)
                  setEditError('')
                }}
              />
              <FieldError message={editError} />
            </form>
          </FormDialog>
        )}

        {deletingAssignment && (
          <ConfirmDialog
            title="Xác nhận gỡ phân công soạn kho"
            tone="danger"
            message={`Gỡ phân công soạn ${deletingAssignment.setCount} bộ đề vào kho của giảng viên ${deletingAssignment.lecturerName}?`}
            confirmLabel="Gỡ phân công"
            cancelLabel="Hủy"
            pending={deleteAssignmentBusy}
            onConfirm={() => void confirmDeleteAssignment()}
            onCancel={() => {
              if (!deleteAssignmentBusy) {
                setDeletingAssignment(null)
                setDeleteAssignmentError('')
              }
            }}
          >
            {deleteAssignmentError && (
              <p
                role="alert"
                className="mt-2 rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-3 py-2 text-sm text-[#9f1239]"
              >
                {deleteAssignmentError}
              </p>
            )}
          </ConfirmDialog>
        )}
      </section>
    </div>
  )
}

function BankDeadlineFields({
  assignDeadline,
  deadlineInvalid = false,
  onChange,
}: {
  assignDeadline: string
  deadlineInvalid?: boolean
  onChange: (value: string) => void
}) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3">
      <DateField
        label="Ngày nộp *"
        value={assignDeadline.split('T')[0]}
        invalid={deadlineInvalid}
        onChange={(value) => {
          onChange(value + 'T' + (assignDeadline.split('T')[1] || '17:00'))
        }}
      />
      <ClockField
        label="Giờ nộp *"
        value={assignDeadline.split('T')[1] || ''}
        invalid={deadlineInvalid}
        onChange={(value) => {
          onChange(assignDeadline.split('T')[0] + 'T' + value)
        }}
      />
    </div>
  )
}

function AssignmentNote({ notes }: { notes: string }) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const bubble = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)

  function position() {
    const panel = bubble.current
    const anchor = trigger.current?.getBoundingClientRect()
    if (!panel || !anchor) return
    const viewport = document.documentElement.clientWidth
    const width = Math.min(336, viewport - 24)
    const center = anchor.left + anchor.width / 2
    const left = Math.max(12, Math.min(center - width / 2, viewport - width - 12))
    const below = anchor.top < 112 && window.innerHeight - anchor.bottom > anchor.top
    const space = below ? window.innerHeight - anchor.bottom : anchor.top
    panel.style.width = width + 'px'
    panel.style.left = left + 'px'
    panel.style.top = below ? anchor.bottom + 12 + 'px' : 'auto'
    panel.style.bottom = below ? 'auto' : window.innerHeight - anchor.top + 12 + 'px'
    panel.style.setProperty('--note-height', Math.min(280, space - 26) + 'px')
    panel.style.setProperty('--note-arrow', center - left + 'px')
    panel.dataset.side = below ? 'bottom' : 'top'
  }

  useEffect(() => {
    if (!open) return
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [open])

  return (
    <>
      <button
        type="button"
        ref={trigger}
        popoverTarget={id}
        className="shrink-0 font-semibold text-[#1C4D8D] underline underline-offset-4 hover:text-[#0F2854]"
      >
        Ghi chú
      </button>
      <span
        ref={bubble}
        id={id}
        popover="auto"
        role="note"
        aria-label="Ghi chú phân công"
        onBeforeToggle={event => { if (event.newState === 'open') position() }}
        onToggle={event => setOpen(event.newState === 'open')}
        className="group fixed inset-auto m-0 overflow-visible rounded-xl border border-[#9EB7D2] bg-white p-0 text-left text-sm font-normal text-[#0F2854] shadow-[0_6px_22px_rgba(15,40,84,0.16)]"
      >
        <span aria-hidden="true" className="absolute -bottom-2 left-[var(--note-arrow)] size-4 -translate-x-1/2 rotate-45 border-r border-b border-[#9EB7D2] bg-white group-data-[side=bottom]:-top-2 group-data-[side=bottom]:rotate-225" />
        <span className="relative block max-h-[var(--note-height)] overflow-y-auto overscroll-contain rounded-xl bg-white px-4 py-3 leading-relaxed wrap-anywhere whitespace-pre-wrap">
          {notes}
        </span>
      </span>
    </>
  )
}
