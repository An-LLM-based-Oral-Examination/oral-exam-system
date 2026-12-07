import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  AlertCircle,
  BookOpenCheck,
  Eye,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  UserRoundPlus,
  UsersRound,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { FieldError } from '@/components/common/formField'
import { fieldLabelClass } from '@/components/common/formFieldClasses'
import { ListPagination } from '@/components/common/ListPagination'
import { LoadingState } from '@/components/common/LoadingState'
import { ProgressBar } from '@/components/common/ProgressBar'
import { SearchField } from '@/components/common/SearchField'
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

interface CourseExamSetBankPanelProps {
  courseId: string
  courseCode: string
  offeringId?: string
  offeringIds?: string[]
  offeringsLoading?: boolean
}

function defaultAssignDeadline(): string {
  const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T17:00`
}

const STATUS_OPTIONS = [
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'OFFICIAL', label: PAPER_LABELS.OFFICIAL },
  { value: 'SUBMITTED_FOR_REVIEW', label: PAPER_LABELS.SUBMITTED_FOR_REVIEW },
  { value: 'NEEDS_REVISION', label: PAPER_LABELS.NEEDS_REVISION },
  { value: 'DRAFT', label: PAPER_LABELS.DRAFT },
  { value: 'HANDED_OVER', label: PAPER_LABELS.HANDED_OVER },
  { value: 'REJECTED', label: PAPER_LABELS.REJECTED },
]

export function CourseExamSetBankPanel({
  courseId,
  courseCode,
  offeringId,
  offeringIds,
  offeringsLoading = false,
}: CourseExamSetBankPanelProps) {
  const [items, setItems] = useState<ExamSetBankItemDto[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [pageNumber, setPageNumber] = useState(1)
  const [statusFilter, setStatusFilter] = useState('')
  const [structureFilter, setStructureFilter] = useState('')
  const [searchDraft, setSearchDraft] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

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
  const [now] = useState(Date.now)
  const [bankAssignments, setBankAssignments] = useState<CourseAuthoringAssignmentDto[]>([])
  const [assignmentsLoading, setAssignmentsLoading] = useState(true)
  const [assignmentsError, setAssignmentsError] = useState('')
  const [editingAssignment, setEditingAssignment] =
    useState<CourseAuthoringAssignmentDto | null>(null)
  const [editSetCount, setEditSetCount] = useState('1')
  const [editDeadline, setEditDeadline] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [editError, setEditError] = useState('')
  const [editBusy, setEditBusy] = useState(false)
  const editPendingRef = useRef(false)
  const [deletingAssignment, setDeletingAssignment] =
    useState<CourseAuthoringAssignmentDto | null>(null)
  const [deleteAssignmentError, setDeleteAssignmentError] = useState('')
  const [deleteAssignmentBusy, setDeleteAssignmentBusy] = useState(false)
  const deleteAssignmentPendingRef = useRef(false)
  const assignPendingRef = useRef(false)
  const loadMetaEpochRef = useRef(0)
  const loadMetaControllerRef = useRef<AbortController | null>(null)
  const loadBankEpochRef = useRef(0)
  const loadBankControllerRef = useRef<AbortController | null>(null)
  const loadAssignmentsEpochRef = useRef(0)
  const loadAssignmentsControllerRef = useRef<AbortController | null>(null)
  const openDrawerEpochRef = useRef(0)
  const openDrawerControllerRef = useRef<AbortController | null>(null)

  const activeStructure = versions.find((v) => v.isActive)
  const hasActiveFilters = Boolean(searchQuery || statusFilter || structureFilter)
  const resolvedOfferingIds = [
    ...new Set([...(offeringIds ?? []), ...(offeringId ? [offeringId] : [])].filter(Boolean)),
  ]
  const resolvedOfferingIdsKey = resolvedOfferingIds.join(',')

  const loadAssignments = useCallback(async () => {
    loadAssignmentsControllerRef.current?.abort()
    const controller = new AbortController()
    loadAssignmentsControllerRef.current = controller
    const epoch = ++loadAssignmentsEpochRef.current

    setAssignmentsLoading(true)
    setAssignmentsError('')
    try {
      const list = await examSetBankService.listAuthoringAssignments(
        courseId,
        { bankOnly: true },
        controller.signal,
      )
      if (!controller.signal.aborted && epoch === loadAssignmentsEpochRef.current) {
        setBankAssignments(list)
      }
    } catch (err) {
      if (!controller.signal.aborted && epoch === loadAssignmentsEpochRef.current) {
        setAssignmentsError(
          userMessage(err, 'Không tải được danh sách phân công soạn kho chủ động.'),
        )
      }
    } finally {
      if (!controller.signal.aborted && epoch === loadAssignmentsEpochRef.current) {
        setAssignmentsLoading(false)
      }
    }
  }, [courseId])

  const loadMeta = useCallback(async () => {
    loadMetaControllerRef.current?.abort()
    const controller = new AbortController()
    loadMetaControllerRef.current = controller
    const epoch = ++loadMetaEpochRef.current

    setMetaError('')
    try {
      const [verList, cloList] = await Promise.all([
        officialBlueprintService.listVersions(courseId, controller.signal),
        courseCloService.list(courseId),
      ])
      if (!controller.signal.aborted && epoch === loadMetaEpochRef.current) {
        setVersions(verList)
        setClos(cloList)
      }
    } catch (err) {
      if (!controller.signal.aborted && epoch === loadMetaEpochRef.current) {
        setMetaError(
          userMessage(err, 'Không tải được thông tin Khung đề thi thật của môn học.'),
        )
      }
    }
  }, [courseId])

  const loadBank = useCallback(async () => {
    loadBankControllerRef.current?.abort()
    const controller = new AbortController()
    loadBankControllerRef.current = controller
    const epoch = ++loadBankEpochRef.current

    setLoading(true)
    setError('')
    try {
      const page = await examSetBankService.list(
        courseId,
        {
          status: statusFilter || undefined,
          structureId: structureFilter || undefined,
          search: searchQuery || undefined,
          pageNumber,
          pageSize: 10,
        },
        controller.signal,
      )
      if (!controller.signal.aborted && epoch === loadBankEpochRef.current) {
        const nextTotalPages = Math.max(1, page.totalPages)
        setTotalCount(page.totalCount)
        setTotalPages(nextTotalPages)
        if (pageNumber > nextTotalPages) {
          setPageNumber(nextTotalPages)
        } else {
          setItems(page.items)
        }
      }
    } catch (err) {
      if (!controller.signal.aborted && epoch === loadBankEpochRef.current) {
        setError(userMessage(err, 'Không tải được Ngân hàng Bộ Đề của môn học.'))
      }
    } finally {
      if (!controller.signal.aborted && epoch === loadBankEpochRef.current) {
        setLoading(false)
      }
    }
  }, [courseId, pageNumber, searchQuery, statusFilter, structureFilter])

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
    const timer = window.setTimeout(() => {
      void loadAssignments()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadAssignmentsControllerRef.current?.abort()
      loadAssignmentsControllerRef.current = null
    }
  }, [loadAssignments])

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
      const detail = await examPreparationService.paperById(item.id, controller.signal)
      if (!controller.signal.aborted && epoch === openDrawerEpochRef.current) {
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

  function openAssignDialog() {
    setAssignError('')
    setLecturersError('')
    setSelectedLecturers({})
    setAssignNotes('')
    setAssignDeadline(defaultAssignDeadline())
    setAssignOpen(true)
  }

  async function submitBankAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (assignPendingRef.current) return
    if (!activeStructure) {
      setAssignError('Cần tạo Khung đề thi thật đang hoạt động trước khi phân công soạn bổ sung kho.')
      return
    }
    const selectedEntries = Object.entries(selectedLecturers)
    if (selectedEntries.length === 0) {
      setAssignError('Chọn ít nhất 1 giảng viên với số bộ đề từ 1 đến 30.')
      return
    }
    const lecturersPayload: Array<{ lecturerId: string; setCount: number }> = []
    for (const [lecturerId, rawCount] of selectedEntries) {
      const trimmed = rawCount.trim()
      const parsedCount = Number(trimmed)
      if (!trimmed || !Number.isInteger(parsedCount) || parsedCount < 1) {
        setAssignError('Số bộ đề giao cho mỗi giảng viên phải là số nguyên từ 1 đến 30.')
        return
      }
      if (parsedCount > 30) {
        setAssignError('Số bộ đề giao cho mỗi giảng viên không vượt quá 30 bộ.')
        return
      }
      lecturersPayload.push({ lecturerId, setCount: parsedCount })
    }
    const parsedDeadline = new Date(assignDeadline)
    if (!Number.isFinite(parsedDeadline.getTime()) || parsedDeadline.getTime() <= Date.now()) {
      setAssignError('Hạn nộp phải là thời điểm ở tương lai.')
      return
    }

    assignPendingRef.current = true
    setAssignBusy(true)
    setAssignError('')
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
      void loadBank()
      void loadAssignments()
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
    const activePaperCount =
      editingAssignment.draft +
      editingAssignment.pending +
      editingAssignment.needsRevision +
      editingAssignment.approved
    const parsedCount = Number(editSetCount.trim())
    if (!editSetCount.trim() || !Number.isInteger(parsedCount) || parsedCount < 1 || parsedCount > 30) {
      setEditError('Số bộ đề giao phải là số nguyên từ 1 đến 30.')
      return
    }
    if (activePaperCount > 0 && parsedCount < activePaperCount) {
      setEditError(
        `Giảng viên đã có ${activePaperCount} bộ đề; số bộ đề được giao không được nhỏ hơn ${activePaperCount}.`,
      )
      return
    }
    const parsedDeadline = new Date(editDeadline)
    if (!Number.isFinite(parsedDeadline.getTime()) || parsedDeadline.getTime() <= Date.now()) {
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
      void loadAssignments()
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
      void loadAssignments()
    } catch (err) {
      setDeleteAssignmentError(preparationError(err))
    } finally {
      deleteAssignmentPendingRef.current = false
      setDeleteAssignmentBusy(false)
    }
  }

  function resetFilters() {
    setSearchDraft('')
    setSearchQuery('')
    setStatusFilter('')
    setStructureFilter('')
    setPageNumber(1)
  }

  return (
    <section className={ds.section}>
      <SectionHeader
        icon={BookOpenCheck}
        title="Ngân hàng Bộ Đề của môn"
        badge={`${totalCount} bộ đề`}
        hint="Tra cứu toàn bộ bộ đề chính thức, đề chờ duyệt và lịch sử sử dụng qua các học kỳ. Hỗ trợ phân công soạn bổ sung kho đầu kỳ."
        action={
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              className={cn(ds.outlineButton, 'whitespace-nowrap')}
              disabled={loading || assignmentsLoading}
              onClick={() => {
                void loadMeta()
                void loadBank()
                void loadAssignments()
              }}
            >
              <RefreshCw
                className={cn('size-4 shrink-0', (loading || assignmentsLoading) && 'animate-spin')}
                aria-hidden="true"
              />
              Làm mới
            </button>
            <button
              type="button"
              className={cn(ds.primaryButton, 'whitespace-nowrap')}
              disabled={!activeStructure}
              title={
                activeStructure
                  ? 'Giao giảng viên soạn bổ sung đề vào Ngân hàng môn'
                  : metaError
                    ? 'Không tải được thông tin Khung đề thi thật — vui lòng bấm Làm mới'
                    : 'Cần cấu hình Khung đề thi thật trước'
              }
              onClick={() => void openAssignDialog()}
            >
              <UserRoundPlus className="size-4 shrink-0" aria-hidden="true" />
              Phân công soạn kho
            </button>
          </div>
        }
      />

      {metaError && (
        <div
          role="alert"
          className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#efd092] bg-[#fff8eb] px-3.5 py-2.5 text-xs font-semibold text-[#855209]"
        >
          <span>{metaError}</span>
          <button
            type="button"
            className={cn(ds.outlineButton, 'h-8 px-3 text-xs')}
            onClick={() => void loadMeta()}
          >
            Thử lại
          </button>
        </div>
      )}

      {(assignmentsLoading || assignmentsError || bankAssignments.length > 0) && (
        <div className="border-b border-[#E2ECF5] bg-[#F8FBFD] px-4 py-3.5 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-2 text-sm font-bold text-[#0F2854]">
              <UsersRound className="size-4 text-[#1C4D8D]" aria-hidden="true" />
              Phân công soạn kho chủ động
              {!assignmentsLoading && !assignmentsError && (
                <span className={ds.infoChip}>{bankAssignments.length} phân công</span>
              )}
            </h3>
          </div>

          {assignmentsError ? (
            <div
              role="alert"
              className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-3.5 py-2.5 text-xs font-semibold text-[#9f1239]"
            >
              <span>{assignmentsError}</span>
              <button
                type="button"
                className={cn(ds.outlineButton, 'h-8 px-3 text-xs')}
                onClick={() => void loadAssignments()}
              >
                Thử lại
              </button>
            </div>
          ) : assignmentsLoading ? (
            <p role="status" className="mt-2 text-xs text-[#1E3A5F]">
              Đang tải danh sách phân công soạn kho…
            </p>
          ) : (
            <div className="mt-3 divide-y divide-[#CBD8E6] rounded-xl border border-[#CBD8E6] bg-white px-3.5">
              {bankAssignments.map((assignment) => {
                const linkedPaperCount =
                  assignment.draft +
                  assignment.pending +
                  assignment.needsRevision +
                  assignment.approved +
                  assignment.rejected
                const canDelete = linkedPaperCount === 0
                const isOverdue =
                  assignment.approved < assignment.setCount && Date.parse(assignment.deadline) < now
                return (
                  <div
                    key={assignment.id}
                    className="grid min-w-0 items-center gap-3 py-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_90px_140px_minmax(170px,0.9fr)_auto]"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <strong className="text-sm wrap-anywhere text-[#0F2854]">
                          {assignment.lecturerName}
                        </strong>
                        {assignment.structureVersion != null && (
                          <span className={ds.infoChip}>Khung v{assignment.structureVersion}</span>
                        )}
                      </div>
                      {assignment.notes && (
                        <p className="mt-1 text-xs wrap-anywhere whitespace-pre-wrap text-[#1E3A5F]">
                          {assignment.notes}
                        </p>
                      )}
                    </div>
                    <div>
                      <p className="text-[11px] text-[#1E3A5F]">Được giao</p>
                      <p className="mt-0.5 text-sm font-bold text-[#0F2854]">
                        {assignment.setCount} bộ đề
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-[#1E3A5F]">Hạn nộp</p>
                      <p
                        className={cn(
                          'mt-0.5 text-xs font-semibold',
                          isOverdue ? 'text-[#9f1239]' : 'text-[#0F2854]',
                        )}
                      >
                        {preparationDate(assignment.deadline)}
                      </p>
                    </div>
                    <div>
                      <ProgressBar
                        value={assignment.approved}
                        max={Math.max(1, assignment.setCount)}
                        aria-label={`Tiến độ soạn kho ${assignment.lecturerName}`}
                      />
                      <p className="mt-1.5 text-xs font-semibold text-[#1E3A5F]">
                        {assignment.approved}/{assignment.setCount} đã duyệt · {assignment.pending}{' '}
                        chờ duyệt
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#1E3A5F]">
                        {assignment.draft} nháp · {assignment.needsRevision} cần sửa ·{' '}
                        {assignment.rejected} từ chối
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      <button
                        type="button"
                        aria-label={`Sửa phân công kho ${assignment.lecturerName}`}
                        className={cn(ds.outlineButton, 'h-8 px-2.5 text-xs')}
                        onClick={() => openEditAssignment(assignment)}
                      >
                        <Pencil className="size-3.5" aria-hidden="true" />
                        Sửa
                      </button>
                      <button
                        type="button"
                        aria-label={`Gỡ phân công kho ${assignment.lecturerName}`}
                        disabled={!canDelete}
                        title={
                          canDelete
                            ? `Gỡ phân công soạn kho của ${assignment.lecturerName}`
                            : `Không thể gỡ vì giảng viên đã tạo ${linkedPaperCount} bộ đề gắn với phân công này`
                        }
                        className={cn(
                          ds.outlineButton,
                          'h-8 border-[#c2415b] bg-[#fff7f8] px-2.5 text-xs text-[#9f1239] hover:border-[#9f1239] hover:bg-[#ffe9ed] disabled:border-[#CBD8E6] disabled:bg-[#F4F7FA] disabled:text-[#1E3A5F] disabled:opacity-45',
                        )}
                        onClick={() => {
                          setDeleteAssignmentError('')
                          setDeletingAssignment(assignment)
                        }}
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        Gỡ
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-b border-[#E2ECF5] px-4 py-3 sm:px-5">
        <div className={cn('relative', ds.searchControl)}>
          <SearchField
            aria-label="Tìm mã bộ đề trong ngân hàng"
            placeholder="Tìm mã bộ đề…"
            value={searchDraft}
            onChange={(e) => {
              const nextValue = e.target.value
              setSearchDraft(nextValue)
              if (nextValue === '' && searchQuery !== '') {
                setPageNumber(1)
                setSearchQuery('')
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setPageNumber(1)
                setSearchQuery(searchDraft.trim())
              }
            }}
          />
        </div>
        <FilterDropMenu
          label="Tất cả trạng thái"
          value={statusFilter}
          options={STATUS_OPTIONS}
          onChange={(val) => {
            setPageNumber(1)
            setStatusFilter(val)
          }}
        />
        {versions.length > 0 && (
          <FilterDropMenu
            label="Tất cả phiên bản Khung đề"
            value={structureFilter}
            options={[
              { value: '', label: 'Tất cả phiên bản Khung đề' },
              ...versions.map((v) => ({
                value: v.id,
                label: `v${v.version} · ${v.name}${v.isActive ? ' (Hiện tại)' : ''}`,
              })),
            ]}
            onChange={(val) => {
              setPageNumber(1)
              setStructureFilter(val)
            }}
          />
        )}
        <button
          type="button"
          className={cn(ds.outlineButton, 'h-10 px-3 text-xs')}
          onClick={() => {
            setPageNumber(1)
            setSearchQuery(searchDraft.trim())
          }}
        >
          Lọc
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-4 py-3 text-sm text-[#9f1239]"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          <button type="button" className={ds.outlineButton} onClick={() => void loadBank()}>
            Thử lại
          </button>
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : error && items.length === 0 ? null : items.length === 0 ? (
        <div className="p-6">
          {hasActiveFilters ? (
            <EmptyState
              icon={BookOpenCheck}
              title="Không tìm thấy bộ đề phù hợp bộ lọc"
              description="Thử đổi từ khóa tìm kiếm, trạng thái hoặc phiên bản Khung đề để xem lại toàn bộ Ngân hàng Bộ Đề."
              action={
                <button type="button" className={ds.outlineButton} onClick={resetFilters}>
                  Xóa bộ lọc
                </button>
              }
            />
          ) : (
            <EmptyState
              icon={BookOpenCheck}
              title="Chưa có bộ đề nào trong Ngân hàng"
              description="Bộ đề do giảng viên soạn theo phân công hoặc tạo chủ động vào kho môn sẽ xuất hiện tại đây."
              action={
                activeStructure ? (
                  <button
                    type="button"
                    className={ds.primaryButton}
                    onClick={openAssignDialog}
                  >
                    <Plus className="size-4" aria-hidden="true" />
                    Phân công giảng viên soạn bổ sung kho
                  </button>
                ) : undefined
              }
            />
          )}
        </div>
      ) : (
        <>
          <div className="divide-y divide-[#E2ECF5] px-4 sm:px-5">
            {items.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-base text-[#0F2854]">{item.setCode}</strong>
                    <ExamStatusBadge status={item.status} />
                    <span className={ds.infoChip}>Khung v{item.structureVersion}</span>
                    {item.isSampleSet ? (
                      <span className={ds.mutedChip}>Đề mẫu</span>
                    ) : !item.assignmentId ? (
                      <span className={ds.mutedChip}>Soạn chủ động</span>
                    ) : null}
                    {item.usedInCurrentSemester && (
                      <span className={ds.dangerChip}>
                        Đã dùng kỳ này
                        {item.currentSemesterSessionTitle
                          ? ` (${item.currentSemesterSessionTitle})`
                          : ''}
                      </span>
                    )}
                    {item.pastUsageCount > 0 && (
                      <span className="inline-flex items-center rounded-full border border-[#efd092] bg-[#fff7e6] px-2.5 py-0.5 text-xs font-bold text-[#94600e]">
                        Đã dùng: {item.pastSemesterCodes.join(', ') || `${item.pastUsageCount} lần`}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#1E3A5F]">
                    Người soạn: <strong>{item.createdByName ?? '—'}</strong> · {item.questionCount}{' '}
                    câu
                    {item.approvedAt ? ` · Duyệt lúc ${preparationDate(item.approvedAt)}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={Boolean(openingPaperId)}
                  className={ds.outlineButton}
                  onClick={() => void openReviewDrawer(item)}
                >
                  <Eye className="size-4" aria-hidden="true" />
                  {openingPaperId === item.id
                    ? 'Đang mở…'
                    : item.status === 'SUBMITTED_FOR_REVIEW'
                      ? 'Xem & Duyệt'
                      : 'Xem đề'}
                </button>
              </div>
            ))}
          </div>
          <ListPagination
            label="Phân trang Ngân hàng Bộ Đề"
            page={pageNumber}
            pageCount={totalPages}
            onPageChange={setPageNumber}
          />
        </>
      )}

      {reviewingPaper && (
        <ExamPaperReviewDrawer
          key={reviewingPaper.id}
          paper={reviewingPaper}
          author={reviewingAuthor}
          clos={clos}
          reviewer={!reviewingPaper.isSampleSet && reviewingPaper.status !== 'DRAFT'}
          readOnly={reviewingPaper.status !== 'SUBMITTED_FOR_REVIEW'}
          onClose={() => setReviewingPaper(null)}
          onReviewed={() => {
            setReviewingPaper(null)
            void loadBank()
            void loadAssignments()
          }}
        />
      )}

      {assignOpen && (
        <FormDialog
          title="Phân công soạn đề bổ sung vào Kho môn"
          eyebrow={`${courseCode} · Khung v${activeStructure?.version ?? 1}`}
          icon={UserRoundPlus}
          size="md"
          busy={assignBusy}
          onClose={() => setAssignOpen(false)}
          footer={
            <SubmitDialogFooter
              form="course-bank-assign-form"
              label="Giao soạn bổ sung kho"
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
            className="space-y-4"
          >
            <p className="text-sm text-[#1E3A5F]">
              Bộ đề sau khi được duyệt sẽ nạp thẳng vào <strong>Ngân hàng Bộ Đề môn {courseCode}</strong>{' '}
              (chưa gắn riêng một kỳ thi) để sẵn sàng chọn bàn giao khi Khảo thí mở kỳ thi mới.
            </p>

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
              <EmptyState
                icon={UserRoundPlus}
                title="Chưa có giảng viên được phân công môn học"
                description="Hãy phân công giảng viên phụ trách môn tại tab Giảng viên trước."
              />
            ) : (
              <div className="max-h-60 divide-y divide-[#E2ECF5] overflow-y-auto rounded-xl border border-[#CBD8E6] bg-white">
                {assignedLecturers.map((lec) => {
                  const checked = Object.hasOwn(selectedLecturers, lec.lecturerId)
                  const countValue = selectedLecturers[lec.lecturerId] ?? ''
                  return (
                    <div
                      key={lec.lecturerId}
                      className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-sm font-semibold text-[#0F2854]">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setAssignError('')
                            setSelectedLecturers((prev) => {
                              const next = { ...prev }
                              if (e.target.checked) {
                                next[lec.lecturerId] = '2'
                              } else {
                                delete next[lec.lecturerId]
                              }
                              return next
                            })
                          }}
                          className="size-4 accent-[#1C4D8D]"
                        />
                        <span className="truncate">{lec.fullName}</span>
                      </label>
                      {checked && (
                        <div className="flex items-center gap-1.5 text-xs">
                          <span className="text-[#1E3A5F]">Số bộ đề:</span>
                          <input
                            type="number"
                            aria-label={`Số bộ đề giao cho ${lec.fullName}`}
                            min={1}
                            max={30}
                            step={1}
                            value={countValue}
                            onChange={(e) => {
                              setAssignError('')
                              setSelectedLecturers((prev) => ({
                                ...prev,
                                [lec.lecturerId]: e.target.value,
                              }))
                            }}
                            className={cn(ds.field, 'h-8 w-16 px-2 text-center tabular-nums')}
                          />
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            <div>
              <label htmlFor="bank-assign-deadline" className={fieldLabelClass()}>
                Hạn hoàn thành <span className="text-[#c2415b]">*</span>
              </label>
              <input
                id="bank-assign-deadline"
                type="datetime-local"
                value={assignDeadline}
                onChange={(e) => setAssignDeadline(e.target.value)}
                className={cn(ds.field, 'mt-1.5')}
              />
            </div>

            <TextareaField
              label="Ghi chú cho giảng viên"
              placeholder="Yêu cầu cụ thể cho đợt soạn bổ sung kho (không bắt buộc)"
              value={assignNotes}
              maxLength={1000}
              rows={2}
              onChange={(e) => setAssignNotes(e.target.value)}
            />

            <FieldError message={assignError} />
          </form>
        </FormDialog>
      )}

      {editingAssignment && (
        <FormDialog
          title="Chỉnh sửa phân công soạn kho"
          eyebrow={`${courseCode}${editingAssignment.structureVersion != null ? ` · Khung v${editingAssignment.structureVersion}` : ''}`}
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
                min={Math.max(
                  1,
                  editingAssignment.draft +
                    editingAssignment.pending +
                    editingAssignment.needsRevision +
                    editingAssignment.approved,
                )}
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
            <div>
              <label htmlFor="bank-edit-deadline" className={fieldLabelClass()}>
                Hạn hoàn thành <span className="text-[#c2415b]">*</span>
              </label>
              <input
                id="bank-edit-deadline"
                type="datetime-local"
                disabled={editBusy}
                value={editDeadline}
                onChange={(e) => {
                  setEditDeadline(e.target.value)
                  setEditError('')
                }}
                className={cn(ds.field, 'mt-1.5')}
              />
            </div>
            <TextareaField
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
  )
}
