import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Check, FileCheck2, LoaderCircle, Send } from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { classService } from '@/services/class.service'
import type { SemesterOption } from '@/types/class.types'
import type { ExamPreparation } from '@/types/examPreparation.types'
import type {
  ExamAttemptType,
  OfficialExamSession,
  SemesterEligibleExamCourse,
} from '@/types/officialExam.types'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { toast } from '@/components/common/toastStore'
import { pickCurrentSemester, sortSemestersNewestFirst } from '@/lib/semester'
import { userMessage } from '@/lib/userMessage'
import {
  computeDefaultRequiredExamSets,
  formatPreparationStatusLabel,
  resolveDefaultExamDate,
  STANDARD_STUDENTS_PER_ROOM,
} from './eoFormatters'

interface RequestSemesterPreparationDialogProps {
  open: boolean
  semesters: SemesterOption[]
  defaultSemesterId?: string
  sessions: OfficialExamSession[]
  activeShiftCountBySessionId?: Record<string, number>
  preparations: ExamPreparation[]
  onClose: () => void
  onCompleted: () => Promise<void> | void
}

interface SemesterCourseRow {
  courseId: string
  courseCode: string
  courseName: string
  recommendedSets: number
  existingSessionId: string | null
  activeShiftCount: number | null
  isNonScheduled: boolean
  existingPreparation: ExamPreparation | null
}

