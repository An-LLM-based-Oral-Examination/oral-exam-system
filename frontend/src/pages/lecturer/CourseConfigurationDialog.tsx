import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { FilterSwitch } from '@/components/common/FilterSwitch'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { RefreshCw, Save, Settings2 } from 'lucide-react'

import { fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { courseService } from '@/services/course.service'
import type { UpdateCourseConfigurationRequest } from '@/types/practice.types'

const DIFFICULTIES = [
  { value: 'easy', label: 'Dễ' },
  { value: 'medium', label: 'Trung bình' },
  { value: 'hard', label: 'Khó' },
] as const

type DifficultyKey = (typeof DIFFICULTIES)[number]['value']

const EXAM_INPUT_MODES: Array<{
  value: UpdateCourseConfigurationRequest['examInputMode']
  label: string
}> = [
  { value: 'VoiceWithTranscriptEdit', label: 'Giọng nói kèm chỉnh sửa nội dung nhận diện' },
  { value: 'VoiceOnly', label: 'Chỉ giọng nói' },
]

interface CourseConfigDraft {
  mockExamDurationMinutes: string
  transcriptBufferSeconds: string
  maxFollowUpQuestions: string
  hasFollowUp: boolean
  examInputMode: UpdateCourseConfigurationRequest['examInputMode']
  difficulty: Record<DifficultyKey, string>
}

function parseStrictNonNegativeInt(raw: string): number | null {
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const parsed = Number(trimmed)
  return Number.isSafeInteger(parsed) ? parsed : null
}

export function CourseConfigurationDialog({
  courseId,
  onClose,
}: {
  courseId: string
  onClose: () => void
}) {
  const [loaded, setLoaded] = useState<{ courseId: string; draft: CourseConfigDraft }>()
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [saving, setSaving] = useState(false)
  const loadEpochRef = useRef(0)
  const savePendingRef = useRef(false)

  const draft = loaded?.courseId === courseId ? loaded.draft : undefined

  const updateDraft = (updater: (current: CourseConfigDraft) => CourseConfigDraft) => {
    setLoaded((current) =>
      current && current.courseId === courseId
        ? { courseId, draft: updater(current.draft) }
        : current,
    )
  }

  useEffect(() => {
    const controller = new AbortController()
    const epoch = ++loadEpochRef.current
    void courseService
      .getConfiguration(courseId)
      .then((config) => {
        if (controller.signal.aborted || epoch !== loadEpochRef.current) return
        const distribution: unknown = JSON.parse(
          config.mockExamDifficultyDistribution || '{"easy":0,"medium":0,"hard":0}',
        )
        if (
          !distribution ||
          typeof distribution !== 'object' ||
          Array.isArray(distribution) ||
          Object.entries(distribution).some(
            ([key, value]) =>
              !DIFFICULTIES.some((level) => level.value === key) ||
              typeof value !== 'number' ||
              !Number.isInteger(value) ||
              value < 0,
          )
        ) {
          throw new Error('Phân bổ độ khó hiện tại không hợp lệ.')
        }
        const parsed = distribution as Partial<Record<DifficultyKey, number>>
        setError('')
        setLoaded({
          courseId,
          draft: {
            transcriptBufferSeconds: String(config.transcriptBufferSeconds),
            maxFollowUpQuestions: String(config.maxFollowUpQuestions),
            hasFollowUp: config.hasFollowUp,
            examInputMode:
              config.examInputMode === 'VoiceOnly' ? 'VoiceOnly' : 'VoiceWithTranscriptEdit',
            mockExamDurationMinutes:
              config.mockExamDurationMinutes != null ? String(config.mockExamDurationMinutes) : '',
            difficulty: {
              easy: String(parsed.easy ?? 0),
              medium: String(parsed.medium ?? 0),
              hard: String(parsed.hard ?? 0),
            },
          },
        })
      })
      .catch((failure) => {
        if (controller.signal.aborted || epoch !== loadEpochRef.current) return
        setError(userMessage(failure, 'Không tải được cấu hình môn học.'))
      })
    return () => {
      controller.abort()
    }
  }, [courseId, reloadKey])

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (!draft || saving || savePendingRef.current) return
    setError('')

    const mockExamDurationMinutes = parseStrictNonNegativeInt(draft.mockExamDurationMinutes)
    if (mockExamDurationMinutes === null || mockExamDurationMinutes < 1) {
      setError('Thời gian thi thử phải là số nguyên lớn hơn hoặc bằng 1 phút.')
      return
    }
    if (mockExamDurationMinutes > 180) {
      setError('Thời gian thi thử không được vượt quá 180 phút.')
      return
    }
    const transcriptBufferSeconds = parseStrictNonNegativeInt(draft.transcriptBufferSeconds)
    if (
      transcriptBufferSeconds === null ||
      transcriptBufferSeconds < 10 ||
      transcriptBufferSeconds > 300
    ) {
      setError('Thời gian kiểm tra nội dung nhận diện phải là số nguyên từ 10 đến 300 giây.')
      return
    }
    const maxFollowUpQuestions = parseStrictNonNegativeInt(draft.maxFollowUpQuestions)
    if (maxFollowUpQuestions === null || maxFollowUpQuestions < 1 || maxFollowUpQuestions > 5) {
      setError('Số câu hỏi phụ tối đa phải là số nguyên từ 1 đến 5.')
      return
    }

    const parsedDifficulty: Record<DifficultyKey, number> = { easy: 0, medium: 0, hard: 0 }
    for (const level of DIFFICULTIES) {
      const value = parseStrictNonNegativeInt(draft.difficulty[level.value])
      if (value === null || value < 0 || value > 100) {
        setError('Số câu ở mỗi độ khó phải là số nguyên từ 0 đến 100.')
        return
      }
      parsedDifficulty[level.value] = value
    }

    const totalQuestions =
      parsedDifficulty.easy + parsedDifficulty.medium + parsedDifficulty.hard
    if (totalQuestions < 1 || totalQuestions > 100) {
      setError('Tổng số câu phải từ 1 đến 100.')
      return
    }

    savePendingRef.current = true
    setSaving(true)
    try {
      await courseService.updateConfiguration(courseId, {
        transcriptBufferSeconds,
        maxFollowUpQuestions,
        hasFollowUp: draft.hasFollowUp,
        examInputMode: draft.examInputMode,
        mockExamDurationMinutes,
        mockExamDifficultyDistribution: JSON.stringify(parsedDifficulty),
        mockExamTotalQuestions: totalQuestions,
      })
      toast.success('Đã lưu cấu hình môn học.')
      onClose()
    } catch (failure) {
      setError(userMessage(failure, 'Không lưu được cấu hình môn học.'))
    } finally {
      savePendingRef.current = false
      setSaving(false)
    }
  }

  const previewTotalQuestions = draft
    ? DIFFICULTIES.reduce(
        (sum, level) => sum + (parseStrictNonNegativeInt(draft.difficulty[level.value]) ?? 0),
        0,
      )
    : 0

  return (
    <FormDialog
      title="Cấu hình môn học"
      eyebrow="Luyện tập và thi thử"
      icon={Settings2}
      size="sm"
      busy={saving}
      onClose={onClose}
      footer={
        <SubmitDialogFooter
          form="course-configuration"
          label="Lưu cấu hình"
          busyLabel="Đang lưu…"
          busy={saving}
          disabled={!draft}
          icon={Save}
          onCancel={onClose}
        />
      }
    >
      <form id="course-configuration" noValidate onSubmit={save} className="space-y-4">
        <p className="text-sm leading-5 text-[#385878]">
          Các thiết lập này áp dụng cho luyện tập và thi thử. Khung đề thi chính thức được cấu hình riêng.
        </p>
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#fff0f1] p-3 text-sm text-[#9f1239]"
          >
            <span>{error}</span>
            {!draft && (
              <button
                type="button"
                className={cn(ds.outlineButton, 'h-8 px-3 text-xs')}
                onClick={() => {
                  setError('')
                  setLoaded(undefined)
                  setReloadKey((current) => current + 1)
                }}
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Thử lại
              </button>
            )}
          </div>
        )}
        {!draft && !error && (
          <p role="status" className="text-sm text-[#1E3A5F]">
            Đang tải cấu hình…
          </p>
        )}
        {draft && (
          <>
            <div className="grid gap-x-3 sm:grid-cols-2">
              <label
                htmlFor="course-mock-duration"
                className={cn(
                  fieldLabelClass(false),
                  'block sm:col-start-1 sm:row-start-1 sm:self-end',
                )}
              >
                Thời gian thi thử (phút)
              </label>
              <input
                id="course-mock-duration"
                type="number"
                min={1}
                max={180}
                step={1}
                required
                disabled={saving}
                className={cn(ds.field, 'mt-1.5 sm:col-start-1 sm:row-start-2')}
                value={draft.mockExamDurationMinutes}
                onChange={(event) =>
                  updateDraft((current) => ({
                    ...current,
                    mockExamDurationMinutes: event.target.value,
                  }))
                }
              />

              <label
                htmlFor="course-transcript-buffer"
                className={cn(
                  fieldLabelClass(false),
                  'mt-3 block sm:col-start-2 sm:row-start-1 sm:mt-0 sm:self-end',
                )}
              >
                Kiểm tra nhận diện (giây)
              </label>
              <input
                id="course-transcript-buffer"
                type="number"
                min={10}
                max={300}
                step={1}
                required
                disabled={saving}
                className={cn(ds.field, 'mt-1.5 sm:col-start-2 sm:row-start-2')}
                value={draft.transcriptBufferSeconds}
                onChange={(event) =>
                  updateDraft((current) => ({
                    ...current,
                    transcriptBufferSeconds: event.target.value,
                  }))
                }
              />
              <span className="mt-1 text-xs text-[#49627D] sm:col-start-1 sm:row-start-3">
                1–180 phút
              </span>
              <span className="mt-1 text-xs text-[#49627D] sm:col-start-2 sm:row-start-3">
                10–300 giây · Mặc định 60 giây
              </span>
            </div>

            <div>
              <span className={fieldLabelClass(false)}>Chế độ nhập câu trả lời</span>
              <FilterDropMenu
                label="Chế độ nhập câu trả lời"
                className="mt-1.5"
                disabled={saving}
                menuMinWidth={0}
                wrapOptions
                options={EXAM_INPUT_MODES}
                value={draft.examInputMode}
                onChange={(value) =>
                  updateDraft((current) => ({
                    ...current,
                    examInputMode: value === 'VoiceOnly' ? 'VoiceOnly' : 'VoiceWithTranscriptEdit',
                  }))
                }
              />
            </div>

            <fieldset disabled={saving} className="grid min-w-0 items-end gap-3 border-t border-[#CBD8E6] pt-3 sm:grid-cols-[1fr_auto]">
              <label className="block" htmlFor="course-max-follow-up">
                <span className={fieldLabelClass(false)}>Câu hỏi phụ tối đa</span>
                <input
                  id="course-max-follow-up"
                  type="number"
                  min={1}
                  max={5}
                  step={1}
                  required
                  disabled={saving}
                  className={cn(ds.field, 'mt-1.5')}
                  value={draft.maxFollowUpQuestions}
                  onChange={(event) =>
                    updateDraft((current) => ({
                      ...current,
                      maxFollowUpQuestions: event.target.value,
                    }))
                  }
                />
              </label>
              <FilterSwitch
                label="Câu hỏi phụ"
                title="Cho phép đặt câu hỏi phụ"
                checked={draft.hasFollowUp}
                onChange={(hasFollowUp) => updateDraft((current) => ({ ...current, hasFollowUp }))}
              />
            </fieldset>

            <fieldset className="border-t border-[#CBD8E6] pt-3">
              <legend className="sr-only">Phân bổ độ khó</legend>
              <div className="flex items-center justify-between gap-2">
                <span className={fieldLabelClass(false)}>Phân bổ độ khó</span>
                <span className="rounded-full border border-[#9EB7D2] bg-[#E7F3FB] px-2.5 py-1 text-xs font-bold text-[#1C4D8D] tabular-nums">
                  {previewTotalQuestions} câu
                </span>
              </div>
              <div className="mt-2 grid grid-cols-3 items-end gap-2 sm:gap-3">
                {DIFFICULTIES.map(({ value: level, label }) => (
                  <label key={level} className="block min-w-0">
                    <span className="block text-sm font-semibold text-[#1E3A5F]">{label}</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      required
                      disabled={saving}
                      aria-label={`Số câu độ khó ${label}`}
                      className={cn(ds.field, 'mt-1.5 w-full min-w-0 px-2 text-center tabular-nums')}
                      value={draft.difficulty[level]}
                      onChange={(event) =>
                        updateDraft((current) => ({
                          ...current,
                          difficulty: {
                            ...current.difficulty,
                            [level]: event.target.value,
                          },
                        }))
                      }
                    />
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        )}
      </form>
    </FormDialog>
  )
}
