import {
  clozeQuestionError,
  mergeWordLimits,
  normalizePresentationConfig,
  presentationGroupsError,
  roleError,
} from '@/lib/paperPresentation'
import { ClozePassagesEditor } from '@/components/official-exams/ClozePassagesEditor'
import { PaperPresentationFields } from '@/components/official-exams/PaperPresentationFields'
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent } from 'react'
import { Check, ImagePlus, LoaderCircle, PencilLine, Plus, RefreshCw, Save, Square, Trash2, Volume2, X } from 'lucide-react'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { QuestionAudioStimulusField } from '@/components/official-exams/QuestionAudioStimulusField'
import {
  QuestionSubItemsEditor,
  type ExamQuestionItemDraft,
} from '@/components/official-exams/QuestionSubItemsEditor'
import { QuestionImage } from '@/components/question/QuestionImage'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import {
  createEmptySubItems,
  mapDtoItemsToDraft,
  serializeQuestionItems,
  synthesizeClozeSampleAnswer,
  validateAuthoringConfigJson,
} from '@/lib/examPaperAuthoring'
import {
  getArchetypeMeta,
  isEnglishCourseCode,
  normalizeQuestionArchetype,
  parseAuthoringConfig,
} from '@/lib/mf04V4Archetypes'
import { isLanguageCourse } from '@/lib/courseLanguage'
import { extractClipboardImageFile, useDocumentImagePaste } from '@/lib/questionImageClipboard'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import {
  hasValidScorePrecision,
  isSafeQuestionImageUrl,
  MAX_IMAGE_DESCRIPTION_LENGTH,
  MAX_IMAGE_URL_LENGTH,
  MAX_QUESTION_TITLE_LENGTH,
  MAX_RUBRIC_NAME_LENGTH,
  roundScore,
  roundWeight,
} from '@/lib/questionValidation'
import { courseCloService } from '@/services/courseClo.service'
import { isPart4Archetype } from '@/utils/inClassShiftPool'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { questionService } from '@/services/question.service'
import { isSpeechPlaybackCancellation, speechService } from '@/services/speech.service'
import type { CourseClo } from '@/types/courseClo.types'
import type { CourseQuestionTypeDto } from '@/types/mf04V3.types'
import type {
  BloomLevel,
  QuestionDetail,
  QuestionDifficulty,
  RubricCriterionDraft,
} from '@/types/rubric.types'

export interface EditQuestionDraftDialogProps {
  open: boolean
  question: QuestionDetail | null
  onClose: () => void
  onSaved: (questionId: string) => void
}

interface CriterionEditItem extends RubricCriterionDraft {
  localId: string
  maxScoreInput: string
}

interface FormFieldErrors {
  title?: string
  cloId?: string
  questionTypeId?: string
  content?: string
  imageUrl?: string
  imageDescription?: string
  audioObjectKey?: string
  authoringConfig?: string
  items?: string
  sampleAnswer?: string
  rubricName?: string
  criteria?: string
  rubricTotal?: string
}

const NON_NEGATIVE_INT_PATTERN = /^\d*$/
const BLOCKED_INTEGER_KEYS = new Set(['-', '+', '.', ',', 'e', 'E'])

function buildWritingWordLimitsJson(minRaw: string, maxRaw: string): string | null {
  const minTrim = minRaw.trim()
  const maxTrim = maxRaw.trim()
  if (!minTrim && !maxTrim) return null
  const config: Record<string, number> = {}
  if (minTrim && /^\d+$/.test(minTrim)) config.minWords = Number(minTrim)
  if (maxTrim && /^\d+$/.test(maxTrim)) config.maxWords = Number(maxTrim)
  return Object.keys(config).length > 0 ? JSON.stringify(config) : null
}

type CriterionFieldErrors = Record<string, { name?: string; score?: string }>

const BLOOM_LEVELS: BloomLevel[] = [
  'Remember',
  'Understand',
  'Apply',
  'Analyze',
  'Evaluate',
  'Create',
]

const DIFFICULTIES: Array<{ value: QuestionDifficulty; label: string }> = [
  { value: 'easy', label: 'Dễ' },
  { value: 'medium', label: 'Trung bình' },
  { value: 'hard', label: 'Khó' },
]

function isUuid(value: string) {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
}