function defaultDeadlineLocal(): string {
  const target = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T17:00`
}

export function RequestSemesterPreparationDialog(props: RequestSemesterPreparationDialogProps) {
  const sortedSemesters = useMemo(
    () => sortSemestersNewestFirst(props.semesters),
    [props.semesters],
  )
  if (!props.open) return null
  const initialSemesterId =
    props.defaultSemesterId ||
    pickCurrentSemester(sortedSemesters)?.id ||
    sortedSemesters[0]?.id ||
    ''
  return (
    <RequestSemesterPreparationContent
      key={initialSemesterId}
      semesters={sortedSemesters}
      initialSemesterId={initialSemesterId}
      sessions={props.sessions}
      activeShiftCountBySessionId={props.activeShiftCountBySessionId}
      preparations={props.preparations}
      onClose={props.onClose}
      onCompleted={props.onCompleted}
    />
  )
}

function RequestSemesterPreparationContent({
  semesters,
  initialSemesterId,
  sessions,
  activeShiftCountBySessionId,
  preparations,
  onClose,
  onCompleted,
}: {
  semesters: SemesterOption[]
  initialSemesterId: string
  sessions: OfficialExamSession[]
  activeShiftCountBySessionId?: Record<string, number>
  preparations: ExamPreparation[]
  onClose: () => void
  onCompleted: () => Promise<void> | void
}) {
  const [semesterId, setSemesterId] = useState(initialSemesterId)
  const [attemptType, setAttemptType] = useState<ExamAttemptType>('FE')
  const [deadline, setDeadline] = useState(() => defaultDeadlineLocal())
  const [setCountDraft, setSetCountDraft] = useState<string | null>(null)
  const [notes, setNotes] = useState('')
  const [courses, setCourses] = useState<SemesterEligibleExamCourse[]>([])
  const [loadingCourses, setLoadingCourses] = useState(Boolean(initialSemesterId))
  const [deselectedIds, setDeselectedIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const loadEpochRef = useRef(0)
  const submitPendingRef = useRef(false)

  const loadSemesterCourses = useCallback(
    async (targetSemesterId: string) => {
      if (!targetSemesterId) {
        setCourses([])
        setLoadingCourses(false)
        return
      }
      const epoch = ++loadEpochRef.current
      setLoadingCourses(true)
      setError('')
      try {
        let loaded: SemesterEligibleExamCourse[] | null = null
        if (typeof officialExamService.getEligibleCourses === 'function') {
          try {
            loaded = await officialExamService.getEligibleCourses(targetSemesterId)
          } catch {
            loaded = null
          }
        }
        if (epoch !== loadEpochRef.current) return
        if (loaded !== null) {
          setCourses(loaded)
          return
        }

        const offerings = await classService.listSemesterCourseOfferings(targetSemesterId)
        if (epoch !== loadEpochRef.current) return
        setCourses(
          offerings.map((o) => ({
            courseId: o.courseId,
            courseCode: o.courseCode,
            courseName: o.courseName,
            semesterId: targetSemesterId,
            semesterCode: semesters.find((s) => s.id === targetSemesterId)?.code ?? '',
            activeClassCount: 0,
            eligibleStudentCount: 0,
            maxStudentsPerRoom: 24,
            recommendedRoomCount: 1,
            activeExamStructureId: null,
            activeExamStructureName: null,
            handedOverExamSetCount: 0,
            hasFollowUp: false,
            maxFollowUpQuestions: 2,
            existingSessionId: null,
            existingSessionTitle: null,
            existingSessionStatus: null,
            feSession: null,
            reSession: null,
          })),
        )
      } catch (loadError) {
        if (epoch !== loadEpochRef.current) return
        setCourses([])
        setError(userMessage(loadError, 'Không tải được danh sách môn học của học kỳ.'))
      } finally {
        if (epoch === loadEpochRef.current) setLoadingCourses(false)
      }
    },
    [semesters],
  )

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSemesterCourses(semesterId)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
    }
  }, [loadSemesterCourses, semesterId])

  const rows: SemesterCourseRow[] = useMemo(() => {
    return courses.map((course) => {
      const sameAttemptSessions = sessions.filter(
        (s) =>
          s.courseId === course.courseId &&
          (s.examAttemptType ?? 'FE') === attemptType &&
          (s.semesterId === semesterId || !s.semesterId),
      )
      const exactSemesterSessions = sameAttemptSessions.filter((s) => s.semesterId === semesterId)
      const candidatePool =
        exactSemesterSessions.length > 0 ? exactSemesterSessions : sameAttemptSessions
      // Ưu tiên đợt ở trạng thái scheduled trước để tránh một phiên cancelled cũ che khuất đợt đang hoạt động
      const matchedSession =
        candidatePool.find((s) => (s.status ?? '').trim().toLowerCase() === 'scheduled') ??
        candidatePool[0]
      const fallbackAttemptSummary = attemptType === 'RE' ? course.reSession : course.feSession
      const sessionId = matchedSession?.id ?? fallbackAttemptSummary?.sessionId ?? null
      const normalizedStatus = (
        matchedSession?.status ??
        fallbackAttemptSummary?.status ??
        ''
      )
        .trim()
        .toLowerCase()
      const isNonScheduled = Boolean(sessionId) && normalizedStatus !== 'scheduled'
      const fallbackShiftCount =
        sessionId && activeShiftCountBySessionId
          ? activeShiftCountBySessionId[sessionId]
          : undefined
      const activeShiftCount = !sessionId
        ? 0
        : typeof matchedSession?.activeShiftCount === 'number'
          ? matchedSession.activeShiftCount
          : typeof fallbackShiftCount === 'number'
            ? fallbackShiftCount
            : null
      const existingPreparation = sessionId
        ? preparations.find((p) => p.sessionId === sessionId) ?? null
        : null
      const attemptStudentCount =
        attemptType === 'RE' && course.reSession && course.reSession.candidateCount > 0
          ? course.reSession.candidateCount
          : course.eligibleStudentCount
      const recommendedSets = computeDefaultRequiredExamSets({
        eligibleStudentCount: attemptStudentCount,
        maxStudentsPerRoom: course.maxStudentsPerRoom,
        recommendedRoomCount: attemptType === 'RE' ? undefined : course.recommendedRoomCount,
      })
      return {
        courseId: course.courseId,
        courseCode: course.courseCode,
        courseName: course.courseName,
        recommendedSets,
        existingSessionId: sessionId,
        activeShiftCount,
        isNonScheduled,
        existingPreparation,
      }
    })
  }, [activeShiftCountBySessionId, attemptType, courses, preparations, semesterId, sessions])

  const requestableRows = useMemo(
    () => rows.filter((row) => !row.existingPreparation && !row.isNonScheduled),
    [rows],
  )

  const defaultRequiredSetCount = useMemo(() => {
    const source = requestableRows.length > 0 ? requestableRows : rows
    if (source.length === 0) return STANDARD_STUDENTS_PER_ROOM
    return Math.max(...source.map((row) => row.recommendedSets))
  }, [requestableRows, rows])

  const requiredSetCount = setCountDraft ?? String(defaultRequiredSetCount)

  const selectedIds = useMemo(
    () =>
      requestableRows
        .map((row) => row.courseId)
        .filter((courseId) => !deselectedIds.includes(courseId)),
    [deselectedIds, requestableRows],
  )

  const toggleCourse = (courseId: string) => {
    setDeselectedIds((current) =>
      current.includes(courseId) ? current.filter((id) => id !== courseId) : [...current, courseId],
    )
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy || submitPendingRef.current) return
    const selectedRows = requestableRows.filter((row) => selectedIds.includes(row.courseId))
    if (selectedRows.length === 0) {
      setError('Vui lòng chọn ít nhất một môn học chưa gửi yêu cầu chuẩn bị đề.')
      return
    }
    const parsedSets = Number(requiredSetCount)
    if (!Number.isInteger(parsedSets) || parsedSets < 1 || parsedSets > 50) {
      setError('Số bộ đề cần chuẩn bị phải là số nguyên từ 1 đến 50.')
      return
    }
    const parsedDeadline = new Date(deadline)
    if (!deadline || Number.isNaN(parsedDeadline.getTime()) || parsedDeadline.getTime() <= Date.now()) {
      setError('Hạn bàn giao bộ đề phải ở thời điểm tương lai.')
      return
    }

    submitPendingRef.current = true
    setBusy(true)
    setError('')
    try {
      const sessionIdByCourseId = new Map<string, string>()
      const nonScheduledCourseIds = new Set<string>()
      for (const row of selectedRows) {
        if (row.existingSessionId) {
          sessionIdByCourseId.set(row.courseId, row.existingSessionId)
        }
      }

      let createdAnySession = false
      const rowsMissingSession = selectedRows.filter((row) => !sessionIdByCourseId.has(row.courseId))
      if (rowsMissingSession.length > 0) {
        const selectedSemesterObj = semesters.find((item) => item.id === semesterId)
        const examDate = resolveDefaultExamDate(parsedDeadline, selectedSemesterObj)
        const batchResult = await officialExamService.batchCreateSessions(semesterId, {
          examDate,
          examAttemptType: attemptType,
          skipExisting: true,
          courses: rowsMissingSession.map((row) => ({ courseId: row.courseId })),
        })
        if (batchResult.sessions.length > 0) {
          createdAnySession = true
        }
        for (const created of batchResult.sessions) {
          if (
            created.courseId &&
            (created.examAttemptType ?? 'FE') === attemptType &&
            (created.status ?? '').trim().toLowerCase() === 'scheduled'
          ) {
            sessionIdByCourseId.set(created.courseId, created.id)
          }
        }

        const stillMissing = rowsMissingSession.filter(
          (row) => !sessionIdByCourseId.has(row.courseId),
        )
        if (
          stillMissing.length > 0 &&
          typeof officialExamService.getSessions === 'function'
        ) {
          const refreshedSessions = await officialExamService.getSessions({ semesterId })
          for (const existing of refreshedSessions) {
            if (!existing.courseId || (existing.examAttemptType ?? 'FE') !== attemptType) {
              continue
            }
            const statusNorm = (existing.status ?? '').trim().toLowerCase()
            if (statusNorm === 'scheduled' && !sessionIdByCourseId.has(existing.courseId)) {
              sessionIdByCourseId.set(existing.courseId, existing.id)
            } else if (statusNorm && statusNorm !== 'scheduled') {
              nonScheduledCourseIds.add(existing.courseId)
            }
          }
        }
      }

      let successCount = 0
      const failedMessages: string[] = []
      for (const row of selectedRows) {
        const targetSessionId = sessionIdByCourseId.get(row.courseId) ?? null
        if (!targetSessionId || row.isNonScheduled) {
          const becameNonScheduled =
            row.isNonScheduled || (!targetSessionId && nonScheduledCourseIds.has(row.courseId))
          failedMessages.push(
            becameNonScheduled
              ? `${row.courseCode}: đợt thi không còn ở trạng thái đã lên lịch để gửi yêu cầu chuẩn bị đề.`
              : `${row.courseCode}: không khởi tạo được đợt thi tự động để gửi yêu cầu chuẩn bị đề.`,
          )
          continue
        }
        try {
          await examPreparationService.request(targetSessionId, {
            requiredSetCount: parsedSets,
            deadline: parsedDeadline.toISOString(),
            notes: notes.trim() || null,
          })
          successCount += 1
        } catch (reqError) {
          const detail = userMessage(reqError, 'Không gửi được yêu cầu.')
          failedMessages.push(`${row.courseCode}: ${detail}`)
        }
      }

      if (successCount > 0) {
        toast.success(
          `Đã gửi yêu cầu chuẩn bị đề cho ${successCount} môn và thông báo tới Trưởng Bộ môn tương ứng.`,
        )
      }
      if (successCount > 0 || createdAnySession) {
        await Promise.resolve(onCompleted())
      }
      if (failedMessages.length > 0) {
        setError(failedMessages.join(' '))
      } else {
        onClose()
      }
    } catch (submitError) {
      const message = userMessage(submitError, 'Không gửi được yêu cầu chuẩn bị đề theo kỳ.')
      setError(message)
      toast.error(message)
    } finally {
      submitPendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <FormDialog
      open
      align="center"
      size="lg"
      variant="calm"
      icon={FileCheck2}
      eyebrow="GIAO ĐỀ THEO HỌC KỲ"
      title="Yêu cầu Trưởng Bộ môn chuẩn bị đề thi"
      busy={busy}
      onClose={() => !busy && onClose()}
      footer={
        <DialogFooter variant="calm">
          <button type="button" className={ds.outlineButton} onClick={onClose} disabled={busy}>
            Hủy
          </button>
          <button
            type="submit"
            form="semester-exam-prep-form"
            className={ds.primaryButton}
            disabled={busy || loadingCourses || selectedIds.length === 0}
          >
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Send className="size-4" />}
            {busy ? 'Đang gửi yêu cầu…' : `Gửi yêu cầu cho ${selectedIds.length} môn`}
          </button>
        </DialogFooter>
      }
    >
      <form
        id="semester-exam-prep-form"
        noValidate
        onSubmit={(event) => void handleSubmit(event)}
        className="space-y-4"
      >
        <p className="rounded-xl border border-[#bcd6ef] bg-[#F4FBFD] px-3.5 py-2.5 text-xs font-medium text-[#1E3A5F]">
          Bạn có thể gửi yêu cầu chuẩn bị đề sớm cho Trưởng Bộ môn ngay cả khi chưa xếp ca thi. Với
          các môn chưa mở đợt thi, hệ thống sẽ tự khởi tạo đợt thi ở trạng thái đã lên lịch trước
          khi gửi yêu cầu; lịch phòng và ca thi có thể bổ sung sau ở Bước 2.
        </p>

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-xs font-semibold text-[#a43d4b]"
          >
            {error}
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-3">
          <label htmlFor="semester-prep-semester" className="grid gap-1 text-xs font-bold text-[#0F2854]">
            Học kỳ *
            <select
              id="semester-prep-semester"
              value={semesterId}
              disabled={busy}
              onChange={(event) => {
                const nextId = event.target.value
                setSemesterId(nextId)
                setDeselectedIds([])
                setSetCountDraft(null)
              }}
              className={ds.field}
            >
              {semesters.map((semester) => (
                <option key={semester.id} value={semester.id}>
                  {semester.name} ({semester.code})
                </option>
              ))}
            </select>
          </label>

          <label htmlFor="semester-prep-attempt" className="grid gap-1 text-xs font-bold text-[#0F2854]">
            Đợt thi *
            <select
              id="semester-prep-attempt"
              value={attemptType}
              disabled={busy}
              onChange={(event) => {
                setAttemptType(event.target.value === 'RE' ? 'RE' : 'FE')
                setDeselectedIds([])
                setSetCountDraft(null)
              }}
              className={ds.field}
            >
              <option value="FE">Thi lần 1</option>
              <option value="RE">Thi lại</option>
            </select>
          </label>

          <label htmlFor="semester-prep-sets" className="grid gap-1 text-xs font-bold text-[#0F2854]">
            Số bộ đề / môn *
            <input
              id="semester-prep-sets"
              type="number"
              min={1}
              max={50}
              value={requiredSetCount}
              disabled={busy}
              onChange={(event) => setSetCountDraft(event.target.value)}
              className={ds.field}
            />
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label htmlFor="semester-prep-deadline" className="grid gap-1 text-xs font-bold text-[#0F2854]">
            Hạn bàn giao bộ đề *
            <input
              id="semester-prep-deadline"
              type="datetime-local"
              value={deadline}
              disabled={busy}
              onChange={(event) => setDeadline(event.target.value)}
              className={ds.field}
            />
          </label>
          <label htmlFor="semester-prep-notes" className="grid gap-1 text-xs font-bold text-[#0F2854]">
            Ghi chú gửi Trưởng Bộ môn
            <input
              id="semester-prep-notes"
              type="text"
              maxLength={2000}
              placeholder="Ví dụ: Bàn giao sớm trước ngày thi 2 ngày"
              value={notes}
              disabled={busy}
              onChange={(event) => setNotes(event.target.value)}
              className={ds.field}
            />
          </label>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#0F2854]">
              Danh sách môn học trong học kỳ ({selectedIds.length}/{requestableRows.length} môn cần gửi)
            </p>
            {requestableRows.length > 0 ? (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  setDeselectedIds(
                    selectedIds.length === requestableRows.length
                      ? requestableRows.map((row) => row.courseId)
                      : [],
                  )
                }
                className="inline-flex items-center gap-1 text-xs font-bold text-[#1C4D8D] hover:underline"
              >
                <Check className="size-3.5" />
                {selectedIds.length === requestableRows.length ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
              </button>
            ) : null}
          </div>

          {loadingCourses ? (
            <div className="flex items-center justify-center gap-2 py-6 text-sm text-[#1E3A5F]">
              <LoaderCircle className="size-4 animate-spin" /> Đang tải các môn mở trong học kỳ…
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              compact
              icon={FileCheck2}
              title="Học kỳ chưa có môn học khả dụng"
              description="Quản trị viên cần mở môn học trong học kỳ trước khi gửi yêu cầu chuẩn bị đề."
            />
          ) : (
            <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
              {rows.map((row) => {
                const alreadyRequested = Boolean(row.existingPreparation)
                const isDisabledRow = alreadyRequested || row.isNonScheduled
                const checked = !isDisabledRow && selectedIds.includes(row.courseId)
                return (
                  <label
                    key={row.courseId}
                    className={cn(
                      'flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm transition',
                      isDisabledRow
                        ? 'cursor-default border-[#CBD8E6] bg-[#F8FAFC] opacity-75'
                        : checked
                          ? 'cursor-pointer border-[#4988C4] bg-[#EDF7FC]'
                          : 'cursor-pointer border-[#CBD8E6] bg-white hover:border-[#4988C4]',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <input
                        type="checkbox"
                        disabled={isDisabledRow || busy}
                        checked={checked}
                        onChange={() => toggleCourse(row.courseId)}
                        className="size-4 shrink-0 accent-[#1C4D8D]"
                      />
                      <div className="min-w-0">
                        <span className="font-bold text-[#0F2854]">{row.courseCode}</span>
                        <span className="ml-2 text-xs font-medium text-[#1E3A5F]">
                          {row.courseName}
                        </span>
                      </div>
                    </div>
                    {row.existingPreparation ? (
                      <span className={ds.successChip}>
                        {formatPreparationStatusLabel(row.existingPreparation.status)} ·{' '}
                        {row.existingPreparation.requiredSetCount} đề
                      </span>
                    ) : row.isNonScheduled ? (
                      <span className="inline-flex items-center rounded-full border border-[#CBD8E6] bg-[#F1F5F9] px-2.5 py-0.5 text-xs font-bold text-[#475569]">
                        Đã qua giai đoạn chuẩn bị
                      </span>
                    ) : !row.existingSessionId ? (
                      <span className={ds.infoChip}>Tự tạo đợt &amp; đặt đề sớm</span>
                    ) : row.activeShiftCount != null && row.activeShiftCount > 0 ? (
                      <span className={ds.infoChip}>
                        {row.activeShiftCount} ca · Sẵn sàng gửi
                      </span>
                    ) : (
                      <span className={ds.infoChip}>Đã mở đợt · Đặt đề sớm</span>
                    )}
                  </label>
                )
              })}
            </div>
          )}
        </div>
      </form>
    </FormDialog>
  )
}
