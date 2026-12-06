import { DialogScope } from '@/design/DialogContext'
import { StatusTabs } from '@/components/common/StatusTabs'
import { SearchField } from '@/components/common/SearchField'
import { BackLink } from '@/components/common/BackLink'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CircleDashed,
  CircleStop,
  ClipboardList,
  Clock3,
  Download,
  Eye,
  Layers3,
  LoaderCircle,
  Lock,
  Pencil,
  Presentation,
  RefreshCw,
  Save,
  Timer,
  UsersRound,
  UserX,
  X,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { lockBodyScroll } from '@/design/bodyScrollLock'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds, overlay } from '@/design/system'
import { scheduleUi } from '@/lib/scheduleUi'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { HubConnectionState } from '@microsoft/signalr'
import { InClassShiftProjectorDialog } from '@/pages/lecturer/InClassShiftProjectorDialog'
import { classService } from '@/services/class.service'
import { inClassShiftService } from '@/services/inClassShift.service'
import { ensureFreshAccessToken } from '@/services/api.client'
import { createInClassShiftHubConnection } from '@/services/signalr.service'
import type { ClassStudent } from '@/types/class.types'
import type { InClassQuestionAnswer, InClassShift, InClassSubmission } from '@/types/inClassShift.types'
import { formatDifficultyListLabel, formatPoolModeLabel } from '@/utils/inClassShiftPool'

type SubmissionFilter = 'ALL' | 'PENDING' | 'GRADING' | 'AI' | 'OVERRIDE' | 'LOCKED' | 'ABSENT'

const SUBMISSION_TABS: Array<{
  value: SubmissionFilter
  label: string
  countIdleClass: string
  dotClass: string
}> = [
  {
    value: 'ALL',
    label: 'Tất cả',
    countIdleClass: 'bg-[#e8eef6] text-[#1C4D8D]',
    dotClass: 'bg-[#1C4D8D]',
  },
  {
    value: 'PENDING',
    label: 'Chưa nộp',
    countIdleClass: 'bg-[#fff4df] text-[#8d6118]',
    dotClass: 'bg-[#d4a017]',
  },
  {
    value: 'GRADING',
    label: 'Đang chấm AI',
    countIdleClass: 'bg-[#eaf3fc] text-[#1C4D8D]',
    dotClass: 'bg-[#4988C4]',
  },
  {
    value: 'AI',
    label: 'Đã chấm AI',
    countIdleClass: 'bg-[#e8f7f1] text-[#197158]',
    dotClass: 'bg-[#1a9a72]',
  },
  {
    value: 'OVERRIDE',
    label: 'Đã hậu kiểm',
    countIdleClass: 'bg-[#eef1f5] text-[#1E3A5F]',
    dotClass: 'bg-[#7a8aa0]',
  },
  {
    value: 'LOCKED',
    label: 'Đã khóa',
    countIdleClass: 'bg-[#fceef4] text-[#963b66]',
    dotClass: 'bg-[#b04a78]',
  },
  {
    value: 'ABSENT',
    label: 'Vắng mặt',
    countIdleClass: 'bg-[#fdecec] text-[#a43c47]',
    dotClass: 'bg-[#c2415b]',
  },
]

function getErrorMessage(error: unknown) {
  return userMessage(error, 'Không tải được bảng điểm. Vui lòng thử lại.')
}

function isInProgress(status: InClassSubmission['status']) {
  return status === 'JOINED' || status === 'IN_PROGRESS'
}

function isAbsent(status: InClassSubmission['status']) {
  return status === 'ABSENT'
}

function isAllAnswersGraded(item: InClassSubmission): boolean {
  if (Array.isArray(item.answers) && item.answers.length > 0) {
    return item.answers.every((answer) => answer.status === 'GRADED' || answer.status === 'AUDITED')
  }
  return item.status === 'GRADED' || item.status === 'AUDITED' || item.status === 'FINALIZED'
}

function canMarkRowAbsent(item: InClassSubmission): boolean {
  if (isAbsent(item.status) || !isInProgress(item.status)) return false
  const list = Array.isArray(item.answers) ? item.answers : []
  return list.every((answer) => answer.status === 'PENDING' || answer.answerId.startsWith('pending-'))
}

function answerStatusMeta(status: InClassQuestionAnswer['status']): { label: string; className: string } {
  if (status === 'AUDITED') {
    return {
      label: 'Đã hậu kiểm',
      className: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]',
    }
  }
  if (status === 'GRADED') {
    return {
      label: 'Đã chấm AI',
      className: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]',
    }
  }
  if (status === 'GRADING' || status === 'ANSWERED') {
    return {
      label: 'Đang chấm AI',
      className: 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]',
    }
  }
  return {
    label: 'Chưa nộp',
    className: 'border-[#f3e0bf] bg-[#fff6e8] text-[#8d6118]',
  }
}

function submissionBucket(item: InClassSubmission): SubmissionFilter {
  if (isAbsent(item.status)) return 'ABSENT'
  if (isInProgress(item.status)) return 'PENDING'
  if (item.status === 'FINALIZED') return 'LOCKED'
  if (item.status === 'GRADING' || item.status === 'SUBMITTED' || !isAllAnswersGraded(item)) {
    return 'GRADING'
  }
  if (item.overridden || item.status === 'AUDITED') return 'OVERRIDE'
  if (item.status === 'GRADED' || item.aiScore != null) return 'AI'
  return 'GRADING'
}

function submissionStatusBadge(item: InClassSubmission): { label: string; className: string } {
  const bucket = submissionBucket(item)
  if (bucket === 'ABSENT') {
    return {
      label: 'Vắng mặt',
      className: 'border-[#f0c5c9] bg-[#fff5f6] text-[#a43c47]',
    }
  }
  if (bucket === 'PENDING') {
    return {
      label: 'Đang làm bài',
      className: 'border-[#f3e0bf] bg-[#fff6e8] text-[#8d6118]',
    }
  }
  if (bucket === 'GRADING') {
    return {
      label: 'Đang chấm AI',
      className: 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]',
    }
  }
  if (bucket === 'OVERRIDE') {
    return {
      label: 'Đã hậu kiểm',
      className: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]',
    }
  }
  if (bucket === 'LOCKED') {
    return {
      label: 'Đã khóa · Chốt điểm',
      className: 'border-[#c5d0e0] bg-[#eef3f8] text-[#1E3A5F]',
    }
  }
  return {
    label: 'Đã chấm AI',
    className: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]',
  }
}

function shiftStatusLabel(status: InClassShift['status']) {
  if (status === 'SCHEDULED') return 'Chờ kích hoạt'
  if (status === 'ACTIVE') return 'Đang mở'
  if (status === 'FINALIZED') return 'Đã chốt điểm'
  return 'Đã kết thúc'
}