function splitKeyPoints(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function createEmptyCriterion(maxScore = 0, bloomLevel: BloomLevel = 'Apply'): CriterionEditItem {
  return {
    localId: crypto.randomUUID(),
    criterionName: '',
    maxScore,
    maxScoreInput: String(maxScore),
    weight: maxScore / 10,
    bloomLevel,
    description: '',
  }
}

function mapInitialCriteria(question: QuestionDetail): CriterionEditItem[] {
  const mapped = question.rubric.criteria.map((criterion) => {
    const bandDescriptors = criterion.bandDescriptors?.length ? criterion.bandDescriptors : undefined
    const bandDescriptorsJson =
      criterion.bandDescriptorsJson ??
      (bandDescriptors ? JSON.stringify(bandDescriptors) : null)
    return {
      localId: criterion.id || crypto.randomUUID(),
      criterionName: criterion.criterionName,
      maxScore: criterion.maxScore,
      maxScoreInput: String(criterion.maxScore),
      weight: criterion.maxScore / 10,
      bloomLevel: criterion.bloomLevel ?? question.bloomLevel,
      description: criterion.description ?? '',
      ...(bandDescriptors ? { bandDescriptors } : {}),
      ...(bandDescriptorsJson ? { bandDescriptorsJson } : {}),
    }
  })
  if (mapped.length >= 2) return mapped
  if (mapped.length === 1) {
    const remaining = Math.max(0, Math.round((10 - mapped[0].maxScore) * 100) / 100)
    return [...mapped, createEmptyCriterion(remaining, question.bloomLevel)]
  }
  return [
    createEmptyCriterion(5, question.bloomLevel),
    createEmptyCriterion(5, question.bloomLevel),
  ]
}

export function EditQuestionDraftDialog({
  open,
  question,
  onClose,
  onSaved,
}: EditQuestionDraftDialogProps) {
  if (!open || !question) return null

  return (
    <EditQuestionDraftForm
      key={question.id}
      question={question}
      onClose={onClose}
      onSaved={onSaved}
    />
  )
}

function EditQuestionDraftForm({
  question,
  onClose,
  onSaved,
}: {
  question: QuestionDetail
  onClose: () => void
  onSaved: (questionId: string) => void
}) {
  const [title, setTitle] = useState(question.title)
  const [selectedCloId, setSelectedCloId] = useState(question.cloId ?? '')
  const [difficulty, setDifficulty] = useState<QuestionDifficulty>(question.difficulty)
  const [bloomLevel, setBloomLevel] = useState<BloomLevel>(question.bloomLevel)
  const [content, setContent] = useState(question.content)
  const [sampleAnswer, setSampleAnswer] = useState(question.sampleAnswer ?? '')
  const [keyPointsInput, setKeyPointsInput] = useState(question.keyPoints.join('\n'))
  const [rubricName, setRubricName] = useState(question.rubric.name)
  const [rubricDescription, setRubricDescription] = useState(question.rubric.description ?? '')
  const [criteria, setCriteria] = useState<CriterionEditItem[]>(() => mapInitialCriteria(question))
  const [imageUrl, setImageUrl] = useState<string | null>(question.imageUrl ?? null)
  const [imageDescription, setImageDescription] = useState(
    question.imageDescription ?? question.imageAlt ?? '',
  )
  const [clearImage, setClearImage] = useState(false)
  const [isUploadingImage, setIsUploadingImage] = useState(false)
  const [imageError, setImageError] = useState('')
  const [audioObjectKey, setAudioObjectKey] = useState<string | null>(
    question.audioObjectKey ?? null,
  )
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string | null>(null)
  const [isUploadingAudio, setIsUploadingAudio] = useState(false)
  const [subItems, setSubItems] = useState<ExamQuestionItemDraft[]>(() =>
    mapDtoItemsToDraft(question.items),
  )
  const [subItemErrors, setSubItemErrors] = useState<Record<string, string>>({})
  const initialWritingConfig = parseAuthoringConfig(question.authoringConfigJson)
  const [minWordsInput, setMinWordsInput] = useState(
    initialWritingConfig.minWords != null ? String(initialWritingConfig.minWords) : '',
  )
  const [maxWordsInput, setMaxWordsInput] = useState(
    initialWritingConfig.maxWords != null ? String(initialWritingConfig.maxWords) : '',
  )
  const [authoringConfigJson, setAuthoringConfigJson] = useState(question.authoringConfigJson ?? '')
  const isEnglishCourse = isEnglishCourseCode(question.courseCode, question.academicProgramCode)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const pasteScopeRef = useRef<HTMLElement>(null)
  const isUploadingImageRef = useRef(false)
  const isTestingTtsRef = useRef(false)
  const [isTestingTts, setIsTestingTts] = useState(false)
  const isManualSource = (question.source || 'manual').trim().toLowerCase() === 'manual'

  const isOfficialQuestion =
    question.usageScope === 'exam' || question.usageScope === 'official_exam'
  // Câu luyện tập Tiếng Anh cũng phải gắn Loại câu, kể cả câu cũ chưa từng chọn.
  const isExamScope = isOfficialQuestion || isEnglishCourse || Boolean(question.questionTypeId)
  const questionTypeNoun = question.usageScope === 'practice' ? 'Loại câu hỏi' : 'Loại câu hỏi thi thật'
  const [selectedQuestionTypeId, setSelectedQuestionTypeId] = useState(
    question.questionTypeId ?? '',
  )
  const [availableQuestionTypes, setAvailableQuestionTypes] = useState<CourseQuestionTypeDto[]>([])
  const [isLoadingQuestionTypes, setIsLoadingQuestionTypes] = useState(
    () => isExamScope && isUuid(question.courseId),
  )
  const [questionTypeLoadError, setQuestionTypeLoadError] = useState('')

  const [availableClos, setAvailableClos] = useState<CourseClo[]>([])
  const [isLoadingClos, setIsLoadingClos] = useState(() => isUuid(question.courseId))
  const [cloLoadError, setCloLoadError] = useState('')
  const [cloReloadTick, setCloReloadTick] = useState(0)
  const [errors, setErrors] = useState<FormFieldErrors>({})
  const [criterionErrors, setCriterionErrors] = useState<CriterionFieldErrors>({})
  const [isSaving, setIsSaving] = useState(false)
  const savePendingRef = useRef(false)

  useEffect(() => {
    if (!isUuid(question.courseId)) return
    let active = true
    void courseCloService
      .list(question.courseId, true)
      .then((clos) => {
        if (!active) return
        const activeClos = clos.filter((clo) => clo.isActive)
        setAvailableClos(activeClos)
        setCloLoadError('')
        setSelectedCloId((current) => {
          if (current && activeClos.some((clo) => clo.id === current)) return current
          if (question.cloCode) {
            const matched = activeClos.find(
              (clo) => clo.cloCode.trim().toLowerCase() === question.cloCode?.trim().toLowerCase(),
            )
            if (matched) return matched.id
          }
          return current
        })
      })
      .catch((err: unknown) => {
        if (!active) return
        setAvailableClos([])
        setCloLoadError(userMessage(err, 'Không tải được danh sách CLO của môn học.'))
      })
      .finally(() => {
        if (active) setIsLoadingClos(false)
      })

    return () => {
      active = false
    }
  }, [cloReloadTick, question.cloCode, question.courseId])

  useEffect(() => {
    if (!isExamScope || !isUuid(question.courseId)) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setIsLoadingQuestionTypes(true)
      void courseQuestionTypeService
        .list(question.courseId, false, controller.signal)
        .then((items) => {
          if (controller.signal.aborted) return
          const activeItems = items.filter(
            (item) =>
              item.isActive && (question.usageScope !== 'practice' || !isPart4Archetype(item.archetypeCode)),
          )
          setAvailableQuestionTypes(activeItems)
          setQuestionTypeLoadError('')
        })
        .catch((err: unknown) => {
          if (controller.signal.aborted) return
          setAvailableQuestionTypes([])
          setQuestionTypeLoadError(
            userMessage(err, 'Không tải được danh sách Loại câu hỏi thi thật của môn học.'),
          )
        })
        .finally(() => {
          if (!controller.signal.aborted) setIsLoadingQuestionTypes(false)
        })
    }, 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [isExamScope, question.courseId, question.usageScope])

  const questionTypeOptions = useMemo(() => {
    const opts = availableQuestionTypes.map((qt) => {
      const shortLabel = getArchetypeMeta(qt.archetypeCode).shortLabel
      const baseLabel = qt.code ? `${qt.name} (${qt.code})` : qt.name
      return {
        value: qt.id,
        label: `${baseLabel} · ${shortLabel}`,
      }
    })
    if (
      selectedQuestionTypeId &&
      !opts.some((opt) => opt.value === selectedQuestionTypeId)
    ) {
      const baseName = question.questionTypeName || 'Loại câu hỏi hiện tại'
      opts.unshift({
        value: selectedQuestionTypeId,
        label:
          isLoadingQuestionTypes || questionTypeLoadError
            ? baseName
            : `${baseName} (Ngừng hoạt động)`,
      })
    }
    return opts
  }, [
    availableQuestionTypes,
    isLoadingQuestionTypes,
    question.questionTypeName,
    questionTypeLoadError,
    selectedQuestionTypeId,
  ])

  const cloOptions = useMemo(
    () =>
      availableClos.map((clo) => ({
        value: clo.id,
        label: `${clo.cloCode} · ${clo.description}`,
      })),
    [availableClos],
  )

  const selectedQuestionType = useMemo(
    () => availableQuestionTypes.find((qt) => qt.id === selectedQuestionTypeId),
    [availableQuestionTypes, selectedQuestionTypeId],
  )
  const resolvedArchetype = isExamScope
    ? normalizeQuestionArchetype(selectedQuestionType?.archetypeCode ?? question.archetypeCode)
    : 'ORAL_STANDARD'
  const resolvedArchetypeMeta = getArchetypeMeta(resolvedArchetype)
  const supportsAudioStimulus =
    isExamScope &&
    (resolvedArchetype === 'STIMULUS_MULTI_ORAL' || resolvedArchetype === 'ORAL_STANDARD')
  const requiresAudioStimulus = false
  const hasExistingAudio = Boolean(audioObjectKey?.trim())
  const showAudioField = supportsAudioStimulus || (isExamScope && hasExistingAudio)
  const isReadingWordsArchetype = isExamScope && resolvedArchetype === 'ORAL_CLOZE_READ_ALOUD'
  const requiresSubItems =
    isExamScope &&
    (resolvedArchetype === 'STIMULUS_MULTI_ORAL' ||
      resolvedArchetype === 'AUDIO_PROMPT_ORAL' ||
      resolvedArchetype === 'ORAL_CLOZE_READ_ALOUD')
  const showSubItemsEditor = requiresSubItems || (isExamScope && subItems.length > 0)
  const supportsWritingConfig = isExamScope && resolvedArchetype === 'TEXT_WRITING'
  const showWritingConfig =
    supportsWritingConfig ||
    (isExamScope && Boolean(minWordsInput.trim() || maxWordsInput.trim()))
  const showPresentationFields =
    isExamScope &&
    (resolvedArchetype === 'AI_ROLEPLAY' || resolvedArchetype === 'STIMULUS_MULTI_ORAL')
  const showTtsPreview =
    !isReadingWordsArchetype &&
    resolvedArchetype !== 'TEXT_WRITING' &&
    resolvedArchetype !== 'AUDIO_PROMPT_ORAL' &&
    resolvedArchetype !== 'ORAL_REPRODUCTION' &&
    resolvedArchetype !== 'AI_ROLEPLAY' &&
    !(resolvedArchetype === 'STIMULUS_MULTI_ORAL' && hasExistingAudio)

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
    const text = content.trim()
    if (!text) return
    isTestingTtsRef.current = true
    setIsTestingTts(true)
    try {
      await speechService.speak(text, {
        preferExpressive: true,
        stylePrompt: isLanguageCourse(question.courseCode, question.academicProgramCode)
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

  const totalRubricScore = useMemo(
    () =>
      criteria.reduce(
        (sum, item) => sum + (Number.isFinite(item.maxScore) ? item.maxScore : 0),
        0,
      ),
    [criteria],
  )
  const rubricIsValid = Math.abs(totalRubricScore - 10) < 0.001
  const sampleAnswerIsValid = sampleAnswer.trim().length >= 50

  const clearFieldError = (...keys: Array<keyof FormFieldErrors>) => {
    setErrors((current) => {
      if (!keys.some((key) => current[key])) return current
      const next = { ...current }
      for (const key of keys) delete next[key]
      return next
    })
  }

  const clearCriterionError = (localId: string, key: 'name' | 'score') => {
    setCriterionErrors((current) => {
      if (!current[localId]?.[key]) return current
      const next = { ...current, [localId]: { ...current[localId] } }
      delete next[localId][key]
      return next
    })
  }

  const updateCriterion = <Key extends keyof CriterionEditItem>(
    localId: string,
    key: Key,
    value: CriterionEditItem[Key],
  ) => {
    if (key === 'criterionName') clearCriterionError(localId, 'name')
    if (key === 'maxScore' || key === 'maxScoreInput') {
      clearCriterionError(localId, 'score')
      clearFieldError('rubricTotal')
    }
    setCriteria((current) =>
      current.map((item) => {
        if (item.localId !== localId) return item
        const next = { ...item, [key]: value }
        if (key === 'maxScore') {
          const parsed = Number(value)
          next.weight = Number.isFinite(parsed) ? parsed / 10 : 0
        }
        return next
      }),
    )
  }

  const updateCriterionScore = (localId: string, rawValue: string) => {
    clearCriterionError(localId, 'score')
    clearFieldError('rubricTotal')
    const trimmed = rawValue.trim()
    const parsed = trimmed === '' ? Number.NaN : Number(trimmed)
    setCriteria((current) =>
      current.map((item) => {
        if (item.localId !== localId) return item
        return {
          ...item,
          maxScoreInput: rawValue,
          maxScore: parsed,
          weight: Number.isFinite(parsed) ? parsed / 10 : 0,
        }
      }),
    )
  }

  const addCriterion = () => {
    clearFieldError('criteria', 'rubricTotal')
    setCriteria((current) => [...current, createEmptyCriterion(0, bloomLevel)])
  }

  const removeCriterion = (localId: string) => {
    clearFieldError('rubricTotal')
    setCriteria((current) =>
      current.length <= 2 ? current : current.filter((item) => item.localId !== localId),
    )
  }

  const uploadImageFile = async (file: File) => {
    if (!isManualSource || isSaving || isUploadingImage || isUploadingImageRef.current) return

    if (file.size > 5 * 1024 * 1024) {
      setImageError('Kích thước tệp vượt quá 5 MB. Vui lòng chọn ảnh nhỏ hơn.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    const validTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
    if (!validTypes.includes(file.type.toLowerCase())) {
      setImageError('Định dạng tệp không được hỗ trợ. Chỉ chấp nhận PNG, JPG hoặc WebP.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    isUploadingImageRef.current = true
    setIsUploadingImage(true)
    setImageError('')
    try {
      const uploaded = await questionService.uploadQuestionImage(file, imageDescription)
      setImageUrl(uploaded.imageUrl)
      setClearImage(false)
      clearFieldError('imageUrl')
      toast.success('Đã tải ảnh câu hỏi lên.')
    } catch (uploadError) {
      setImageError(userMessage(uploadError, 'Không thể tải hình ảnh lên.'))
    } finally {
      isUploadingImageRef.current = false
      setIsUploadingImage(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleImageFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    await uploadImageFile(file)
  }

  const handleImagePaste = (event: ClipboardEvent<HTMLElement>) => {
    if (isEnglishCourse || !isManualSource || isSaving || isUploadingImage || isUploadingImageRef.current) return
    const file = extractClipboardImageFile(event)
    if (!file) return
    event.preventDefault()
    void uploadImageFile(file)
  }

  useDocumentImagePaste(
    !isEnglishCourse && isManualSource && !isSaving && !isUploadingImage,
    pasteScopeRef,
    (file) => {
      void uploadImageFile(file)
    },
  )

  const handleRemoveImage = () => {
    setImageUrl(null)
    setImageDescription('')
    setClearImage(true)
    setImageError('')
    clearFieldError('imageUrl', 'imageDescription')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const validateForm = () => {
    const nextErrors: FormFieldErrors = {}
    const nextCriterionErrors: CriterionFieldErrors = {}
    const nextSubItemErrors: Record<string, string> = {}
    const canSaveIncompleteSubItems =
      isExamScope &&
      (resolvedArchetype === 'STIMULUS_MULTI_ORAL' || resolvedArchetype === 'ORAL_CLOZE_READ_ALOUD')
    const hasSubItemInput = (item: (typeof subItems)[number]) =>
      Boolean(
        item.promptText.trim() ||
          item.expectedAnswer.trim() ||
          item.scoringNotes.trim() ||
          item.promptTtsAudioKey?.trim(),
      )
    const subItemsToValidate = canSaveIncompleteSubItems
      ? subItems.filter(hasSubItemInput)
      : subItems

    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      nextErrors.title = 'Vui lòng nhập tiêu đề câu hỏi.'
    } else if (trimmedTitle.length > MAX_QUESTION_TITLE_LENGTH) {
      nextErrors.title = 'Tiêu đề không được vượt quá 300 ký tự.'
    }

    if (!isEnglishCourse) {
      if (cloLoadError) {
        nextErrors.cloId = cloLoadError
      } else if (availableClos.length > 0 && !availableClos.some((clo) => clo.id === selectedCloId)) {
        nextErrors.cloId = 'Vui lòng chọn chuẩn đầu ra (CLO) đang hoạt động của môn học.'
      }
    }

    if (isExamScope) {
      if (!selectedQuestionTypeId.trim()) {
        nextErrors.questionTypeId = question.usageScope === 'practice'
          ? 'Câu luyện tập Tiếng Anh bắt buộc chọn Loại câu hỏi.'
          : 'Câu hỏi thuộc kho đề thi thật bắt buộc chọn Loại câu hỏi.'
      } else if (questionTypeLoadError) {
        nextErrors.questionTypeId = questionTypeLoadError
      } else if (!availableQuestionTypes.some((qt) => qt.id === selectedQuestionTypeId)) {
        nextErrors.questionTypeId =
          availableQuestionTypes.length === 0
            ? `Môn học chưa có ${questionTypeNoun} đang hoạt động. Liên hệ Trưởng Bộ Môn trước khi lưu.`
            : `Vui lòng chọn ${questionTypeNoun} đang hoạt động của môn học.`
      }
    }

    if (!content.trim()) {
      nextErrors.content = 'Vui lòng nhập nội dung câu hỏi.'
    }

    if (isManualSource) {
      const trimmedImageUrl = imageUrl?.trim() ?? ''
      if (
        !clearImage &&
        trimmedImageUrl &&
        (trimmedImageUrl.length > MAX_IMAGE_URL_LENGTH || !isSafeQuestionImageUrl(trimmedImageUrl))
      ) {
        nextErrors.imageUrl =
          'Đường dẫn hình ảnh không hợp lệ (tối đa 500 ký tự, chỉ chấp nhận ảnh tải lên hệ thống hoặc đường dẫn HTTPS công khai an toàn).'
      }
      if (!clearImage && imageDescription.trim().length > MAX_IMAGE_DESCRIPTION_LENGTH) {
        nextErrors.imageDescription = 'Mô tả ảnh không được vượt quá 2000 ký tự.'
      }
    } else if (!clearImage && (imageUrl?.trim() || imageDescription.trim())) {
      nextErrors.imageUrl =
        'Chỉ câu hỏi tạo thủ công mới hỗ trợ đính kèm hình ảnh. Vui lòng bấm "Bỏ ảnh" trước khi lưu.'
    }

    if (requiresAudioStimulus && !audioObjectKey?.trim()) {
      nextErrors.audioObjectKey =
        'Loại câu hỏi này bắt buộc đính kèm tệp âm thanh bài nghe (Audio R2).'
    }

    if (showSubItemsEditor) {
      if (requiresSubItems && subItemsToValidate.length < 1 && !canSaveIncompleteSubItems) {
        nextErrors.items = 'Loại câu hỏi này cần ít nhất 1 câu hỏi con.'
      } else if (subItemsToValidate.length > 20) {
        nextErrors.items = 'Một câu hỏi chỉ được tối đa 20 câu hỏi con.'
      }
      subItems.forEach((item, idx) => {
        if (canSaveIncompleteSubItems && !hasSubItemInput(item)) return
        if (!item.promptText.trim()) {
          nextSubItemErrors[`item-${idx}-prompt`] = 'Vui lòng nhập nội dung câu hỏi con.'
        }
        if (!item.expectedAnswer.trim()) {
          nextSubItemErrors[`item-${idx}-expected`] = 'Vui lòng nhập đáp án chuẩn cho câu hỏi con.'
        }
        if (item.scoringNotes.trim().length > 500) {
          nextSubItemErrors[`item-${idx}-notes`] = 'Tiêu chí/điểm bán phần tối đa 500 ký tự.'
        }
        if (!Number.isFinite(item.internalWeight) || item.internalWeight <= 0) {
          nextSubItemErrors[`item-${idx}-weight`] = 'Điểm nội bộ phải lớn hơn 0.'
        } else if (!hasValidScorePrecision(item.internalWeight)) {
          nextSubItemErrors[`item-${idx}-weight`] = 'Điểm nội bộ tối đa 2 chữ số thập phân.'
        }
      })
      if (isExamScope && resolvedArchetype === 'AUDIO_PROMPT_ORAL') {
        const clips = subItems.map((i) => i.promptTtsAudioKey?.trim())
        if (!clips.length || clips.some((key) => !key) || new Set(clips).size !== clips.length) {
          nextErrors.items = 'Mỗi câu hỏi con cần một tệp âm thanh riêng biệt.'
        }
      }
    }

    const configJson = showWritingConfig
      ? mergeWordLimits(authoringConfigJson, buildWritingWordLimitsJson(minWordsInput, maxWordsInput))
      : showPresentationFields
        ? authoringConfigJson.trim() || null
        : null
    if (showWritingConfig || showPresentationFields) {
      const configError =
        validateAuthoringConfigJson(configJson) ??
        (resolvedArchetype === 'AI_ROLEPLAY'
          ? roleError(configJson, { minCues: 0, maxCues: 10 }, false)
          : undefined)
      if (configError) nextErrors.authoringConfig = configError
    }
    if (showPresentationFields || showSubItemsEditor) {
      const groupsError = presentationGroupsError(configJson, subItemsToValidate, false)
      if (groupsError) nextErrors.items = groupsError
    }
    if (isReadingWordsArchetype) {
      const clozeError = clozeQuestionError(content, subItemsToValidate, false)
      if (clozeError) nextErrors.items = clozeError
    }

    if (!isReadingWordsArchetype && !sampleAnswerIsValid) {
      nextErrors.sampleAnswer = 'Câu trả lời mẫu bắt buộc có ít nhất 50 ký tự.'
    }

    if (!isReadingWordsArchetype) {
      const trimmedRubricName = rubricName.trim()
      if (!trimmedRubricName) {
        nextErrors.rubricName = 'Vui lòng nhập tên Barem Rubric.'
      } else if (trimmedRubricName.length > MAX_RUBRIC_NAME_LENGTH) {
        nextErrors.rubricName = 'Tên Barem Rubric không được vượt quá 200 ký tự.'
      }

      if (criteria.length < 2) {
        nextErrors.criteria = 'Barem Rubric phải có ít nhất 2 tiêu chí.'
      }

      for (const criterion of criteria) {
        const entry: { name?: string; score?: string } = {}
        const trimmedCriterionName = criterion.criterionName.trim()
        if (!trimmedCriterionName) {
          entry.name = 'Nhập tên tiêu chí.'
        } else if (trimmedCriterionName.length > MAX_RUBRIC_NAME_LENGTH) {
          entry.name = 'Tên tiêu chí không được vượt quá 200 ký tự.'
        }
        if (!Number.isFinite(criterion.maxScore) || criterion.maxScore < 0.01 || criterion.maxScore > 10) {
          entry.score = 'Điểm tiêu chí phải từ 0.01 đến 10.'
        } else if (!hasValidScorePrecision(criterion.maxScore)) {
          entry.score = 'Điểm tiêu chí chỉ hỗ trợ tối đa 2 chữ số thập phân.'
        }
        if (entry.name || entry.score) nextCriterionErrors[criterion.localId] = entry
      }

      if (!rubricIsValid) {
        nextErrors.rubricTotal = 'Tổng điểm các tiêu chí phải bằng chính xác 10.00.'
      }
    }

    return { nextErrors, nextCriterionErrors, nextSubItemErrors }
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (
      isSaving ||
      savePendingRef.current ||
      isUploadingImage ||
      isUploadingAudio ||
      isLoadingClos ||
      isLoadingQuestionTypes
    ) {
      return
    }

    const { nextErrors, nextCriterionErrors, nextSubItemErrors } = validateForm()
    setErrors(nextErrors)
    setCriterionErrors(nextCriterionErrors)
    setSubItemErrors(nextSubItemErrors)
    if (
      Object.keys(nextErrors).length > 0 ||
      Object.keys(nextCriterionErrors).length > 0 ||
      Object.keys(nextSubItemErrors).length > 0
    ) {
      return
    }

    savePendingRef.current = true
    setIsSaving(true)
    try {
      const trimmedImageUrl = imageUrl?.trim() || null
      const imagePayload = isManualSource
        ? clearImage
          ? { imageUrl: null, imageDescription: null, clearImage: true }
          : trimmedImageUrl
            ? {
                imageUrl: trimmedImageUrl,
                imageDescription: imageDescription.trim(),
                clearImage: false,
              }
            : { imageUrl: null, imageDescription: null, clearImage: false }
        : clearImage
          ? { imageUrl: null, imageDescription: null, clearImage: true }
          : {}
      const effectiveAudioKey = showAudioField ? audioObjectKey?.trim() || null : null
      const shouldClearAudio = Boolean(question.audioObjectKey?.trim() && !effectiveAudioKey)
      const effectiveDifficulty: QuestionDifficulty = isEnglishCourse ? 'medium' : difficulty
      const effectiveBloomLevel: BloomLevel = isEnglishCourse ? 'Understand' : bloomLevel
      const nextAuthoringConfig = showWritingConfig
        ? mergeWordLimits(authoringConfigJson, buildWritingWordLimitsJson(minWordsInput, maxWordsInput))
        : showPresentationFields
          ? normalizePresentationConfig(authoringConfigJson)
          : null
      const hadAuthoringConfig = Boolean(question.authoringConfigJson?.trim())
      const hadSubItems = (question.items?.length ?? 0) > 0
      const itemsForDraft =
        isExamScope &&
        (resolvedArchetype === 'STIMULUS_MULTI_ORAL' ||
          resolvedArchetype === 'ORAL_CLOZE_READ_ALOUD')
          ? subItems.filter((item) =>
              Boolean(
                item.promptText.trim() ||
                  item.expectedAnswer.trim() ||
                  item.scoringNotes.trim() ||
                  item.promptTtsAudioKey?.trim(),
              ),
            )
          : subItems
      const v4Payload = {
        ...(supportsAudioStimulus || shouldClearAudio || Boolean(effectiveAudioKey)
          ? { audioObjectKey: effectiveAudioKey, clearAudio: shouldClearAudio }
          : {}),
        ...(showWritingConfig || showPresentationFields || hadAuthoringConfig
          ? { authoringConfigJson: nextAuthoringConfig ?? '' }
          : {}),
        ...(showSubItemsEditor || hadSubItems
          ? { items: showSubItemsEditor ? serializeQuestionItems(itemsForDraft) : [] }
          : {}),
      }

      const effectiveSampleAnswer =
        isReadingWordsArchetype && itemsForDraft.length > 0
          ? synthesizeClozeSampleAnswer(sampleAnswer, itemsForDraft)
          : sampleAnswer.trim()

      const response = await questionService.updateDraft(question.id, {
        title: title.trim(),
        content: content.trim(),
        sampleAnswer: effectiveSampleAnswer,
        keyPoints: splitKeyPoints(keyPointsInput),
        difficulty: effectiveDifficulty,
        bloomLevel: effectiveBloomLevel,
        cloId: isEnglishCourse ? null : selectedCloId.trim() ? selectedCloId.trim() : null,
        ...(isExamScope && selectedQuestionTypeId.trim()
          ? { questionTypeId: selectedQuestionTypeId.trim() }
          : question.questionTypeId
            ? { questionTypeId: question.questionTypeId }
            : {}),
        ...imagePayload,
        ...v4Payload,
        rubric: isReadingWordsArchetype
          ? null
          : {
              name: rubricName.trim(),
              description: rubricDescription.trim() || null,
              totalMaxScore: 10,
              criteria: criteria.map((criterion, index) => ({
                criterionName: criterion.criterionName.trim(),
                maxScore: roundScore(criterion.maxScore),
                weight: roundWeight(criterion.maxScore),
                bloomLevel: isEnglishCourse ? 'Understand' : criterion.bloomLevel || effectiveBloomLevel,
                description: criterion.description.trim(),
                orderIndex: index + 1,
                ...(criterion.bandDescriptorsJson
                  ? { bandDescriptorsJson: criterion.bandDescriptorsJson }
                  : {}),
              })),
            },
      })
      toast.success('Đã lưu câu hỏi và Barem Rubric vào bản nháp.')
      onSaved(response.questionId || question.id)
    } catch (saveError) {
      toast.error(userMessage(saveError, 'Không cập nhật được câu hỏi. Vui lòng thử lại.'))
    } finally {
      savePendingRef.current = false
      setIsSaving(false)
    }
  }

  return (
    <FormDialog
      titleId="edit-question-draft-title"
      eyebrow={`Chỉnh sửa câu hỏi · ${question.courseCode}`}
      title="Chỉnh sửa nội dung câu hỏi & Barem Rubric"
      icon={PencilLine}
      size="2xl"
      busy={isSaving || isUploadingImage || isUploadingAudio}
      onClose={onClose}
      maxHeight="max-h-[min(92dvh,840px)]"
      footer={
        <DialogFooter className="bg-white">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving || isUploadingImage || isUploadingAudio}
            className={ds.outlineButton}
          >
            Hủy
          </button>
          <button
            type="submit"
            form="edit-question-draft-form"
            disabled={
              isSaving ||
              isLoadingClos ||
              isLoadingQuestionTypes ||
              isUploadingImage ||
              isUploadingAudio
            }
            className={ds.primaryButton}
          >
            {isSaving ? (
              <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
            ) : (
              <Save className="size-4" />
            )}
            {isSaving ? 'Đang lưu...' : 'Lưu bản nháp'}
          </button>
        </DialogFooter>
      }
    >
      <form id="edit-question-draft-form" noValidate onSubmit={handleSubmit} className="space-y-3">
        {(!isEnglishCourse || isExamScope) && (
        <section className="rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {!isEnglishCourse && (
              <>
                <div>
                  <span className={fieldLabelClass(false)}>Độ khó</span>
                  <FilterDropMenu
                    label="Chọn độ khó"
                    value={difficulty}
                    onChange={(value) => setDifficulty(value as QuestionDifficulty)}
                    options={DIFFICULTIES}
                    disabled={isSaving}
                    className="mt-1.5 w-full"
                    menuMinWidth={0}
                  />
                </div>
                <div>
                  <span className={fieldLabelClass(false)}>Bậc Bloom</span>
                  <FilterDropMenu
                    label="Chọn bậc Bloom"
                    value={bloomLevel}
                    onChange={(value) => {
                      const nextBloom = value as BloomLevel
                      setBloomLevel(nextBloom)
                      setCriteria((current) =>
                        current.map((item) => ({ ...item, bloomLevel: nextBloom })),
                      )
                    }}
                    options={BLOOM_LEVELS.map((level) => ({ value: level, label: level }))}
                    disabled={isSaving}
                    className="mt-1.5 w-full"
                    menuMinWidth={0}
                  />
                </div>
                <div className="sm:col-span-2">
                  <span className={fieldLabelClass(Boolean(errors.cloId))}>
                    Chuẩn đầu ra (CLO){availableClos.length > 0 ? ' *' : ''}
                  </span>
                  <FilterDropMenu
                    label="Chọn chuẩn đầu ra CLO"
                    value={selectedCloId}
                    onChange={(value) => {
                      if (availableClos.length > 0 && !value.trim()) return
                      setSelectedCloId(value)
                      clearFieldError('cloId')
                    }}
                    options={availableClos.length > 0 ? cloOptions : []}
                    disabled={isSaving || isLoadingClos}
                    invalid={Boolean(errors.cloId)}
                    emptyText={
                      isLoadingClos
                        ? 'Đang tải danh sách CLO...'
                        : cloLoadError || 'Môn học chưa có CLO đang hoạt động.'
                    }
                    wrapOptions
                    menuMinWidth={0}
                    className="mt-1.5 w-full"
                  />
                  <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                    <FieldError message={errors.cloId || cloLoadError} />
                    {cloLoadError && !isLoadingClos && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsLoadingClos(true)
                          setCloLoadError('')
                          clearFieldError('cloId')
                          setCloReloadTick((tick) => tick + 1)
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#4988C4] bg-white px-2.5 py-1 text-xs font-bold text-[#1C4D8D] hover:bg-[#E7F3FB]"
                      >
                        <RefreshCw className="size-3" />
                        Tải lại CLO
                      </button>
                    )}
                  </div>
                </div>
              </>
            )}
            {isExamScope && (
              <div className="sm:col-span-2">
                <span className={fieldLabelClass(Boolean(errors.questionTypeId))}>
                  {questionTypeNoun} <span className="text-[#c2415b]">*</span>
                </span>
                <FilterDropMenu
                  label={`Chọn ${questionTypeNoun}`}
                  value={selectedQuestionTypeId}
                  onChange={(value) => {
                    setSelectedQuestionTypeId(value)
                    const nextQt = availableQuestionTypes.find((qt) => qt.id === value)
                    const nextArchetype = normalizeQuestionArchetype(nextQt?.archetypeCode)
                    const nextSupportsAudio =
                      isExamScope &&
                      (nextArchetype === 'STIMULUS_MULTI_ORAL' || nextArchetype === 'ORAL_STANDARD')
                    const nextSupportsSubItems =
                      nextArchetype === 'STIMULUS_MULTI_ORAL' ||
                      nextArchetype === 'AUDIO_PROMPT_ORAL' ||
                      nextArchetype === 'ORAL_CLOZE_READ_ALOUD'
                    const nextSupportsWriting = nextArchetype === 'TEXT_WRITING'

                    if (!nextSupportsAudio) {
                      setAudioObjectKey(null)
                      setAudioPreviewUrl(null)
                    }
                    if (nextSupportsSubItems) {
                      if (nextArchetype === 'ORAL_CLOZE_READ_ALOUD') {
                        setSubItems((current) =>
                          current.filter(
                            (item) => item.promptText.trim() || item.expectedAnswer.trim(),
                          ),
                        )
                      } else {
                        setSubItems((current) =>
                          current.length > 0 ? current : createEmptySubItems(1),
                        )
                      }
                    } else {
                      setSubItems([])
                    }
                    if (!nextSupportsWriting) {
                      setMinWordsInput('')
                      setMaxWordsInput('')
                    }
                    setAuthoringConfigJson('')
                    setSubItemErrors({})
                    clearFieldError('questionTypeId', 'audioObjectKey', 'items', 'authoringConfig')
                  }}
                  options={questionTypeOptions}
                  disabled={isSaving || isLoadingQuestionTypes}
                  invalid={Boolean(errors.questionTypeId)}
                  emptyText={
                    isLoadingQuestionTypes
                      ? 'Đang tải danh sách Loại câu hỏi...'
                      : questionTypeLoadError || `Môn học chưa có ${questionTypeNoun} đang hoạt động.`
                  }
                  wrapOptions
                  menuMinWidth={0}
                  className="mt-1.5 w-full"
                />
                {!resolvedArchetypeMeta.isSimpleStandard && (
                  <p className="mt-1 text-xs text-[#1E3A5F]">
                    Kiểu tương tác:{' '}
                    <span className="font-semibold text-[#1C4D8D]">
                      {resolvedArchetypeMeta.label}
                    </span>
                  </p>
                )}
                <FieldError message={errors.questionTypeId || questionTypeLoadError} />
              </div>
            )}
          </div>
        </section>
        )}

        <section
          ref={pasteScopeRef}
          onPaste={handleImagePaste}
          className="space-y-3 rounded-2xl border border-[#9EB7D2] bg-white p-4"
        >
          <label className="block">
            <span className={cn('flex items-center justify-between gap-2', fieldLabelClass(Boolean(errors.title)))}>
              <span>Tiêu đề câu hỏi</span>
              <span className="text-[11px] font-medium normal-case text-[#1E3A5F]">
                {title.trim().length}/300
              </span>
            </span>
            <input
              value={title}
              onChange={(event) => {
                setTitle(event.target.value)
                clearFieldError('title')
              }}
              maxLength={300}
              disabled={isSaving}
              aria-invalid={Boolean(errors.title)}
              placeholder="Tên ngắn gọn nhận diện câu hỏi..."
              className={cn(
                'mt-1.5 min-h-10 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-sm text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30',
                errors.title && fieldInvalidClass,
              )}
            />
            <FieldError message={errors.title} />
          </label>

          {!isReadingWordsArchetype && (
            <div className="space-y-1.5">
              <label className="block">
                <div className="flex items-center justify-between gap-2">
                  <span className={fieldLabelClass(Boolean(errors.content))}>Nội dung câu hỏi</span>
                  {showTtsPreview && (
                    <button
                      type="button"
                      onClick={() => void handlePreviewTts()}
                      disabled={!isTestingTts && (!content.trim() || isSaving)}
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
                </div>
                <textarea
                  rows={3}
                  value={content}
                  onChange={(event) => {
                    setContent(event.target.value)
                    clearFieldError('content')
                  }}
                  disabled={isSaving}
                  aria-invalid={Boolean(errors.content)}
                  placeholder="Nội dung câu hỏi vấn đáp..."
                  className={cn(
                    'mt-1.5 w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-sm leading-relaxed text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30',
                    errors.content && fieldInvalidClass,
                  )}
                />
                <FieldError message={errors.content} />
              </label>
              {showTtsPreview && (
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
              )}
            </div>
          )}

          {(!isEnglishCourse || Boolean(imageUrl)) && (
          <div className="space-y-2 rounded-xl border border-[#9EB7D2] bg-[#F8FBFE] p-3">
            <span className={fieldLabelClass(Boolean(errors.imageUrl || errors.imageDescription))}>
              Hình ảnh minh họa
            </span>
            {imageUrl && (
              <div className="relative">
                <QuestionImage
                  imageUrl={imageUrl}
                  imageAlt={imageDescription || 'Ảnh câu hỏi'}
                />
              </div>
            )}
            {isManualSource ? (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(event) => void handleImageFileChange(event)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isSaving || isUploadingImage}
                    onClick={() => fileInputRef.current?.click()}
                    className={ds.outlineButton}
                  >
                    {isUploadingImage ? (
                      <LoaderCircle className="size-4 animate-spin" />
                    ) : (
                      <ImagePlus className="size-4" />
                    )}
                    {isUploadingImage ? 'Đang tải…' : imageUrl ? 'Thay ảnh' : 'Thêm ảnh'}
                  </button>
                  {imageUrl ? (
                    <button
                      type="button"
                      disabled={isSaving || isUploadingImage}
                      onClick={handleRemoveImage}
                      className={ds.dangerOutlineButton}
                    >
                      <X className="size-4" />
                      Xóa ảnh
                    </button>
                  ) : (
                    <span className="text-xs text-[#1E3A5F]">
                      PNG, JPG, WebP · tối đa 5 MB · Dán ảnh bằng Ctrl+V
                    </span>
                  )}
                </div>
                {imageUrl && (
                  <label className="block">
                    <span className={fieldLabelClass(Boolean(errors.imageDescription))}>
                      Mô tả ảnh
                    </span>
                    <input
                      value={imageDescription}
                      maxLength={2000}
                      disabled={isSaving || isUploadingImage}
                      onChange={(event) => {
                        setImageDescription(event.target.value)
                        clearFieldError('imageDescription')
                      }}
                      aria-invalid={Boolean(errors.imageDescription)}
                      placeholder="Mô tả nội dung trong ảnh (không bắt buộc)..."
                      className={cn(
                        'mt-1.5 min-h-10 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-sm text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30',
                        errors.imageDescription && fieldInvalidClass,
                      )}
                    />
                    <FieldError message={errors.imageDescription} />
                  </label>
                )}
                <FieldError message={imageError || errors.imageUrl} />
              </>
            ) : (
              <div className="space-y-2">
                <p className="text-xs text-[#1E3A5F]">
                  Chỉ câu hỏi tạo thủ công mới hỗ trợ đính kèm hình ảnh.
                </p>
                {(imageUrl || imageDescription.trim()) && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleRemoveImage}
                    className={ds.outlineButton}
                  >
                    <X className="size-4" />
                    Bỏ ảnh
                  </button>
                )}
                <FieldError message={errors.imageUrl} />
              </div>
            )}
          </div>
          )}

          {showAudioField && (
            <QuestionAudioStimulusField
              courseId={question.courseId}
              questionId={question.id}
              audioObjectKey={audioObjectKey}
              initialPreviewUrl={audioPreviewUrl}
              required={requiresAudioStimulus}
              disabled={isSaving || isUploadingImage}
              error={errors.audioObjectKey}
              onUploading={setIsUploadingAudio}
              onChange={({ audioObjectKey: nextKey, previewUrl }) => {
                setAudioObjectKey(nextKey)
                setAudioPreviewUrl(previewUrl ?? null)
                clearFieldError('audioObjectKey')
              }}
            />
          )}

          {showSubItemsEditor &&
            (isReadingWordsArchetype ? (
              <ClozePassagesEditor
                freeform
                passages={1}
                total={Math.max(subItems.length, 1)}
                content={content}
                items={subItems}
                disabled={isSaving || isUploadingImage}
                error={errors.items || errors.content}
                onChange={(nextContent, nextItems) => {
                  setContent(nextContent)
                  setSubItems(nextItems)
                  setSubItemErrors({})
                  clearFieldError('items', 'content')
                }}
              />
            ) : (
              <QuestionSubItemsEditor
                items={subItems}
                minItems={requiresSubItems ? 1 : 0}
                maxItems={20}
                disabled={isSaving || isUploadingImage}
                supportsItemAudio={
                  resolvedArchetype === 'AUDIO_PROMPT_ORAL' ||
                  resolvedArchetype === 'STIMULUS_MULTI_ORAL'
                }
                courseId={question.courseId}
                courseCode={question.courseCode}
                academicProgramCode={question.academicProgramCode}
                questionId={question.id}
                onUploading={setIsUploadingAudio}
                errors={{
                  ...(errors.items ? { items: errors.items } : {}),
                  ...subItemErrors,
                }}
                onChange={(nextItems) => {
                  setSubItems(nextItems)
                  setSubItemErrors({})
                  clearFieldError('items')
                }}
              />
            ))}

          {showPresentationFields && (
            <PaperPresentationFields
              archetypeCode={resolvedArchetype}
              authoringConfigJson={authoringConfigJson}
              requiresAudio={Boolean(audioObjectKey?.trim())}
              requireComplete={false}
              disabled={isSaving || isUploadingImage}
              error={errors.authoringConfig}
              onChange={(nextJson) => {
                setAuthoringConfigJson(nextJson)
                clearFieldError('authoringConfig')
              }}
            />
          )}

          {showWritingConfig && (
            <div className="space-y-2 rounded-xl border border-[#9EB7D2] bg-[#F8FBFE] p-3">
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
                    value={minWordsInput}
                    disabled={isSaving}
                    aria-label="Số từ tối thiểu"
                    placeholder="Ví dụ: 150"
                    onKeyDown={(event) => {
                      if (BLOCKED_INTEGER_KEYS.has(event.key)) event.preventDefault()
                    }}
                    onChange={(event) => {
                      const nextRaw = event.target.value.trim()
                      if (!NON_NEGATIVE_INT_PATTERN.test(nextRaw)) return
                      setMinWordsInput(nextRaw)
                      clearFieldError('authoringConfig')
                    }}
                    className={cn(
                      'mt-1 min-h-9 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-xs text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30',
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
                    value={maxWordsInput}
                    disabled={isSaving}
                    aria-label="Số từ tối đa"
                    placeholder="Ví dụ: 300"
                    onKeyDown={(event) => {
                      if (BLOCKED_INTEGER_KEYS.has(event.key)) event.preventDefault()
                    }}
                    onChange={(event) => {
                      const nextRaw = event.target.value.trim()
                      if (!NON_NEGATIVE_INT_PATTERN.test(nextRaw)) return
                      setMaxWordsInput(nextRaw)
                      clearFieldError('authoringConfig')
                    }}
                    className={cn(
                      'mt-1 min-h-9 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-xs text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30',
                      errors.authoringConfig && fieldInvalidClass,
                    )}
                  />
                </label>
              </div>
              <FieldError message={errors.authoringConfig} />
            </div>
          )}

          {isReadingWordsArchetype ? (
            <div className="rounded-xl border border-[#CBD8E6] bg-[#F4FBFD] px-3 py-2 text-xs text-[#1E3A5F]">
              <strong className="text-[#0F2854]">Đáp án chấm phát âm tự động:</strong>{' '}
              {subItems.length > 0
                ? `Hệ thống tự trích ${subItems.length} từ khuyết (${subItems.map((it, idx) => `(${idx + 1}) ${it.promptText}`).join(', ')}) làm khóa chấm Azure Speech & hậu kiểm — không cần nhập đáp án mẫu hay Barem Rubric.`
                : 'Bôi đen ít nhất 1 từ trong đoạn văn ở trên để hệ thống tự sinh danh sách từ mục tiêu.'}
            </div>
          ) : (
            <label className="block">
              <span
                className={cn(
                  'flex items-center justify-between gap-2',
                  fieldLabelClass(Boolean(errors.sampleAnswer)),
                )}
              >
                <span>Câu trả lời mẫu</span>
                <span
                  className={cn(
                    'text-[11px] font-semibold normal-case',
                    sampleAnswerIsValid ? 'text-[#14765e]' : 'text-[#b03a46]',
                  )}
                >
                  {sampleAnswer.trim().length}/50 ký tự tối thiểu
                </span>
              </span>
              <textarea
                rows={3}
                value={sampleAnswer}
                onChange={(event) => {
                  setSampleAnswer(event.target.value)
                  clearFieldError('sampleAnswer')
                }}
                disabled={isSaving}
                aria-invalid={Boolean(errors.sampleAnswer)}
                placeholder="Đáp án mẫu chuẩn mực dùng làm cơ sở chấm điểm (tối thiểu 50 ký tự)..."
                className={cn(
                  'mt-1.5 w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-sm leading-relaxed text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30',
                  errors.sampleAnswer && fieldInvalidClass,
                )}
              />
              <FieldError message={errors.sampleAnswer} />
            </label>
          )}

          <label className="block">
            <span className={fieldLabelClass(false)}>Ý chính (mỗi dòng một ý)</span>
            <textarea
              rows={2}
              value={keyPointsInput}
              onChange={(event) => setKeyPointsInput(event.target.value)}
              disabled={isSaving}
              placeholder={'Khái niệm trọng tâm\nLập luận cốt lõi'}
              className="mt-1.5 w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2 text-sm leading-relaxed text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30"
            />
          </label>
        </section>

        {isReadingWordsArchetype ? (
          <section className="rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] px-4 py-3 text-xs text-[#1E3A5F]">
            <strong className="text-[#0F2854]">Barem chấm phát âm tự động:</strong>{' '}
            Bài đọc điền khuyết sử dụng tiêu chí chuẩn của Khung đề / ngân hàng để chấm từng từ khuyết và âm cuối (-s/-es/-ed) — không cần chỉnh tay Barem Rubric.
          </section>
        ) : (
        <section
          className={cn(
            'rounded-2xl border-2 bg-white p-4',
            rubricIsValid ? 'border-[#8bd6bd]' : 'border-[#e46a74]',
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#0F2854]">Barem Rubric chấm điểm</h3>
              <p className="text-xs text-[#1E3A5F]">
                Tối thiểu 2 tiêu chí dương, tổng điểm chính xác 10.00.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border border-current/25 px-2.5 py-1 text-xs font-bold tabular-nums',
                  rubricIsValid ? 'bg-[#eaf9f4] text-[#14765c]' : 'bg-[#fff0f1] text-[#ae3945]',
                )}
              >
                {rubricIsValid && <Check className="size-3" aria-hidden="true" />}
                {totalRubricScore.toFixed(2)} / 10.00 điểm
              </span>
              <button
                type="button"
                onClick={addCriterion}
                disabled={isSaving}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#4988C4] bg-[#F4FBFD] px-3 text-xs font-bold text-[#1C4D8D] transition enabled:hover:bg-[#E7F3FB]"
              >
                <Plus className="size-3.5" />
                Thêm tiêu chí
              </button>
            </div>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className={fieldLabelClass(Boolean(errors.rubricName))}>Tên Rubric</span>
              <input
                value={rubricName}
                onChange={(event) => {
                  setRubricName(event.target.value)
                  clearFieldError('rubricName')
                }}
                maxLength={200}
                disabled={isSaving}
                aria-invalid={Boolean(errors.rubricName)}
                placeholder="Tên Barem Rubric..."
                className={cn(
                  'mt-1.5 min-h-10 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-sm text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30',
                  errors.rubricName && fieldInvalidClass,
                )}
              />
              <FieldError message={errors.rubricName} />
            </label>
            <label className="block">
              <span className={fieldLabelClass(false)}>Mô tả Rubric</span>
              <input
                value={rubricDescription}
                onChange={(event) => setRubricDescription(event.target.value)}
                disabled={isSaving}
                placeholder="Mô tả ngắn mục tiêu chấm (không bắt buộc)..."
                className="mt-1.5 min-h-10 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-sm text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30"
              />
            </label>
          </div>

          <div className="mt-3 space-y-3">
            {criteria.map((criterion, index) => (
              <div
                key={criterion.localId}
                className="rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD]/50 p-3.5"
              >
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_110px_auto] sm:items-start">
                  <label className="block min-w-0">
                    <span className={fieldLabelClass(Boolean(criterionErrors[criterion.localId]?.name))}>
                      Tiêu chí {index + 1}
                    </span>
                    <input
                      value={criterion.criterionName}
                      onChange={(event) =>
                        updateCriterion(criterion.localId, 'criterionName', event.target.value)
                      }
                      maxLength={200}
                      disabled={isSaving}
                      aria-invalid={Boolean(criterionErrors[criterion.localId]?.name)}
                      placeholder="Tên tiêu chí đánh giá..."
                      className={cn(
                        'mt-1 min-h-10 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-sm text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30',
                        criterionErrors[criterion.localId]?.name && fieldInvalidClass,
                      )}
                    />
                    <FieldError message={criterionErrors[criterion.localId]?.name} />
                  </label>

                  <label className="block">
                    <span className={fieldLabelClass(Boolean(criterionErrors[criterion.localId]?.score))}>
                      Điểm tối đa
                    </span>
                    <input
                      type="number"
                      min="0.01"
                      max="10"
                      step="0.01"
                      value={criterion.maxScoreInput}
                      onChange={(event) =>
                        updateCriterionScore(criterion.localId, event.target.value)
                      }
                      disabled={isSaving}
                      aria-invalid={Boolean(criterionErrors[criterion.localId]?.score)}
                      className={cn(
                        'mt-1 min-h-10 w-full rounded-xl border border-[#4988C4] bg-white px-2 text-center font-mono text-sm font-black text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30',
                        criterionErrors[criterion.localId]?.score && fieldInvalidClass,
                      )}
                    />
                    <FieldError message={criterionErrors[criterion.localId]?.score} />
                  </label>

                  <div className="sm:pt-5">
                    <button
                      type="button"
                      onClick={() => removeCriterion(criterion.localId)}
                      disabled={isSaving || criteria.length <= 2}
                      aria-label={`Xóa tiêu chí ${index + 1}`}
                      className="flex size-10 items-center justify-center rounded-xl border border-rose-500 bg-red-50 text-red-700 transition enabled:hover:border-red-500 enabled:hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </div>

                <label className="mt-2.5 block">
                  <span className="sr-only">Mô tả tiêu chí {index + 1}</span>
                  <textarea
                    rows={2}
                    value={criterion.description}
                    onChange={(event) =>
                      updateCriterion(criterion.localId, 'description', event.target.value)
                    }
                    disabled={isSaving}
                    placeholder="Mô tả biểu hiện đạt điểm của tiêu chí..."
                    className="w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2 text-xs leading-relaxed text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30"
                  />
                </label>
              </div>
            ))}
            <FieldError message={errors.criteria} />
            <FieldError message={errors.rubricTotal} />
          </div>
        </section>
        )}
      </form>
    </FormDialog>
  )
}
