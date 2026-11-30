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
import { userMessage } from '@/lib/userMessage'
import { formatAttemptTypeLabel, formatPreparationStatusLabel } from './eoFormatters'

interface RequestSemesterPreparationDialogProps {
  open: boolean
  semesters: SemesterOption[]
  defaultSemesterId?: string
  sessions: OfficialExamSession[]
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
  existingPreparation: ExamPreparation | null
}

function defaultExamDateFor(semester?: SemesterOption): string {
  const now = new Date()
  const plus10 = new Date(now.getTime() + 10 * 24 * 60 * 60 * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  const candidate = `${plus10.getFullYear()}-${pad(plus10.getMonth() + 1)}-${pad(plus10.getDate())}`
  if (semester?.endDate && candidate > semester.endDate.slice(0, 10)) {
    return semester.endDate.slice(0, 10)
  }
  return candidate
}

function defaultDeadlineLocal(): string {
  const target = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T17:00`
}

export function RequestSemesterPreparationDialog(props: RequestSemesterPreparationDialogProps) {
  if (!props.open) return null
  const initialSemesterId = props.defaultSemesterId || props.semesters[0]?.id || ''
  return (
    <RequestSemesterPreparationContent
      key={initialSemesterId}
      semesters={props.semesters}
      initialSemesterId={initialSemesterId}
      sessions={props.sessions}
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
  preparations,
  onClose,
  onCompleted,
}: {
  semesters: SemesterOption[]
  initialSemesterId: string
  sessions: OfficialExamSession[]
  preparations: ExamPreparation[]
  onClose: () => void
  onCompleted: () => Promise<void> | void
}) {
  const [semesterId, setSemesterId] = useState(initialSemesterId)
  const [attemptType, setAttemptType] = useState<ExamAttemptType>('FE')
  const [examDate, setExamDate] = useState(() =>
    defaultExamDateFor(semesters.find((s) => s.id === initialSemesterId)),
  )
  const [deadline, setDeadline] = useState(() => defaultDeadlineLocal())
  const [requiredSetCount, setRequiredSetCount] = useState('2')
  const [notes, setNotes] = useState('')
  const [courses, setCourses] = useState<SemesterEligibleExamCourse[]>([])
  const [loadingCourses, setLoadingCourses] = useState(Boolean(initialSemesterId))
  const [deselectedIds, setDeselectedIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const loadEpochRef = useRef(0)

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
      const matchedSession = sessions.find(
        (s) =>
          s.courseId === course.courseId &&
          (s.examAttemptType ?? 'FE') === attemptType &&
          (!s.semesterId || s.semesterId === semesterId),
      )
      const sessionId =
        matchedSession?.id ??
        (attemptType === 'RE' ? course.reSession?.sessionId : course.feSession?.sessionId) ??
        null
      const existingPreparation = sessionId
        ? preparations.find((p) => p.sessionId === sessionId) ?? null
        : null
      const recommendedSets = Math.min(50, Math.max(2, course.recommendedRoomCount || 2))
      return {
        courseId: course.courseId,
        courseCode: course.courseCode,
        courseName: course.courseName,
        recommendedSets,
        existingSessionId: sessionId,
        existingPreparation,
      }
    })
  }, [attemptType, courses, preparations, semesterId, sessions])

  const requestableRows = useMemo(
    () => rows.filter((row) => !row.existingPreparation),
    [rows],
  )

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
    if (busy) return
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
    if (!examDate || !/^\d{4}-\d{2}-\d{2}$/.test(examDate.trim())) {
      setError('Vui lòng chọn ngày thi dự kiến hợp lệ.')
      return
    }
    const parsedDeadline = new Date(deadline)
    if (!deadline || Number.isNaN(parsedDeadline.getTime()) || parsedDeadline.getTime() <= Date.now()) {
      setError('Hạn bàn giao bộ đề phải ở thời điểm tương lai.')
      return
    }

    setBusy(true)
    setError('')
    try {
      const sessionIdByCourse = new Map<string, string>()
      for (const row of selectedRows) {
        if (row.existingSessionId) {
          sessionIdByCourse.set(row.courseId, row.existingSessionId)
        }
      }

      const missingSessionCourses = selectedRows.filter((row) => !sessionIdByCourse.has(row.courseId))
      if (missingSessionCourses.length > 0) {
        if (typeof officialExamService.batchCreateSessions === 'function') {
          const batchResult = await officialExamService.batchCreateSessions(semesterId, {
            examDate,
            examAttemptType: attemptType,
            examInputMode: 'VoiceWithTranscriptEdit',
            transcriptBufferSeconds: 60,
            skipExisting: true,
            courses: missingSessionCourses.map((row) => ({
              courseId: row.courseId,
              examAttemptType: attemptType,
            })),
          })
          for (const created of batchResult.sessions) {
            sessionIdByCourse.set(created.courseId, created.id)
          }
          const unresolvedAfterBatch = missingSessionCourses.some(
            (row) => !sessionIdByCourse.has(row.courseId),
          )
          if (unresolvedAfterBatch && typeof officialExamService.getSessions === 'function') {
            const refreshedSessions = await officialExamService.getSessions({
              semesterId,
              examAttemptType: attemptType,
            })
            for (const s of refreshedSessions) {
              if (!sessionIdByCourse.has(s.courseId)) {
                sessionIdByCourse.set(s.courseId, s.id)
              }
            }
          }
        } else {
          const semesterName = semesters.find((s) => s.id === semesterId)?.code ?? ''
          for (const row of missingSessionCourses) {
            const created = await officialExamService.createSession({
              courseId: row.courseId,
              semesterId,
              examAttemptType: attemptType,
              examStructureId: null,
              title: `${row.courseCode} · ${semesterName} · ${formatAttemptTypeLabel(attemptType)}`,
              examDate,
              hasFollowUp: false,
              maxFollowUpQuestions: 2,
              examInputMode: 'VoiceWithTranscriptEdit',
              transcriptBufferSeconds: 60,
            })
            sessionIdByCourse.set(row.courseId, created.id)
          }
        }
      }

      let successCount = 0
      const failedMessages: string[] = []
      for (const row of selectedRows) {
        const targetSessionId = sessionIdByCourse.get(row.courseId)
        if (!targetSessionId) {
          failedMessages.push(`${row.courseCode}: chưa khởi tạo được đợt thi.`)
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
          failedMessages.push(`${row.courseCode}: ${userMessage(reqError, 'Không gửi được yêu cầu.')}`)
        }
      }

      if (successCount > 0) {
        toast.success(
          `Đã gửi yêu cầu chuẩn bị đề cho ${successCount} môn và thông báo tới Trưởng Bộ môn tương ứng.`,
        )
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
        onSubmit={(event) => void handleSubmit(event)}
        className="space-y-4"
      >
        <p className="rounded-xl border border-[#bcd6ef] bg-[#F4FBFD] px-3.5 py-2.5 text-xs font-medium text-[#1E3A5F]">
          Chọn học kỳ và các môn cần tổ chức thi. Hệ thống sẽ tự khởi tạo đợt thi (nếu chưa có),
          gửi yêu cầu chuẩn bị đề và <strong className="text-[#0F2854]">bắn thông báo ngay</strong>{' '}
          đến Trưởng Bộ môn phụ trách từng môn.
        </p>

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-xs font-semibold text-[#a43d4b]"
          >
            {error}
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
                setExamDate(defaultExamDateFor(semesters.find((s) => s.id === nextId)))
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
              }}
              className={ds.field}
            >
              <option value="FE">Thi lần 1</option>
              <option value="RE">Thi lại</option>
            </select>
          </label>

          <label htmlFor="semester-prep-date" className="grid gap-1 text-xs font-bold text-[#0F2854]">
            Ngày thi dự kiến *
            <input
              id="semester-prep-date"
              type="date"
              value={examDate}
              disabled={busy}
              onChange={(event) => setExamDate(event.target.value)}
              className={ds.field}
            />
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
              onChange={(event) => setRequiredSetCount(event.target.value)}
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
                const checked = !alreadyRequested && selectedIds.includes(row.courseId)
                return (
                  <label
                    key={row.courseId}
                    className={cn(
                      'flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-sm transition',
                      alreadyRequested
                        ? 'cursor-default border-[#CBD8E6] bg-[#F8FAFC]'
                        : checked
                          ? 'cursor-pointer border-[#4988C4] bg-[#EDF7FC]'
                          : 'cursor-pointer border-[#CBD8E6] bg-white hover:border-[#4988C4]',
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <input
                        type="checkbox"
                        disabled={alreadyRequested || busy}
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
                    ) : (
                      <span className={ds.infoChip}>Chưa yêu cầu đề</span>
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
