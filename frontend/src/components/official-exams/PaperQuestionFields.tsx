import { RequiredMark } from '@/components/common/RequiredMark'
import { mergeWordLimits } from '@/lib/paperPresentation'
import { PaperPresentationFields } from './PaperPresentationFields'
import { SlotGuidelinesBanner } from './SlotGuidelinesBanner'
import { useEffect, useRef, useState, type ClipboardEvent } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  FilePenLine,
  ImagePlus,
  Lock,
  Plus,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react'
import { QuestionDifficultyBadge } from './QuestionDifficultyBadge'
import { TwoStepProgress } from '@/design/TwoStepProgress'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { TextareaField } from '@/components/common/TextareaField'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { QuestionImage } from '@/components/question/QuestionImage'
import { QuestionAudioStimulusField } from './QuestionAudioStimulusField'
import { ClozePassagesEditor } from './ClozePassagesEditor'
import { QuestionSubItemsEditor } from './QuestionSubItemsEditor'
import { roundWeight } from '@/lib/questionValidation'
import { extractClipboardImageFile, useDocumentImagePaste } from '@/lib/questionImageClipboard'
import {
  getArchetypeMeta,
  getGradingModeMeta,
  isEnglishCourseCode,
  normalizeQuestionArchetype,
  parseAuthoringConfig,
} from '@/lib/mf04V4Archetypes'
import { questionService } from '@/services/question.service'
import { isSpeechPlaybackCancellation, speechService } from '@/services/speech.service'
import { isLanguageCourse } from '@/lib/courseLanguage'
import { userMessage } from '@/lib/userMessage'
import { preparationError } from '@/lib/examPreparation'
import {
  bloomOptions,
  questionErrors,
  slotRequiresAudio,
  slotToConstraints,
  synthesizeClozeSampleAnswer,
  type PaperQuestionDraft,
  type QuestionSlot,
} from '@/lib/examPaperAuthoring'
import type { CourseClo } from '@/types/courseClo.types'
import type { BloomLevel } from '@/types/rubric.types'

const NON_NEGATIVE_INT_PATTERN = /^\d*$/
const BLOCKED_INTEGER_KEYS = new Set(['-', '+', '.', ',', 'e', 'E'])

function buildWritingConfigJson(minRaw: string, maxRaw: string): string | null {
  const minTrim = minRaw.trim()
  const maxTrim = maxRaw.trim()
  if (!minTrim && !maxTrim) return null
  const config: Record<string, number> = {}
  if (minTrim && /^\d+$/.test(minTrim)) config.minWords = Number(minTrim)
  if (maxTrim && /^\d+$/.test(maxTrim)) config.maxWords = Number(maxTrim)
  return Object.keys(config).length > 0 ? JSON.stringify(config) : null
}

