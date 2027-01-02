import { ErrorState } from '@/components/common/ErrorState'
import { RefreshButton } from '@/components/common/RefreshButton'
import { DateField, ClockField } from '@/components/common/DateTimeFields'
import { StatusTabs } from '@/components/common/StatusTabs'
import { RowListPagination } from '@/components/common/ListPagination'
import { SectionListError, SectionListLoading } from '@/components/common/SectionListState'
import { SearchField } from '@/components/common/SearchField'
import { useSearchInput } from '@/hooks/useSearchInput'
import { TwoStepProgress } from '@/design/TwoStepProgress'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertCircle, CheckCircle2, ChevronRight, CircleStop, ClipboardList, Clock3, Layers, LoaderCircle, Lock, Pencil, Plus, Presentation, Save, Timer, Trash2, UsersRound, X } from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds, SECTION_LIST_PAGE_SIZE } from '@/design/system'
import { scheduleUi } from '@/lib/scheduleUi'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import { extractProblemErrorCode, userMessage } from '@/lib/userMessage'
import { getArchetypeMeta, normalizeNullableQuestionArchetype } from '@/lib/mf04V4Archetypes'
import { inClassShiftService } from '@/services/inClassShift.service'
import { InClassShiftProjectorDialog } from '@/pages/lecturer/InClassShiftProjectorDialog'
import {
  IN_CLASS_DIFFICULTIES,
  evaluateInClassPoolSelection,
  getInClassDifficultyLabel,
  isFollowUpCompatibleWithArchetype,
  isPart4Archetype,
  sumCountsForDifficulties,
} from '@/utils/inClassShiftPool'
import type {
  CreateInClassShiftRequest,
  InClassApprovedBasketQuestion,
  InClassCreatePoolMode,
  InClassDifficulty,
  InClassShift,
  ClassPart,
  InClassShiftPoolStats,
  InClassShiftStatus,
  InClassShiftTypeAllocationInput,
  LecturerClassOption,
} from '@/types/inClassShift.types'

type StatusFilter = 'ALL' | InClassShiftStatus

const STATUS_FILTERS: Array<{
  value: StatusFilter
  label: string
  dotClass: string
}> = [
  {
    value: 'ALL',
    label: 'Tất cả',
    dotClass: 'bg-[#4988C4]',
  },
  {
    value: 'SCHEDULED',
    label: 'Chờ kích hoạt',
    dotClass: 'bg-[#d99a10]',
  },
  {
    value: 'ACTIVE',
    label: 'Đang diễn ra',
    dotClass: 'bg-[#4988C4]',
  },
  {
    value: 'CLOSED',
    label: 'Đã kết thúc',
    dotClass: 'bg-[#7a8aa0]',
  },
  {
    value: 'FINALIZED',
    label: 'Đã chốt',
    dotClass: 'bg-[#16836a]',
  },
]

function getInClassShiftPriority(status: InClassShiftStatus): number {
  switch (status) {
    case 'ACTIVE':
      return 0
    case 'CLOSED':
      return 1
    case 'SCHEDULED':
      return 2
    case 'FINALIZED':
      return 3
    default:
      return 4
  }
}

function getShiftTimestamp(shift: InClassShift): number {
  const start = Date.parse(shift.startTime)
  if (Number.isFinite(start)) return start
  const created = Date.parse(shift.createdAt)
  return Number.isFinite(created) ? created : 0
}

function getErrorMessage(error: unknown) {
  return userMessage(error, 'Không tải được dữ liệu ca thi trên lớp. Vui lòng thử lại.')
}

function statusChip(status: InClassShiftStatus) {
  if (status === 'SCHEDULED') {
    return (
      <span className={ds.infoChip}>
        <Clock3 className="size-3" />
        Chờ kích hoạt
      </span>
    )
  }
  if (status === 'ACTIVE') {
    return (
      <span className={ds.successChip}>
        <span className="size-1.5 rounded-full bg-[#16836a]" />
        Đang mở
      </span>
    )
  }
  if (status === 'FINALIZED') {
    return (
      <span className={cn(ds.infoChip, 'border-[#9EB7D2] bg-[#f3f6fa] text-[#1E3A5F]')}>
        <Lock className="size-3" />
        Đã chốt
      </span>
    )
  }
  return <span className={ds.infoChip}>Đã kết thúc</span>
}

function pad2(value: number) {
  return String(value).padStart(2, '0')
}