function formatStamp(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatClock(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
}

function shiftWindow(shift: InClassShift) {
  const start = shift.startTime ? new Date(shift.startTime) : null
  const end = shift.endTime ? new Date(shift.endTime) : null
  const validStart = start && !Number.isNaN(start.getTime()) ? start : null
  const validEnd = end && !Number.isNaN(end.getTime()) ? end : null
  if (!validStart) return 'Chưa có giờ'
  const date = validStart.toLocaleDateString('vi-VN')
  const startClock = formatClock(shift.startTime)
  if (!validEnd) return `${date} ${startClock}`
  const endClock = formatClock(shift.endTime)
  const sameDay = validEnd.toDateString() === validStart.toDateString()
  return sameDay
    ? `${date} ${startClock} – ${endClock}`
    : `${date} ${startClock} – ${validEnd.toLocaleDateString('vi-VN')} ${endClock}`
}

function formatExamDuration(minutes: number) {
  if (minutes <= 0) return '0 phút'
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest} phút`
  if (rest === 0) return `${hours} giờ`
  return `${hours} giờ ${rest} phút`
}

const shiftFactClass =
  'inline-flex items-center gap-1.5 rounded-lg bg-[#D1EFF8] px-2.5 py-1.5 text-xs font-semibold text-[#1C4D8D]'

export function InClassShiftResultsPage() {
  const { classId = '', shiftId = '' } = useParams()
  const [shift, setShift] = useState<InClassShift | null>(null)
  const [submissions, setSubmissions] = useState<InClassSubmission[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [filter, setFilter] = useState<SubmissionFilter>('ALL')
  const searchInput = useSearchInput()
  const search = searchInput.query
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [gradeMode, setGradeMode] = useState<'answer' | 'exam'>('answer')
  const [examScore, setExamScore] = useState('')
  const [examScoreError, setExamScoreError] = useState('')
  const [examComment, setExamComment] = useState('')
  const [examCommentError, setExamCommentError] = useState('')
  const [confirmFinalize, setConfirmFinalize] = useState(false)
  const [confirmCloseShift, setConfirmCloseShift] = useState(false)
  const [absentTarget, setAbsentTarget] = useState<{
    studentId: string
    studentName: string
    studentCode: string
  } | null>(null)
  const [absentPickerOpen, setAbsentPickerOpen] = useState(false)
  const [classRoster, setClassRoster] = useState<ClassStudent[]>([])
  const [rosterLoading, setRosterLoading] = useState(false)
  const [rosterError, setRosterError] = useState('')
  const [gradeDialogOpen, setGradeDialogOpen] = useState(false)
  const [projectorOpen, setProjectorOpen] = useState(false)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [answerCursor, setAnswerCursor] = useState(0)
  const closeReviewButtonRef = useRef<HTMLButtonElement>(null)
  const gradePendingRef = useRef(false)
  const finalizePendingRef = useRef(false)
  const shiftActionPendingRef = useRef(false)
  const absentPendingRef = useRef(false)
  const exportPendingRef = useRef(false)

  const locked = shift?.status === 'FINALIZED' || Boolean(shift?.isLocked)
  const effectiveClassId = classId || shift?.classId || ''
  const canMutateAttendance = Boolean(
    shift && !locked && (shift.status === 'ACTIVE' || shift.status === 'CLOSED'),
  )

  const load = useCallback(async (showLoading = true) => {
    if (!shiftId) {
      const missingMsg = 'Thiếu mã ca thi. Hãy mở lại từ danh sách ca.'
      setLoadError(missingMsg)
      toast.error(missingMsg)
      setLoading(false)
      return
    }
    if (showLoading) {
      setLoading(true)
      setLoadError('')
    }
    try {
      const [shiftResult, submissionResult] = await Promise.all([
        inClassShiftService.getShift(shiftId),
        inClassShiftService.listSubmissions(shiftId),
      ])
      setShift(shiftResult)
      setSubmissions(submissionResult)
      setLoadError('')
      setSelectedId((current) => {
        if (current && submissionResult.some((item) => item.id === current)) return current
        const firstReady = submissionResult.find(
          (item) => !isInProgress(item.status) && !isAbsent(item.status),
        )
        return firstReady?.id ?? submissionResult[0]?.id ?? null
      })
    } catch (err) {
      if (showLoading) {
        const message = getErrorMessage(err)
        setLoadError(message)
        toast.error(message)
      }
    } finally {
      if (showLoading) setLoading(false)
    }
  }, [shiftId])

  useEffect(() => {
    return scheduleUi(() => {
      void load()
    })
  }, [load])

  useEffect(() => {
    if (!shiftId) return

    let disposed = false
    let reconnectTimer: number | undefined
    let reconnectAttempt = 0
    const hubUrl = import.meta.env.VITE_IN_CLASS_SIGNALR_HUB_URL || '/hubs/in-class-shift'
    const connection = createInClassShiftHubConnection(
      hubUrl,
      () => ensureFreshAccessToken(90),
    )
    const refresh = () => {
      if (!disposed) void load(false)
    }

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== undefined) return
      const delayMs = Math.min(30_000, 2_000 * 2 ** Math.min(reconnectAttempt, 4))
      reconnectAttempt += 1
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = undefined
        void startHub()
      }, delayMs)
    }

    const startHub = async () => {
      if (disposed || connection.state !== HubConnectionState.Disconnected) return
      try {
        const token = await ensureFreshAccessToken(90)
        if (disposed || !token) {
          scheduleReconnect()
          return
        }
        await connection.start()
        if (disposed) return
        reconnectAttempt = 0
        await connection.invoke('JoinShift', shiftId)
      } catch {
        scheduleReconnect()
      }
    }

    connection.on('InClassSubmissionGraded', refresh)
    connection.on('ReceiveGradingResult', refresh)
    connection.on('InClassShiftGradesFinalized', refresh)
    connection.onreconnected(() => {
      reconnectAttempt = 0
      if (!disposed) {
        void connection.invoke('JoinShift', shiftId).catch(() => undefined)
        refresh()
      }
    })
    connection.onclose?.(() => {
      scheduleReconnect()
    })

    void startHub()

    const pollTimer = window.setInterval(() => {
      if (!disposed && connection.state !== HubConnectionState.Connected) {
        refresh()
      }
    }, 10_000)

    return () => {
      disposed = true
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer)
      window.clearInterval(pollTimer)
      connection.off('InClassSubmissionGraded', refresh)
      connection.off('ReceiveGradingResult', refresh)
      connection.off('InClassShiftGradesFinalized', refresh)
      void connection.stop().catch(() => undefined)
    }
  }, [load, shiftId])

  const selected = useMemo(() => {
    const found = submissions.find((item) => item.id === selectedId) ?? null
    if (!found) return null
    return {
      ...found,
      answers: Array.isArray(found.answers) ? found.answers : [],
    }
  }, [submissions, selectedId])

  const answers = selected?.answers ?? []
  const answerIndex = answers.length === 0 ? 0 : Math.min(answerCursor, answers.length - 1)
  const activeAnswer = answers[answerIndex] ?? null
  const activeTranscript = activeAnswer?.transcript?.trim()

  useEffect(() => {
    return scheduleUi(() => {
      setAnswerCursor(0)
      setGradeDialogOpen(false)
    })
  }, [selected?.id])

  const viewingInProgress = selected ? isInProgress(selected.status) : false
  const viewingAbsent = selected ? isAbsent(selected.status) : false

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('vi-VN')
    return submissions.filter((item) => {
      if (filter !== 'ALL' && submissionBucket(item) !== filter) return false
      if (!query) return true
      return (
        item.studentCode.toLocaleLowerCase('vi-VN').includes(query) ||
        item.studentName.toLocaleLowerCase('vi-VN').includes(query) ||
        (item.studentEmail ?? '').toLocaleLowerCase('vi-VN').includes(query)
      )
    })
  }, [submissions, filter, search])

  const stats = useMemo(() => {
    const activeParticipants = submissions.filter((item) => !isAbsent(item.status))
    const ready = activeParticipants.filter((item) => !isInProgress(item.status))
    const graded = ready.filter((item) => {
      const bucket = submissionBucket(item)
      return (bucket === 'AI' || bucket === 'OVERRIDE' || bucket === 'LOCKED') && item.finalScore != null
    })
    const avg =
      graded.length === 0
        ? null
        : graded.reduce((sum, item) => sum + (item.finalScore ?? 0), 0) / graded.length
    const inProgressCount = activeParticipants.length - ready.length
    const absentCount = submissions.length - activeParticipants.length
    return {
      graded: graded.length,
      total: ready.length,
      avg,
      inProgressCount,
      absentCount,
    }
  }, [submissions])

  const canFinalize =
    shift?.status === 'CLOSED' &&
    stats.total > 0 &&
    stats.inProgressCount === 0 &&
    stats.graded === stats.total

  const finalizeBlockedReason = useMemo(() => {
    if (!shift || locked || canFinalize) return ''
    if (shift.status === 'SCHEDULED') {
      return 'Cần kích hoạt và đóng ca trước khi chốt bảng điểm.'
    }
    if (shift.status === 'ACTIVE') {
      return 'Cần đóng ca trước khi chốt bảng điểm.'
    }
    if (stats.inProgressCount > 0) {
      return `Còn ${stats.inProgressCount} SV đang làm bài (hoặc chưa đánh dấu vắng mặt).`
    }
    if (stats.total === 0) {
      return 'Chưa có bài nộp hoàn tất để chốt bảng điểm.'
    }
    if (stats.graded < stats.total) {
      return `Còn ${stats.total - stats.graded} bài đang chờ AI chấm xong toàn bộ câu hỏi.`
    }
    return ''
  }, [canFinalize, locked, shift, stats.graded, stats.inProgressCount, stats.total])

  const rosterAbsentCandidates = useMemo(() => {
    const byStudentId = new Map(submissions.map((item) => [item.studentId, item]))
    return classRoster.filter((student) => {
      const existing = byStudentId.get(student.studentId)
      if (!existing) return true
      return canMarkRowAbsent(existing)
    })
  }, [classRoster, submissions])

  const filterCounts = useMemo(() => {
    const counts: Record<SubmissionFilter, number> = {
      ALL: submissions.length,
      PENDING: 0,
      GRADING: 0,
      AI: 0,
      OVERRIDE: 0,
      LOCKED: 0,
      ABSENT: 0,
    }
    for (const item of submissions) {
      counts[submissionBucket(item)] += 1
    }
    return counts
  }, [submissions])

  const reviewIndex = filtered.findIndex((item) => item.id === selectedId)
  const hasPrevReview = reviewIndex > 0
  const hasNextReview = reviewIndex >= 0 && reviewIndex < filtered.length - 1

  const openReview = (studentId: string) => {
    setSelectedId(studentId)
    setReviewOpen(true)
  }

  const closeReview = () => {
    if (gradeDialogOpen) return
    setReviewOpen(false)
  }

  const openAdjacentReview = useCallback((direction: -1 | 1) => {
    const next = filtered[reviewIndex + direction]
    if (next) setSelectedId(next.id)
  }, [filtered, reviewIndex])

  useEffect(() => {
    if (!reviewOpen) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (gradeDialogOpen) {
          if (!busy) setGradeDialogOpen(false)
          return
        }
        setReviewOpen(false)
        return
      }
      const target = event.target
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return
      }
      if (gradeDialogOpen) return
      if (event.key === 'ArrowLeft' && hasPrevReview) {
        event.preventDefault()
        openAdjacentReview(-1)
      }
      if (event.key === 'ArrowRight' && hasNextReview) {
        event.preventDefault()
        openAdjacentReview(1)
      }
    }

    const isDesktop =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(min-width: 1024px)').matches
        : true
    const unlock = isDesktop ? undefined : lockBodyScroll()
    document.addEventListener('keydown', handleKeyDown)
    if (!gradeDialogOpen) closeReviewButtonRef.current?.focus()

    return () => {
      unlock?.()
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [reviewOpen, gradeDialogOpen, busy, hasPrevReview, hasNextReview, openAdjacentReview])

  const openGradeDialog = (mode: 'answer' | 'exam') => {
    if (!selected || locked || viewingInProgress || viewingAbsent) return
    if (mode === 'answer') {
      if (!activeAnswer || activeAnswer.status === 'PENDING' || activeAnswer.answerId.startsWith('pending-')) {
        return
      }
      const score = activeAnswer.lecturerScore ?? activeAnswer.aiScore
      setGradeMode('answer')
      setExamScore(score != null ? String(score) : '')
      setExamComment(activeAnswer.lecturerComment ?? '')
    } else {
      const score = selected.finalScore ?? selected.aiScore
      setGradeMode('exam')
      setExamScore(score != null ? String(score) : '')
      setExamComment(selected.overrideReason ?? '')
    }
    setExamScoreError('')
    setExamCommentError('')
    setGradeDialogOpen(true)
  }

  const closeGradeDialog = () => {
    if (busy) return
    setGradeDialogOpen(false)
    setExamScoreError('')
    setExamCommentError('')
  }

  const saveExamGrade = async () => {
    if (
      !shiftId ||
      !selected ||
      locked ||
      busy ||
      gradePendingRef.current ||
      viewingInProgress ||
      viewingAbsent
    ) {
      return
    }
    const score = Number(examScore)
    if (!examScore.trim() || !Number.isFinite(score) || score < 0 || score > 10) {
      setExamScoreError(
        gradeMode === 'answer'
          ? 'Điểm câu hỏi phải trong khoảng 0–10.'
          : 'Điểm cả bài phải trong khoảng 0–10.',
      )
      return
    }
    const comment = examComment.trim()
    if (!comment) {
      setExamCommentError('Vui lòng nhập nhận xét hoặc lý do hậu kiểm trước khi lưu điểm.')
      return
    }

    if (gradeMode === 'answer') {
      if (!activeAnswer || activeAnswer.status === 'PENDING' || activeAnswer.answerId.startsWith('pending-')) {
        setExamScoreError('Câu hỏi này chưa có bài nộp để chấm.')
        return
      }
      setExamScoreError('')
      setExamCommentError('')
      gradePendingRef.current = true
      setBusy(true)
      try {
        const updated = await inClassShiftService.gradeAnswer(
          shiftId,
          selected.id,
          activeAnswer.answerId,
          {
            lecturerScore: score,
            lecturerComment: comment,
          },
        )
        setSubmissions((current) =>
          current.map((item) => (item.id === updated.id ? updated : item)),
        )
        const who = updated.studentCode !== '—' ? updated.studentCode : updated.studentName
        const mainNo = activeAnswer.mainOrderIndex ?? answerIndex + 1
        const qLabel = activeAnswer.isFollowUp
          ? `Câu ${mainNo} · Phụ #${activeAnswer.followUpIndex || 1}`
          : `Câu ${mainNo}`
        toast.success(`Đã lưu điểm ${qLabel} cho ${who} (${score.toFixed(1)}).`)
        setGradeDialogOpen(false)
      } catch (gradeError) {
        toast.error(userMessage(gradeError, 'Không lưu được điểm câu hỏi. Vui lòng thử lại.'))
      } finally {
        gradePendingRef.current = false
        setBusy(false)
      }
      return
    }

    const answerIds = answers
      .filter((answer) => answer.status !== 'PENDING' && !answer.answerId.startsWith('pending-'))
      .map((answer) => answer.answerId)
    if (answerIds.length === 0) {
      setExamScoreError('Chưa có bài nộp để chấm.')
      return
    }
    setExamScoreError('')
    setExamCommentError('')
    gradePendingRef.current = true
    setBusy(true)
    try {
      const updated = await inClassShiftService.gradeExam(shiftId, selected.id, answerIds, {
        lecturerScore: score,
        lecturerComment: comment,
      })
      setSubmissions((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      )
      const who = updated.studentCode !== '—' ? updated.studentCode : updated.studentName
      toast.success(`Đã lưu điểm cả bài cho ${who} (${score.toFixed(1)}).`)
      setGradeDialogOpen(false)
    } catch (gradeError) {
      toast.error(userMessage(gradeError, 'Không lưu được điểm. Vui lòng thử lại.'))
    } finally {
      gradePendingRef.current = false
      setBusy(false)
    }
  }

  const activateShift = async () => {
    if (!shiftId || !shift || shift.status !== 'SCHEDULED' || busy || shiftActionPendingRef.current) {
      return
    }
    shiftActionPendingRef.current = true
    setBusy(true)
    try {
      await inClassShiftService.activateShift(shiftId)
      toast.success(`Đã kích hoạt ca “${shift.title}”. Có thể chiếu mã vào phòng cho sinh viên.`)
      await load(false)
    } catch (activateError) {
      toast.error(userMessage(activateError, 'Không kích hoạt được ca thi. Vui lòng thử lại.'))
    } finally {
      shiftActionPendingRef.current = false
      setBusy(false)
    }
  }

  const closeShift = async () => {
    if (!shiftId || !shift || locked || busy || shiftActionPendingRef.current) return
    shiftActionPendingRef.current = true
    setBusy(true)
    try {
      await inClassShiftService.closeShift(shiftId)
      setConfirmCloseShift(false)
      setProjectorOpen(false)
      toast.success(`Đã đóng ca “${shift.title}”. Bạn có thể hoàn tất hậu kiểm và chốt bảng điểm.`)
      await load(false)
    } catch (closeError) {
      toast.error(userMessage(closeError, 'Không đóng được ca thi. Vui lòng thử lại.'))
    } finally {
      shiftActionPendingRef.current = false
      setBusy(false)
    }
  }

  const exportExcel = async () => {
    if (!shiftId || exporting || exportPendingRef.current) return
    exportPendingRef.current = true
    setExporting(true)
    try {
      const file = await inClassShiftService.exportShiftGrades(shiftId)
      const url = URL.createObjectURL(file.blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = file.fileName
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      toast.success(`Đã tải bảng điểm Excel (${file.fileName}).`)
    } catch (exportError) {
      toast.error(userMessage(exportError, 'Không xuất được bảng điểm Excel. Vui lòng thử lại.'))
    } finally {
      exportPendingRef.current = false
      setExporting(false)
    }
  }

  const openAbsentPicker = async () => {
    if (!effectiveClassId || !canMutateAttendance) return
    setAbsentPickerOpen(true)
    setRosterLoading(true)
    setRosterError('')
    try {
      const detail = await classService.getClassDetail(effectiveClassId)
      setClassRoster(detail.students)
    } catch (err) {
      setClassRoster([])
      setRosterError(userMessage(err, 'Không tải được danh sách sinh viên trong lớp.'))
    } finally {
      setRosterLoading(false)
    }
  }

  const confirmMarkAbsent = async () => {
    if (!shiftId || !absentTarget || busy || absentPendingRef.current) return
    absentPendingRef.current = true
    setBusy(true)
    try {
      await inClassShiftService.markParticipantAbsent(shiftId, absentTarget.studentId)
      toast.success(`Đã đánh dấu vắng mặt cho ${absentTarget.studentName}.`)
      setAbsentTarget(null)
      await load(false)
    } catch (absentError) {
      toast.error(userMessage(absentError, 'Không đánh dấu vắng mặt được. Vui lòng thử lại.'))
    } finally {
      absentPendingRef.current = false
      setBusy(false)
    }
  }

  const finalize = async () => {
    if (!shiftId || locked || busy || finalizePendingRef.current) return
    finalizePendingRef.current = true
    setBusy(true)
    try {
      const result = await inClassShiftService.finalizeGrades(shiftId)
      setShift((current) =>
        current
          ? { ...current, status: 'FINALIZED', isLocked: true, finalizedAt: result.finalizedAt }
          : current,
      )
      setSubmissions((current) =>
        current.map((item) =>
          isAbsent(item.status)
            ? item
            : {
                ...item,
                status: 'FINALIZED',
                finalScore: item.finalScore ?? item.aiScore,
              },
        ),
      )
      setConfirmFinalize(false)
      toast.success(userMessage(result.message, 'Đã chốt điểm ca thi.'))
    } catch (finalizeError) {
      toast.error(userMessage(finalizeError, 'Không chốt được điểm. Vui lòng thử lại.'))
    } finally {
      finalizePendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <DialogScope name={shift?.title}>
      <div lang="vi" className={cn(ds.page, 'pb-28')}>
      <div className="space-y-3">
        <BackLink
          to={classId ? `/lecturer/classes/${classId}?tab=shifts` : shift?.classId ? `/lecturer/classes/${shift.classId}?tab=shifts` : '/lecturer/classes'}>Về lớp</BackLink>

        <section className={cn(ds.section, 'overflow-hidden')}>
        <div className={ds.sectionHeader}>
          <div className={ds.sectionHeading}>
            <div className={ds.sectionTitleRow}>
              <span className={ds.sectionIconWrap}>
                <ClipboardList className={ds.sectionIcon} />
              </span>
              <h3 className={ds.sectionTitle}>
                {shift?.title ?? 'Đang tải thông tin ca...'}
              </h3>
              <span className={shift?.status === 'ACTIVE' && !locked ? ds.successChip : ds.infoChip}>
                {shift ? shiftStatusLabel(shift.status) : 'Đang tải'}
              </span>
              {shift?.className ? (
                <span className={ds.sectionBadge}>{shift.className}</span>
              ) : null}
            </div>
            {shift?.description ? (
              <p className={cn(ds.sectionHint, 'line-clamp-1')}>{shift.description}</p>
            ) : null}
            {shift ? (
              <div className={ds.sectionMeta}>
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <span className={shiftFactClass}>
                      <Clock3 className="size-3.5 shrink-0 text-[#1C4D8D]" />
                      <span className="font-bold text-[#0F2854]">{shiftWindow(shift)}</span>
                    </span>
                    {shift.examDurationMinutes != null && (
                      <span className={shiftFactClass}>
                        <Timer className="size-3.5 shrink-0 text-[#1C4D8D]" />
                        Làm bài{' '}
                        <span className="font-bold text-[#0F2854]">
                          {formatExamDuration(shift.examDurationMinutes)}
                        </span>
                      </span>
                    )}
                    <span className={shiftFactClass}>
                      <ClipboardList className="size-3.5 shrink-0 text-[#1C4D8D]" />
                      <span>
                        <span className="font-bold text-[#0F2854] tabular-nums">{shift.questionCount}</span> câu/SV
                        {shift.hasFollowUp ? (
                          <>
                            {' · phụ '}
                            <span className="font-bold text-[#0F2854] tabular-nums">
                              {shift.maxFollowUpQuestions || 1}
                            </span>
                          </>
                        ) : null}
                      </span>
                    </span>
                    <span className={shiftFactClass}>
                      <Layers3 className="size-3.5 shrink-0 text-[#1C4D8D]" />
                      <span>
                        {formatPoolModeLabel(
                          shift.questionPoolMode,
                          shift.selectedCloCodes,
                          shift.selectedCloIds.length,
                        )}
                        {' · '}
                        {formatDifficultyListLabel(shift.selectedDifficulties)}
                      </span>
                    </span>
                    <span className={shiftFactClass}>
                      <UsersRound className="size-3.5 shrink-0 text-[#1C4D8D]" />
                      <span className="tabular-nums">
                        <span className="font-bold text-[#0F2854]">{shift.joinedCount}</span>
                        {' vào ca · '}
                        <span className="font-bold text-[#0F2854]">{shift.submittedCount}</span>
                        {' đã nộp'}
                      </span>
                    </span>
                    <span className={shiftFactClass}>
                      {locked
                        ? formatStamp(shift.finalizedAt)
                          ? `Đã khóa ${formatStamp(shift.finalizedAt)}`
                          : 'Đã khóa'
                        : 'Chưa chốt'}
                    </span>
                    {shift.status === 'SCHEDULED' && !locked && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void activateShift()}
                        className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-[#1C4D8D] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#0F2854] disabled:opacity-50"
                      >
                        <CheckCircle2 className="size-3.5" />
                        Kích hoạt ca
                      </button>
                    )}
                    {shift.status === 'ACTIVE' && !locked && (
                      <>
                        <button
                          type="button"
                          onClick={() => setProjectorOpen(true)}
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg bg-[#1C4D8D] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#0F2854]"
                        >
                          <Presentation className="size-3.5" />
                          Chiếu mã vào phòng
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmCloseShift(true)}
                          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#c2415b] bg-[#fff5f6] px-3 py-1.5 text-xs font-bold text-[#a43c47] transition hover:bg-[#ffe9ed] disabled:opacity-50"
                        >
                          <CircleStop className="size-3.5" />
                          Đóng ca
                        </button>
                      </>
                    )}
                    {canMutateAttendance && effectiveClassId && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void openAbsentPicker()}
                        className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#f0c5c9] bg-white px-3 py-1.5 text-xs font-bold text-[#a43c47] transition hover:bg-[#fff5f6] disabled:opacity-50"
                      >
                        <UserX className="size-3.5" />
                        Đánh dấu SV vắng mặt
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={exporting || loading}
                      onClick={() => void exportExcel()}
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#4988C4] bg-white px-3 py-1.5 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#E7F3FB] disabled:opacity-50"
                    >
                      {exporting ? (
                        <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
                      ) : (
                        <Download className="size-3.5" />
                      )}
                      {exporting ? 'Đang xuất Excel...' : 'Xuất Excel'}
                    </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="bg-white px-4 pt-3 sm:px-6">
          <div className="relative">
            <StatusTabs label="Lọc trạng thái bài làm" value={filter} options={SUBMISSION_TABS.map(tab => ({ ...tab, count: filterCounts[tab.value] }))} onChange={setFilter} className="lg:pr-64" />
            <div className={cn(ds.searchControl, 'relative mt-3 lg:absolute lg:right-0 lg:bottom-2 lg:mt-0')}>
              <SearchField
                value={searchInput.draft}
                onChange={(event) => searchInput.change(event.target.value)}
                onKeyDown={searchInput.onKeyDown}
                placeholder="MSSV hoặc họ tên..."
                aria-label="Tìm sinh viên"
                className="h-10 w-full rounded-full border border-[#4988C4] bg-white pr-3 pl-9 text-sm font-semibold text-[#0F2854] placeholder:text-[#27476E] outline-none focus:ring-2 focus:ring-[#4988C4]/30"
              />
            </div>
          </div>
        </div>

        {loadError && (
          <div
            role="alert"
            className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm font-semibold text-[#a43c47] sm:mx-6"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="size-4 shrink-0" />
              {loadError}
            </span>
            <button
              type="button"
              disabled={loading}
              onClick={() => void load(true)}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#c2415b] bg-white px-3 text-xs font-bold text-[#a43c47] transition hover:bg-[#ffe9ed] disabled:opacity-50"
            >
              <RefreshCw className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')} />
              Thử lại
            </button>
          </div>
        )}

        {loading ? (
          <div className="flex min-h-72 flex-col items-center justify-center px-5 text-center">
            <LoaderCircle className="size-7 animate-spin text-[#1C4D8D] motion-reduce:animate-none" />
            <p className="mt-3 text-sm font-semibold text-[#1E3A5F]">Đang tải bài nộp...</p>
          </div>
        ) : loadError && submissions.length === 0 ? null : filtered.length === 0 ? (
          <div className="p-4 sm:p-5">
            <EmptyState
              icon={CircleDashed}
              title="Chưa có bài làm phù hợp"
              description="Thay đổi bộ lọc hoặc từ khóa tìm sinh viên."
            />
          </div>
        ) : (
          <div className="divide-y divide-[#CBD8E6]">
            {filtered.map((item) => {
              const viewing = reviewOpen && item.id === selectedId
              const inProgress = isInProgress(item.status)
              const absent = isAbsent(item.status)
              const bucket = submissionBucket(item)
              const grading = bucket === 'GRADING'
              const aiLabel =
                inProgress || absent || grading || item.aiScore == null ? '—' : item.aiScore.toFixed(1)
              const finalLabel =
                inProgress || absent || grading || item.finalScore == null ? '—' : item.finalScore.toFixed(1)
              const badge = submissionStatusBadge(item)
              const eligibleAbsent = canMutateAttendance && canMarkRowAbsent(item)
              return (
                <article
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  aria-selected={viewing}
                  onClick={() => openReview(item.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault()
                      openReview(item.id)
                    }
                  }}
                  className={cn(
                    'relative grid cursor-pointer gap-3 px-4 py-4 transition sm:px-6 lg:grid-cols-[minmax(0,1fr)_8.5rem_minmax(11rem,16rem)_140px_140px_auto] lg:items-center',
                    viewing
                      ? 'bg-[#D7F1F8] shadow-[inset_4px_0_0_0_#1C4D8D] ring-1 ring-inset ring-[#4988C4]/55'
                      : 'hover:bg-[#F4FBFD]',
                  )}
                >
                  {viewing && (
                    <span className="pointer-events-none absolute top-3 right-3 rounded-full bg-[#1C4D8D] px-2 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase">
                      Đang xem
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="line-clamp-2 text-base leading-snug font-bold text-[#0F2854]">
                        {item.studentName}
                      </h3>
                      <span
                        className={cn(
                          'inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold',
                          badge.className,
                        )}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-[#1E3A5F]">
                      {absent
                        ? 'Vắng mặt · Không dự thi'
                        : inProgress
                          ? 'Đang làm bài'
                          : item.submittedAt
                            ? `Nộp ${formatStamp(item.submittedAt)}`
                            : 'Chưa có giờ nộp'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 lg:block">
                    <span className="text-sm font-semibold text-[#1E3A5F] lg:block">MSSV</span>
                    <p className="mt-0.5 font-mono text-sm font-bold text-[#1C4D8D]">
                      {item.studentCode !== '—' ? item.studentCode : 'Chưa có'}
                    </p>
                  </div>

                  <div className="flex min-w-0 items-center gap-2 lg:block">
                    <span className="text-sm font-semibold text-[#1E3A5F] lg:block">Email</span>
                    <p className="mt-0.5 truncate text-sm font-semibold text-[#1C4D8D]">
                      {item.studentEmail || '—'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 lg:block">
                    <span className="text-sm font-semibold text-[#1E3A5F] lg:block">AI cả bài</span>
                    <span className="mt-0.5 inline-flex rounded-lg bg-[#4988C4]/16 px-2.5 py-1 text-sm font-bold text-[#1C4D8D]">
                      {aiLabel}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 lg:block">
                    <span className="text-sm font-semibold text-[#1E3A5F] lg:block">Điểm cuối</span>
                    <span className="mt-0.5 text-base font-black text-[#0F2854]">{finalLabel}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {eligibleAbsent && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={(event) => {
                          event.stopPropagation()
                          setAbsentTarget({
                            studentId: item.studentId,
                            studentName: item.studentName,
                            studentCode: item.studentCode,
                          })
                        }}
                        className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-3 text-xs font-bold text-[#a43c47] transition hover:bg-[#ffe9ed] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c2415b] disabled:opacity-50"
                      >
                        <UserX className="size-3.5" aria-hidden="true" />
                        Đánh dấu vắng
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation()
                        openReview(item.id)
                      }}
                      className={cn(
                        'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border px-3.5 text-sm font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
                        viewing
                          ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                          : 'border-[#4988C4] bg-white text-[#1E3A5F] hover:border-[#4988C4] hover:bg-[#4988C4]/18',
                      )}
                    >
                      <Eye className="size-4" aria-hidden="true" />
                      {viewing ? 'Đang xem' : 'Xem bài'}
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>
      </div>

      {reviewOpen && selected && (
            <>
              <button
                type="button"
                className={cn(overlay.scrimDrawer, overlay.z.drawer)}
                onClick={closeReview}
                aria-label="Đóng bài làm"
              />
              <aside
                className={cn(overlay.drawer, overlay.z.modal, 'max-w-2xl bg-[#F4FBFD]')}
                aria-label="Bài làm sinh viên"
                role="dialog"
                aria-modal="true"
              >
                <div className={cn(overlay.header, 'bg-white')}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className={overlay.eyebrow}>
                        Xem bài
                        {reviewIndex >= 0 ? ` · ${reviewIndex + 1}/${filtered.length}` : ''}
                      </p>
                      <h2 className={cn(overlay.title, 'truncate')}>
                        {selected.studentName}
                      </h2>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!hasPrevReview}
                        onClick={() => openAdjacentReview(-1)}
                        className="flex size-9 items-center justify-center rounded-xl border border-[#4988C4] bg-white text-[#1C4D8D] transition hover:bg-[#F4FBFD] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-35"
                        aria-label="Sinh viên trước"
                        title="Sinh viên trước (←)"
                      >
                        <ArrowLeft className="size-4" />
                      </button>
                      <button
                        type="button"
                        disabled={!hasNextReview}
                        onClick={() => openAdjacentReview(1)}
                        className="flex size-9 items-center justify-center rounded-xl border border-[#4988C4] bg-white text-[#1C4D8D] transition hover:bg-[#F4FBFD] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-35"
                        aria-label="Sinh viên tiếp"
                        title="Sinh viên tiếp (→)"
                      >
                        <ArrowRight className="size-4" />
                      </button>
                      <button
                        ref={closeReviewButtonRef}
                        type="button"
                        onClick={closeReview}
                        className={overlay.close}
                        aria-label="Đóng bảng chi tiết"
                      >
                        <X className="size-4" />
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <span className="rounded-full bg-[#D7F1F8] px-2.5 py-1 text-xs font-bold text-[#1C4D8D]">
                      MSSV {selected.studentCode !== '—' ? selected.studentCode : 'chưa có'}
                    </span>
                    {selected.studentEmail ? (
                      <span className="max-w-full truncate rounded-full bg-[#D7F1F8] px-2.5 py-1 text-xs font-semibold text-[#1C4D8D]">
                        {selected.studentEmail}
                      </span>
                    ) : null}
                    <span className="rounded-full bg-[#eef3f8] px-2.5 py-1 text-xs font-semibold text-[#1E3A5F]">
                      {viewingAbsent
                        ? 'Vắng mặt'
                        : viewingInProgress
                          ? 'Đang làm bài'
                          : selected.submittedAt
                            ? `Nộp ${formatStamp(selected.submittedAt)}`
                            : 'Chưa có giờ nộp'}
                    </span>
                  </div>
                  {!viewingInProgress && !viewingAbsent && (
                    <div className="mt-3 grid grid-cols-2 gap-3">
                      <div className="rounded-xl bg-[#D7F1F8] px-3 py-3 transition hover:bg-[#BDE8F5]">
                        <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">Điểm AI cả bài</p>
                        <p className="mt-1 font-mono text-2xl font-black text-[#1C4D8D]">
                          {submissionBucket(selected) !== 'GRADING' && selected.aiScore != null
                            ? selected.aiScore.toFixed(1)
                            : '—'}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#D7F1F8] px-3 py-3 transition hover:bg-[#BDE8F5]">
                        <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">Điểm cuối cả bài</p>
                        <p className="mt-1 font-mono text-2xl font-black text-[#0F2854]">
                          {submissionBucket(selected) !== 'GRADING' && selected.finalScore != null
                            ? selected.finalScore.toFixed(1)
                            : '—'}
                        </p>
                      </div>
                    </div>
                  )}
                  {selected.overrideReason?.trim() ? (
                    <p className="mt-3 rounded-xl border border-[#ecd9ab] bg-[#fff9ec] px-3 py-2.5 text-sm leading-relaxed text-[#755826]">
                      <span className="font-bold text-[#8a5e17]">Nhận xét giảng viên. </span>
                      {selected.overrideReason}
                    </p>
                  ) : null}
                </div>

                {!viewingInProgress && !viewingAbsent && answers.length > 0 && (
                  <div className="flex shrink-0 gap-2 overflow-x-auto border-b border-[#9EB7D2] bg-white px-5 py-3">
                    {answers.map((answer, index) => {
                      const active = index === answerIndex
                      const mainNo = answer.mainOrderIndex ?? index + 1
                      const label = answer.isFollowUp
                        ? `Câu ${mainNo} · Phụ #${answer.followUpIndex || 1}`
                        : `Câu ${mainNo}`
                      return (
                        <button
                          key={answer.answerId}
                          type="button"
                          onClick={() => setAnswerCursor(index)}
                          className={cn(
                            'inline-flex min-h-9 shrink-0 items-center rounded-full px-3.5 text-sm font-bold transition',
                            active
                              ? 'bg-[#1C4D8D] text-white'
                              : 'bg-[#F4FBFD] text-[#1C4D8D] hover:bg-[#D7F1F8]',
                          )}
                        >
                          {label}
                        </button>
                      )
                    })}
                  </div>
                )}

                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                  <div className="space-y-4 px-5 pt-5 pb-6">
                    {viewingAbsent ? (
                      <section className="rounded-2xl border border-[#f0c5c9] bg-[#fff5f6] p-4">
                        <p className="text-xs font-bold text-[#a43c47]">Sinh viên vắng mặt</p>
                        <p className="mt-2 text-sm leading-relaxed text-[#7f2d36]">
                          Sinh viên được đánh dấu vắng mặt trong ca kiểm tra này nên không có bài
                          nộp và không áp dụng chấm điểm.
                        </p>
                      </section>
                    ) : viewingInProgress ? (
                      <section className="rounded-2xl bg-[#fff9ec] p-4">
                        <p className="text-xs font-bold text-[#8a5e17]">Sinh viên đang làm bài</p>
                        <p className="mt-2 text-sm leading-relaxed text-[#755826]">
                          Chưa nộp xong nên chưa mở bảng điểm. Không hiển thị nội dung câu hỏi, câu
                          trả lời, nhận xét AI hay điểm cho đến khi sinh viên hoàn tất bài.
                        </p>
                        {canMutateAttendance && canMarkRowAbsent(selected) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setAbsentTarget({
                                studentId: selected.studentId,
                                studentName: selected.studentName,
                                studentCode: selected.studentCode,
                              })
                            }
                            className="mt-3 inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-3 text-xs font-bold text-[#a43c47] transition hover:bg-[#ffe9ed] disabled:opacity-50"
                          >
                            <UserX className="size-3.5" />
                            Đánh dấu vắng mặt
                          </button>
                        )}
                      </section>
                    ) : !activeAnswer ? (
                      <EmptyState
                        compact
                        icon={ClipboardList}
                        title="Chưa có danh sách câu hỏi"
                        description="Bài nộp này chưa có dữ liệu câu hỏi để xem."
                      />
                    ) : (
                      <>
                        {(() => {
                          const qStatus = answerStatusMeta(activeAnswer.status)
                          const qEffectiveScore =
                            activeAnswer.lecturerScore ?? activeAnswer.aiScore
                          const qMainNo = activeAnswer.mainOrderIndex ?? answerIndex + 1
                          const qName = activeAnswer.isFollowUp
                            ? `Câu ${qMainNo} · Phụ #${activeAnswer.followUpIndex || 1}`
                            : `Câu ${qMainNo}`
                          return (
                            <section className={cn('rounded-2xl border border-[#9EB7D2] bg-white p-4', ds.panelShadow)}>
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-xs font-bold tracking-[0.06em] text-[#1E3A5F] uppercase">
                                  Điểm riêng · {qName}
                                </p>
                                <span
                                  className={cn(
                                    'inline-flex rounded-full border px-2 py-0.5 text-[11px] font-bold',
                                    qStatus.className,
                                  )}
                                >
                                  {qStatus.label}
                                </span>
                              </div>
                              <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                                <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-3 py-2">
                                  <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">
                                    Điểm AI câu này
                                  </p>
                                  <p className="mt-0.5 font-mono text-lg font-black text-[#1C4D8D]">
                                    {activeAnswer.aiScore != null
                                      ? `${activeAnswer.aiScore.toFixed(1)}/10`
                                      : '—'}
                                  </p>
                                </div>
                                <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-3 py-2">
                                  <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">
                                    {activeAnswer.lecturerScore != null
                                      ? 'Điểm GV hậu kiểm'
                                      : 'Điểm câu này'}
                                  </p>
                                  <p className="mt-0.5 font-mono text-lg font-black text-[#0F2854]">
                                    {qEffectiveScore != null
                                      ? `${qEffectiveScore.toFixed(1)}/10`
                                      : '—'}
                                  </p>
                                </div>
                              </div>
                              {activeAnswer.lecturerComment?.trim() ? (
                                <p className="mt-2.5 rounded-xl border border-[#ecd9ab] bg-[#fff9ec] px-3 py-2 text-xs leading-relaxed text-[#755826]">
                                  <span className="font-bold text-[#8a5e17]">Ghi chú câu này: </span>
                                  {activeAnswer.lecturerComment}
                                </p>
                              ) : null}
                            </section>
                          )
                        })()}
                        <section className={cn('rounded-2xl border border-[#9EB7D2] bg-white p-4', ds.panelShadow)}>
                          <p className="text-xs font-bold tracking-[0.07em] text-[#1E3A5F] uppercase">
                            {activeAnswer.isFollowUp
                              ? `Câu hỏi phụ AI #${activeAnswer.followUpIndex || 1}`
                              : 'Đề bài'}
                          </p>
                          <h3 className="mt-2 text-base leading-snug font-bold text-[#0F2854]">
                            {activeAnswer.title}
                          </h3>
                          <p className="mt-3 text-[15px] leading-relaxed whitespace-pre-wrap text-[#0F2854]">
                            {activeAnswer.isFollowUp
                              ? activeAnswer.followUpPrompt?.trim() ||
                                activeAnswer.content?.trim() ||
                                'Không có nội dung câu hỏi phụ.'
                              : activeAnswer.content?.trim() || 'Không có nội dung đề bài.'}
                          </p>
                        </section>
                        <section className={cn('rounded-2xl border border-[#9EB7D2] bg-white p-4', ds.panelShadow)}>
                          <p className="text-xs font-bold tracking-[0.07em] text-[#1E3A5F] uppercase">
                            Câu trả lời
                          </p>
                          <p className="mt-2 text-[15px] leading-relaxed whitespace-pre-wrap text-[#0F2854]">
                            {activeTranscript || 'Sinh viên không trả lời.'}
                          </p>
                        </section>
                        <section className={cn('rounded-2xl border border-[#bcebdc] bg-[#effbf6] p-4', ds.panelShadow)}>
                          <p className="text-xs font-bold tracking-[0.07em] text-[#176f58] uppercase">
                            Nhận xét AI
                          </p>
                          <p className="mt-2 text-[15px] leading-relaxed whitespace-pre-wrap text-[#176f58]">
                            {activeTranscript
                              ? activeAnswer.aiFeedback?.trim() || 'AI chưa trả nhận xét.'
                              : 'Sinh viên không trả lời.'}
                          </p>
                        </section>
                      </>
                    )}
                  </div>
                </div>

                {!viewingInProgress && !viewingAbsent && (
                  <div className={cn(overlay.footer, 'bg-white')}>
                    {!locked ? (
                      <div className="flex w-full flex-col gap-2 sm:flex-row">
                        <button
                          type="button"
                          disabled={
                            !activeAnswer ||
                            activeAnswer.status === 'PENDING' ||
                            activeAnswer.answerId.startsWith('pending-')
                          }
                          onClick={() => openGradeDialog('answer')}
                          className={cn(ds.primaryButton, 'flex-1')}
                        >
                          <Pencil className="size-3.5" />
                          Chỉnh điểm câu này
                        </button>
                        <button
                          type="button"
                          onClick={() => openGradeDialog('exam')}
                          className={cn(ds.outlineButton, 'sm:shrink-0')}
                        >
                          <Pencil className="size-3.5" />
                          Chỉnh điểm cả bài
                        </button>
                      </div>
                    ) : (
                      <p className="w-full rounded-xl border border-[#9EB7D2] bg-[#f3f6fa] px-3 py-2.5 text-center text-xs text-[#1E3A5F]">
                        Ca đã chốt. Không thể chỉnh điểm.
                      </p>
                    )}
                  </div>
                )}
              </aside>
            </>
          )}

      {!locked && (
        <footer className={cn('fixed right-0 bottom-0 left-0 z-40 border-t border-[#9EB7D2] bg-white px-4 py-3 md:left-[220px] xl:left-[240px]', reviewOpen && 'lg:right-[42rem]')}>
          <div className="mx-auto flex max-w-[1380px] flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm text-[#1E3A5F]">
                Đã chấm đủ <strong className="text-[#0F2854]">{stats.graded}/{stats.total}</strong>
                {stats.inProgressCount > 0 && (
                  <> · {stats.inProgressCount} SV đang làm (chưa mở điểm)</>
                )}
                {stats.absentCount > 0 && <> · {stats.absentCount} SV vắng mặt</>}
                {stats.avg != null && (
                  <>
                    {' '}
                    · TB{' '}
                    <strong className="font-mono text-[#0F2854]">{stats.avg.toFixed(1)}</strong>
                  </>
                )}
              </p>
              {finalizeBlockedReason ? (
                <p className="mt-0.5 text-xs font-medium text-[#8d6118]">
                  {finalizeBlockedReason}
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {shift?.status === 'ACTIVE' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmCloseShift(true)}
                  className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#c2415b] bg-[#fff5f6] px-3.5 text-sm font-bold text-[#a43c47] transition hover:bg-[#ffe9ed] disabled:opacity-50"
                >
                  <CircleStop className="size-4" />
                  Đóng ca
                </button>
              )}
              <button
                type="button"
                disabled={busy || !canFinalize}
                title={finalizeBlockedReason || undefined}
                onClick={() => setConfirmFinalize(true)}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#16836a] px-4 text-sm font-bold text-white shadow-[0_8px_18px_rgba(22,131,106,0.22)] transition duration-200 hover:-translate-y-0.5 hover:bg-[#136f5a] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transform-none"
              >
                <Lock className="size-4" />
                Chốt bảng điểm thành phần
              </button>
            </div>
          </div>
        </footer>
      )}

      {gradeDialogOpen && selected && !locked && !viewingInProgress && !viewingAbsent && (
        <FormDialog
          titleId="grade-exam-dialog-title"
          eyebrow={
            gradeMode === 'answer' && activeAnswer
              ? `Hậu kiểm riêng · ${
                  activeAnswer.isFollowUp
                    ? `Câu ${activeAnswer.mainOrderIndex ?? answerIndex + 1} · Phụ #${activeAnswer.followUpIndex || 1}`
                    : `Câu ${activeAnswer.mainOrderIndex ?? answerIndex + 1}`
                }`
              : 'Hậu kiểm toàn bài · Kết quả ca kiểm tra'
          }
          title={selected.studentName}
          icon={Pencil}
          onClose={closeGradeDialog}
          busy={busy}
          size="sm"
          align="center"
          nested
          maxHeight="max-h-[min(92dvh,640px)]"
          footer={(
            <DialogFooter>
              <button type="button" disabled={busy} onClick={closeGradeDialog} className={ds.outlineButton}>
                Hủy
              </button>
              <button type="button" disabled={busy} onClick={() => void saveExamGrade()} className={ds.primaryButton}>
                {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Save className="size-4" />}
                {gradeMode === 'answer' ? 'Lưu điểm câu này' : 'Lưu điểm cả bài'}
              </button>
            </DialogFooter>
          )}
        >
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-[#9EB7D2] bg-white px-3 py-2.5">
              <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">
                {gradeMode === 'answer' ? 'Điểm AI câu này' : 'Điểm AI cả bài'}
              </p>
              <p className="mt-1 font-mono text-lg font-black text-[#1C4D8D]">
                {gradeMode === 'answer'
                  ? activeAnswer?.aiScore != null
                    ? activeAnswer.aiScore.toFixed(1)
                    : '—'
                  : selected.aiScore != null
                    ? selected.aiScore.toFixed(1)
                    : '—'}
              </p>
            </div>
            <div className="rounded-xl border border-[#9EB7D2] bg-white px-3 py-2.5">
              <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">
                {gradeMode === 'answer' ? 'Điểm hiện tại câu này' : 'Điểm cuối hiện tại'}
              </p>
              <p className="mt-1 font-mono text-lg font-black text-[#0F2854]">
                {gradeMode === 'answer'
                  ? (activeAnswer?.lecturerScore ?? activeAnswer?.aiScore) != null
                    ? (activeAnswer?.lecturerScore ?? activeAnswer?.aiScore ?? 0).toFixed(1)
                    : '—'
                  : selected.finalScore != null
                    ? selected.finalScore.toFixed(1)
                    : '—'}
              </p>
            </div>
          </div>
          {gradeMode === 'exam' && answers.length > 1 && (
            <p className="mt-2.5 rounded-xl border border-[#ecd9ab] bg-[#fff9ec] px-3 py-2 text-xs text-[#755826]">
              Thao tác này áp dụng cùng một mức điểm cho tất cả các câu đã nộp của sinh viên. Nếu
              chỉ muốn chỉnh riêng từng câu, hãy dùng “Chỉnh điểm câu này”.
            </p>
          )}
          <div className="mt-3 space-y-3">
            <div>
              <label htmlFor="exam-grade-score" className={fieldLabelClass(Boolean(examScoreError))}>
                {gradeMode === 'answer' ? 'Điểm câu này (0–10)' : 'Điểm cả bài (0–10)'}
              </label>
              <input
                id="exam-grade-score"
                type="number"
                min={0}
                max={10}
                step={0.1}
                value={examScore}
                onChange={(event) => {
                  setExamScore(event.target.value)
                  setExamScoreError('')
                }}
                aria-invalid={examScoreError ? true : undefined}
                className={cn(ds.field, 'mt-1', examScoreError && fieldInvalidClass)}
                autoFocus
              />
              <FieldError message={examScoreError} />
            </div>
            <label className="block" htmlFor="exam-grade-comment">
              <span className={fieldLabelClass(Boolean(examCommentError))}>
                Nhận xét / lý do hậu kiểm
              </span>
              <textarea
                id="exam-grade-comment"
                value={examComment}
                onChange={(event) => {
                  setExamComment(event.target.value)
                  setExamCommentError('')
                }}
                aria-invalid={examCommentError ? true : undefined}
                rows={3}
                placeholder="Nhập lý do điều chỉnh điểm hoặc nhận xét hậu kiểm..."
                className={cn(
                  'mt-1 min-h-20 w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-sm text-[#0F2854] placeholder:text-[#27476E] outline-none focus:ring-2 focus:ring-[#4988C4]/30',
                  examCommentError && fieldInvalidClass,
                )}
              />
              <FieldError message={examCommentError} />
            </label>
          </div>
        </FormDialog>
      )}

      {absentPickerOpen && canMutateAttendance && (
        <FormDialog
          titleId="mark-absent-picker-title"
          eyebrow={shift?.className || 'Danh sách lớp'}
          title="Đánh dấu sinh viên vắng mặt"
          icon={UserX}
          size="md"
          busy={busy}
          onClose={() => {
            if (!busy) setAbsentPickerOpen(false)
          }}
          footer={(
            <DialogFooter>
              <button
                type="button"
                disabled={busy}
                onClick={() => setAbsentPickerOpen(false)}
                className={ds.outlineButton}
              >
                Đóng
              </button>
            </DialogFooter>
          )}
        >
          <p className="text-xs leading-relaxed text-[#1E3A5F]">
            Chọn sinh viên thuộc lớp chưa vào ca hoặc chưa nộp câu trả lời nào để đánh dấu{' '}
            <strong className="text-[#0F2854]">Vắng mặt (ABSENT)</strong>.
          </p>
          {rosterLoading ? (
            <div className="mt-4 flex items-center justify-center gap-2 py-8 text-xs font-semibold text-[#1E3A5F]">
              <LoaderCircle className="size-5 animate-spin text-[#1C4D8D] motion-reduce:animate-none" />
              Đang tải danh sách sinh viên lớp...
            </div>
          ) : rosterError ? (
            <div
              role="alert"
              className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-3.5 py-2.5 text-xs font-semibold text-[#a43c47]"
            >
              <span>{rosterError}</span>
              <button
                type="button"
                onClick={() => void openAbsentPicker()}
                className="rounded-lg border border-[#c2415b] bg-white px-2.5 py-1 text-xs font-bold text-[#a43c47]"
              >
                Thử lại
              </button>
            </div>
          ) : rosterAbsentCandidates.length === 0 ? (
            <div className="mt-3">
              <EmptyState
                compact
                icon={UsersRound}
                title="Không có sinh viên đủ điều kiện đánh dấu vắng"
                description="Tất cả sinh viên trong lớp đã nộp bài hoặc đã được đánh dấu vắng mặt."
              />
            </div>
          ) : (
            <ul className="mt-3 max-h-80 divide-y divide-[#CBD8E6] overflow-y-auto rounded-xl border border-[#9EB7D2] bg-white">
              {rosterAbsentCandidates.map((student) => (
                <li
                  key={student.studentId}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-[#0F2854]">{student.fullName}</p>
                    <p className="truncate font-mono text-xs text-[#1E3A5F]">
                      {student.studentCode || 'Chưa có MSSV'} · {student.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setAbsentPickerOpen(false)
                      setAbsentTarget({
                        studentId: student.studentId,
                        studentName: student.fullName,
                        studentCode: student.studentCode || '—',
                      })
                    }}
                    className="inline-flex min-h-8 shrink-0 items-center gap-1 rounded-lg border border-[#f0c5c9] bg-[#fff5f6] px-2.5 text-xs font-bold text-[#a43c47] transition hover:bg-[#ffe9ed] disabled:opacity-50"
                  >
                    <UserX className="size-3.5" />
                    Đánh dấu vắng
                  </button>
                </li>
              ))}
            </ul>
          )}
        </FormDialog>
      )}

      {absentTarget && (
        <ConfirmDialog
          tone="danger"
          icon={UserX}
          title="Đánh dấu sinh viên vắng mặt?"
          message={`Đánh dấu ${absentTarget.studentName}${absentTarget.studentCode !== '—' ? ` (${absentTarget.studentCode})` : ''} vắng mặt trong ca này. Sinh viên sẽ không có điểm và không thể vào làm bài nữa.`}
          confirmLabel="Xác nhận vắng mặt"
          cancelLabel="Hủy"
          pending={busy}
          onConfirm={() => void confirmMarkAbsent()}
          onCancel={() => {
            if (!busy) setAbsentTarget(null)
          }}
        />
      )}

      {confirmCloseShift && shift && (
        <ConfirmDialog
          tone="warning"
          title="Đóng ca kiểm tra?"
          message={`Đóng “${shift.title}” ngay. Sinh viên không vào ca hoặc nộp bài được nữa, sau đó bạn có thể hoàn tất hậu kiểm và chốt bảng điểm.`}
          confirmLabel="Đóng ca"
          cancelLabel="Hủy"
          pending={busy}
          onConfirm={() => void closeShift()}
          onCancel={() => {
            if (!busy) setConfirmCloseShift(false)
          }}
        />
      )}

      {confirmFinalize && (
        <ConfirmDialog
          tone="warning"
          icon={Lock}
          title="Chốt bảng điểm chính thức?"
          message="Sau khi chốt, bảng điểm thành phần của ca này không thể chỉnh sửa. Hành động không hoàn tác."
          confirmLabel="Xác nhận chốt"
          cancelLabel="Hủy"
          pending={busy}
          onConfirm={() => void finalize()}
          onCancel={() => {
            if (!busy) setConfirmFinalize(false)
          }}
        />
      )}

      <InClassShiftProjectorDialog
        open={projectorOpen}
        shiftId={shift?.id ?? null}
        onClose={() => setProjectorOpen(false)}
      />

    </div>
    </DialogScope>
  )
}