export function PaperQuestionFields({
  courseId,
  courseCode,
  academicProgramCode,
  slot,
  index,
  clos,
  errors: submittedErrors,
  busy,
  onChange,
  onStep,
  onUploading,
  onPickFromBank,
  onClear,
}: {
  courseId?: string
  courseCode?: string
  academicProgramCode?: string | null
  slot: QuestionSlot
  index: number
  clos: CourseClo[]
  errors: Record<string, string>
  busy: boolean
  onChange: (question: PaperQuestionDraft) => void
  onStep: (step: 1 | 2) => void
  onPickFromBank?: () => void
  onClear?: () => void
  onUploading: (uploading: boolean) => void
}) {
  const q = slot.question
  const cloze = slot.itemGroups?.[0]?.passageCount
  const isEnglishCourse = isEnglishCourseCode(courseCode, academicProgramCode)
  const readOnly = q.origin === 'bank'
  const canEditImage = q.origin === 'manual' && !isEnglishCourse
  const showImageSection = !isEnglishCourse || Boolean(q.imageUrl)
  const slotConstraints = slotToConstraints(slot)
  const resolvedArchetype = normalizeQuestionArchetype(slot.archetypeCode ?? q.archetypeCode)
  const archetypeMeta = getArchetypeMeta(resolvedArchetype)
  const isClozeArchetype = resolvedArchetype === 'ORAL_CLOZE_READ_ALOUD'
  const isTextWriting = resolvedArchetype === 'TEXT_WRITING'
  const hasSlotMaxAudioPlays = slotRequiresAudio(slot)
  const itemAudio = resolvedArchetype === 'AUDIO_PROMPT_ORAL'
  const requiresAudio = !itemAudio && hasSlotMaxAudioPlays
  const showTtsPreview =
    !isTextWriting &&
    !itemAudio &&
    !isClozeArchetype &&
    resolvedArchetype !== 'ORAL_REPRODUCTION' &&
    resolvedArchetype !== 'AI_ROLEPLAY' &&
    !(resolvedArchetype === 'STIMULUS_MULTI_ORAL' && hasSlotMaxAudioPlays)
  const hasLockedBlueprintRubric =
    !isClozeArchetype && Boolean(slot.blueprintRubric && slot.blueprintRubric.criteria.length >= 2)
  const hideStepTwoRubric = isClozeArchetype || hasLockedBlueprintRubric
  const effectiveStep: 1 | 2 = hideStepTwoRubric ? 1 : slot.step
  const showAudioField =
    !itemAudio &&
    (requiresAudio ||
      resolvedArchetype === 'STIMULUS_MULTI_ORAL' ||
      resolvedArchetype === 'ORAL_STANDARD' ||
      Boolean(q.audioObjectKey?.trim() || q.hasAudio))
  const slotMinItems =
    slot.minSubItems ??
    (resolvedArchetype === 'STIMULUS_MULTI_ORAL' || resolvedArchetype === 'AUDIO_PROMPT_ORAL'
      ? 1
      : 0)
  const slotMaxItems =
    slot.maxSubItems ??
    (resolvedArchetype === 'STIMULUS_MULTI_ORAL' || resolvedArchetype === 'AUDIO_PROMPT_ORAL'
      ? 20
      : 0)
  const showSubItemsEditor = slotMaxItems > 0 || (q.items?.length ?? 0) > 0
  const parsedWritingConfig = parseAuthoringConfig(q.authoringConfigJson)
  const showWritingConfig =
    isTextWriting ||
    Boolean(
      !slot.questionTypeCode &&
        (parsedWritingConfig.minWords != null || parsedWritingConfig.maxWords != null),
    )
  const minWordsValue =
    parsedWritingConfig.minWords != null ? String(parsedWritingConfig.minWords) : ''
  const maxWordsValue =
    parsedWritingConfig.maxWords != null ? String(parsedWritingConfig.maxWords) : ''
  const [touchedFields, setTouchedFields] = useState<Record<string, boolean>>({})
  const [criterionScoreDrafts, setCriterionScoreDrafts] = useState<Record<number, string>>({})
  const rawValidation = questionErrors(
    q,
    clos,
    slot.targetCloId,
    isEnglishCourse ? null : slot.bloomLevel,
    slotConstraints,
    { isEnglishCourse },
  )
  const validation =
    requiresAudio && !q.audioObjectKey?.trim() && !q.hasAudio && !rawValidation.audioObjectKey
      ? {
          ...rawValidation,
          audioObjectKey: 'Vị trí này yêu cầu đính kèm tệp âm thanh bài nghe (Audio R2).',
        }
      : rawValidation
  const errors = {
    ...Object.fromEntries(Object.entries(validation).filter(([key]) => touchedFields[key])),
    ...submittedErrors,
  }
  const touch = (key: string) => setTouchedFields((old) => ({ ...old, [key]: true }))

  const fileRef = useRef<HTMLInputElement>(null)
  const pasteScopeRef = useRef<HTMLElement>(null)
  const isUploadingRef = useRef(false)
  const isTestingTtsRef = useRef(false)
  const [imageError, setImageError] = useState('')
  const [isTestingTts, setIsTestingTts] = useState(false)

  useEffect(() => {
    return () => {
      if (isTestingTtsRef.current) {
        isTestingTtsRef.current = false
        speechService.stopSpeechPlayback()
      }
    }
  }, [])

  const handlePreviewTts = async () => {
    if (isTestingTtsRef.current) {
      isTestingTtsRef.current = false
      setIsTestingTts(false)
      speechService.stopSpeechPlayback()
      return
    }
    const text = q.content.trim()
    if (!text) return
    isTestingTtsRef.current = true
    setIsTestingTts(true)
    try {
      await speechService.speak(text, {
        preferExpressive: true,
        stylePrompt: isLanguageCourse(courseCode, academicProgramCode)
          ? 'ent_natural_stress'
          : 'examiner_clear',
      })
    } catch (ttsError) {
      if (!isSpeechPlaybackCancellation(ttsError)) {
        toast.error(userMessage(ttsError, 'Không thể phát thử giọng đọc AI. Vui lòng thử lại.'))
      }
    } finally {
      isTestingTtsRef.current = false
      setIsTestingTts(false)
    }
  }
  const update = (patch: Partial<PaperQuestionDraft>) => {
    if (readOnly) return
    onChange({
      ...q,
      ...patch,
      id: patch.id !== undefined ? patch.id : q.id,
      origin: patch.origin !== undefined ? patch.origin : q.origin,
      persisted: false,
    })
  }
  const pinnedClo = slot.targetCloId ? clos.find((c) => c.id === slot.targetCloId) : undefined
  const requiredCloLabel = slot.targetCloCode ?? pinnedClo?.cloCode ?? null
  const cloOptions = pinnedClo ? [pinnedClo] : clos
  const cloFixed = readOnly || Boolean(slot.targetCloId && pinnedClo && q.cloId === slot.targetCloId)
  const cloLocked = cloFixed || busy
  const pinnedBloom = slot.bloomLevel ?? null
  const availableBloomOptions = pinnedBloom ? [pinnedBloom] : bloomOptions
  const bloomFixed = readOnly || Boolean(pinnedBloom && q.bloomLevel === pinnedBloom)
  const bloomLocked = bloomFixed || busy
  async function upload(file?: File) {
    if (!file || !canEditImage || busy || isUploadingRef.current) return
    const normalizedType = file.type.toLowerCase()
    if (
      !['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(normalizedType) ||
      file.size > 5 * 1024 * 1024
    ) {
      setImageError('Chọn ảnh PNG, JPG hoặc WebP, tối đa 5 MB.')
      if (fileRef.current) fileRef.current.value = ''
      return
    }
    isUploadingRef.current = true
    onUploading(true)
    setImageError('')
    try {
      const result = await questionService.uploadQuestionImage(file)
      update({ imageUrl: result.imageUrl })
    } catch (failure) {
      setImageError(preparationError(failure))
    } finally {
      isUploadingRef.current = false
      onUploading(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }
  function handleImagePaste(event: ClipboardEvent<HTMLElement>) {
    if (!canEditImage || busy || isUploadingRef.current) return
    const file = extractClipboardImageFile(event)
    if (!file) return
    event.preventDefault()
    void upload(file)
  }
  useDocumentImagePaste(canEditImage && slot.step === 1 && !busy, pasteScopeRef, (file) => {
    void upload(file)
  })
  const total = q.rubric.criteria.reduce((sum, c) => sum + (Number.isFinite(c.maxScore) ? c.maxScore : 0), 0)
  const isRubricExact = Math.abs(total - 10) < 0.001
  const allCriteriaScoresValid = q.rubric.criteria.every(
    (c) => Number.isFinite(c.maxScore) && c.maxScore >= 0.01 && c.maxScore <= 10,
  )
  const isRubricHealthy = isRubricExact && allCriteriaScoresValid
  const rubricDiff = Number((total - 10).toFixed(2))
  const rubricDeltaLabel =
    rubricDiff > 0
      ? `Dư ${rubricDiff.toFixed(2)} đ`
      : `Thiếu ${Math.abs(rubricDiff).toFixed(2)} đ`
  const distributePaperRubricEvenly = () => {
    if (readOnly || q.rubric.criteria.length === 0) return
    const baseCents = Math.floor(1000 / q.rubric.criteria.length)
    const remainder = 1000 % q.rubric.criteria.length
    update({
      rubric: {
        ...q.rubric,
        criteria: q.rubric.criteria.map((c, idx) => {
          const score = (baseCents + (idx < remainder ? 1 : 0)) / 100
          return {
            ...c,
            maxScore: score,
            weight: roundWeight(score),
          }
        }),
      },
    })
  }
  return (
    <div className="min-w-0 space-y-[10px]">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-bold text-[#0F2854]">Câu {index + 1}</h3>
        {!isEnglishCourse && <QuestionDifficultyBadge difficulty={slot.difficulty} />}
        {slot.questionTypeName && (
          <span className="inline-flex items-center rounded-full border border-[#9EB7D2] bg-[#E7F3FB] px-2.5 py-0.5 text-xs font-bold text-[#1C4D8D]">
            {slot.questionTypeName}
          </span>
        )}
        {!slot.questionTypeName && !archetypeMeta.isSimpleStandard && (
          <span className={ds.infoChip}>{archetypeMeta.shortLabel}</span>
        )}
        {slot.gradingMode && slot.gradingMode !== 'TRANSCRIPT_RUBRIC' && (
          <span className={ds.mutedChip}>{getGradingModeMeta(slot.gradingMode).shortLabel}</span>
        )}
        {!isTextWriting && slot.maxReRecordings != null && (
          <span className={ds.infoChip}>
            Ghi lại {slot.maxReRecordings} lần · {slot.allowRecordingPlayback === false ? 'Không nghe lại' : 'Được nghe lại'}
          </span>
        )}
        {hasSlotMaxAudioPlays && (
          <span className={ds.infoChip}>Audio tối đa {slot.maxAudioPlays} lượt</span>
        )}
        {!archetypeMeta.isSimpleStandard && slot.keepStimulusVisible === false && (
          <span className="inline-flex items-center rounded-full border border-[#efd092] bg-[#fff7e6] px-2.5 py-0.5 text-xs font-bold text-[#94600e]">
            Ẩn ngữ liệu khi trả lời
          </span>
        )}
        {slot.contextSourceGlobalOrderIndex != null && (
          <span className={ds.infoChip}>
            Đối chiếu Câu {slot.contextSourceGlobalOrderIndex}
          </span>
        )}
        {typeof slot.maxPoints === 'number' && (
          <span className={ds.successChip}>Trọng số {slot.maxPoints.toFixed(2)} đ</span>
        )}
        {(readOnly || q.origin === 'ai') && (
          <span className={ds.infoChip}>
            {readOnly ? 'Từ ngân hàng · Chỉ đọc' : 'Nguồn AI · Cần rà soát'}
          </span>
        )}
        {onClear && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {onPickFromBank && (
              <button
                type="button"
                onClick={onPickFromBank}
                disabled={busy}
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl border border-[#4988C4] bg-[#F4FBFD] px-3 text-xs font-bold text-[#1C4D8D] transition-colors enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:opacity-45"
              >
                <BookOpen className="size-3.5" aria-hidden="true" />
                Đổi từ kho
              </button>
            )}
            {onClear && (
              <button
                type="button"
                onClick={onClear}
                disabled={busy}
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl border border-rose-500 bg-[#fff1f2] px-3 text-xs font-bold text-[#b8344b] transition-colors enabled:hover:border-[#b8344b] enabled:hover:bg-[#ffe4e8] focus-visible:outline-2 focus-visible:outline-[#b8344b] disabled:opacity-45"
              >
                <Trash2 className="size-3.5" aria-hidden="true" /> Xóa
              </button>
            )}
          </div>
        )}
      </div>
      <SlotGuidelinesBanner
        sectionTitle={slot.sectionTitle}
        sectionScoringRuleNotes={slot.sectionScoringRuleNotes}
        sectionAuthoringGuidelineNotes={slot.sectionAuthoringGuidelineNotes}
        slotScoringRuleNotes={slot.slotScoringRuleNotes}
        slotAuthoringGuidelineNotes={slot.slotAuthoringGuidelineNotes}
      />
      {!hideStepTwoRubric && (
        <TwoStepProgress
          label={`Tiến độ soạn câu ${index + 1}`}
          step={effectiveStep}
          steps={[
            { id: 1, title: 'Nội dung' },
            { id: 2, title: 'Barem rubric' },
          ]}
          disabled={busy}
          canAdvance
          onStepChange={onStep}
        />
      )}
      <fieldset disabled={busy} className="min-w-0 space-y-[10px] disabled:opacity-70">
        {readOnly && (!archetypeMeta.isSimpleStandard || showAudioField || showSubItemsEditor || showWritingConfig) && (
          <div className="flex items-start gap-2 rounded-xl border border-[#CBD8E6] bg-[#F4FBFD] px-3 py-2 text-xs text-[#1E3A5F]">
            <Lock className="mt-0.5 size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
            <span>
              <strong>Khóa cứng câu hỏi Ngân hàng:</strong> Ngữ liệu, tệp âm thanh, danh sách câu
              hỏi con và Barem Rubric chỉ đọc. Nếu muốn chỉnh sửa, hãy xóa khỏi vị trí này để soạn
              thủ công.
            </span>
          </div>
        )}
        {effectiveStep === 1 ? (
          <>
            {!isEnglishCourse && (
            <div
              className={cn(
                'grid min-w-0 gap-2 rounded-2xl border border-[#9EB7D2] bg-white p-[16px] sm:grid-cols-[minmax(0,7fr)_minmax(0,3fr)]',
                ds.panelShadow,
              )}
            >
              <div className="min-w-0">
                <p className={fieldLabelClass(Boolean(errors.cloId))}>
                  Chuẩn đầu ra (CLO){!readOnly && <RequiredMark />}
                  {slot.targetCloId && requiredCloLabel ? ` · Khóa ${requiredCloLabel}` : ''}
                </p>
                <FilterDropMenu
                  label="CLO của câu hỏi"
                  value={q.cloId}
                  options={cloOptions.map((c) => ({
                    value: c.id,
                    label: `${c.cloCode} — ${c.description}`,
                  }))}
                  onChange={(value) => update({ cloId: value })}
                  disabled={cloLocked}
                  className="mt-1.5 w-full"
                  wrapOptions
                  invalid={Boolean(errors.cloId)}
                  menuMinWidth={0}
                />
                <FieldError message={errors.cloId} />
              </div>
              <div className="min-w-0">
                <p className={fieldLabelClass(Boolean(errors.bloomLevel))}>
                  Bloom của câu hỏi{!readOnly && <RequiredMark />}
                </p>
                {bloomFixed ? (
                  <div
                    role="note"
                    aria-label={`Bloom câu hỏi: ${q.bloomLevel || '—'} (cố định)`}
                    className="mt-1.5 flex h-10 w-full min-w-0 items-center gap-2 rounded-xl border border-[#4988C4]/45 bg-[#F4F8FC] px-3.5 text-sm font-medium text-[#1E3A5F]"
                  >
                    <Lock className="size-3.5 shrink-0 text-[#4A6788]" aria-hidden="true" />
                    <span className="truncate">{q.bloomLevel || '—'}</span>
                  </div>
                ) : (
                  <FilterDropMenu
                    invalid={Boolean(errors.bloomLevel)}
                    label="Bloom câu hỏi"
                    value={q.bloomLevel}
                    options={availableBloomOptions.map((value) => ({ value, label: value }))}
                    onChange={(value) => update({ bloomLevel: value as BloomLevel })}
                    disabled={bloomLocked}
                    className="mt-1.5 w-full"
                    menuMinWidth={0}
                  />
                )}
                <FieldError message={errors.bloomLevel} />
              </div>
            </div>
            )}
            <section
              ref={pasteScopeRef}
              onPaste={handleImagePaste}
              className={cn(
                'min-w-0 space-y-[10px] rounded-2xl border border-[#9EB7D2] bg-white p-[16px]',
                ds.panelShadow,
              )}
            >
              <label className="block min-w-0">
                <span className={fieldLabelClass(Boolean(errors.title))}>Tiêu đề{!readOnly && <RequiredMark />}</span>
                <input
                  className={cn(
                    'mt-1.5 min-h-11 w-full max-w-full min-w-0 rounded-xl border border-[#4988C4] bg-white px-3 text-sm text-[#0F2854] transition outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30',
                    errors.title && fieldInvalidClass,
                  )}
                  aria-invalid={Boolean(errors.title)}
                  onBlur={() => touch('title')}
                  value={q.title}
                  readOnly={readOnly}
                  maxLength={300}
                  placeholder="Tên ngắn gọn giúp nhận diện câu hỏi"
                  onChange={(e) => update({ title: e.target.value })}
                />
                <FieldError message={errors.title} />
              </label>
              {isClozeArchetype ? (
                <ClozePassagesEditor
                  freeform={!cloze}
                  passages={cloze ?? 1}
                  total={
                    cloze
                      ? slotMinItems > 0
                        ? slotMinItems
                        : Math.max(q.items?.length ?? 0, 1)
                      : Math.max(q.items?.length ?? 0, 1)
                  }
                  content={q.content}
                  items={q.items ?? []}
                  disabled={busy || readOnly}
                  error={errors.content ?? errors.items}
                  onChange={(content, items) => {
                    touch('content')
                    touch('items')
                    update({
                      content,
                      items,
                      ...(items.length > 0 || /Keys?\s*:/i.test(q.sampleAnswer)
                        ? { sampleAnswer: synthesizeClozeSampleAnswer(q.sampleAnswer, items) }
                        : {}),
                    })
                  }}
                />
              ) : <>
              <TextareaField
                label={<>{resolvedArchetype === 'AI_ROLEPLAY' ? 'Tình huống dành cho sinh viên'
                  : resolvedArchetype === 'STIMULUS_MULTI_ORAL' && hasSlotMaxAudioPlays ? 'Thông báo hiển thị cho sinh viên'
                  : resolvedArchetype === 'STIMULUS_MULTI_ORAL' ? 'Nội dung bài đọc'
                  : itemAudio ? 'Mô tả nội bộ (ẩn khi thi)' : 'Nội dung câu hỏi'}{!readOnly && <RequiredMark />}</>}
                labelAction={showTtsPreview && (
                  <button
                    type="button"
                    onClick={() => void handlePreviewTts()}
                    disabled={!isTestingTts && (!q.content.trim() || busy)}
                    className="inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[#4988C4] bg-[#F4FBFD] px-2.5 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {isTestingTts ? (
                      <Square className="size-3.5 fill-current" aria-hidden="true" />
                    ) : (
                      <Volume2 className="size-3.5" aria-hidden="true" />
                    )}
                    {isTestingTts ? 'Dừng nghe thử' : 'Nghe thử TTS'}
                  </button>
                )}
                className="h-[calc(3lh+1.25rem+2px)] min-h-0 resize-none overflow-y-auto"
                onBlur={() => touch('content')}
                value={q.content}
                readOnly={readOnly}
                rows={3}
                placeholder="Viết đầy đủ yêu cầu mà sinh viên cần trình bày..."
                onChange={(e) => update({ content: e.target.value })}
                error={errors.content}
              />
              {showTtsPreview && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-[#1E3A5F]">
                    Mẹo đọc TTS: bọc{' '}
                    <code className="rounded bg-[#E7F3FB] px-1 font-mono text-[11px] text-[#0F2854]">
                      **từ khóa**
                    </code>{' '}
                    để AI nhấn giọng, dùng{' '}
                    <code className="rounded bg-[#E7F3FB] px-1 font-mono text-[11px] text-[#0F2854]">
                      ||
                    </code>{' '}
                    để ngắt nhịp ngắn
                  </p>
                </div>
              )}
              </>}
              <div className="grid min-w-0 gap-y-[10px] [&>*]:min-w-0">
              {showImageSection && (canEditImage || q.imageUrl || !readOnly) && (
              <div className={cn('space-y-[10px] rounded-xl border border-[#9EB7D2] bg-[#F8FBFE] p-3.5',
                (imageError || errors.imageUrl) && fieldInvalidClass)}>
                <div className="flex min-h-7 flex-wrap items-center justify-between gap-2 border-b border-[#DCE8F2] pb-2">
                  <div className="flex items-center gap-1.5">
                    <ImagePlus className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                    <span className={fieldLabelClass(Boolean(imageError || errors.imageUrl))}>Tệp hình ảnh</span>
                  </div>
                  <span className={ds.mutedChip}>{readOnly ? 'Chỉ xem' : 'Tùy chọn'}</span>
                </div>
              {q.imageUrl && (
                <QuestionImage
                  previewOnly
                  imageUrl={q.imageUrl}
                  imageAlt={q.imageDescription || 'Ảnh câu hỏi'}
                />
              )}
              {canEditImage ? (
                <div className="space-y-2">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    aria-label="Chọn tệp hình ảnh"
                    onChange={(e) => void upload(e.target.files?.[0])}
                  />
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                    <span className="break-words text-xs text-[#1E3A5F]">
                      {q.imageUrl ? 'Đã đính kèm ảnh' : 'PNG, JPG, WebP · Tối đa 5 MB · Có thể dán ảnh'}
                    </span>
                    <div className="order-first flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      className={cn(ds.outlineButton, 'h-8 rounded-lg px-2.5 text-xs')}
                      onClick={() => fileRef.current?.click()}
                    >
                      <ImagePlus className="size-4" />
                      {q.imageUrl ? 'Đổi ảnh' : 'Thêm ảnh'}
                    </button>
                    {q.imageUrl && (
                      <button
                        type="button"
                        className={cn(ds.dangerOutlineButton, 'h-8 rounded-lg px-2.5 text-xs')}
                        onClick={() => update({ imageUrl: '', imageDescription: '' })}
                      >
                        Bỏ ảnh
                      </button>
                    )}
                    </div>
                  </div>
                  <FieldError message={imageError || errors.imageUrl} />
                </div>
              ) : (
                !readOnly && (
                  <div className="space-y-2">
                    <p className="text-xs text-[#1E3A5F]">
                      {isEnglishCourse && q.origin !== 'ai'
                        ? 'Môn Tiếng Anh không đính kèm thêm ảnh mới (bấm Bỏ ảnh nếu muốn gỡ ảnh cũ).'
                        : 'Câu hỏi nguồn AI không hỗ trợ đính kèm hình ảnh.'}
                    </p>
                    {(q.imageUrl || q.imageDescription) && (
                      <button
                        type="button"
                        className={ds.outlineButton}
                        onClick={() => update({ imageUrl: '', imageDescription: '' })}
                      >
                        Bỏ ảnh
                      </button>
                    )}
                    <FieldError message={errors.imageUrl} />
                  </div>
                )
              )}
              {q.imageUrl && (canEditImage || readOnly) && (
                <TextareaField
                  label="Mô tả ảnh"
                  className="h-[calc(2lh+1.25rem+2px)] min-h-0 resize-none overflow-y-auto"
                  value={q.imageDescription}
                  readOnly={readOnly}
                  maxLength={2000}
                  rows={2}
                  placeholder="Mô tả nội dung trong ảnh"
                  onBlur={() => touch('imageDescription')}
                  onChange={(e) => update({ imageDescription: e.target.value })}
                  error={errors.imageDescription}
                />
              )}
              </div>
              )}
              {!itemAudio && showAudioField && (
                <QuestionAudioStimulusField
                  courseId={courseId}
                  questionId={q.id}
                  audioObjectKey={q.audioObjectKey ?? null}
                  initialPreviewUrl={q.audioPreviewUrl ?? null}
                  required={requiresAudio}
                  maxAudioPlays={slot.maxAudioPlays ?? null}
                  readOnly={readOnly}
                  disabled={busy}
                  error={errors.audioObjectKey}
                  onUploading={onUploading}
                  onChange={({ audioObjectKey, previewUrl }) => {
                    touch('audioObjectKey')
                    update({
                      audioObjectKey,
                      audioPreviewUrl: previewUrl ?? null,
                      hasAudio: Boolean(audioObjectKey),
                    })
                  }}
                />
              )}
              </div>
              <PaperPresentationFields slot={slot} disabled={busy||readOnly} error={errors.authoringConfig}
               onChange={json=>update({authoringConfigJson:json})}/>
              {isClozeArchetype ? null : showSubItemsEditor && (
                <QuestionSubItemsEditor
                  items={q.items ?? []}
                  groups={slot.itemGroups}
                  itemAudio={itemAudio}
                  minItems={slotMinItems}
                  maxItems={slotMaxItems}
                  slotMaxPoints={slot.maxPoints ?? null}
                  readOnly={readOnly}
                  disabled={busy}
                  supportsItemAudio={itemAudio || resolvedArchetype === 'STIMULUS_MULTI_ORAL'}
                  courseId={courseId}
                  courseCode={courseCode}
                  academicProgramCode={academicProgramCode}
                  questionId={q.id ?? null}
                  onUploading={onUploading}
                  errors={errors}
                  onChange={(nextItems) => {
                    touch('items')
                    update({ items: nextItems })
                  }}
                />
              )}
              {showWritingConfig && (
                <div className="space-y-[10px] rounded-xl border border-[#9EB7D2] bg-[#F8FBFE] p-3">
                  <p className={fieldLabelClass(Boolean(errors.authoringConfig))}>
                    Giới hạn số từ bài viết (tùy chọn)
                  </p>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block min-w-0">
                      <span className="text-xs font-semibold text-[#1E3A5F]">
                        Số từ tối thiểu (minWords)
                      </span>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={minWordsValue}
                        readOnly={readOnly}
                        disabled={busy || readOnly}
                        aria-label="Số từ tối thiểu"
                        placeholder="Ví dụ: 150"
                        onBlur={() => touch('authoringConfig')}
                        onKeyDown={(e) => {
                          if (BLOCKED_INTEGER_KEYS.has(e.key)) e.preventDefault()
                        }}
                        onChange={(e) => {
                          const nextRaw = e.target.value.trim()
                          if (!NON_NEGATIVE_INT_PATTERN.test(nextRaw)) return
                          update({
                            authoringConfigJson: mergeWordLimits(q.authoringConfigJson,buildWritingConfigJson(nextRaw, maxWordsValue)),
                          })
                        }}
                        className={cn(
                          'mt-1 min-h-9 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-xs text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:bg-[#F4F8FC]',
                          errors.authoringConfig && fieldInvalidClass,
                        )}
                      />
                    </label>
                    <label className="block min-w-0">
                      <span className="text-xs font-semibold text-[#1E3A5F]">
                        Số từ tối đa (maxWords)
                      </span>
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={maxWordsValue}
                        readOnly={readOnly}
                        disabled={busy || readOnly}
                        aria-label="Số từ tối đa"
                        placeholder="Ví dụ: 300"
                        onBlur={() => touch('authoringConfig')}
                        onKeyDown={(e) => {
                          if (BLOCKED_INTEGER_KEYS.has(e.key)) e.preventDefault()
                        }}
                        onChange={(e) => {
                          const nextRaw = e.target.value.trim()
                          if (!NON_NEGATIVE_INT_PATTERN.test(nextRaw)) return
                          update({
                            authoringConfigJson: mergeWordLimits(q.authoringConfigJson,buildWritingConfigJson(minWordsValue, nextRaw)),
                          })
                        }}
                        className={cn(
                          'mt-1 min-h-9 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-xs text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30 disabled:bg-[#F4F8FC]',
                          errors.authoringConfig && fieldInvalidClass,
                        )}
                      />
                    </label>
                  </div>
                  <FieldError message={errors.authoringConfig} />
                </div>
              )}
              {isClozeArchetype ? (
                <div className="space-y-2">
                  <div className="rounded-xl border border-[#CBD8E6] bg-[#F4FBFD] px-3 py-2 text-xs text-[#1E3A5F]">
                    <strong className="text-[#0F2854]">Đáp án chấm phát âm tự động:</strong>{' '}
                    {(q.items?.length ?? 0) > 0
                      ? `Hệ thống tự trích ${(q.items ?? []).length} từ khuyết (${(q.items ?? []).map((it, idx) => `(${idx + 1}) ${it.promptText}`).join(', ')}) làm khóa chấm Azure Speech & hậu kiểm — không cần nhập đáp án mẫu hay Barem Rubric.`
                      : 'Bôi đen ít nhất 1 từ trong đoạn văn ở trên để hệ thống tự sinh danh sách từ mục tiêu.'}
                  </div>
                  {(q.items?.length ?? 0) === 0 && (
                    <details className="rounded-xl border border-[#DCE8F2] bg-[#F8FBFE] px-3 py-2">
                      <summary className="cursor-pointer text-xs font-semibold text-[#1C4D8D]">
                        Đáp án mẫu (tùy chọn — tự động sinh khi bôi đen từ khuyết)
                      </summary>
                      <textarea
                        rows={2}
                        value={q.sampleAnswer}
                        readOnly={readOnly}
                        onChange={(e) => update({ sampleAnswer: e.target.value })}
                        placeholder="Chỉ cần nhập nếu không bôi đen từ khuyết ở trên..."
                        onBlur={() => touch('sampleAnswer')}
                        aria-label="Đáp án mẫu"
                        aria-invalid={Boolean(errors.sampleAnswer)}
                        className={cn(
                          'mt-2 w-full max-w-full min-w-0 resize-none rounded-xl border border-[#4988C4] bg-white px-3 py-2 text-xs leading-relaxed text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30',
                          errors.sampleAnswer && fieldInvalidClass,
                        )}
                      />
                      <FieldError message={errors.sampleAnswer} />
                    </details>
                  )}
                </div>
              ) : (
              <label className="block min-w-0">
                <span
                  className={cn(
                    'flex items-center justify-between gap-3',
                    fieldLabelClass(Boolean(errors.sampleAnswer)),
                  )}
                >
                  <span>Đáp án mẫu{!readOnly && <RequiredMark />}</span>
                  <span
                    className={cn(
                      'normal-case',
                      q.sampleAnswer.trim().length >= 50 ? 'text-[#0f765b]' : 'text-[#b03a46]',
                    )}
                  >
                    {q.sampleAnswer.trim().length}/50 ký tự tối thiểu
                  </span>
                </span>
                <textarea
                  rows={3}
                  value={q.sampleAnswer}
                  readOnly={readOnly}
                  onChange={(e) => update({ sampleAnswer: e.target.value })}
                  placeholder="Câu trả lời chuẩn mực dùng làm mốc chấm..."
                  onBlur={() => touch('sampleAnswer')}
                  aria-label="Đáp án mẫu"
                  aria-invalid={Boolean(errors.sampleAnswer)}
                  className={cn(
                    'mt-1.5 h-[calc(3lh+1.25rem+2px)] w-full max-w-full min-w-0 resize-none overflow-y-auto rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-sm leading-relaxed text-[#0F2854] placeholder:text-[#27476E] transition outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30',
                    errors.sampleAnswer && fieldInvalidClass,
                  )}
                />
                <FieldError message={errors.sampleAnswer} />
              </label>
              )}
              {!isEnglishCourse && !isClozeArchetype && (
              <details className="min-w-0">
                <summary className="cursor-pointer text-sm font-semibold text-[#0F2854]">
                  Ý chính (tùy chọn)
                </summary>
                <textarea
                  aria-label="Ý chính, mỗi dòng một ý"
                  rows={3}
                  value={q.keyPoints.join('\n')}
                  readOnly={readOnly}
                  onChange={(e) => update({ keyPoints: e.target.value.split('\n') })}
                  placeholder={'Khái niệm trọng tâm\nLập luận cần có\nVí dụ hoặc tình huống'}
                  className="mt-1.5 h-[calc(3lh+1.25rem+2px)] w-full max-w-full min-w-0 resize-none overflow-y-auto rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-sm leading-relaxed text-[#0F2854] transition outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30"
                />
              </details>
              )}
              {hasLockedBlueprintRubric && slot.blueprintRubric && (
                <details key={slot.structureSlotId} className="group/rubric min-w-0 overflow-hidden rounded-xl border border-[#9EB7D2] bg-white">
                  <summary className="flex cursor-pointer list-none items-center gap-2.5 bg-[#F4FBFD] px-3 py-2.5 text-sm text-[#0F2854] hover:bg-[#E7F3FB] [&::-webkit-details-marker]:hidden">
                    <Lock className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold">
                        {slot.hasSlotRubric ? 'Tiêu chí chấm riêng của câu' : 'Tiêu chí chấm chung của phần'}
                      </span>
                      <span className="block truncate text-xs text-[#49698C]" title={slot.blueprintRubric.name}>
                        {slot.blueprintRubric.name}
                      </span>
                    </span>
                    <span className={ds.successChip}>
                      {slot.blueprintRubric.criteria.length} tiêu chí · 10.00 đ
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-[#1C4D8D] transition-transform group-open/rubric:rotate-90" aria-hidden="true" />
                  </summary>
                  <div className="space-y-2 border-t border-[#D4E2F0] p-3 text-sm text-[#1E3A5F]">
                    <p className="text-xs leading-5 text-[#49698C]">
                      Tiêu chí do trưởng bộ môn thiết lập và tự động áp dụng cho câu hỏi này.
                    </p>
                    {slot.blueprintRubric.criteria.map((c, cIdx) => (
                      <div key={cIdx} className="rounded-lg border border-[#DCE8F2] bg-white px-2.5 py-1.5">
                        <div className="flex items-center justify-between gap-2 font-semibold text-[#0F2854]">
                          <span>{c.criterionName}</span>
                          <span className="font-mono text-[#1C4D8D]">{c.maxScore.toFixed(2)} đ</span>
                        </div>
                        {c.description && <p className="mt-0.5 text-[11px] text-[#49698C]">{c.description}</p>}
                        {c.bandDescriptors && c.bandDescriptors.length > 0 && (
                          <details className="mt-1">
                            <summary className="cursor-pointer text-[11px] font-semibold text-[#1C4D8D]">
                              Xem mô tả mức Band ({c.bandDescriptors.length} mức)
                            </summary>
                            <div className="mt-1 space-y-1 pl-2 text-[11px]">
                              {c.bandDescriptors.map((b, bIdx) => (
                                <p key={bIdx}>
                                  <strong className="font-mono text-[#0F2854]">Band {b.band}:</strong> {b.descriptor}
                                </p>
                              ))}
                            </div>
                          </details>
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </section>
            {!hideStepTwoRubric && (
            <div className="mt-0! flex justify-end">
              <button
                type="button"
                onClick={() => onStep(2)}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg text-sm font-bold text-[#1C4D8D] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
              >
                Barem <ArrowRight className="size-4" aria-hidden="true" />
              </button>
            </div>
            )}
          </>
        ) : (
          <>
            <details className="group min-w-0 overflow-hidden rounded-xl border border-[#c4d8ec] bg-white">
              <summary className="flex cursor-pointer list-none items-center gap-2.5 px-3 py-2 text-sm font-semibold text-[#0F2854] hover:bg-[#f4faff] [&::-webkit-details-marker]:hidden">
                <FilePenLine className="size-4 shrink-0 text-[#1C4D8D]" />
                <span className="flex-1">Xem câu hỏi</span>
                <ChevronRight className="size-4 shrink-0 text-[#1C4D8D] group-open:rotate-90" />
              </summary>
              <div className="space-y-1 border-t border-[#c4d8ec] p-3 [overflow-wrap:anywhere]">
                <h3 className="text-sm font-bold text-[#0F2854]">{q.title}</h3>
                <p className="text-sm whitespace-pre-wrap text-[#0F2854]">{q.content}</p>
                <QuestionImage
                  imageUrl={q.imageUrl}
                  imageAlt={q.imageDescription || 'Ảnh câu hỏi'}
                />
                <div className="space-y-1 rounded-lg bg-[#E7F3FB] p-2.5">
                  <h4 className="text-xs font-bold text-[#0F2854]">Đáp án mẫu</h4>
                  <p className="text-sm whitespace-pre-wrap text-[#0F2854]">{q.sampleAnswer}</p>
                </div>
                {(q.items?.length ?? 0) > 0 && (
                  <div className="space-y-1 rounded-lg border border-[#CBD8E6] bg-[#F8FBFD] p-2.5">
                    <h4 className="text-xs font-bold text-[#0F2854]">
                      Câu hỏi con ({q.items?.length})
                    </h4>
                    <ol className="list-decimal space-y-1 pl-4 text-xs text-[#1E3A5F]">
                      {(q.items ?? []).map((item, itemIdx) => (
                        <li key={item.id ?? item.localId ?? itemIdx}>
                          <strong className="text-[#0F2854]">{item.promptText}</strong> (trọng số{' '}
                          {item.internalWeight})
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            </details>
            <section
              className={cn(
                'min-w-0 space-y-[10px] rounded-2xl border-2 bg-white p-3.5',
                isRubricHealthy ? 'border-[#8bd6bd]' : 'border-[#c2415b]',
                ds.panelShadow,
              )}
            >
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-[#0F2854] sm:text-base">
                    Tiêu chí chấm điểm
                  </h4>
                  <p className="mt-0.5 text-xs text-[#1E3A5F]">
                    Tối thiểu hai tiêu chí, tổng điểm bằng 10.00.
                  </p>
                </div>
                <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold tabular-nums',
                      isRubricHealthy
                        ? 'border-[#8bd6bd] bg-[#eaf9f4] text-[#14765c]'
                        : 'border-[#c2415b] bg-[#fff0f1] text-[#9f1239]',
                    )}
                  >
                    {isRubricHealthy ? (
                      <Check className="size-3" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="size-3" aria-hidden="true" />
                    )}
                    {total.toFixed(2)} / 10.00 điểm
                    {!isRubricExact && ` · ${rubricDeltaLabel}`}
                  </span>
                  {!readOnly && !isRubricHealthy && q.rubric.criteria.length > 0 && (
                    <button
                      type="button"
                      onClick={distributePaperRubricEvenly}
                      className="inline-flex min-h-9 items-center justify-center rounded-xl border border-[#c2415b] bg-[#fff1f3] px-3 text-xs font-bold text-[#9f1239] transition-colors hover:bg-[#fdecec]"
                    >
                      Chia đều 10.00 đ
                    </button>
                  )}
                  {!readOnly && (
                    <button
                      type="button"
                      className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-[#4988C4] bg-[#4988C4]/16 px-3 text-xs font-bold text-[#1E3A5F] transition duration-200 hover:-translate-y-0.5 hover:bg-[#f0f4fb] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] enabled:hover:border-[#1C4D8D] motion-reduce:transform-none"
                      onClick={() =>
                        update({
                          rubric: {
                            ...q.rubric,
                            criteria: [
                              ...q.rubric.criteria,
                              {
                                criterionName: '',
                                description: '',
                                maxScore: 0,
                                weight: 0,
                                bloomLevel: q.bloomLevel,
                                orderIndex: q.rubric.criteria.length + 1,
                              },
                            ],
                          },
                        })
                      }
                    >
                      <Plus className="size-4" />
                      Thêm tiêu chí
                    </button>
                  )}
                </div>
              </div>
              {!isRubricHealthy && (
                <div className="flex items-start gap-2 rounded-xl border border-[#c2415b] bg-[#fff1f3] px-3.5 py-2.5 text-xs font-semibold text-[#9f1239]">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    {!isRubricExact ? (
                      <>
                        Tổng điểm các tiêu chí đang lệch (<strong>{rubricDeltaLabel}</strong>). Các ô{' '}
                        <strong>Điểm</strong> đã được đánh dấu đỏ để bạn chỉnh về đúng{' '}
                        <strong>10.00</strong>
                        {!readOnly ? ' hoặc bấm Chia đều 10.00 đ.' : '.'}
                      </>
                    ) : (
                      <>
                        Có tiêu chí đang có điểm không hợp lệ (cần từ 0.01 đến 10.00). Hãy chỉnh ô{' '}
                        <strong>Điểm</strong> được đánh dấu đỏ
                        {!readOnly ? ' hoặc bấm Chia đều 10.00 đ.' : '.'}
                      </>
                    )}
                  </span>
                </div>
              )}
              <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                <label className="block min-w-0">
                  <span className={fieldLabelClass(Boolean(errors.rubricName))}>Tên rubric{!readOnly && <RequiredMark />}</span>
                  <input
                    className={cn(ds.field, 'mt-1.5 h-10', errors.rubricName && fieldInvalidClass)}
                    value={q.rubric.name}
                    onBlur={() => touch('rubricName')}
                    aria-invalid={Boolean(errors.rubricName)}
                    readOnly={readOnly}
                    maxLength={200}
                    placeholder="Ví dụ: Rubric đánh giá kiến trúc"
                    onChange={(e) => update({ rubric: { ...q.rubric, name: e.target.value } })}
                  />
                  <FieldError message={errors.rubricName} />
                </label>
                <label className="block min-w-0">
                  <span className={fieldLabelClass(false)}>Mô tả</span>
                  <input
                    className={cn(ds.field, 'mt-1.5 h-10')}
                    value={q.rubric.description ?? ''}
                    readOnly={readOnly}
                    placeholder="Mục tiêu đánh giá của rubric"
                    onChange={(e) =>
                      update({ rubric: { ...q.rubric, description: e.target.value } })
                    }
                  />
                </label>
              </div>
              {q.rubric.criteria.map((c, i) => {
                const scoreHighlighted =
                  Boolean(errors[`criterion-${i}-score`]) ||
                  !Number.isFinite(c.maxScore) ||
                  c.maxScore < 0.01 ||
                  c.maxScore > 10 ||
                  !isRubricExact
                return (
                <div key={i} className="relative min-w-0">
                  <details
                    open={
                      errors[`criterion-${i}-name`] || scoreHighlighted
                        ? true
                        : undefined
                    }
                    className={cn(
                      'min-w-0 rounded-2xl border bg-white p-3.5',
                      scoreHighlighted ? 'border-[#e58fa1] bg-[#fffafa]' : 'border-[#9EB7D2]',
                    )}
                  >
                    <summary className="cursor-pointer rounded-lg py-1 pr-10 text-sm font-semibold wrap-anywhere text-[#0F2854]">
                      {c.criterionName || `Tiêu chí ${i + 1}`} ·{' '}
                      <span
                        className={cn(
                          'tabular-nums',
                          scoreHighlighted &&
                            'rounded border border-[#c2415b] bg-[#fff1f3] px-1.5 py-0.5 font-extrabold text-[#9f1239]',
                        )}
                      >
                        {Number.isFinite(c.maxScore) ? c.maxScore : '—'} điểm
                      </span>
                    </summary>
                    <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_100px]">
                      <label className="block min-w-0">
                        <span className={fieldLabelClass(Boolean(errors[`criterion-${i}-name`]))}>
                          Tiêu chí {i + 1}{!readOnly && <RequiredMark />}
                        </span>
                        <input
                          className={cn(
                            'mt-1 min-h-10 w-full max-w-full min-w-0 rounded-xl border border-[#4988C4] bg-white px-3 text-xs outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30',
                            errors[`criterion-${i}-name`] && fieldInvalidClass,
                          )}
                          onBlur={() => touch(`criterion-${i}-name`)}
                          aria-invalid={Boolean(errors[`criterion-${i}-name`])}
                          value={c.criterionName}
                          readOnly={readOnly}
                          maxLength={200}
                          placeholder="Tên tiêu chí đánh giá"
                          onChange={(e) =>
                            update({
                              rubric: {
                                ...q.rubric,
                                criteria: q.rubric.criteria.map((x, n) =>
                                  n === i ? { ...x, criterionName: e.target.value } : x,
                                ),
                              },
                            })
                          }
                        />
                        <FieldError message={errors[`criterion-${i}-name`]} />
                      </label>
                      <label className="block min-w-0">
                        <span className={fieldLabelClass(scoreHighlighted)}>
                          Điểm{!readOnly && <RequiredMark />}
                        </span>
                        <input
                          type="number"
                          min={0.01}
                          max={10}
                          step={0.01}
                          className={cn(
                            'mt-1 min-h-10 w-full max-w-full min-w-0 rounded-xl border px-2 text-center font-mono text-sm font-black outline-none',
                            scoreHighlighted
                              ? 'border-[#c2415b] bg-[#fff1f3] text-[#9f1239] ring-2 ring-[#f3bdc9] focus:border-[#be123c]'
                              : 'border-[#4988C4] bg-white focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30',
                          )}
                          aria-invalid={scoreHighlighted}
                          onBlur={() => {
                            const draft = criterionScoreDrafts[i]
                            setCriterionScoreDrafts((prev) => {
                              const next = { ...prev }
                              delete next[i]
                              return next
                            })
                            if (draft !== undefined && !draft.trim()) {
                              update({
                                rubric: {
                                  ...q.rubric,
                                  criteria: q.rubric.criteria.map((x, n) =>
                                    n === i ? { ...x, maxScore: 0, weight: 0 } : x,
                                  ),
                                },
                              })
                            }
                            touch(`criterion-${i}-score`)
                            touch('rubricTotal')
                          }}
                          value={criterionScoreDrafts[i] ?? String(c.maxScore)}
                          readOnly={readOnly}
                          onChange={(e) => {
                            const raw = e.target.value
                            setCriterionScoreDrafts((prev) => ({ ...prev, [i]: raw }))
                            if (!raw.trim()) return
                            const nextScore = Number(raw)
                            if (!Number.isFinite(nextScore)) return
                            update({
                              rubric: {
                                ...q.rubric,
                                criteria: q.rubric.criteria.map((x, n) =>
                                  n === i
                                    ? {
                                        ...x,
                                        maxScore: nextScore,
                                        weight: roundWeight(nextScore),
                                      }
                                    : x,
                                ),
                              },
                            })
                          }}
                        />
                        <FieldError message={errors[`criterion-${i}-score`]} />
                      </label>
                    </div>
                    <label className="mt-3 block min-w-0">
                      <span className="sr-only">Mô tả tiêu chí {i + 1}</span>
                      <textarea
                        rows={2}
                        value={c.description}
                        readOnly={readOnly}
                        placeholder="Mô tả biểu hiện đạt điểm của tiêu chí..."
                        className="w-full max-w-full min-w-0 resize-y rounded-lg border border-[#4988C4] bg-white px-3 py-2 text-xs leading-relaxed outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30"
                        onChange={(e) =>
                          update({
                            rubric: {
                              ...q.rubric,
                              criteria: q.rubric.criteria.map((x, n) =>
                                n === i ? { ...x, description: e.target.value } : x,
                              ),
                            },
                          })
                        }
                      />
                    </label>
                  </details>
                  <div className="absolute top-3 right-3">
                    {!readOnly && (
                      <button
                        type="button"
                        className="flex size-8 items-center justify-center rounded-lg border border-rose-500 bg-red-50 text-red-700 transition-colors focus-visible:outline-2 focus-visible:outline-[#b43d49] enabled:hover:border-red-500 enabled:hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-35"
                        disabled={busy || q.rubric.criteria.length <= 2}
                        aria-label={`Xóa tiêu chí ${i + 1}`}
                        onClick={() =>
                          update({
                            rubric: {
                              ...q.rubric,
                              criteria: q.rubric.criteria.filter((_, n) => n !== i),
                            },
                          })
                        }
                      >
                        <Trash2 className="size-4" />
                      </button>
                    )}
                  </div>
                </div>
                )
              })}
              <FieldError message={errors.criteria} />
              <FieldError message={errors.rubricTotal} />
            </section>
            <div className="mt-0! flex justify-start">
              <button
                type="button"
                onClick={() => onStep(1)}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg text-sm font-bold text-[#1C4D8D] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
              >
                <ArrowLeft className="size-4" aria-hidden="true" /> Nội dung
              </button>
            </div>
          </>
        )}
      </fieldset>
    </div>
  )
}