function toDateKey(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

function toClock(date: Date) {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

/** ISO local có offset — backend so sánh UTC không bị lệch múi giờ. */
function toOffsetIso(dateKey: string, clock: string) {
  const [year, month, day] = dateKey.split('-').map(Number)
  const [hour, minute] = clock.split(':').map(Number)
  const local = new Date(year, (month || 1) - 1, day || 1, hour || 0, minute || 0, 0, 0)
  if (Number.isNaN(local.getTime())) return ''
  const offsetMinutes = -local.getTimezoneOffset()
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const abs = Math.abs(offsetMinutes)
  return `${dateKey}T${pad2(hour || 0)}:${pad2(minute || 0)}:00${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`
}

function formatShiftPoint(value?: string | null) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function formatShiftDate(date: Date) {
  return date.toLocaleDateString('vi-VN')
}

function formatShiftClock(date: Date) {
  return date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
}

function formatDuration(minutes: number) {
  if (minutes <= 0) return '0 phút'
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest} phút`
  if (rest === 0) return `${hours} giờ`
  return `${hours} giờ ${rest} phút`
}

type FieldErrors = Partial<
  Record<
    | 'classId'
    | 'title'
    | 'startDateKey'
    | 'endDateKey'
    | 'time'
    | 'examMinutes'
    | 'questionCount'
    | 'difficulties'
    | 'pool',
    string
  >
>

interface ProblemAlertState {
  title: string
  detail: string
  fieldMessages: string[]
}

function parseProblemAlert(error: unknown): ProblemAlertState {
  const code = extractProblemErrorCode(error)?.toUpperCase()
  if (typeof error === 'object' && error !== null) {
    const rec = error as Record<string, unknown>
    const title =
      typeof rec.title === 'string' && rec.title.trim()
        ? rec.title.trim()
        : 'Không thể tạo ca kiểm tra'
    const fallbackDetail =
      code === 'PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK'
        ? 'Các dạng bài Part 4 (thi thật) không được phép sử dụng trong ca kiểm tra trên lớp (MF-05).'
        : 'Dữ liệu cấu hình ca chưa hợp lệ. Vui lòng kiểm tra lại.'
    const detail = userMessage(error, fallbackDetail)
    const fieldMessages: string[] = []
    if (typeof rec.errors === 'object' && rec.errors !== null && !Array.isArray(rec.errors)) {
      for (const value of Object.values(rec.errors as Record<string, unknown>)) {
        if (Array.isArray(value)) {
          for (const msg of value) {
            if (typeof msg === 'string' && msg.trim()) fieldMessages.push(msg.trim())
          }
        }
      }
    }
    return { title, detail, fieldMessages }
  }
  return {
    title: 'Không thể tạo ca kiểm tra',
    detail: userMessage(error, 'Vui lòng kiểm tra kết nối và thử lại.'),
    fieldMessages: [],
  }
}

function CreateInClassShiftDialog({
  open,
  classes,
  fixedClassId,
  editingShift = null,
  onClose,
  onCreated,
  onUpdated,
}: {
  open: boolean
  classes: LecturerClassOption[]
  fixedClassId?: string
  editingShift?: InClassShift | null
  onClose: () => void
  onCreated: (shift: InClassShift) => void
  onUpdated?: (shiftName: string) => void
}) {
  const isEditing = Boolean(editingShift)
  const [step, setStep] = useState<1 | 2>(1)
  const [classId, setClassId] = useState('')
  const [title, setTitle] = useState('')
  const [startDateKey, setStartDateKey] = useState('')
  const [endDateKey, setEndDateKey] = useState('')
  const [startClock, setStartClock] = useState('')
  const [endClock, setEndClock] = useState('')
  const [examMinutesInput, setExamMinutesInput] = useState('20')
  const [description, setDescription] = useState('')
  const [questionCountInput, setQuestionCountInput] = useState('2')
  const [hasFollowUp, setHasFollowUp] = useState(false)
  const [maxFollowUpQuestions, setMaxFollowUpQuestions] = useState(2)
  const [poolMode, setPoolMode] = useState<InClassCreatePoolMode>('ALL_COURSE_BANK')
  const [legacyPoolPendingChoice, setLegacyPoolPendingChoice] = useState(false)
  const [selectedDifficulties, setSelectedDifficulties] = useState<InClassDifficulty[]>([
    'easy',
    'medium',
    'hard',
  ])
  const [selectedCloIds, setSelectedCloIds] = useState<string[]>([])
  const [cloExpanded, setCloExpanded] = useState(false)
  const [draftCloIds, setDraftCloIds] = useState<string[]>([])
  const [showDraftCloWarning, setShowDraftCloWarning] = useState(false)
  const [parts, setParts] = useState<ClassPart[]>([])
  const [typeAllocations, setTypeAllocations] = useState<Record<string, number>>({})
  const [selectedQuestionIds, setSelectedQuestionIds] = useState<string[]>([])
  const [basketExpanded, setBasketExpanded] = useState(false)
  const [basketLoading, setBasketLoading] = useState(false)
  const [basketError, setBasketError] = useState('')
  const [basketQuestions, setBasketQuestions] = useState<InClassApprovedBasketQuestion[]>([])
  const [draftBasketIds, setDraftBasketIds] = useState<string[]>([])
  const [poolStats, setPoolStats] = useState<InClassShiftPoolStats | null>(null)
  const [poolLoading, setPoolLoading] = useState(false)
  const [poolLoadError, setPoolLoadError] = useState<ProblemAlertState | null>(null)
  const [poolReloadTick, setPoolReloadTick] = useState(0)
  const [submitProblem, setSubmitProblem] = useState<ProblemAlertState | null>(null)
  const [busy, setBusy] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const submitPendingRef = useRef(false)

  const useBlueprint = poolStats?.isEnglishCourse === true && (!editingShift || Boolean(editingShift.blueprint?.length))
  function applyParts(next: ClassPart[]) {
    setParts(next)
    const ids = next.flatMap(part => part.questionTypeIds)
    const counts: Record<string, number> = {}
    for (const id of ids) counts[id] = (counts[id] ?? 0) + 1
    setTypeAllocations(counts)
    setQuestionCountInput(String(ids.length))
    setExamMinutesInput(String(next.reduce((sum, part) => sum + part.minutes, 0)))
    setPoolMode('QUESTION_TYPES')
    setLegacyPoolPendingChoice(false)
  }

  const examMinutes = useMemo(() => {
    const trimmed = examMinutesInput.trim()
    if (!trimmed) return Number.NaN
    const num = Number(trimmed)
    return Number.isFinite(num) ? num : Number.NaN
  }, [examMinutesInput])

  useEffect(() => {
    if (!open) return
    const fallbackStart = new Date()
    const fallbackEnd = new Date(fallbackStart.getTime() + 2 * 60 * 60_000)
    const parsedStart = editingShift?.startTime ? new Date(editingShift.startTime) : null
    const parsedEnd = editingShift?.endTime ? new Date(editingShift.endTime) : null
    const start = parsedStart && !Number.isNaN(parsedStart.getTime()) ? parsedStart : fallbackStart
    const end = parsedEnd && !Number.isNaN(parsedEnd.getTime()) ? parsedEnd : fallbackEnd
    submitPendingRef.current = false
    return scheduleUi(() => {
      setStep(1)
      setClassId(editingShift?.classId || fixedClassId || classes[0]?.id || '')
      setTitle(editingShift?.title ?? '')
      setStartDateKey(toDateKey(start))
      setEndDateKey(toDateKey(end))
      setStartClock(toClock(start))
      setEndClock(toClock(end))
      setExamMinutesInput(String(editingShift?.examDurationMinutes ?? 20))
      setParts(editingShift?.blueprint ?? [])
      setDescription(editingShift?.description ?? '')
      setQuestionCountInput(String(editingShift?.questionCount ?? 2))
      setHasFollowUp(Boolean(editingShift?.hasFollowUp))
      setCloExpanded(false)
      setMaxFollowUpQuestions(editingShift?.maxFollowUpQuestions || 2)
      setPoolMode(
        editingShift?.questionPoolMode === 'QUESTION_TYPES'
          ? 'QUESTION_TYPES'
          : editingShift?.questionPoolMode === 'SELECTED_CLOS'
            ? 'SELECTED_CLOS'
            : 'ALL_COURSE_BANK',
      )
      setLegacyPoolPendingChoice(editingShift?.questionPoolMode === 'SELECTED_POOL')
      setSelectedDifficulties(
        editingShift?.selectedDifficulties?.length
          ? editingShift.selectedDifficulties
          : ['easy', 'medium', 'hard'],
      )
      setSelectedCloIds(editingShift?.selectedCloIds ?? [])
      const initialAllocs: Record<string, number> = {}
      for (const alloc of editingShift?.typeAllocations ?? []) {
        if (alloc.questionTypeId && alloc.questionCount > 0) {
          initialAllocs[alloc.questionTypeId] = alloc.questionCount
        }
      }
      setTypeAllocations(initialAllocs)
      setSelectedQuestionIds(editingShift?.selectedQuestionIds ?? [])
      setBasketExpanded(false)
      setBasketLoading(false)
      setBasketError('')
      setBasketQuestions([])
      setDraftBasketIds([])
      setPoolStats(null)
      setPoolLoadError(null)
      setSubmitProblem(null)
      setFieldErrors({})
      setBusy(false)
    })
  }, [open, classes, editingShift, fixedClassId])

  const selectedClass = useMemo(
    () => classes.find((item) => item.id === classId) ?? null,
    [classes, classId],
  )
  const selectedCourseId = selectedClass?.courseId

  useEffect(() => {
    if (!open || !classId) {
      return scheduleUi(() => {
        setPoolStats(null)
        setPoolLoadError(null)
        setPoolLoading(false)
      })
    }
    let cancelled = false
    const cancelStart = scheduleUi(() => {
      setPoolLoading(true)
      setPoolLoadError(null)
      void inClassShiftService
        .getPoolStats(classId, selectedCourseId)
        .then((stats) => {
          if (cancelled) return
          setPoolStats(stats)
          const validCloSet = new Set(stats.clos.map((item) => item.cloId))
          setSelectedCloIds((current) => current.filter((id) => validCloSet.has(id)))
          const validTypes = (stats.questionTypes ?? []).filter(
            (qt) => qt.code !== 'MOCK_STD' && !isPart4Archetype(qt.archetypeCode),
          )
          const validTypeSet = new Set(validTypes.map((qt) => qt.questionTypeId))
          setTypeAllocations((current) => {
            const next: Record<string, number> = {}
            for (const [typeId, count] of Object.entries(current)) {
              if (validTypeSet.has(typeId) && count > 0) next[typeId] = count
            }
            return next
          })
          if (
            !isEditing &&
            (stats.isEnglishCourse || validTypes.length > 0)
          ) {
            setPoolMode((current) => (current === 'ALL_COURSE_BANK' ? 'QUESTION_TYPES' : current))
          }
          if (stats.isEnglishCourse && (!editingShift || editingShift.blueprint?.length)) {
            const previous = editingShift?.blueprint
            const ids = editingShift?.typeAllocations?.flatMap(a => Array<string>(a.questionCount).fill(a.questionTypeId))
            applyParts(previous?.length ? previous : [{
              title: 'Phần 1', minutes: editingShift?.examDurationMinutes ?? 20,
              questionTypeIds: ids?.length ? ids : validTypes.slice(0, 1).map(t => t.questionTypeId),
            }])
          }
          const nonZeroDiffs = IN_CLASS_DIFFICULTIES.map((item) => item.value).filter((diff) => {
            if (validTypes.length > 0 || stats.isEnglishCourse) {
              return (
                (stats.courseBankCounts[diff] || 0) > 0 ||
                validTypes.some((qt) => (qt.counts[diff] || 0) > 0)
              )
            }
            return (stats.courseBankCounts[diff] || 0) > 0
          })
          if (nonZeroDiffs.length > 0) {
            setSelectedDifficulties((current) => {
              const filtered = current.filter((diff) => nonZeroDiffs.includes(diff))
              return filtered.length > 0 ? filtered : nonZeroDiffs
            })
          }
        })
        .catch((loadErr) => {
          if (cancelled) return
          setPoolStats(null)
          setPoolLoadError(parseProblemAlert(loadErr))
        })
        .finally(() => {
          if (!cancelled) setPoolLoading(false)
        })
    })
    return () => {
      cancelled = true
      cancelStart()
    }
  }, [open, classId, selectedCourseId, poolReloadTick, isEditing, editingShift])

  const englishQuestionTypes = useMemo(
    () => (poolStats?.questionTypes ?? []).filter((qt) => qt.code !== 'MOCK_STD' && !isPart4Archetype(qt.archetypeCode)),
    [poolStats?.questionTypes],
  )
  const isEnglishCourse = Boolean(poolStats?.isEnglishCourse || englishQuestionTypes.length > 0)

  const oralBlueprint = poolStats && !poolStats.isEnglishCourse && poolMode !== 'QUESTION_TYPES' &&
    (!editingShift || Boolean(editingShift.blueprint?.length))
  const activeTypeAllocations = useMemo<InClassShiftTypeAllocationInput[]>(() => {
    if (poolMode !== 'QUESTION_TYPES') return []
    return englishQuestionTypes
      .map((qt) => ({
        questionTypeId: qt.questionTypeId,
        questionCount: Math.max(0, Math.min(10, Math.trunc(typeAllocations[qt.questionTypeId] ?? 0))),
      }))
      .filter((item) => item.questionCount > 0)
  }, [englishQuestionTypes, poolMode, typeAllocations])

  const followUpIncompatible = useMemo(() => {
    if (useBlueprint) return true
    if (poolMode !== 'QUESTION_TYPES') return false
    return activeTypeAllocations.some((alloc) => {
      const stat = englishQuestionTypes.find((qt) => qt.questionTypeId === alloc.questionTypeId)
      return stat ? !isFollowUpCompatibleWithArchetype(stat.archetypeCode) : false
    })
  }, [activeTypeAllocations, englishQuestionTypes, poolMode, useBlueprint])

  useEffect(() => {
    if (!followUpIncompatible) return
    return scheduleUi(() => {
      setHasFollowUp(false)
      setMaxFollowUpQuestions(0)
    })
  }, [followUpIncompatible])

  const basketQuestionsById = useMemo(() => {
    if (basketQuestions.length === 0) return undefined
    return new Map(basketQuestions.map((item) => [item.id, item]))
  }, [basketQuestions])

  const resolvedCourseId = poolStats?.courseId || selectedCourseId || ''

  useEffect(() => {
    if (
      !open ||
      poolMode !== 'QUESTION_TYPES' ||
      !resolvedCourseId ||
      selectedQuestionIds.length === 0 ||
      basketQuestions.length > 0 ||
      activeTypeAllocations.length === 0
    ) {
      return
    }
    let cancelled = false
    void Promise.all(
      activeTypeAllocations.map((alloc) =>
        inClassShiftService.listApprovedPracticeQuestionsByType(
          resolvedCourseId,
          alloc.questionTypeId,
        ),
      ),
    )
      .then((groups) => {
        if (cancelled) return
        const byId = new Map<string, InClassApprovedBasketQuestion>()
        for (const list of groups) {
          for (const q of list) byId.set(q.id, q)
        }
        setBasketQuestions([...byId.values()])
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [
    activeTypeAllocations,
    basketQuestions.length,
    open,
    poolMode,
    resolvedCourseId,
    selectedQuestionIds.length,
  ])

  const parsedQuestionCount = useMemo(() => {
    const trimmed = questionCountInput.trim()
    if (!trimmed) return Number.NaN
    const num = Number(trimmed)
    return Number.isFinite(num) ? num : Number.NaN
  }, [questionCountInput])
  const oralParts: ClassPart[] = parts.length > 1 ? parts : [{
    title: parts[0]?.title ?? 'Phần 1', minutes: examMinutes, questionCount: parsedQuestionCount, questionTypeIds: [],
  }]
  function applyOralParts(next: ClassPart[]) {
    setParts(next)
    setQuestionCountInput(String(next.reduce((sum, p) => sum + (p.questionCount ?? 0), 0)))
    setExamMinutesInput(String(next.reduce((sum, p) => sum + p.minutes, 0)))
  }


  const poolEvaluation = useMemo(
    () =>
      evaluateInClassPoolSelection({
        poolStats,
        poolMode,
        totalQuestionsPerStudent: parsedQuestionCount,
        selectedDifficulties,
        selectedCloIds,
        typeAllocations: activeTypeAllocations,
        selectedQuestionIds,
        basketQuestionsById,
      }),
    [
      activeTypeAllocations,
      basketQuestionsById,
      poolStats,
      poolMode,
      parsedQuestionCount,
      selectedDifficulties,
      selectedCloIds,
      selectedQuestionIds,
    ],
  )

  const difficultySourceCounts = useMemo(() => {
    if (!poolStats) return { easy: 0, medium: 0, hard: 0 }
    if (poolMode === 'ALL_COURSE_BANK') {
      return {
        easy: poolStats.courseBankCounts.easy,
        medium: poolStats.courseBankCounts.medium,
        hard: poolStats.courseBankCounts.hard,
      }
    }
    if (poolMode === 'QUESTION_TYPES') {
      const targetStats =
        activeTypeAllocations.length > 0
          ? englishQuestionTypes.filter((qt) =>
              activeTypeAllocations.some((alloc) => alloc.questionTypeId === qt.questionTypeId),
            )
          : englishQuestionTypes
      return targetStats.reduce(
        (acc, qt) => ({
          easy: acc.easy + (qt.counts.easy || 0),
          medium: acc.medium + (qt.counts.medium || 0),
          hard: acc.hard + (qt.counts.hard || 0),
        }),
        { easy: 0, medium: 0, hard: 0 },
      )
    }
    const chosen = poolStats.clos.filter((clo) => selectedCloIds.includes(clo.cloId))
    return chosen.reduce(
      (acc, clo) => ({
        easy: acc.easy + (clo.counts.easy || 0),
        medium: acc.medium + (clo.counts.medium || 0),
        hard: acc.hard + (clo.counts.hard || 0),
      }),
      { easy: 0, medium: 0, hard: 0 },
    )
  }, [activeTypeAllocations, englishQuestionTypes, poolStats, poolMode, selectedCloIds])

  if (!open) return null

  const classOptions = classes.map((item) => ({
    value: item.id,
    label: item.courseCode ? `${item.name} (${item.courseCode})` : item.name,
  }))
  const startTime = startDateKey && startClock ? `${startDateKey}T${startClock}` : ''
  const endTime = endDateKey && endClock ? `${endDateKey}T${endClock}` : ''
  const startDate = startTime ? new Date(startTime) : null
  const endDate = endTime ? new Date(endTime) : null
  const timeValid = Boolean(
    startDate &&
      endDate &&
      !Number.isNaN(startDate.getTime()) &&
      !Number.isNaN(endDate.getTime()) &&
      endDate.getTime() > startDate.getTime(),
  )
  const windowMinutes =
    timeValid && startDate && endDate
      ? Math.round((endDate.getTime() - startDate.getTime()) / 60_000)
      : 0
  const examMinutesValid =
    Number.isInteger(examMinutes) && examMinutes >= 1 && examMinutes <= 60 && (windowMinutes === 0 || examMinutes <= windowMinutes)

  const clearFieldError = (...keys: Array<keyof FieldErrors>) => {
    setSubmitProblem(null)
    setFieldErrors((current) => {
      if (!keys.some((key) => current[key])) return current
      const next = { ...current }
      for (const key of keys) delete next[key]
      return next
    })
  }

  const validateStep1 = (): FieldErrors => {
    const next: FieldErrors = {}
    const trimmedTitle = title.trim()
    if (!classId) next.classId = 'Vui lòng chọn lớp học phần.'
    if (!trimmedTitle) next.title = 'Vui lòng nhập tên ca kiểm tra.'
    else if (trimmedTitle.length > 150) next.title = 'Tên ca tối đa 150 ký tự.'
    if (!startDateKey) next.startDateKey = 'Vui lòng chọn ngày mở ca.'
    if (!endDateKey) next.endDateKey = 'Vui lòng chọn ngày đóng ca.'
    if (!startClock || !endClock) next.time = 'Vui lòng chọn giờ mở và giờ đóng ca.'
    else if (startDateKey && endDateKey && !timeValid) {
      next.time = 'Thời điểm đóng ca phải sau thời điểm mở ca.'
    }
    return next
  }

  const validateStep2 = (): FieldErrors => {
    const next: FieldErrors = {}
    if (!Number.isInteger(examMinutes) || examMinutes < 1 || examMinutes > 60) {
      next.examMinutes = 'Thời gian phải từ 1 đến 60 phút.'
    } else if (windowMinutes > 0 && examMinutes > windowMinutes) {
      next.examMinutes = `Thời gian không được dài hơn khoảng ca đang mở (${formatDuration(windowMinutes)}).`
    }
    if (
      !Number.isInteger(parsedQuestionCount) ||
      parsedQuestionCount < 1 ||
      parsedQuestionCount > 10
    ) {
      next.questionCount = 'Số câu mỗi đề phải là số nguyên từ 1 đến 10.'
    }
    if (selectedDifficulties.length === 0) {
      next.difficulties = 'Vui lòng chọn ít nhất một mức độ câu hỏi (Dễ, Trung bình hoặc Khó).'
    }
    if (legacyPoolPendingChoice) {
      next.pool =
        'Ca cũ đang dùng chế độ chọn câu thủ công (SELECTED_POOL). Vui lòng chọn rõ Toàn bộ ngân hàng môn hoặc Theo chuẩn đầu ra (CLO) trước khi lưu.'
    } else if (poolLoadError) {
      next.pool = 'Chưa tải được thống kê ngân hàng câu hỏi của môn. Hãy tải lại trước khi tạo ca.'
    } else if (!poolStats) {
      next.pool = 'Đang kiểm tra ngân hàng câu hỏi hợp lệ. Vui lòng đợi trong giây lát.'
    } else if (!poolEvaluation.isValid && poolEvaluation.errors.length > 0) {
      const poolSpecific = poolEvaluation.errors.find(
        (msg) =>
          !msg.startsWith('Số câu mỗi sinh viên') && !msg.startsWith('Vui lòng chọn ít nhất một mức độ'),
      )
      if (poolSpecific) next.pool = poolSpecific
    }
    return next
  }

  const goNext = () => {
    if (busy) return
    const next = validateStep1()
    setFieldErrors(next)
    if (Object.keys(next).length > 0) return
    setStep(2)
  }

  const goBack = () => {
    if (busy) return
    setFieldErrors({})
    setSubmitProblem(null)
    setStep(1)
  }

  const toggleDifficulty = (diff: InClassDifficulty) => {
    setSelectedDifficulties((current) => {
      const exists = current.includes(diff)
      const updated = exists ? current.filter((item) => item !== diff) : [...current, diff]
      return IN_CLASS_DIFFICULTIES.map((item) => item.value).filter((val) => updated.includes(val))
    })
    clearFieldError('difficulties', 'pool')
  }

  const toggleDraftClo = (cloId: string) => {
    setShowDraftCloWarning(false)
    setDraftCloIds((current) => current.includes(cloId) ? current.filter((id) => id !== cloId) : [...current, cloId])
  }
  const openCloPicker = () => {
    setDraftCloIds([...selectedCloIds])
    setShowDraftCloWarning(false)
    setCloExpanded(true)
  }
  const dismissCloPicker = () => {
    const { pool } = validateStep2()
    setFieldErrors((current) => ({ ...current, pool }))
    setCloExpanded(false)
  }
  const confirmCloSelection = () => {
    if (!draftCloEvaluation.isValid) {
      setShowDraftCloWarning(true)
      return
    }
    setSelectedCloIds(poolStats?.clos.filter((clo) => draftCloIds.includes(clo.cloId)).map((clo) => clo.cloId) ?? [])
    clearFieldError('pool')
    setCloExpanded(false)
  }



  const updateTypeAllocationCount = (questionTypeId: string, nextCount: number) => {
    const clamped = Math.max(0, Math.min(10, Math.trunc(nextCount)))
    setTypeAllocations((current) => ({
      ...current,
      [questionTypeId]: clamped,
    }))
    if (clamped === 0 && basketQuestions.length > 0) {
      const removedIds = new Set(
        basketQuestions.filter((q) => q.questionTypeId === questionTypeId).map((q) => q.id),
      )
      if (removedIds.size > 0) {
        setSelectedQuestionIds((current) => current.filter((id) => !removedIds.has(id)))
      }
    }
    clearFieldError('pool')
  }

  const openBasketPicker = async () => {
    if (!resolvedCourseId || activeTypeAllocations.length === 0) return
    setDraftBasketIds([...selectedQuestionIds])
    setBasketExpanded(true)
    setBasketLoading(true)
    setBasketError('')
    try {
      const groups = await Promise.all(
        activeTypeAllocations.map((alloc) =>
          inClassShiftService.listApprovedPracticeQuestionsByType(
            resolvedCourseId,
            alloc.questionTypeId,
          ),
        ),
      )
      const byId = new Map<string, InClassApprovedBasketQuestion>()
      for (const list of groups) {
        for (const q of list) byId.set(q.id, q)
      }
      setBasketQuestions([...byId.values()])
    } catch (loadErr) {
      setBasketError(
        userMessage(loadErr, 'Không tải được danh sách câu hỏi đã duyệt. Vui lòng thử lại.'),
      )
    } finally {
      setBasketLoading(false)
    }
  }

  const toggleDraftBasketQuestion = (questionId: string) => {
    setDraftBasketIds((current) =>
      current.includes(questionId)
        ? current.filter((id) => id !== questionId)
        : [...current, questionId],
    )
  }

  const confirmBasketSelection = () => {
    const allowedTypeIds = new Set(activeTypeAllocations.map((a) => a.questionTypeId))
    const validIds = draftBasketIds.filter((id) => {
      const q = basketQuestions.find((item) => item.id === id)
      return q ? !q.questionTypeId || allowedTypeIds.has(q.questionTypeId) : true
    })
    setSelectedQuestionIds(validIds)
    clearFieldError('pool')
    setBasketExpanded(false)
  }

  const createShift = async () => {
    if (step !== 2 || busy || submitPendingRef.current) return
    const step1Errors = validateStep1()
    if (Object.keys(step1Errors).length > 0) {
      setFieldErrors(step1Errors)
      setStep(1)
      return
    }
    const step2Errors = validateStep2()
    if (Object.keys(step2Errors).length > 0) {
      setFieldErrors(step2Errors)
      return
    }
    if (!startDateKey || !endDateKey || !startClock || !endClock) return
    const startIso = toOffsetIso(startDateKey, startClock)
    const endIso = toOffsetIso(endDateKey, endClock)
    const startMs = startIso ? new Date(startIso).getTime() : NaN
    const endMs = endIso ? new Date(endIso).getTime() : NaN
    if (!startIso || !endIso || Number.isNaN(startMs) || Number.isNaN(endMs)) {
      setFieldErrors({ time: 'Khung giờ ca không hợp lệ. Hãy chọn lại ngày và giờ.' })
      setStep(1)
      return
    }
    if (endMs <= Date.now()) {
      setFieldErrors({
        time: 'Giờ đóng ca đã qua. Hãy chọn lại khung giờ (cửa sổ ca phải còn ở tương lai).',
      })
      setStep(1)
      return
    }
    if (endMs - startMs < examMinutes * 60_000) {
      setFieldErrors({
        time: `Khung giờ ca phải dài hơn hoặc bằng thời gian làm bài (${examMinutes} phút).`,
      })
      setStep(1)
      return
    }

    submitPendingRef.current = true
    setBusy(true)
    setFieldErrors({})
    setSubmitProblem(null)

    const orderedDifficulties = IN_CLASS_DIFFICULTIES.map((item) => item.value).filter((diff) =>
      selectedDifficulties.includes(diff),
    )

    const effectiveHasFollowUp = followUpIncompatible ? false : hasFollowUp
    const payload: CreateInClassShiftRequest = {
      classId,
      shiftName: title.trim(),
      startTime: startIso,
      endTime: endIso,
      description: description.trim(),
      questionPoolMode: poolMode,
      totalQuestionsPerStudent: parsedQuestionCount,
      selectedDifficulties: orderedDifficulties,
      ...(oralBlueprint ? { blueprint: oralParts } : {}),
      ...(poolMode === 'SELECTED_CLOS' ? { selectedCloIds } : {}),
      ...(poolMode === 'QUESTION_TYPES'
        ? {
            ...(useBlueprint ? { blueprint: parts } : {}),
            typeAllocations: activeTypeAllocations,
            ...(selectedQuestionIds.length > 0 ? { selectedQuestionIds } : {}),
          }
        : {}),
      hasFollowUp: effectiveHasFollowUp,
      maxFollowUpQuestions: effectiveHasFollowUp ? maxFollowUpQuestions : 0,
      isAutoPublishGrades: false,
      examDurationMinutes: examMinutes,
    }

    try {
      if (editingShift) {
        const { classId: _ignoredClassId, ...updatePayload } = payload
        void _ignoredClassId
        await inClassShiftService.updateShift(editingShift.id, updatePayload)
        onUpdated?.(payload.shiftName)
      } else {
        const shift = await inClassShiftService.createShift(payload)
        onCreated(shift)
      }
    } catch (createError) {
      const problem = parseProblemAlert(createError)
      setSubmitProblem(problem)
      submitPendingRef.current = false
      setBusy(false)
    }
  }

  const onFormSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (step === 1) {
      goNext()
      return
    }
    void createShift()
  }

  const steps = [
    { id: 1 as const, title: fixedClassId ? 'Thông tin và thời gian' : 'Lớp và thời gian' },
    { id: 2 as const, title: 'Cấu hình đề' },
  ]

  const cloExceedsQuestionCount =
    poolMode === 'SELECTED_CLOS' &&
    Number.isInteger(parsedQuestionCount) &&
    parsedQuestionCount >= 1 &&
    selectedCloIds.length > parsedQuestionCount

  const canSubmitStep2 =
    (!oralBlueprint || oralParts.every(p => p.title.trim() && p.title.length <= 120 &&
      Number.isInteger(p.minutes) && p.minutes > 0 && (p.questionCount ?? 0) > 0 && Number.isInteger(p.questionCount))) &&
    (!useBlueprint || (parts.length > 0 && parts.every(part => part.title.trim() && Number.isInteger(part.minutes) && part.minutes > 0 && part.questionTypeIds.length > 0 && part.questionTypeIds.every(id => englishQuestionTypes.some(t => t.questionTypeId === id))))) &&
    !busy &&
    !poolLoading &&
    !poolLoadError &&
    Boolean(poolStats) &&
    examMinutesValid &&
    (legacyPoolPendingChoice
      ? true
      : poolMode === 'SELECTED_CLOS'
        ? !cloExceedsQuestionCount
        : poolEvaluation.isValid)

  const showPoolErrors =
    poolMode !== 'SELECTED_CLOS' ||
    Boolean(fieldErrors.pool) ||
    cloExceedsQuestionCount
  const hasCloError =
    poolMode === 'SELECTED_CLOS' && (Boolean(fieldErrors.pool) || cloExceedsQuestionCount)

  const questionCountInvalid =
    Boolean(fieldErrors.questionCount) ||
    !Number.isInteger(parsedQuestionCount) ||
    parsedQuestionCount < 1 ||
    parsedQuestionCount > 10

  const draftCloEvaluation = evaluateInClassPoolSelection({
    poolStats, poolMode: 'SELECTED_CLOS', totalQuestionsPerStudent: parsedQuestionCount,
    selectedDifficulties, selectedCloIds: draftCloIds,
  })
  const missingCloDifficulties = draftCloEvaluation.difficultyPreview
    .filter((item) => item.availableCount === 0)
    .map((item) => item.label)
  const emptySelectedClos = draftCloEvaluation.cloPreview
    .filter((item) => item.availableInSelectedDifficulties === 0)
    .map((item) => item.cloCode)
  const uniqueDraftCloCount = new Set(draftCloIds).size
  const cloPoolReasonSummary = [
    draftCloEvaluation.totalAvailable < parsedQuestionCount
      ? `Chỉ có ${draftCloEvaluation.totalAvailable}/${parsedQuestionCount} câu phù hợp`
      : '',
    missingCloDifficulties.length > 0
      ? `thiếu câu mức ${missingCloDifficulties.join(', ')}`
      : emptySelectedClos.length > 0
        ? `${emptySelectedClos.join(', ')} chưa có câu phù hợp`
        : '',
  ]
    .filter(Boolean)
    .join('; ')
    .replace(/^./, (letter) => letter.toUpperCase())
  const cloSelectionWarning = draftCloEvaluation.isValid
    ? ''
    : uniqueDraftCloCount === 0
      ? 'Vui lòng chọn ít nhất một CLO.'
      : selectedDifficulties.length === 0
        ? 'Vui lòng chọn độ khó trong cấu hình đề trước.'
        : questionCountInvalid
          ? 'Số câu mỗi đề phải từ 1 đến 10.'
          : uniqueDraftCloCount > parsedQuestionCount
            ? `Số CLO đã chọn (${uniqueDraftCloCount}) không được vượt quá tổng số câu hỏi mỗi sinh viên (${parsedQuestionCount}).`
            : cloPoolReasonSummary
              ? `${cloPoolReasonSummary}.`
              : draftCloEvaluation.errors[0] ?? 'Cấu hình CLO chưa hợp lệ.'
  const renderCloList = () => (
    <ul className="space-y-2 p-3.5">
      {poolStats?.clos.map((clo) => {
        const checked = draftCloIds.includes(clo.cloId)
        const availableQuestions = sumCountsForDifficulties(clo.counts, selectedDifficulties)
        return (
          <li key={clo.cloId}>
            <label className={cn(
              'relative flex cursor-pointer items-start gap-2.5 overflow-hidden rounded-xl border px-3.5 py-3 transition motion-reduce:transition-none',
              checked
                ? 'border-[#4988C4] bg-[#EDF7FC]'
                : 'border-[#7290B0] bg-white hover:border-[#4988C4] hover:bg-[#F8FBFD]',
            )}>
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggleDraftClo(clo.cloId)}
                className="mt-1 size-4 shrink-0 rounded border-[#4988C4] accent-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
              />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex rounded-lg border border-[#9EB7D2] bg-white px-2 py-0.5 font-mono text-xs font-bold text-[#1C4D8D]">
                    {clo.cloCode}
                  </span>
                  <span className={cn(
                    'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-current/25 px-2 py-0.5 text-xs font-semibold tabular-nums',
                    availableQuestions > 0 ? 'bg-[#E8F8F3] text-[#14765e]' : 'bg-[#FFF1F2] text-[#b23c50]',
                  )}>
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
                    {availableQuestions} câu
                  </span>
                </div>
                <p className="mt-1.5 text-sm leading-6 wrap-anywhere text-[#0F2854]">
                  {clo.description || 'Chưa có mô tả chi tiết cho CLO này.'}
                </p>
              </div>
            </label>
          </li>
        )
      })}
    </ul>
  )

  return (
    <FormDialog
      titleId="create-inclass-title"
      eyebrow={selectedClass?.name || editingShift?.className || 'Lớp học phần'}
      title={isEditing ? 'Chỉnh sửa ca kiểm tra' : 'Tạo ca kiểm tra'}
      icon={isEditing ? Pencil : ClipboardList}
      size="md"
      onClose={onClose}
      busy={busy}
      beforeBody={
        <TwoStepProgress
          label={isEditing ? 'Tiến độ chỉnh sửa ca' : 'Tiến độ tạo ca'}
          step={step}
          steps={steps}
          disabled={busy}
          onStepChange={(target) => (target === 1 ? goBack() : goNext())}
        />
      }
      footer={
        <DialogFooter className="bg-white sm:items-center sm:justify-between">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className={cn(ds.outlineButton, 'min-h-10')}
          >
            Hủy
          </button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            {step === 2 && (
              <button
                type="button"
                disabled={busy}
                onClick={goBack}
                className={cn(ds.outlineButton, 'min-h-10')}
              >
                Quay lại
              </button>
            )}
            {step === 1 ? (
              <button
                key="create-shift-next"
                type="button"
                disabled={busy}
                onClick={goNext}
                className={cn(ds.primaryButton, 'min-h-10')}
              >
                Tiếp tục
                <ChevronRight className="size-4" />
              </button>
            ) : (
              <button
                key="create-shift-submit"
                type="button"
                disabled={!canSubmitStep2}
                onClick={() => void createShift()}
                className={cn(ds.primaryButton, 'min-h-10 disabled:cursor-not-allowed disabled:opacity-50')}
              >
                {busy ? (
                  <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                ) : isEditing ? (
                  <Save className="size-3.5" />
                ) : (
                  <Plus className="size-3.5" />
                )}
                {busy
                  ? isEditing
                    ? 'Đang lưu...'
                    : 'Đang tạo...'
                  : isEditing
                    ? 'Lưu thay đổi'
                    : 'Tạo ca'}
              </button>
            )}
          </div>
        </DialogFooter>
      }
    >
      {basketExpanded && createPortal(
        <FormDialog
          titleId="expanded-basket-title"
          title="Chọn giỏ câu hỏi tùy chọn (Part 1–2–3)"
          eyebrow={selectedClass?.courseCode || 'Cấu hình đề Tiếng Anh'}
          icon={ClipboardList}
          size="lg"
          nested
          maxHeight="max-h-[min(90dvh,760px)]"
          bodyClassName="bg-[#F8FBFD] p-0"
          onClose={() => setBasketExpanded(false)}
          headerExtra={
            <span className={cn(ds.sectionBadge, 'shrink-0 whitespace-nowrap')}>
              Đã chọn {draftBasketIds.length} câu
            </span>
          }
          beforeBody={
            <div className="shrink-0 space-y-1 border-b border-[#9EB7D2] bg-[#F4FBFD] p-3.5">
              <p className="text-sm font-semibold text-[#0F2854]">
                Chọn sẵn các câu hỏi đã duyệt (ví dụ các bài vừa học trên lớp) hoặc để trống để hệ thống bốc ngẫu nhiên theo số bài mỗi loại.
              </p>
            </div>
          }
          footer={
            <DialogFooter className="bg-white sm:justify-between">
              <button
                type="button"
                className={ds.outlineButton}
                onClick={() => setDraftBasketIds([])}
              >
                Bỏ chọn tất cả (bốc ngẫu nhiên)
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  className={ds.outlineButton}
                  onClick={() => setBasketExpanded(false)}
                >
                  Hủy
                </button>
                <button
                  type="button"
                  className={ds.primaryButton}
                  onClick={confirmBasketSelection}
                >
                  Xác nhận giỏ câu
                </button>
              </div>
            </DialogFooter>
          }
        >
          {basketLoading ? (
            <div className="flex items-center justify-center gap-2 p-8 text-sm font-semibold text-[#1E3A5F]">
              <LoaderCircle className="size-5 animate-spin text-[#1C4D8D] motion-reduce:animate-none" />
              Đang tải câu hỏi đã duyệt...
            </div>
          ) : basketError ? (
            <div role="alert" className="m-4 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800">
              {basketError}
            </div>
          ) : (
            <div className="space-y-4 p-4">
              {activeTypeAllocations.map((alloc) => {
                const typeStat = englishQuestionTypes.find(
                  (qt) => qt.questionTypeId === alloc.questionTypeId,
                )
                const questionsOfType = basketQuestions.filter(
                  (q) => q.questionTypeId === alloc.questionTypeId,
                )
                const selectedInType = questionsOfType.filter(
                  (q) => draftBasketIds.includes(q.id) && selectedDifficulties.includes(q.difficulty),
                ).length
                return (
                  <section
                    key={alloc.questionTypeId}
                    className="rounded-xl border border-[#9EB7D2] bg-white p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2ECF5] pb-2">
                      <span className="text-sm font-bold text-[#0F2854]">
                        {typeStat?.name || 'Loại câu hỏi'} · cần {alloc.questionCount} câu
                      </span>
                      <span
                        className={cn(
                          'rounded-full border px-2.5 py-0.5 text-xs font-bold tabular-nums',
                          selectedInType === 0 || selectedInType >= alloc.questionCount
                            ? 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]'
                            : 'border-[#efd092] bg-[#fff7e6] text-[#94600e]',
                        )}
                      >
                        Đã chọn {selectedInType}/{alloc.questionCount}
                      </span>
                    </div>
                    {questionsOfType.length === 0 ? (
                      <p className="mt-2.5 text-xs text-[#5B6B84]">
                        Chưa có câu hỏi đã duyệt thuộc loại này.
                      </p>
                    ) : (
                      <ul className="mt-2.5 space-y-2">
                        {questionsOfType.map((q) => {
                          const checked = draftBasketIds.includes(q.id)
                          return (
                            <li key={q.id}>
                              <label
                                className={cn(
                                  'flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2 text-sm transition',
                                  checked
                                    ? 'border-[#4988C4] bg-[#EDF7FC]'
                                    : 'border-[#CBD8E6] bg-white hover:border-[#4988C4]',
                                )}
                              >
                                <span className="flex min-w-0 items-center gap-2.5">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleDraftBasketQuestion(q.id)}
                                    className="size-4 shrink-0 rounded accent-[#1C4D8D]"
                                  />
                                  <span className="truncate font-semibold text-[#0F2854]">
                                    {q.title}
                                  </span>
                                </span>
                                <span className="flex shrink-0 items-center gap-1.5">
                                  {q.hasAudio && (
                                    <span className="rounded-full border border-[#9EB7D2] bg-[#F4FBFD] px-2 py-0.5 text-[11px] font-semibold text-[#1C4D8D]">
                                      Audio
                                    </span>
                                  )}
                                  {typeof q.itemCount === 'number' && q.itemCount > 0 && (
                                    <span className="rounded-full border border-[#CBD8E6] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1E3A5F]">
                                      {q.itemCount} ý
                                    </span>
                                  )}
                                  <span className="rounded-full border border-[#CBD8E6] bg-[#F4F7FA] px-2 py-0.5 text-[11px] font-semibold text-[#1E3A5F]">
                                    {getInClassDifficultyLabel(q.difficulty)}
                                  </span>
                                </span>
                              </label>
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </section>
                )
              })}
            </div>
          )}
        </FormDialog>,
        document.body,
      )}
      {cloExpanded && createPortal(
        <FormDialog titleId="expanded-clo-title" title="Chọn CLO" eyebrow={selectedClass?.courseCode || 'Cấu hình đề'} icon={Layers}
          size="lg" nested maxHeight="max-h-[min(90dvh,760px)]" bodyClassName="bg-[#F8FBFD] p-0" onClose={dismissCloPicker}
          headerExtra={<span className={cn(ds.sectionBadge, 'shrink-0 whitespace-nowrap', showDraftCloWarning && !draftCloEvaluation.isValid && 'border-[#efc8cc] bg-[#fff2f3] text-[#a93d48]')}>{draftCloIds.length}/{poolStats?.clos.length ?? 0} CLO</span>}
          beforeBody={<div className="shrink-0 space-y-1 border-b border-[#9EB7D2] bg-[#F4FBFD] p-3.5">
            <p className="text-sm font-semibold text-[#0F2854]">Chọn CLO để giới hạn phạm vi câu hỏi của đề.</p>
            {showDraftCloWarning && cloSelectionWarning && <div role="alert"><FieldError message={cloSelectionWarning} /></div>}
          </div>}
          footer={<DialogFooter className="bg-white">
            <button type="button" className={ds.outlineButton} onClick={dismissCloPicker}>Hủy</button>
            <button type="button" className={ds.primaryButton} onClick={confirmCloSelection}>Xác nhận lựa chọn</button>
          </DialogFooter>}>
          {renderCloList()}
        </FormDialog>, document.body)}
      <form id="create-inclass-form" onSubmit={onFormSubmit} className="space-y-3">
        {step === 1 ? (
          <section className="space-y-3.5">
            {fixedClassId || isEditing ? null : (
              <div>
                <span className={fieldLabelClass(Boolean(fieldErrors.classId))}>Lớp học phần</span>
                <FilterDropMenu
                  label="Chọn lớp"
                  value={classId}
                  onChange={(value) => {
                    setClassId(value)
                    setSelectedCloIds([])
                    clearFieldError('classId', 'pool')
                  }}
                  options={classOptions}
                  emptyText="Chưa có lớp để chọn"
                  className="mt-1.5 w-full"
                  invalid={Boolean(fieldErrors.classId)}
                />
                <FieldError message={fieldErrors.classId} />
              </div>
            )}
            <label className="block">
              <span className={fieldLabelClass(Boolean(fieldErrors.title))}>Tên ca kiểm tra</span>
              <input
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value)
                  clearFieldError('title')
                }}
                maxLength={150}
                placeholder="Ví dụ: Kiểm tra tiến độ 1"
                aria-invalid={Boolean(fieldErrors.title)}
                className={cn(ds.field, 'mt-1.5', fieldErrors.title && fieldInvalidClass)}
                autoFocus
              />
              <FieldError message={fieldErrors.title} />
            </label>
            <label className="block">
              <span className="text-xs font-bold tracking-[0.04em] text-[#1E3A5F] uppercase">
                Mô tả ca (tùy chọn)
              </span>
              <textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                rows={2}
                placeholder="Ví dụ: Đánh giá chuẩn đầu ra giai đoạn giữa kỳ"
                className="mt-1.5 min-h-16 w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-sm font-medium text-[#0F2854] outline-none placeholder:text-[#27476E] focus:border-[#1C4D8D] focus:ring-2 focus:ring-[#1C4D8D]/20"
              />
            </label>
            <div className="space-y-3">
              <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <div>
                  <DateField
                    label="Ngày mở ca"
                    value={startDateKey}
                    invalid={Boolean(fieldErrors.startDateKey || fieldErrors.time)}
                    onChange={(value) => {
                      setStartDateKey(value)
                      clearFieldError('startDateKey', 'time', 'examMinutes')
                    }}
                  />
                  <FieldError message={fieldErrors.startDateKey} />
                </div>
                <ClockField
                  label="Giờ mở ca"
                  value={startClock}
                  invalid={Boolean(fieldErrors.time)}
                  onChange={(value) => {
                    setStartClock(value)
                    clearFieldError('time', 'examMinutes')
                  }}
                />
              </div>
              <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <div>
                  <DateField
                    label="Ngày đóng ca"
                    value={endDateKey}
                    invalid={Boolean(fieldErrors.endDateKey || fieldErrors.time)}
                    onChange={(value) => {
                      setEndDateKey(value)
                      clearFieldError('endDateKey', 'time', 'examMinutes')
                    }}
                  />
                  <FieldError message={fieldErrors.endDateKey} />
                </div>
                <ClockField
                  label="Giờ đóng ca"
                  value={endClock}
                  invalid={Boolean(fieldErrors.time)}
                  onChange={(value) => {
                    setEndClock(value)
                    clearFieldError('time', 'examMinutes')
                  }}
                />
              </div>
              <FieldError message={fieldErrors.time} />
            </div>
          </section>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-3 rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] px-3.5 py-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#1C4D8D]/10 text-[#1C4D8D]">
                <UsersRound className="size-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-[#0F2854]">
                  {title.trim() || 'Chưa đặt tên'}
                </p>
                <p className="truncate text-xs font-medium text-[#1E3A5F]">
                  {selectedClass?.name || 'Chưa chọn lớp'}
                  {selectedClass?.courseCode ? ` · ${selectedClass.courseCode}` : ''}
                  {timeValid
                    ? ` · ${startClock} · ${startDateKey.split('-').reverse().join('/')} – ${endClock} · ${endDateKey.split('-').reverse().join('/')}`
                    : ''}
                </p>
              </div>
            </div>

            {submitProblem && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-900"
              >
                <p className="flex items-center gap-1.5 font-bold text-rose-800">
                  <AlertCircle className="size-4 shrink-0" />
                  {submitProblem.title}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-rose-800">{submitProblem.detail}</p>
                {submitProblem.fieldMessages.length > 0 && (
                  <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-xs text-rose-800">
                    {submitProblem.fieldMessages.map((msg, idx) => (
                      <li key={idx}>{msg}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            <section className="space-y-3 rounded-2xl border border-[#9EB7D2] bg-white p-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor="shift-exam-minutes"
                    className={fieldLabelClass(Boolean(fieldErrors.examMinutes))}
                  >
                    Thời gian (phút) <span className="text-[#9f1239]">*</span>
                  </label>
                  <input
                    id="shift-exam-minutes"
                    type="number"
                    min={1}
                    max={60}
                    step={1}
                    disabled={busy || useBlueprint || Boolean(oralBlueprint && parts.length > 1)}
                    value={examMinutesInput}
                    aria-invalid={Boolean(fieldErrors.examMinutes) || undefined}
                    onChange={(event) => {
                      setExamMinutesInput(event.target.value)
                      clearFieldError('examMinutes')
                    }}
                    className={cn(ds.field, 'h-10 w-16 shrink-0 px-2 text-center tabular-nums', fieldErrors.examMinutes && fieldInvalidClass)}
                  />
                  </div>
                  <input type="range" min={1} max={60} step={1} disabled={busy || useBlueprint || Boolean(oralBlueprint && parts.length > 1)}
                    aria-label="Thời gian thanh trượt"
                    value={Math.min(60, Math.max(1, Number.isFinite(examMinutes) ? examMinutes : 1))}
                    onChange={(event) => { setExamMinutesInput(event.target.value); clearFieldError('examMinutes') }}
                    className="mt-3 h-2 w-full cursor-pointer accent-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45" />
                  <FieldError message={fieldErrors.examMinutes} />
                </div>
                <div>
                  <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor="total-questions-per-student"
                    className={fieldLabelClass(questionCountInvalid)}
                  >
                    Số câu mỗi đề <span className="text-[#9f1239]">*</span>
                  </label>
                  <input
                    id="total-questions-per-student"
                    type="number"
                    min={1}
                    max={10}
                    step={1}
                    disabled={busy || useBlueprint || Boolean(oralBlueprint && parts.length > 1)}
                    value={questionCountInput}
                    aria-label="Số câu mỗi đề"
                    aria-invalid={questionCountInvalid || undefined}
                    onChange={(event) => {
                      setQuestionCountInput(event.target.value)
                      clearFieldError('questionCount', 'pool')
                    }}
                    className={cn(ds.field, 'h-10 w-16 shrink-0 px-2 text-center tabular-nums', questionCountInvalid && fieldInvalidClass)}
                  />
                  </div>
                  <input type="range" min={1} max={10} step={1} disabled={busy || useBlueprint || Boolean(oralBlueprint && parts.length > 1)}
                    aria-label="Số câu mỗi đề thanh trượt"
                    value={Math.min(10, Math.max(1, Number(questionCountInput) || 1))}
                    onChange={(event) => { setQuestionCountInput(event.target.value); clearFieldError('questionCount', 'pool') }}
                    className="mt-3 h-2 w-full cursor-pointer accent-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45" />
                  <FieldError
                    message={
                      fieldErrors.questionCount ||
                      (questionCountInvalid
                        ? 'Số câu mỗi đề phải là số nguyên từ 1 đến 10.'
                        : undefined)
                    }
                  />
                </div>
              </div>
              <div className="grid items-center gap-3 border-t border-[#CBD8E6] pt-4 sm:grid-cols-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={followUpIncompatible ? false : hasFollowUp}
                  aria-label="Câu hỏi phụ"
                  disabled={busy || followUpIncompatible}
                  onClick={() => {
                    if (followUpIncompatible) return
                    setHasFollowUp((current) => !current)
                    if (!hasFollowUp)
                      setMaxFollowUpQuestions((count) => Math.min(5, Math.max(1, count || 2)))
                  }}
                  className="flex h-10 items-center justify-between gap-3 rounded-xl border border-[#4988C4] bg-white px-3 text-sm font-bold text-[#0F2854] transition-colors enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Câu hỏi phụ
                  <span
                    aria-hidden="true"
                    className={cn(
                      'relative h-6 w-11 shrink-0 rounded-full transition-colors',
                      !followUpIncompatible && hasFollowUp ? 'bg-[#16836a]' : 'bg-[#64748b]',
                    )}
                  >
                    <span
                      className={cn(
                        'absolute top-0.5 left-0.5 size-5 rounded-full bg-white transition-transform motion-reduce:transition-none',
                        !followUpIncompatible && hasFollowUp && 'translate-x-5',
                      )}
                    />
                  </span>
                </button>
                <div>
                  <div className="flex items-center justify-between gap-3">
                  <label htmlFor="shift-followup-limit" className={fieldLabelClass(false)}>Số câu phụ tối đa</label>
                  <input
                    id="shift-followup-limit"
                    type="number"
                    min={1}
                    max={5}
                    step={1}
                    disabled={!hasFollowUp || followUpIncompatible || busy}
                    value={Math.min(5, Math.max(1, maxFollowUpQuestions || 2))}
                    onChange={(event) =>
                      setMaxFollowUpQuestions(
                        Math.min(5, Math.max(1, Math.round(Number(event.target.value)) || 1)),
                      )
                    }
                    className={cn(
                      ds.field,
                      'h-10 w-16 shrink-0 px-2 text-center tabular-nums disabled:cursor-not-allowed disabled:bg-[#F4FBFD] disabled:text-[#1E3A5F]',
                    )}
                  />
                  </div>
                  <input type="range" min={1} max={5} step={1} disabled={!hasFollowUp || followUpIncompatible || busy}
                    aria-label="Số câu phụ tối đa thanh trượt"
                    value={Math.min(5, Math.max(1, maxFollowUpQuestions || 2))}
                    onChange={(event) => setMaxFollowUpQuestions(Number(event.target.value))}
                    className="mt-3 h-2 w-full cursor-pointer accent-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45" />
                </div>
              </div>
              {followUpIncompatible && (
                <p className="text-xs font-medium text-[#8d6118]">
                  Câu hỏi phụ đã tự động tắt vì các dạng Part 1–2–3 (Điền khuyết, Ngữ liệu đa câu, Viết luận) không dùng câu hỏi phụ.
                </p>
              )}
            </section>

            <section className="space-y-3 rounded-2xl border border-[#9EB7D2] bg-white p-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className={fieldLabelClass(Boolean(fieldErrors.difficulties))}>
                    Độ khó được sử dụng <span className="text-[#9f1239]">*</span>
                  </span>
                  <span className="text-xs font-medium text-[#1E3A5F]">Chọn ít nhất một mức</span>
                </div>
                <div
                  role="group"
                  aria-label="Độ khó được sử dụng"
                  className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3"
                >
                  {IN_CLASS_DIFFICULTIES.map((item) => {
                    const checked = selectedDifficulties.includes(item.value)
                    const count = difficultySourceCounts[item.value]
                    return (
                      <label
                        key={item.value}
                        className={cn(
                          'flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-sm transition motion-reduce:transition-none',
                          checked
                            ? 'border-[#1C4D8D] bg-[#1C4D8D]/5 text-[#0F2854]'
                            : 'border-[#7290B0] bg-white text-[#1E3A5F] hover:border-[#4988C4]',
                        )}
                      >
                        <span className="flex items-center gap-2 font-semibold">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleDifficulty(item.value)}
                            className="size-4 rounded accent-[#1C4D8D]"
                          />
                          <span>{item.label}</span>
                        </span>
                        <span className={cn(ds.infoChip, 'shrink-0 whitespace-nowrap bg-[#E7F3FB] px-2 text-[#1C4D8D] tabular-nums')}>
                          {poolStats ? `${count} câu` : '…'}
                        </span>
                      </label>
                    )
                  })}
                </div>
                <FieldError
                  message={
                    fieldErrors.difficulties ||
                    (selectedDifficulties.length === 0
                      ? 'Vui lòng chọn ít nhất một mức độ câu hỏi (Dễ, Trung bình hoặc Khó).'
                      : undefined)
                  }
                />
              </div>

              <div className="border-t border-[#CBD8E6] pt-2.5 mb-0">
                <span className={fieldLabelClass(Boolean(fieldErrors.pool && legacyPoolPendingChoice))}>
                  Nguồn câu hỏi <span className="text-[#9f1239]">*</span>
                </span>
                {legacyPoolPendingChoice && (
                  <div
                    role="status"
                    className="mt-2 rounded-xl border border-[#efd092] bg-[#fff7e6] px-3 py-2 text-xs leading-relaxed text-[#94600e]"
                  >
                    Ca kiểm tra này đang dùng nguồn câu hỏi chọn thủ công kiểu cũ (
                    <strong>SELECTED_POOL</strong> — không còn hỗ trợ khi lưu cập nhật). Hãy chọn
                    rõ <strong>Toàn bộ ngân hàng môn</strong> hoặc{' '}
                    <strong>Theo chuẩn đầu ra (CLO)</strong> bên dưới trước khi lưu.
                  </div>
                )}
                {oralBlueprint && (
                  <fieldset disabled={busy} className="my-3 space-y-3 rounded-xl border border-blue-200 bg-sky-50 p-3">
                    <legend className="font-bold text-[#0F2854]">Khung kiểm tra · {questionCountInput} câu · {examMinutesInput} phút</legend>
                    {oralParts.map((part, i) => {
                      const change = (patch: Partial<ClassPart>) => applyOralParts(oralParts.map((p, j) => i === j ? { ...p, ...patch } : p))
                      return <div key={i} className="flex flex-wrap items-end gap-2">
                        <label className="min-w-32 flex-1">Tên phần
                          <input className="block w-full rounded-lg border bg-white p-2" maxLength={120} value={part.title} onChange={e => change({ title: e.target.value })} />
                        </label>
                        <label>Số câu<input className="block w-20 rounded-lg border bg-white p-2" type="number" min={1} max={10} value={part.questionCount || ''} onChange={e => change({ questionCount: Number(e.target.value) })} /></label>
                        <label>Phút<input className="block w-20 rounded-lg border bg-white p-2" type="number" min={1} max={60} value={part.minutes || ''} onChange={e => change({ minutes: Number(e.target.value) })} /></label>
                        {oralParts.length > 1 && <button type="button" className={ds.outlineButton} onClick={() => applyOralParts(oralParts.filter((_, j) => i !== j))}>Xóa phần</button>}
                      </div>
                    })}
                    <button type="button" className={ds.outlineButton} disabled={parsedQuestionCount >= 10 || examMinutes >= 60 || oralParts.length >= 10}
                      onClick={() => applyOralParts([...oralParts, { title: 'Phần ' + (oralParts.length + 1), questionCount: 1, minutes: Math.min(5, 60 - examMinutes), questionTypeIds: [] }])}>+ Thêm phần</button>
                  </fieldset>
                )}
                {useBlueprint ? <p className="mt-1 text-sm">Khung kiểm tra riêng của ca. Số bài và thời gian được tính từ các phần bên dưới.</p> : (
                <div
                  role="radiogroup"
                  aria-label="Nguồn câu hỏi"
                  className="mt-2 grid grid-cols-1 gap-2.5 sm:grid-cols-2"
                >
                  <label
                    className={cn(
                      'flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition motion-reduce:transition-none',
                      !legacyPoolPendingChoice && poolMode === 'ALL_COURSE_BANK'
                        ? 'border-[#1C4D8D] bg-[#1C4D8D]/5'
                        : 'border-[#7290B0] bg-white hover:border-[#4988C4]',
                    )}
                  >
                    <input
                      type="radio"
                      name="questionPoolMode"
                      value="ALL_COURSE_BANK"
                      checked={!legacyPoolPendingChoice && poolMode === 'ALL_COURSE_BANK'}
                      onChange={() => {
                        setLegacyPoolPendingChoice(false)
                        setPoolMode('ALL_COURSE_BANK')
                        clearFieldError('pool')
                      }}
                      className="mt-1 size-4 accent-[#1C4D8D]"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-bold text-[#0F2854]">
                        Toàn bộ ngân hàng môn
                      </span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-[#1E3A5F]">
                        Câu luyện tập đã duyệt, đang hoạt động của môn.
                      </span>
                    </span>
                  </label>

                  <label
                    className={cn(
                      'flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition motion-reduce:transition-none',
                      !legacyPoolPendingChoice && poolMode === 'SELECTED_CLOS'
                        ? 'border-[#1C4D8D] bg-[#1C4D8D]/5'
                        : 'border-[#7290B0] bg-white hover:border-[#4988C4]',
                    )}
                  >
                    <input
                      type="radio"
                      name="questionPoolMode"
                      value="SELECTED_CLOS"
                      checked={!legacyPoolPendingChoice && poolMode === 'SELECTED_CLOS'}
                      onChange={() => {
                        setLegacyPoolPendingChoice(false)
                        setPoolMode('SELECTED_CLOS')
                        clearFieldError('pool')
                      }}
                      className="mt-1 size-4 accent-[#1C4D8D]"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-bold text-[#0F2854]">
                        Theo chuẩn đầu ra (CLO)
                      </span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-[#1E3A5F]">
                        Lấy câu hỏi trong phạm vi các CLO bạn chọn.
                      </span>
                    </span>
                  </label>

                  {isEnglishCourse && (
                    <label
                      className={cn(
                        'flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition motion-reduce:transition-none sm:col-span-2',
                        !legacyPoolPendingChoice && poolMode === 'QUESTION_TYPES'
                          ? 'border-[#1C4D8D] bg-[#1C4D8D]/5'
                          : 'border-[#7290B0] bg-white hover:border-[#4988C4]',
                      )}
                    >
                      <input
                        type="radio"
                        name="questionPoolMode"
                        value="QUESTION_TYPES"
                        checked={!legacyPoolPendingChoice && poolMode === 'QUESTION_TYPES'}
                        onChange={() => {
                          setLegacyPoolPendingChoice(false)
                          setPoolMode('QUESTION_TYPES')
                          clearFieldError('pool')
                        }}
                        className="mt-1 size-4 accent-[#1C4D8D]"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-[#0F2854]">
                          Theo Loại câu hỏi (Part 1–2–3)
                        </span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-[#1E3A5F]">
                          Chọn số bài theo từng dạng Part 1–2–3 (không dùng Part 4) và tùy chọn giỏ câu hỏi vừa học.
                        </span>
                      </span>
                    </label>
                  )}
                </div>
                )}
              </div>

              {poolLoading ? (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-3.5 py-3 text-xs font-semibold text-[#1E3A5F]"
                >
                  <LoaderCircle className="size-4 animate-spin text-[#1C4D8D] motion-reduce:animate-none" />
                  Đang tải ngân hàng câu hỏi...
                </div>
              ) : poolLoadError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-900"
                >
                  <ErrorState title={poolLoadError.title} onRetry={() => setPoolReloadTick((tick) => tick + 1)} />
                  <p className="mt-1 leading-relaxed text-rose-800">{poolLoadError.detail}</p>
                </div>
              ) : poolStats ? (
                <div>
                  {!legacyPoolPendingChoice && poolMode === 'QUESTION_TYPES' && (
                    <div className="space-y-3">
                      {useBlueprint ? (
                        <fieldset disabled={busy} className="space-y-3">
                          <legend className="font-bold text-[#0F2854]">Khung kiểm tra · {questionCountInput} bài · {examMinutesInput} phút</legend>
                          {parts.map((part, index) => {
                            const change = (patch: Partial<ClassPart>) => applyParts(parts.map((p, i) => i === index ? { ...p, ...patch } : p))
                            return (
                              <div key={index} className="space-y-3 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] p-4">
                                <div className="flex flex-wrap items-center gap-2">
                                  <input aria-label={`Tên phần ${index + 1}`} className="min-w-0 flex-1 rounded-lg border bg-white p-2 font-bold" maxLength={120} placeholder="Tên phần" value={part.title} onChange={e => change({ title: e.target.value })} />
                                  <input aria-label={`Số phút phần ${index + 1}`} type="number" min={1} max={60} className="w-20 rounded-lg border bg-white p-2" value={part.minutes || ''} onChange={e => change({ minutes: Number(e.target.value) })} /> phút
                                  <button type="button" className="text-sm text-red-700 disabled:opacity-40" disabled={parts.length === 1} onClick={() => applyParts(parts.filter((_, i) => i !== index))}>Xóa phần</button>
                                </div>
                                {part.questionTypeIds.map((id, j) => (
                                  <div key={j} className="flex items-center gap-3 text-sm">
                                    Bài {j + 1}
                                    <select aria-label={`Loại bài ${j + 1} phần ${index + 1}`} value={id} className="min-w-0 flex-1 rounded-lg border bg-white p-2" onChange={e => change({ questionTypeIds: part.questionTypeIds.map((v, k) => k === j ? e.target.value : v) })}>
                                      {!englishQuestionTypes.some(t => t.questionTypeId === id) && <option value={id}>Không còn trong kho</option>}
                                      {englishQuestionTypes.map(t => <option key={t.questionTypeId} value={t.questionTypeId}>{t.name} ({sumCountsForDifficulties(t.counts, selectedDifficulties)} bài)</option>)}
                                    </select>
                                    <button type="button" disabled={part.questionTypeIds.length === 1} className="text-red-700 disabled:opacity-40" onClick={() => change({ questionTypeIds: part.questionTypeIds.filter((_, k) => k !== j) })}>Xóa bài</button>
                                  </div>
                                ))}
                                <button type="button" className={ds.outlineButton} disabled={parsedQuestionCount >= 10 || !englishQuestionTypes.length} onClick={() => change({ questionTypeIds: [...part.questionTypeIds, englishQuestionTypes[0].questionTypeId] })}>+ Thêm bài</button>
                              </div>
                            )
                          })}
                          <button type="button" className={ds.outlineButton} disabled={parsedQuestionCount >= 10 || !englishQuestionTypes.length} onClick={() => applyParts([...parts, { title: `Phần ${parts.length + 1}`, minutes: 5, questionTypeIds: [englishQuestionTypes[0].questionTypeId] }])}>+ Thêm phần</button>
                          <p className="text-xs">Tối đa 10 bài và 60 phút mỗi ca. Mỗi phần cần có tên và ít nhất 1 phút.</p>
                        </fieldset>
                      ) : (
                      <section
                        aria-labelledby="shift-question-types-heading"
                        className="rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] p-4"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <h3 id="shift-question-types-heading" className="text-sm font-bold text-[#0F2854]">
                              Phân bổ loại câu hỏi (Part 1–2–3)
                            </h3>
                            <p className="mt-0.5 text-xs text-[#1E3A5F]">
                              Tổng số câu đã phân bổ:{' '}
                              <strong className="tabular-nums text-[#0F2854]">
                                {activeTypeAllocations.reduce((sum, item) => sum + item.questionCount, 0)}
                              </strong>
                              /{Number.isInteger(parsedQuestionCount) ? parsedQuestionCount : '—'} câu
                            </p>
                          </div>
                          {(() => {
                            const allocSum = activeTypeAllocations.reduce(
                              (sum, item) => sum + item.questionCount,
                              0,
                            )
                            if (allocSum >= 1 && allocSum <= 10 && allocSum !== parsedQuestionCount) {
                              return (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => {
                                    setQuestionCountInput(String(allocSum))
                                    clearFieldError('questionCount', 'pool')
                                  }}
                                  className="rounded-lg border border-[#4988C4] bg-white px-2.5 py-1 text-xs font-bold text-[#1C4D8D] hover:bg-[#E7F3FB]"
                                >
                                  Đặt số câu/đề = {allocSum}
                                </button>
                              )
                            }
                            return null
                          })()}
                        </div>

                        {englishQuestionTypes.length === 0 ? (
                          <p className="mt-3 text-xs text-[#5B6B84]">
                            Chưa có loại câu hỏi Part 1–2–3 khả dụng cho môn này.
                          </p>
                        ) : (
                          <ul className="mt-3 space-y-2">
                            {englishQuestionTypes.map((qt) => {
                              const count = typeAllocations[qt.questionTypeId] ?? 0
                              const available = sumCountsForDifficulties(qt.counts, selectedDifficulties)
                              const archMeta = getArchetypeMeta(
                                normalizeNullableQuestionArchetype(qt.archetypeCode),
                              )
                              return (
                                <li
                                  key={qt.questionTypeId}
                                  className={cn(
                                    'flex flex-wrap items-center justify-between gap-2.5 rounded-xl border bg-white px-3.5 py-2.5',
                                    count > 0 ? 'border-[#4988C4]' : 'border-[#CBD8E6]',
                                  )}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="text-sm font-bold text-[#0F2854]">
                                        {qt.name}
                                      </span>
                                      <span className="rounded-full border border-[#9EB7D2] bg-[#F4FBFD] px-2 py-0.5 text-[11px] font-semibold text-[#1C4D8D]">
                                        {archMeta.shortLabel}
                                      </span>
                                    </div>
                                    <p className="mt-0.5 text-xs text-[#5B6B84] tabular-nums">
                                      Khả dụng: {available} câu đã duyệt
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <label
                                      htmlFor={`qt-count-${qt.questionTypeId}`}
                                      className="sr-only"
                                    >
                                      Số câu {qt.name}
                                    </label>
                                    <input
                                      id={`qt-count-${qt.questionTypeId}`}
                                      type="number"
                                      min={0}
                                      max={10}
                                      step={1}
                                      disabled={busy}
                                      value={count}
                                      onChange={(event) =>
                                        updateTypeAllocationCount(
                                          qt.questionTypeId,
                                          Number(event.target.value) || 0,
                                        )
                                      }
                                      className={cn(ds.field, 'h-9 w-16 px-2 text-center tabular-nums')}
                                    />
                                  </div>
                                </li>
                              )
                            })}
                          </ul>
                        )}
                      </section>
                      )}

                      <section className="rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] p-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <h4 className="text-sm font-bold text-[#0F2854]">
                              Giỏ câu hỏi tùy chọn ({selectedQuestionIds.length} câu)
                            </h4>
                            <p className="mt-0.5 text-xs text-[#1E3A5F]">
                              Để trống để bốc ngẫu nhiên hoặc chọn sẵn câu vừa học trên lớp.
                            </p>
                          </div>
                          <button
                            type="button"
                            className={ds.outlineButton}
                            disabled={busy || activeTypeAllocations.length === 0 || !resolvedCourseId}
                            onClick={() => void openBasketPicker()}
                          >
                            Chọn câu hỏi tùy chọn
                          </button>
                        </div>
                      </section>
                    </div>
                  )}

                  {!legacyPoolPendingChoice && poolMode === 'SELECTED_CLOS' && (
                    <section aria-labelledby="shift-clo-heading" aria-describedby={hasCloError && poolEvaluation.errors.length > 0 ? 'shift-pool-errors' : undefined}
                      aria-invalid={hasCloError || undefined}
                      className={cn('rounded-xl border bg-[#F4FBFD] p-4', hasCloError ? 'border-[#c2415b]' : 'border-[#9EB7D2]')}>
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <h3 id="shift-clo-heading" className="text-sm font-bold text-[#0F2854]">Đã chọn {selectedCloIds.length} CLO</h3>
                          <p className="mt-1 text-xs text-[#1E3A5F]">Giới hạn phạm vi câu hỏi của đề.</p>
                        </div>
                        <button type="button" className={ds.outlineButton} disabled={busy || poolStats.clos.length === 0} aria-expanded={cloExpanded} onClick={openCloPicker}>
                          <Layers className="size-4" aria-hidden="true" /> Chọn CLO
                        </button>
                      </div>
                      {poolStats.clos.length === 0 ? <EmptyState compact icon={Layers} title="Chưa có CLO đang hoạt động"
                        description="Chọn toàn bộ ngân hàng môn hoặc liên hệ Trưởng bộ môn để bổ sung CLO." />
                        : selectedCloIds.length > 0 && <div className="mt-3 flex flex-wrap gap-2">
                          {selectedCloIds.map((id) => <span key={id} className={cn(ds.infoChip, 'gap-1 bg-white pr-1 whitespace-nowrap')}>
                            {poolStats.clos.find((clo) => clo.cloId === id)?.cloCode ?? 'CLO'}
                            <button type="button" aria-label={`Bỏ ${poolStats.clos.find((clo) => clo.cloId === id)?.cloCode ?? 'CLO'}`} disabled={busy}
                              onClick={() => { setSelectedCloIds((current) => current.filter((cloId) => cloId !== id)); clearFieldError('pool') }}
                              className="flex size-6 items-center justify-center rounded-full text-[#1E3A5F] enabled:hover:bg-[#E7F3FB] enabled:hover:text-[#1C4D8D]">
                              <X className="size-3.5" aria-hidden="true" />
                            </button>
                          </span>)}
                        </div>}
                    </section>
                  )}

                  {showPoolErrors && !poolEvaluation.isValid && poolEvaluation.errors.length > 0 && (
                    <div id="shift-pool-errors" data-testid="pool-allocation-preview" aria-live="polite">
                      {[...new Set(poolEvaluation.errors)].map((error) => <FieldError key={error} message={error} />)}
                    </div>
                  )}
                </div>
              ) : null}

              <FieldError message={fieldErrors.pool && (!poolStats || !poolEvaluation.errors.includes(fieldErrors.pool)) ? fieldErrors.pool : undefined} />
            </section>
          </div>
        )}
      </form>
    </FormDialog>
  )
}

export function InClassShiftHubPage({
  classId: lockedClassId,
  embedded = false,
}: {
  classId?: string
  embedded?: boolean
} = {}) {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [classes, setClasses] = useState<LecturerClassOption[]>([])
  const [shifts, setShifts] = useState<InClassShift[]>([])
  const [classFilter, setClassFilter] = useState(() => lockedClassId || searchParams.get('classId') || 'ALL')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL')
  const [page, setPage] = useState(1)
  const searchInput = useSearchInput(() => setPage(1))
  const search = searchInput.query
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [editingShift, setEditingShift] = useState<InClassShift | null>(null)
  const [projectorShiftId, setProjectorShiftId] = useState<string | null>(null)
  const [activatingId, setActivatingId] = useState<string | null>(null)
  const [closingShift, setClosingShift] = useState<InClassShift | null>(null)
  const [closing, setClosing] = useState(false)
  const [deletingShift, setDeletingShift] = useState<InClassShift | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const activatePendingRef = useRef(false)
  const closePendingRef = useRef(false)
  const deletePendingRef = useRef(false)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      setLoading(true)
      setLoadError('')
      try {
        const [classResult, shiftResult] = await Promise.all([
          inClassShiftService.getLecturerClasses(),
          inClassShiftService.listShifts(lockedClassId ? { classId: lockedClassId } : undefined),
        ])
        if (cancelled) return
        setClasses(lockedClassId ? classResult.filter((item) => item.id === lockedClassId) : classResult)
        setShifts(shiftResult)
        setLoadError('')
      } catch (err) {
        if (!cancelled) {
          const message = getErrorMessage(err)
          setLoadError(message)
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [reloadKey, lockedClassId])

  const anyModalOpen =
    createOpen ||
    Boolean(editingShift) ||
    Boolean(projectorShiftId) ||
    Boolean(closingShift) ||
    Boolean(deletingShift)

  useEffect(() => {
    if (anyModalOpen) return
    let cancelled = false
    const timer = window.setInterval(() => {
      if (cancelled || (typeof document !== 'undefined' && document.hidden)) return
      void inClassShiftService
        .listShifts(lockedClassId ? { classId: lockedClassId } : undefined)
        .then((nextShifts) => {
          if (!cancelled) setShifts(nextShifts)
        })
        .catch(() => undefined)
    }, 15000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [anyModalOpen, lockedClassId])

  const classOptions = useMemo(() => {
    if (classes.length === 0) return []
    return [
      { value: 'ALL', label: 'Tất cả lớp' },
      ...classes.map((item) => ({ value: item.id, label: item.name })),
    ]
  }, [classes])

  const activeClassId = lockedClassId || classFilter

  const classScopedShifts = useMemo(() => {
    if (activeClassId === 'ALL') return shifts
    return shifts.filter((shift) => shift.classId === activeClassId)
  }, [shifts, activeClassId])

  const statusCounts = useMemo(() => {
    const counts: Record<StatusFilter, number> = {
      ALL: classScopedShifts.length,
      SCHEDULED: 0,
      ACTIVE: 0,
      CLOSED: 0,
      FINALIZED: 0,
    }
    for (const shift of classScopedShifts) {
      counts[shift.status] += 1
    }
    return counts
  }, [classScopedShifts])

  const filtered = useMemo(() => {
    const query = search.trim().toLocaleLowerCase('vi-VN')
    return classScopedShifts
      .filter((shift) => {
        if (statusFilter !== 'ALL' && shift.status !== statusFilter) return false
        if (!query) return true
        return (
          shift.title.toLocaleLowerCase('vi-VN').includes(query) ||
          shift.className.toLocaleLowerCase('vi-VN').includes(query) ||
          shift.courseCode.toLocaleLowerCase('vi-VN').includes(query)
        )
      })
      .sort((left, right) => {
        const priorityDiff =
          getInClassShiftPriority(left.status) - getInClassShiftPriority(right.status)
        if (priorityDiff !== 0) return priorityDiff
        const leftTime = getShiftTimestamp(left)
        const rightTime = getShiftTimestamp(right)
        if (leftTime !== rightTime) {
          return left.status === 'SCHEDULED' ? leftTime - rightTime : rightTime - leftTime
        }
        return left.title.localeCompare(right.title, 'vi')
      })
  }, [classScopedShifts, statusFilter, search])
  const pageCount = Math.max(1, Math.ceil(filtered.length / SECTION_LIST_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const start = (currentPage - 1) * SECTION_LIST_PAGE_SIZE
  const visibleShifts = embedded ? filtered.slice(start, start + SECTION_LIST_PAGE_SIZE) : filtered

  const activate = async (shift: InClassShift) => {
    if (activatePendingRef.current) return
    activatePendingRef.current = true
    setActivatingId(shift.id)
    try {
      await inClassShiftService.activateShift(shift.id)
      setShifts((current) =>
        current.map((item) => (item.id === shift.id ? { ...item, status: 'ACTIVE' } : item)),
      )
      toast.success(`Đã kích hoạt “${shift.title}”. Có thể chiếu mã vào phòng cho sinh viên.`)
    } catch (activateError) {
      toast.error(userMessage(activateError, 'Không kích hoạt được ca thi. Vui lòng thử lại.'))
    } finally {
      activatePendingRef.current = false
      setActivatingId(null)
    }
  }

  const confirmClose = async () => {
    if (!closingShift || closing || closePendingRef.current) return
    closePendingRef.current = true
    setClosing(true)
    try {
      await inClassShiftService.closeShift(closingShift.id)
      setShifts((current) =>
        current.map((item) => (item.id === closingShift.id ? { ...item, status: 'CLOSED' } : item)),
      )
      if (projectorShiftId === closingShift.id) setProjectorShiftId(null)
      toast.success(`Đã đóng ca “${closingShift.title}”. Sinh viên không vào ca hoặc nộp bài được nữa.`)
      setClosingShift(null)
    } catch (closeError) {
      toast.error(userMessage(closeError, 'Không đóng được ca thi. Vui lòng thử lại.'))
    } finally {
      closePendingRef.current = false
      setClosing(false)
    }
  }

  const confirmDelete = async () => {
    if (!deletingShift || deleting || deletePendingRef.current) return
    deletePendingRef.current = true
    setDeleting(true)
    try {
      await inClassShiftService.deleteShift(deletingShift.id)
      setShifts((current) => current.filter((item) => item.id !== deletingShift.id))
      toast.success(`Đã xóa ca “${deletingShift.title}”.`)
      setDeletingShift(null)
    } catch (deleteError) {
      toast.error(userMessage(deleteError, 'Không xóa được ca thi. Vui lòng thử lại.'))
    } finally {
      deletePendingRef.current = false
      setDeleting(false)
    }
  }

  return (
    <div lang="vi" className={embedded ? 'space-y-3' : cn(ds.page, 'pb-8')}>

      <section className={cn(ds.section, 'overflow-hidden')}>
        <div className={cn(ds.sectionHeader, 'flex flex-col gap-3  lg:flex-row lg:items-center lg:justify-between')}>
            <div className={ds.sectionHeading}>
              <div className={ds.sectionTitleRow}>
                <span className={ds.sectionIconWrap}>
                  <ClipboardList className={ds.sectionIcon} />
                </span>
                <h2 className={ds.sectionTitle}>Danh sách ca</h2>
                <span className={ds.sectionBadge}>
                  {loading ? '…' : `${filtered.length} ca`}
                </span>
              </div>
              <p className={ds.sectionHint}>{embedded ? 'Ca kiểm tra của lớp này' : 'Theo dõi các ca kiểm tra trên lớp'}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {lockedClassId ? null : (
              <FilterDropMenu
                label="Lớp học phần"
                menuMinWidth={ds.filterMenuMinWidth}
                wrapOptions
                value={classFilter}
                onChange={setClassFilter}
                options={classOptions}
                emptyText="Chưa có lớp"
                className={ds.filterClass}
              />
              )}
              <div className="relative shrink-0">
                <SearchField
                  value={searchInput.draft}
                  onChange={(event) => searchInput.change(event.target.value)}
                  onKeyDown={searchInput.onKeyDown}
                  placeholder="Tìm theo tên ca..."
                  className={cn(ds.searchControl, 'h-10 rounded-full border border-[#4988C4] bg-white py-0 pr-4 pl-9 text-sm font-semibold text-[#0F2854] shadow-[0_2px_8px_rgba(23,48,96,0.04)] outline-none placeholder:font-medium placeholder:text-[#27476E] focus:border-[#4988C4] focus:ring-2 focus:ring-[#1C4D8D]/15')}
                />
              </div>
              <RefreshButton onClick={() => setReloadKey((key) => key + 1)} busy={loading} />
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className={cn(ds.primaryButton, 'min-h-10')}
              >
                <Plus className="size-3.5" />
                Tạo ca kiểm tra
              </button>
            </div>
        </div>

        <div className={ds.listFilters}>
            <StatusTabs
              label="Lọc trạng thái ca"
              value={statusFilter}
              options={STATUS_FILTERS.map(tab => ({ ...tab, count: statusCounts[tab.value] }))}
              onChange={(status) => {
                setStatusFilter(status)
                setPage(1)
              }}
            />
        </div>

        <div className={embedded ? undefined : ds.sectionBody}>
          {!loading && loadError && <SectionListError hasRefresh title="Không tải được danh sách ca kiểm tra" onRetry={() => setReloadKey((key) => key + 1)} />}
          {loading ? (
            <SectionListLoading label="Đang tải danh sách ca..." />
          ) : loadError && filtered.length === 0 ? null : filtered.length === 0 ? (
            <div className={ds.listState}>
              <EmptyState
                icon={UsersRound}
                title="Chưa có ca phù hợp"
                description="Tạo ca kiểm tra vấn đáp cho lớp đang dạy để sinh viên vào bằng mã vào phòng chiếu trên lớp."
                action={
                  <button type="button" onClick={() => setCreateOpen(true)} className={ds.primaryButton}>
                    <Plus className="size-4" />
                    Tạo ca kiểm tra
                  </button>
                }
              />
            </div>
          ) : (
            <ul
              aria-label="Danh sách ca kiểm tra"
              className={embedded ? ds.rowList : cn(ds.dividedRows, 'overflow-hidden rounded-2xl border border-[#9EB7D2]')}
            >
              {visibleShifts.map((shift) => {
                const start = formatShiftPoint(shift.startTime)
                const end = formatShiftPoint(shift.endTime)
                const endLabel = start && end && toDateKey(end) !== toDateKey(start)
                  ? `${formatShiftDate(end)} · ${formatShiftClock(end)}`
                  : end
                    ? formatShiftClock(end)
                    : ''
                const timeRange = start && endLabel
                  ? `${formatShiftClock(start)} – ${endLabel}`
                  : start
                    ? formatShiftClock(start)
                    : ''
                const factClass = embedded
                  ? 'inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A5F]'
                  : 'inline-flex items-center gap-1.5 rounded-lg border border-[#9EB7D2] bg-[#D1EFF8] px-2.5 py-1.5 text-xs font-semibold text-[#1C4D8D]'
                const actionSize = embedded ? ds.listRowAction : 'min-h-10'
                const resultsPath = shift.classId
                  ? `/lecturer/classes/${shift.classId}/shifts/${shift.id}/results`
                  : '/lecturer/classes'
                return (
                <li
                  key={shift.id}
                  onClick={(event) => {
                    if (shouldIgnoreRowClick(event)) return
                    navigate(resultsPath)
                  }}
                  className={cn(
                    'cursor-pointer',
                    ds.listRowHover,
                    embedded
                      ? cn(ds.dividedListRow, 'grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 xl:grid-cols-[auto_minmax(0,1fr)_auto] xl:items-center xl:gap-6')
                      : 'flex flex-col gap-3 bg-white px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5',
                  )}
                >
                  {embedded && (
                    <span className={ds.listRowIcon} aria-hidden="true">
                      <ClipboardList className="size-5" />
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {statusChip(shift.status)}
                      <span className="rounded-full border border-[#9EB7D2] bg-[#F4FBFD] px-2.5 py-0.5 text-[11px] font-bold text-[#1C4D8D]">
                        {shift.className}
                      </span>
                    </div>
                    <h3 className={cn('font-bold text-[#0F2854]', embedded ? 'mt-1.5 text-base leading-snug [overflow-wrap:anywhere]' : 'mt-2 truncate text-xl tracking-[-0.02em]')}>
                      {shift.title}
                    </h3>
                    <div className={cn('flex flex-wrap items-center', embedded ? 'mt-1.5 gap-x-3 gap-y-1' : 'mt-2 gap-1.5')}>
                      <span className={factClass}>
                        <Clock3 className="size-3.5 shrink-0 text-[#1C4D8D]" />
                        {start ? (
                          <>
                            <span className="font-bold text-[#0F2854]">{formatShiftDate(start)}</span>
                            {timeRange ? <span>{timeRange}</span> : null}
                          </>
                        ) : (
                          'Chưa có giờ'
                        )}
                      </span>
                      {shift.examDurationMinutes != null && (
                        <span className={factClass}>
                          <Timer className="size-3.5 shrink-0 text-[#1C4D8D]" />
                          <span>
                            Làm bài{' '}
                            <span className="font-bold text-[#0F2854]">
                              {formatDuration(shift.examDurationMinutes)}
                            </span>
                          </span>
                        </span>
                      )}
                      <span className={factClass}>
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
                      <span className={factClass}>
                        <UsersRound className="size-3.5 shrink-0 text-[#1C4D8D]" />
                        <span className="tabular-nums">
                          <span className="font-bold text-[#0F2854]">{shift.joinedCount}</span>
                          {' vào ca · '}
                          <span className="font-bold text-[#0F2854]">{shift.submittedCount}</span>
                          {' đã nộp'}
                        </span>
                      </span>
                    </div>
                  </div>
                  <div
                    data-row-click-ignore="true"
                    className={cn(
                      'flex flex-wrap items-center gap-2',
                      embedded ? 'col-start-2 xl:col-start-3 xl:max-w-80 xl:justify-end' : 'sm:shrink-0',
                    )}
                  >
                    {shift.status === 'SCHEDULED' && (
                      <>
                        <button
                          type="button"
                          disabled={activatingId === shift.id}
                          onClick={() => void activate(shift)}
                          className={cn(ds.primaryButton, actionSize)}
                        >
                          {activatingId === shift.id ? (
                            <LoaderCircle className="size-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="size-3.5" />
                          )}
                          Kích hoạt
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingShift(shift)}
                          className={cn(ds.outlineButton, actionSize)}
                        >
                          <Pencil className="size-3.5" />
                          Sửa
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingShift(shift)}
                          className={cn(
                            ds.dangerOutlineButton,
                            actionSize,
                          )}
                        >
                          <Trash2 className="size-3.5" />
                          Xóa
                        </button>
                      </>
                    )}
                    {shift.status === 'ACTIVE' && (
                      <button
                        type="button"
                        onClick={() => setProjectorShiftId(shift.id)}
                        className={cn(ds.primaryButton, actionSize)}
                      >
                        <Presentation className="size-3.5" />
                        Chiếu mã
                      </button>
                    )}
                    {(shift.status === 'SCHEDULED' || shift.status === 'ACTIVE') && (
                      <button
                        type="button"
                        onClick={() => setClosingShift(shift)}
                        className={cn(ds.dangerOutlineButton, actionSize)}
                      >
                        <CircleStop className="size-3.5" />
                        Đóng ca
                      </button>
                    )}
                    <Link
                      to={shift.classId ? `/lecturer/classes/${shift.classId}/shifts/${shift.id}/results` : '/lecturer/classes'}
                      className={cn(ds.outlineButton, actionSize)}
                    >
                      {shift.status === 'FINALIZED' ? 'Xem điểm' : 'Bảng điểm'}
                      <ChevronRight className="size-3.5" />
                    </Link>
                  </div>
                </li>
                )
              })}
            </ul>
          )}
        </div>
        {embedded && !loading && filtered.length > 0 && pageCount > 1 && (
          <RowListPagination
              label="Phân trang danh sách ca kiểm tra"
              page={currentPage}
              pageCount={pageCount}
              onPageChange={setPage}
            />
        )}
      </section>

      <CreateInClassShiftDialog
        open={createOpen || Boolean(editingShift)}
        classes={classes}
        fixedClassId={lockedClassId}
        editingShift={editingShift}
        onClose={() => {
          setCreateOpen(false)
          setEditingShift(null)
        }}
        onCreated={(shift) => {
          setCreateOpen(false)
          toast.success(`Đã tạo ca “${shift.title}”. Bấm Kích hoạt khi bắt đầu giờ thi, rồi chiếu mã vào phòng.`)
          setShifts((current) => [shift, ...current.filter((item) => item.id !== shift.id)])
        }}
        onUpdated={(shiftName) => {
          setEditingShift(null)
          toast.success(`Đã cập nhật ca “${shiftName}”.`)
          setReloadKey((key) => key + 1)
        }}
      />

      <InClassShiftProjectorDialog
        open={Boolean(projectorShiftId)}
        shiftId={projectorShiftId}
        onClose={() => setProjectorShiftId(null)}
      />

      {closingShift && (
        <ConfirmDialog
          tone="danger"
          title="Đóng ca kiểm tra"
          message={`Đóng “${closingShift.title}” ngay. Sinh viên không vào ca hoặc nộp bài được nữa. Bảng điểm vẫn mở để chốt điểm.`}
          confirmLabel="Đóng ca"
          cancelLabel="Hủy"
          pending={closing}
          onConfirm={() => void confirmClose()}
          onCancel={() => {
            if (!closing) setClosingShift(null)
          }}
        />
      )}

      {deletingShift && (
        <ConfirmDialog
          tone="danger"
          icon={Trash2}
          title="Xóa ca kiểm tra?"
          message={`Xóa ca “${deletingShift.title}”. Chỉ xóa được ca chưa kích hoạt và chưa có sinh viên tham gia.`}
          confirmLabel="Xóa ca"
          cancelLabel="Hủy"
          pending={deleting}
          onConfirm={() => void confirmDelete()}
          onCancel={() => {
            if (!deleting) setDeletingShift(null)
          }}
        />
      )}
    </div>
  )
}
