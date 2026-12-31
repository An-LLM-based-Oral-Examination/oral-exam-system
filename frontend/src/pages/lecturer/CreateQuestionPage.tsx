import { RequiredMark } from '@/components/common/RequiredMark'
import { TwoStepProgress } from '@/design/TwoStepProgress'
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  FilePenLine,
  LoaderCircle,
  PencilLine,
  Plus,
  RotateCcw,
  Save,
  Send,
  Sparkles,
  Square,
  Trash2,
  ImagePlus,
  Volume2,
  WandSparkles,
} from 'lucide-react'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { QuestionAudioStimulusField } from '@/components/official-exams/QuestionAudioStimulusField'
import {
  QuestionSubItemsEditor,
  type ExamQuestionItemDraft,
} from '@/components/official-exams/QuestionSubItemsEditor'
import { ClozePassagesEditor } from '@/components/official-exams/ClozePassagesEditor'
import { PaperPresentationFields } from '@/components/official-exams/PaperPresentationFields'
import {
  clozeQuestionError,
  mergeWordLimits,
  normalizePresentationConfig,
  presentationGroupsError,
  roleError,
} from '@/lib/paperPresentation'
import { QuestionImage } from '@/components/question/QuestionImage'
import { useAuth } from '@/hooks/useAuth'
import { canonicalRole } from '@/routes/routeAccess'
import { ROUTE_PATHS } from '@/routes/routePaths'
import { courseService } from '@/services/course.service'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { questionService } from '@/services/question.service'
import { isSpeechPlaybackCancellation, speechService } from '@/services/speech.service'
import { isLanguageCourse } from '@/lib/courseLanguage'
import type { CourseClo } from '@/types/courseClo.types'
import type { CourseQuestionTypeDto } from '@/types/mf04V3.types'
import type {
  BloomLevel,
  CefrLevel,
  GenerateQuestionsFromFlmResponse,
  GeneratedQuestionDraft,
  QuestionDifficulty,
  QuestionSource,
  RubricCriterionDraft,
  UsageScope,
} from '@/types/rubric.types'
import {
  createEmptySubItems,
  serializeQuestionItems,
  synthesizeClozeSampleAnswer,
  validateAuthoringConfigJson,
} from '@/lib/examPaperAuthoring'
import {
  getArchetypeMeta,
  isEnglishCourseCode,
  normalizeQuestionArchetype,
} from '@/lib/mf04V4Archetypes'
import { cn } from '@/lib/utils'
import { extractClipboardImageFile, useDocumentImagePaste } from '@/lib/questionImageClipboard'
import { userMessage } from '@/lib/userMessage'
import { TextareaField } from '@/components/common/TextareaField'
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
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'

export interface CreatePracticeQuestionFormProps {
  presentation?: 'page' | 'dialog'
  initialUsageScope?: UsageScope
  onClose?: () => void
  onCreated?: (questionId?: string) => void
}

type StudioMode = 'manual' | 'ai'

interface CriterionForm extends RubricCriterionDraft {
  localId: string
  maxScoreInput: string
}

const SESSION_INVALID_MESSAGE =
  'Phiên đăng nhập không có mã người dùng hợp lệ. Vui lòng đăng xuất và đăng nhập lại.'

type ManualFieldErrors = {
  courseId?: string
  cloId?: string
  questionTypeId?: string
  title?: string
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
const AI_COMPLEX_EXAM_ARCHETYPES = new Set([
  'STIMULUS_MULTI_ORAL',
  'AUDIO_PROMPT_ORAL',
  'ORAL_CLOZE_READ_ALOUD',
  'ORAL_REPRODUCTION',
  'AI_ROLEPLAY',
])
const ENGLISH_PRACTICE_BLOCKED_ARCHETYPES = new Set([
  'ORAL_REPRODUCTION',
  'AI_ROLEPLAY',
  'AUDIO_PROMPT_ORAL',
])
const MAX_SOURCE_PASSAGE_LENGTH = 15_000
const MAX_VERIFIED_TRANSCRIPT_LENGTH = 20_000

function isAllowedStimulusAudioFile(file: File): boolean {
  const fileName = file.name.trim().toLocaleLowerCase()
  const mimeType = file.type.trim().toLocaleLowerCase()
  return (
    fileName.endsWith('.mp3') ||
    fileName.endsWith('.wav') ||
    mimeType === 'audio/mpeg' ||
    mimeType === 'audio/mp3' ||
    mimeType === 'audio/wav' ||
    mimeType === 'audio/x-wav' ||
    mimeType === 'audio/wave'
  )
}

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

type AiFieldErrors = {
  courseId?: string
  clo?: string
  questionTypeId?: string
  numberOfQuestions?: string
  cefrLevel?: string
  topic?: string
  subItemCount?: string
  sourcePassage?: string
  audioObjectKey?: string
  verifiedTranscript?: string
  imageObjectKey?: string
}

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

function createCriterion(maxScore = 5, bloomLevel: BloomLevel = 'Apply'): CriterionForm {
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

function parseDifficultyCountInput(raw: string): number {
  const trimmed = raw.trim()
  if (!trimmed) return Number.NaN
  return Number(trimmed)
}

function getErrorMessage(error: unknown) {
  return userMessage(error, 'Không lưu được câu hỏi. Vui lòng kiểm tra dữ liệu và thử lại.')
}

function splitTerms(value: string) {
  return value
    .split(/[\n,;]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function isUuid(value: string) {
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
}

function getGeneratedQuestionValidity(question: GeneratedQuestionDraft) {
  const total = question.rubric.criteria.reduce((sum, criterion) => sum + criterion.maxScore, 0)
  return Math.abs(total - 10) < 0.001 && question.modelAnswer.trim().length >= 50
}

function getDifficultyLabel(value: QuestionDifficulty) {
  return DIFFICULTIES.find((item) => item.value === value)?.label ?? value
}

export function CreatePracticeQuestionForm({
  presentation = 'page',
  initialUsageScope = 'practice',
  onClose,
  onCreated,
}: CreatePracticeQuestionFormProps) {
  const { user } = useAuth()
  const isDepartmentHead = canonicalRole(user?.role) === 'DepartmentHead'
  const isDialog = presentation === 'dialog'
  const [mode, setMode] = useState<StudioMode | null>(null)
  const [step, setStep] = useState<1 | 2>(1)
  const [courseId, setCourseId] = useState('')
  const [usageScope, setUsageScope] = useState<UsageScope>(isDepartmentHead ? 'practice' : initialUsageScope)
  const effectiveUsageScope: UsageScope = isDialog || isDepartmentHead ? 'practice' : usageScope
  const isExamScope = effectiveUsageScope === 'exam' || effectiveUsageScope === 'official_exam'
  const [availableCourses, setAvailableCourses] = useState<
    Array<{ id: string; code: string; name: string; academicProgramCode?: string | null }>
  >([])
  const selectedCourse = availableCourses.find((course) => course.id === courseId)
  const selectedCourseCode = selectedCourse?.code ?? ''
  const selectedAcademicProgramCode = selectedCourse?.academicProgramCode ?? null
  const isEnglishCourse = isEnglishCourseCode(selectedCourseCode, selectedAcademicProgramCode)
  const [availableClos, setAvailableClos] = useState<CourseClo[]>([])
  const [selectedCloId, setSelectedCloId] = useState('')
  const [selectedQuestionTypeId, setSelectedQuestionTypeId] = useState('')
  const isQuestionTypeRequired = isExamScope || isEnglishCourse
  const [isLoadingClos, setIsLoadingClos] = useState(false)
  const [cloLoadError, setCloLoadError] = useState('')
  const [qtLoadState, setQtLoadState] = useState<{
    scopeKey: string
    items: CourseQuestionTypeDto[]
    error: string
  }>({ scopeKey: '', items: [], error: '' })
  const qtScopeKey = (isExamScope || isEnglishCourse) && isUuid(courseId) ? courseId : ''
  const isLoadingQuestionTypes = Boolean(qtScopeKey) && qtLoadState.scopeKey !== qtScopeKey
  const availableQuestionTypes = useMemo(
    () => (qtScopeKey && qtLoadState.scopeKey === qtScopeKey ? qtLoadState.items : []),
    [qtLoadState.items, qtLoadState.scopeKey, qtScopeKey],
  )
  const questionTypeLoadError =
    qtScopeKey && qtLoadState.scopeKey === qtScopeKey ? qtLoadState.error : ''
  const [isSubmittingReview, setIsSubmittingReview] = useState(false)
  const savingGeneratedRef = useRef(false)
  const firstCloId = availableClos[0]?.id
  const cloOptions = useMemo(
    () => availableClos.map((clo) => ({ value: clo.id, label: `${clo.cloCode} · ${clo.description}` })),
    [availableClos],
  )
  const questionTypeOptions = useMemo(
    () =>
      availableQuestionTypes.map((qt) => {
        const shortLabel = getArchetypeMeta(qt.archetypeCode).shortLabel
        const baseLabel = qt.code ? `${qt.name} (${qt.code})` : qt.name
        return {
          value: qt.id,
          label: `${baseLabel} · ${shortLabel}`,
        }
      }),
    [availableQuestionTypes],
  )
  const questionTypeStatus =
    questionTypeLoadError ||
    (!courseId
      ? 'Chọn môn học để xem Loại câu hỏi.'
      : isLoadingQuestionTypes
        ? 'Đang tải Loại câu hỏi…'
        : 'Môn học chưa có Loại câu hỏi đang hoạt động.')
  const cloStatus =
    cloLoadError ||
    (!courseId
      ? 'Chọn môn học để xem CLO.'
      : isLoadingClos
        ? 'Đang tải CLO…'
        : 'Môn học chưa có CLO đang hoạt động.')

  useEffect(() => {
    let active = true
    const fetchCourses =
      isDepartmentHead && typeof courseCloService.getManagedCourses === 'function'
        ? courseCloService.getManagedCourses().catch(() => courseService.getLecturerCourses())
        : courseService.getLecturerCourses()
    void fetchCourses
      .then((courses) => {
        if (!active) return
        setAvailableCourses(courses)
        setCourseId((current) => {
          if (current) return current
          const nextId = courses[0]?.id || ''
          if (nextId) setIsLoadingClos(true)
          return nextId
        })
      })
      .catch(() => {
        // Fallback: vẫn cho nhập UUID nếu API môn phân công lỗi
      })
    return () => {
      active = false
    }
  }, [isDepartmentHead])

  useEffect(() => {
    if (!isUuid(courseId)) return
    let active = true
    void courseCloService
      .list(courseId)
      .then((clos) => {
        if (!active) return
        setCloLoadError('')
        setAvailableClos(clos.filter((clo) => clo.isActive))
      })
      .catch((error: unknown) => {
        if (!active) return
        setAvailableClos([])
        setCloLoadError(getErrorMessage(error))
      })
      .finally(() => {
        if (active) setIsLoadingClos(false)
      })
    return () => {
      active = false
    }
  }, [courseId])

  useEffect(() => {
    if (!qtScopeKey) return
    const controller = new AbortController()
    void courseQuestionTypeService
      .list(qtScopeKey, false, controller.signal)
      .then((types) => {
        if (controller.signal.aborted) return
        const activeTypes = types.filter((item) => item.isActive)
        setQtLoadState({ scopeKey: qtScopeKey, items: activeTypes, error: '' })
        setSelectedQuestionTypeId((current) =>
          activeTypes.some((item) => item.id === current) ? current : '',
        )
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setQtLoadState({ scopeKey: qtScopeKey, items: [], error: getErrorMessage(error) })
      })
    return () => {
      controller.abort()
    }
  }, [qtScopeKey])

  const courseOptions = useMemo(
    () =>
      availableCourses.map((course) => ({
        value: course.id,
        label: `${course.code} · ${course.name}`,
      })),
    [availableCourses],
  )
  const [title, setTitle] = useState('')
  const [content, setContent] = useState('')
  const [sampleAnswer, setSampleAnswer] = useState('')
  const [keyPointsInput, setKeyPointsInput] = useState('')
  const [difficulty, setDifficulty] = useState<QuestionDifficulty>('medium')
  const [bloomLevel, setBloomLevel] = useState<BloomLevel>('Apply')
  const [rubricName, setRubricName] = useState('')
  const [rubricDescription, setRubricDescription] = useState('')
  const [manualSource, setManualSource] = useState<QuestionSource>('manual')
  const [criteria, setCriteria] = useState<CriterionForm[]>(() => [
    createCriterion(5),
    createCriterion(5),
  ])
  const [manualErrors, setManualErrors] = useState<ManualFieldErrors>({})
  const [criterionErrors, setCriterionErrors] = useState<CriterionFieldErrors>({})
  const [collapsedCriteriaIds, setCollapsedCriteriaIds] = useState<Record<string, boolean>>({})
  const [manualNotice, setManualNotice] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [savedQuestionId, setSavedQuestionId] = useState('')
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [imageDescription, setImageDescription] = useState('')
  const [isUploadingImage, setIsUploadingImage] = useState(false)
  const [audioObjectKey, setAudioObjectKey] = useState<string | null>(null)
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string | null>(null)
  const [isUploadingAudio, setIsUploadingAudio] = useState(false)
  const [cefrLevel, setCefrLevel] = useState<CefrLevel | ''>('')
  const [englishTopic, setEnglishTopic] = useState('')
  const [subItemCountInput, setSubItemCountInput] = useState('1')
  const [sourcePassage, setSourcePassage] = useState('')
  const [sourceAudioObjectKey, setSourceAudioObjectKey] = useState<string | null>(null)
  const [sourceAudioFileName, setSourceAudioFileName] = useState('')
  const [sourceTranscript, setSourceTranscript] = useState('')
  const [sourceTranscriptReviewed, setSourceTranscriptReviewed] = useState(false)
  const [sourceAudioError, setSourceAudioError] = useState('')
  const [isUploadingStimulusAudio, setIsUploadingStimulusAudio] = useState(false)
  const [isTranscribingStimulusAudio, setIsTranscribingStimulusAudio] = useState(false)
  const [sourceImageObjectKey, setSourceImageObjectKey] = useState<string | null>(null)
  const [sourceImageUrl, setSourceImageUrl] = useState<string | null>(null)
  const [sourceImageFileName, setSourceImageFileName] = useState('')
  const [isUploadingSourceImage, setIsUploadingSourceImage] = useState(false)
  const [sourceImageError, setSourceImageError] = useState('')
  const sourceAudioControllerRef = useRef<AbortController | null>(null)
  const sourceImageInputRef = useRef<HTMLInputElement>(null)
  const [isTestingTts, setIsTestingTts] = useState(false)
  const isTestingTtsRef = useRef(false)
  const [subItems, setSubItems] = useState<ExamQuestionItemDraft[]>([])
  const [subItemErrors, setSubItemErrors] = useState<Record<string, string>>({})
  const [minWordsInput, setMinWordsInput] = useState('')
  const [maxWordsInput, setMaxWordsInput] = useState('')
  const [authoringConfigJson, setAuthoringConfigJson] = useState('')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const pasteScopeRef = useRef<HTMLElement>(null)
  const isUploadingImageRef = useRef(false)

  const selectedQuestionType = useMemo(
    () => availableQuestionTypes.find((qt) => qt.id === selectedQuestionTypeId),
    [availableQuestionTypes, selectedQuestionTypeId],
  )
  const selectedArchetype = isExamScope || isEnglishCourse
    ? normalizeQuestionArchetype(selectedQuestionType?.archetypeCode)
    : 'ORAL_STANDARD'
  const selectableAiQuestionTypes = useMemo(
    () =>
      !isEnglishCourse || isExamScope
        ? availableQuestionTypes
        : availableQuestionTypes.filter(
            (questionType) =>
              !ENGLISH_PRACTICE_BLOCKED_ARCHETYPES.has(
                normalizeQuestionArchetype(questionType.archetypeCode),
              ),
          ),
    [availableQuestionTypes, isEnglishCourse, isExamScope],
  )
  const aiQuestionTypeOptions = useMemo(
    () =>
      selectableAiQuestionTypes.map((qt) => {
        const shortLabel = getArchetypeMeta(qt.archetypeCode).shortLabel
        const baseLabel = qt.code ? `${qt.name} (${qt.code})` : qt.name
        return { value: qt.id, label: `${baseLabel} · ${shortLabel}` }
      }),
    [selectableAiQuestionTypes],
  )
  const questionTypeOptionsForCurrentBank =
    isEnglishCourse && !isExamScope ? aiQuestionTypeOptions : questionTypeOptions
  const isListeningEnglishType = useMemo(() => {
    if (!isEnglishCourse || !selectedQuestionType) return false
    if (selectedArchetype === 'AUDIO_PROMPT_ORAL') return true
    if (selectedArchetype !== 'STIMULUS_MULTI_ORAL') return false
    const descriptor = `${selectedQuestionType.code ?? ''} ${selectedQuestionType.name}`.toLocaleLowerCase()
    return descriptor.includes('listening') || descriptor.includes('audio') || descriptor.includes('nghe')
  }, [isEnglishCourse, selectedArchetype, selectedQuestionType])
  const selectedArchetypeMeta = getArchetypeMeta(selectedArchetype)
  const supportsAudioStimulus =
    isExamScope &&
    (selectedArchetype === 'STIMULUS_MULTI_ORAL' || selectedArchetype === 'ORAL_STANDARD')
  const requiresAudioStimulus = false
  const showAudioField = supportsAudioStimulus
  const isReadingWordsArchetype =
    isQuestionTypeRequired && selectedArchetype === 'ORAL_CLOZE_READ_ALOUD'
  const isComplexExamAiArchetype =
    isQuestionTypeRequired && AI_COMPLEX_EXAM_ARCHETYPES.has(selectedArchetype)
  const requiresSubItems =
    isQuestionTypeRequired &&
    (selectedArchetype === 'STIMULUS_MULTI_ORAL' ||
      selectedArchetype === 'AUDIO_PROMPT_ORAL' ||
      selectedArchetype === 'ORAL_CLOZE_READ_ALOUD')
  const showSubItemsEditor = requiresSubItems
  const supportsWritingConfig = isExamScope && selectedArchetype === 'TEXT_WRITING'
  const showWritingConfig = supportsWritingConfig
  const showPresentationFields =
    isExamScope &&
    (selectedArchetype === 'AI_ROLEPLAY' || selectedArchetype === 'STIMULUS_MULTI_ORAL')
  const showTtsPreview =
    !isReadingWordsArchetype &&
    selectedArchetype !== 'TEXT_WRITING' &&
    selectedArchetype !== 'AUDIO_PROMPT_ORAL' &&
    selectedArchetype !== 'ORAL_REPRODUCTION' &&
    selectedArchetype !== 'AI_ROLEPLAY' &&
    !(selectedArchetype === 'STIMULUS_MULTI_ORAL' && Boolean(audioObjectKey?.trim()))

  useEffect(() => {
    return () => {
      sourceAudioControllerRef.current?.abort()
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
        stylePrompt: isLanguageCourse(selectedCourseCode, selectedAcademicProgramCode)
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

  const clearManualError = (...keys: Array<keyof ManualFieldErrors>) => {
    setManualErrors((current) => {
      if (!keys.some((key) => current[key])) return current
      const next = { ...current }
      for (const key of keys) delete next[key]
      return next
    })
  }

  const uploadImageFile = async (file: File) => {
    if (manualSource !== 'manual' || isSaving || isUploadingImage || isUploadingImageRef.current) {
      return
    }

    if (file.size > 5 * 1024 * 1024) {
      toast.error('Kích thước tệp vượt quá 5MB. Vui lòng chọn ảnh nhỏ hơn.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    const validTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp']
    if (!validTypes.includes(file.type.toLowerCase())) {
      toast.error('Định dạng tệp không được hỗ trợ. Chỉ chấp nhận PNG, JPG, JPEG hoặc WEBP.')
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    isUploadingImageRef.current = true
    setIsUploadingImage(true)
    try {
      const uploadRes = await questionService.uploadQuestionImage(file, imageDescription)
      setImageUrl(uploadRes.imageUrl)
      clearManualError('imageUrl')
      toast.success('Đã tải hình ảnh sơ đồ thành công!')
    } catch (uploadErr) {
      toast.error(getErrorMessage(uploadErr) || 'Không thể tải hình ảnh lên.')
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
    if (isEnglishCourse || manualSource !== 'manual' || isSaving || isUploadingImage || isUploadingImageRef.current) {
      return
    }
    const file = extractClipboardImageFile(event)
    if (!file) return
    event.preventDefault()
    void uploadImageFile(file)
  }

  useDocumentImagePaste(
    !isEnglishCourse && mode === 'manual' && step === 1 && manualSource === 'manual' && !isSaving && !isUploadingImage,
    pasteScopeRef,
    (file) => {
      void uploadImageFile(file)
    },
  )

  const handleRemoveImage = () => {
    setImageUrl(null)
    setImageDescription('')
    clearManualError('imageUrl', 'imageDescription')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const [aiCloSelection, setSelectedCloIds] = useState<string[]>()
  const selectedCloIds = aiCloSelection ?? (firstCloId ? [firstCloId] : [])
  const [generatedClos, setGeneratedClos] = useState<CourseClo[]>([])
  const [easyCountInput, setEasyCountInput] = useState('1')
  const [mediumCountInput, setMediumCountInput] = useState('1')
  const [hardCountInput, setHardCountInput] = useState('1')
  const [englishAiCountInput, setEnglishAiCountInput] = useState('3')
  const easyCount = parseDifficultyCountInput(easyCountInput)
  const mediumCount = parseDifficultyCountInput(mediumCountInput)
  const hardCount = parseDifficultyCountInput(hardCountInput)
  const englishAiCount = parseDifficultyCountInput(englishAiCountInput)
  const [targetBloomLevels, setTargetBloomLevels] = useState<BloomLevel[]>([
    'Understand',
    'Apply',
    'Analyze',
  ])
  const [generation, setGeneration] = useState<GenerateQuestionsFromFlmResponse | null>(null)
  const [selectedGenerated, setSelectedGenerated] = useState<Set<string>>(new Set())
  const [savedGeneratedIds, setSavedGeneratedIds] = useState<Set<string>>(new Set())
  const [editingGeneratedTempId, setEditingGeneratedTempId] = useState('')
  const [aiErrors, setAiErrors] = useState<AiFieldErrors>({})
  const [aiNotice, setAiNotice] = useState('')
  const [isGenerating, setIsGenerating] = useState(false)
  const [isSavingGenerated, setIsSavingGenerated] = useState(false)

  const totalRubricScore = useMemo(
    () =>
      criteria.reduce(
        (sum, criterion) => sum + (Number.isFinite(criterion.maxScore) ? criterion.maxScore : 0),
        0,
      ),
    [criteria],
  )
  const rubricIsValid = Math.abs(totalRubricScore - 10) < 0.001
  const sampleAnswerIsValid = sampleAnswer.trim().length >= 50
  const numberOfQuestions =
    (Number.isFinite(easyCount) ? easyCount : 0) +
    (Number.isFinite(mediumCount) ? mediumCount : 0) +
    (Number.isFinite(hardCount) ? hardCount : 0)

  const clearAiError = (...keys: Array<keyof AiFieldErrors>) => {
    setAiErrors((current) => {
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

  const changeCourse = (value: string) => {
    if (value === courseId) return
    sourceAudioControllerRef.current?.abort()
    sourceAudioControllerRef.current = null
    setAvailableClos([])
    setSelectedCloId('')
    setSelectedQuestionTypeId('')
    setAudioObjectKey(null)
    setAudioPreviewUrl(null)
    setSourceAudioObjectKey(null)
    setSourceAudioFileName('')
    setSourceTranscript('')
    setSourceTranscriptReviewed(false)
    setSourceAudioError('')
    setIsUploadingStimulusAudio(false)
    setIsTranscribingStimulusAudio(false)
    setSourcePassage('')
    setSourceImageObjectKey(null)
    setSourceImageUrl(null)
    setSourceImageFileName('')
    setSourceImageError('')
    setCefrLevel('')
    setEnglishTopic('')
    setSubItemCountInput('1')
    setSubItems([])
    setSubItemErrors({})
    setMinWordsInput('')
    setMaxWordsInput('')
    setAuthoringConfigJson('')
    setSelectedCloIds(undefined)
    setGeneration(null)
    setSelectedGenerated(new Set())
    setSavedGeneratedIds(new Set())
    setCloLoadError('')
    setIsLoadingClos(isUuid(value))
    setCourseId(value)
    clearManualError('courseId', 'cloId', 'questionTypeId', 'audioObjectKey', 'items', 'authoringConfig')
    clearAiError('courseId', 'clo', 'questionTypeId')
  }

  const updateCriterion = <Key extends keyof CriterionForm>(
    localId: string,
    key: Key,
    value: CriterionForm[Key],
  ) => {
    if (key === 'criterionName') clearCriterionError(localId, 'name')
    if (key === 'maxScore' || key === 'maxScoreInput') {
      clearCriterionError(localId, 'score')
      clearManualError('rubricTotal')
    }
    setCriteria((current) =>
      current.map((criterion) => {
        if (criterion.localId !== localId) return criterion
        const next = { ...criterion, [key]: value }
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
    clearManualError('rubricTotal')
    const trimmed = rawValue.trim()
    const parsed = trimmed === '' ? Number.NaN : Number(trimmed)
    setCriteria((current) =>
      current.map((criterion) => {
        if (criterion.localId !== localId) return criterion
        return {
          ...criterion,
          maxScoreInput: rawValue,
          maxScore: parsed,
          weight: Number.isFinite(parsed) ? parsed / 10 : 0,
        }
      }),
    )
  }

  const changeBloomLevel = (value: BloomLevel) => {
    setBloomLevel(value)
    setCriteria((current) => current.map((criterion) => ({ ...criterion, bloomLevel: value })))
  }

  const addCriterion = () => {
    clearManualError('criteria')
    setCriteria((current) => [...current, createCriterion(0, bloomLevel)])
  }

  const removeCriterion = (localId: string) => {
    clearManualError('rubricTotal')
    setCriteria((current) =>
      current.length <= 2 ? current : current.filter((criterion) => criterion.localId !== localId),
    )
  }

  const distributeRubricEvenly = () => {
    if (criteria.length === 0) return
    clearManualError('rubricTotal')
    setCriterionErrors((current) => {
      const next: typeof current = {}
      for (const [id, err] of Object.entries(current)) {
        if (err.name) next[id] = { name: err.name }
      }
      return next
    })
    const baseCents = Math.floor(1000 / criteria.length)
    const remainder = 1000 % criteria.length
    setCriteria((current) =>
      current.map((criterion, idx) => {
        const score = (baseCents + (idx < remainder ? 1 : 0)) / 100
        return {
          ...criterion,
          maxScore: score,
          maxScoreInput: score.toFixed(2).replace(/\.00$/, ''),
          weight: score / 10,
        }
      }),
    )
  }

  const resetManualDraft = () => {
    setStep(1)
    setTitle('')
    setContent('')
    setSampleAnswer('')
    setKeyPointsInput('')
    setDifficulty('medium')
    setBloomLevel('Apply')
    setRubricName('')
    setRubricDescription('')
    setCriteria([
      createCriterion(5),
      createCriterion(5),
    ])
    setManualSource('manual')
    setSelectedCloId('')
    setEditingGeneratedTempId('')
    setSavedQuestionId('')
    setImageUrl(null)
    setImageDescription('')
    setAudioObjectKey(null)
    setAudioPreviewUrl(null)
    setSubItems(requiresSubItems ? createEmptySubItems(1) : [])
    setSubItemErrors({})
    setMinWordsInput('')
    setMaxWordsInput('')
    setAuthoringConfigJson('')
    if (fileInputRef.current) fileInputRef.current.value = ''
    setManualErrors({})
    setCriterionErrors({})
    setManualNotice('')
  }

  const editGeneratedDraft = (question: GeneratedQuestionDraft) => {
    if (generation) setCourseId(generation.courseId)
    if (question.questionTypeId) setSelectedQuestionTypeId(question.questionTypeId)
    const draftArchetype = normalizeQuestionArchetype(
      question.archetypeCode ?? selectedQuestionType?.archetypeCode,
    )
    const draftRequiresSubItems =
      isQuestionTypeRequired &&
      (draftArchetype === 'STIMULUS_MULTI_ORAL' ||
        draftArchetype === 'AUDIO_PROMPT_ORAL' ||
        draftArchetype === 'ORAL_CLOZE_READ_ALOUD')
    const normalizedCloCode = (question.cloCode ?? '').trim().toLocaleLowerCase()
    setSelectedCloId(
      isEnglishCourse
        ? ''
        : findGeneratedClo(question)?.id ??
            (question.cloId
              ? availableClos.find((clo) => clo.id === question.cloId)?.id
              : undefined) ??
            (normalizedCloCode
              ? availableClos.find(
                  (clo) => (clo.cloCode ?? '').trim().toLocaleLowerCase() === normalizedCloCode,
                )?.id
              : undefined) ??
            '',
    )
    setTitle(question.title)
    setContent(question.content)
    setSampleAnswer(question.modelAnswer)
    setKeyPointsInput(question.keyPoints.join('\n'))
    const nextDifficulty = question.difficulty
    const nextBloom = question.bloomLevel
    setDifficulty(nextDifficulty)
    setBloomLevel(nextBloom)
    setRubricName(question.rubric.name)
    setRubricDescription(question.rubric.description ?? '')
    setCriteria(
      question.rubric.criteria.map((criterion) => ({
        ...criterion,
        localId: crypto.randomUUID(),
        maxScoreInput: String(criterion.maxScore),
        description: criterion.description ?? '',
        weight: criterion.maxScore / 10,
        bloomLevel: nextBloom,
      })),
    )
    setManualSource('flm_api')
    setEditingGeneratedTempId(question.tempId)
    setSavedQuestionId('')
    setImageUrl(question.imageUrl ?? sourceImageUrl)
    setImageDescription('')
    setAudioObjectKey(question.audioObjectKey ?? sourceAudioObjectKey)
    setAuthoringConfigJson(question.authoringConfigJson ?? '')
    setSubItems(
      question.items?.length
        ? question.items.map((item) => ({
            ...(item.id ? { id: item.id } : {}),
            localId: crypto.randomUUID(),
            orderIndex: item.orderIndex,
            promptText: item.promptText,
            expectedAnswer: item.expectedAnswer ?? '',
            scoringNotes: item.scoringNotes ?? '',
            internalWeight: item.internalWeight,
            internalWeightInput: String(item.internalWeight),
            promptTtsAudioKey: item.promptTtsAudioKey,
          }))
        : draftRequiresSubItems
          ? createEmptySubItems(1)
          : [],
    )
    setSubItemErrors({})
    if (fileInputRef.current) fileInputRef.current.value = ''
    setManualErrors({})
    setCriterionErrors({})
    setManualNotice('Đã nạp đề xuất AI. Hãy rà soát và chỉnh sửa trước khi lưu bản nháp.')
    setMode('manual')
    setStep(1)
    window.scrollTo({
      top: 0,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    })
  }

  const validateManualForm = (requireCompletePresentation = false) => {
    const errors: ManualFieldErrors = {}
    const nextCriterionErrors: CriterionFieldErrors = {}
    const nextSubItemErrors: Record<string, string> = {}
    const canSaveIncompleteSubItems =
      isExamScope &&
      !requireCompletePresentation &&
      (selectedArchetype === 'STIMULUS_MULTI_ORAL' || isReadingWordsArchetype)
    const presentationMustBeComplete = !isExamScope || requireCompletePresentation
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

    if (!isUuid(courseId.trim())) errors.courseId = 'Vui lòng chọn môn học hợp lệ.'
    if (!isEnglishCourse && !availableClos.some((clo) => clo.id === selectedCloId)) {
      errors.cloId = 'Chọn CLO đang hoạt động của môn học trước khi lưu câu hỏi.'
    }
    if (isQuestionTypeRequired && !availableQuestionTypes.some((qt) => qt.id === selectedQuestionTypeId)) {
      errors.questionTypeId = 'Chọn Loại câu hỏi đang hoạt động của môn học trước khi lưu.'
    }
    const trimmedTitle = title.trim()
    if (!trimmedTitle) errors.title = 'Vui lòng nhập tiêu đề câu hỏi.'
    else if (trimmedTitle.length > MAX_QUESTION_TITLE_LENGTH)
      errors.title = 'Tiêu đề không được vượt quá 300 ký tự.'
    if (!content.trim()) errors.content = 'Vui lòng nhập nội dung câu hỏi.'
    if (manualSource !== 'manual') {
      if (imageUrl?.trim() || imageDescription.trim()) {
        errors.imageUrl = 'Câu hỏi nguồn AI không hỗ trợ đính kèm hình ảnh.'
      }
    } else {
      const trimmedImageUrl = imageUrl?.trim() ?? ''
      if (
        trimmedImageUrl &&
        (trimmedImageUrl.length > MAX_IMAGE_URL_LENGTH || !isSafeQuestionImageUrl(trimmedImageUrl))
      ) {
        errors.imageUrl =
          'Đường dẫn hình ảnh không hợp lệ (tối đa 500 ký tự, chỉ chấp nhận ảnh tải lên hệ thống hoặc đường dẫn HTTPS an toàn).'
      }
      if (imageDescription.trim().length > MAX_IMAGE_DESCRIPTION_LENGTH) {
        errors.imageDescription = 'Mô tả ảnh không được vượt quá 2000 ký tự.'
      }
    }
    if (requiresAudioStimulus && !audioObjectKey?.trim()) {
      errors.audioObjectKey =
        'Loại câu hỏi này bắt buộc đính kèm tệp âm thanh bài nghe (Audio R2).'
    }
    if (showSubItemsEditor) {
      if (requiresSubItems && subItemsToValidate.length < 1 && !canSaveIncompleteSubItems) {
        errors.items = 'Loại câu hỏi này cần ít nhất 1 câu hỏi con.'
      } else if (subItemsToValidate.length > 20) {
        errors.items = 'Một câu hỏi chỉ được tối đa 20 câu hỏi con.'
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
      if (isExamScope && selectedArchetype === 'AUDIO_PROMPT_ORAL') {
        const clips = subItems.map((i) => i.promptTtsAudioKey?.trim())
        if (!clips.length || clips.some((key) => !key) || new Set(clips).size !== clips.length) {
          errors.items = 'Mỗi câu hỏi con cần một tệp âm thanh riêng biệt.'
        }
      }
    }
    const nextConfigJson = supportsWritingConfig
      ? mergeWordLimits(authoringConfigJson, buildWritingWordLimitsJson(minWordsInput, maxWordsInput))
      : showPresentationFields
        ? normalizePresentationConfig(authoringConfigJson)
        : null
    if (showWritingConfig || showPresentationFields) {
      const configError =
        validateAuthoringConfigJson(nextConfigJson) ??
        (selectedArchetype === 'AI_ROLEPLAY'
          ? roleError(nextConfigJson, { minCues: 0, maxCues: 10 }, presentationMustBeComplete)
          : undefined)
      if (configError) errors.authoringConfig = configError
    }
    if (showPresentationFields || showSubItemsEditor) {
      const groupsError = presentationGroupsError(
        nextConfigJson,
        subItemsToValidate,
        presentationMustBeComplete,
      )
      if (groupsError) errors.items = groupsError
    }
    if (isReadingWordsArchetype) {
      const clozeError = clozeQuestionError(content, subItemsToValidate, presentationMustBeComplete)
      if (clozeError) errors.items = clozeError
    }
    if (!isReadingWordsArchetype && !sampleAnswerIsValid) {
      errors.sampleAnswer = 'Đáp án mẫu bắt buộc có ít nhất 50 ký tự.'
    }
    if (!isReadingWordsArchetype) {
      const trimmedRubricName = rubricName.trim()
      if (!trimmedRubricName) errors.rubricName = 'Vui lòng đặt tên cho Barem Rubric.'
      else if (trimmedRubricName.length > MAX_RUBRIC_NAME_LENGTH)
        errors.rubricName = 'Tên rubric không được vượt quá 200 ký tự.'
      if (criteria.length < 2) errors.criteria = 'Barem Rubric phải có ít nhất hai tiêu chí.'
      for (const criterion of criteria) {
        const entry: { name?: string; score?: string } = {}
        const trimmedCriterionName = criterion.criterionName.trim()
        if (!trimmedCriterionName) entry.name = 'Nhập tên tiêu chí.'
        else if (trimmedCriterionName.length > MAX_RUBRIC_NAME_LENGTH)
          entry.name = 'Tên tiêu chí tối đa 200 ký tự.'
        if (!Number.isFinite(criterion.maxScore) || criterion.maxScore < 0.01 || criterion.maxScore > 10)
          entry.score = 'Điểm phải từ 0.01 đến 10.'
        else if (!hasValidScorePrecision(criterion.maxScore))
          entry.score = 'Điểm chỉ hỗ trợ tối đa 2 chữ số thập phân.'
        if (entry.name || entry.score) nextCriterionErrors[criterion.localId] = entry
      }
      if (!rubricIsValid) errors.rubricTotal = 'Tổng điểm các tiêu chí phải bằng chính xác 10.0.'
    }

    return { errors, criterionErrors: nextCriterionErrors, subItemErrors: nextSubItemErrors }
  }

  const saveManualDraft = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSaving || isUploadingImage || isUploadingAudio || savedQuestionId) return
    if (step === 1 && !isReadingWordsArchetype) {
      const validation = validateManualForm()
      const {
        courseId,
        cloId,
        questionTypeId,
        title,
        content,
        imageUrl: imageUrlError,
        imageDescription: imageDescError,
        audioObjectKey: audioObjectKeyError,
        authoringConfig: authoringConfigError,
        items: itemsError,
        sampleAnswer,
      } = validation.errors
      setManualErrors({
        courseId,
        cloId,
        questionTypeId,
        title,
        content,
        imageUrl: imageUrlError,
        imageDescription: imageDescError,
        audioObjectKey: audioObjectKeyError,
        authoringConfig: authoringConfigError,
        items: itemsError,
        sampleAnswer,
      })
      setSubItemErrors(validation.subItemErrors)
      if (
        !courseId &&
        !cloId &&
        !questionTypeId &&
        !title &&
        !content &&
        !imageUrlError &&
        !imageDescError &&
        !audioObjectKeyError &&
        !authoringConfigError &&
        !itemsError &&
        Object.keys(validation.subItemErrors).length === 0 &&
        !sampleAnswer
      )
        setStep(2)
      return
    }
    const validation = validateManualForm()
    setManualErrors(validation.errors)
    setCriterionErrors(validation.criterionErrors)
    setSubItemErrors(validation.subItemErrors)
    if (
      Object.keys(validation.errors).length > 0 ||
      Object.keys(validation.criterionErrors).length > 0 ||
      Object.keys(validation.subItemErrors).length > 0
    ) {
      return
    }
    if (!isUuid(user?.id ?? '')) {
      toast.error(SESSION_INVALID_MESSAGE)
      return
    }

    const safeImageUrl =
      manualSource === 'manual' && imageUrl?.trim() ? imageUrl.trim() : null
    const safeImageDescription =
      safeImageUrl && imageDescription.trim() ? imageDescription.trim() : null
    const safeAudioObjectKey =
      showAudioField && audioObjectKey?.trim() ? audioObjectKey.trim() : null
    const safeAuthoringConfigJson = supportsWritingConfig
      ? mergeWordLimits(authoringConfigJson, buildWritingWordLimitsJson(minWordsInput, maxWordsInput))
      : showPresentationFields
        ? normalizePresentationConfig(authoringConfigJson)
        : null
    const itemsForDraft =
      isQuestionTypeRequired &&
      (selectedArchetype === 'STIMULUS_MULTI_ORAL' || isReadingWordsArchetype)
        ? subItems.filter((item) =>
            Boolean(
              item.promptText.trim() ||
                item.expectedAnswer.trim() ||
                item.scoringNotes.trim() ||
                item.promptTtsAudioKey?.trim(),
            ),
          )
        : subItems
    const serializedItems = requiresSubItems ? serializeQuestionItems(itemsForDraft) : []
    const effectiveSampleAnswer =
      isReadingWordsArchetype && itemsForDraft.length > 0
        ? synthesizeClozeSampleAnswer(sampleAnswer, itemsForDraft)
        : sampleAnswer.trim()
    const effectiveDifficulty: QuestionDifficulty = isEnglishCourse ? 'medium' : difficulty
    const effectiveBloomLevel: BloomLevel = isEnglishCourse ? 'Understand' : bloomLevel

    setManualNotice('')
    setIsSaving(true)
    try {
      const manualRubric = {
        name: rubricName.trim(),
        description: rubricDescription.trim() || null,
        totalMaxScore: 10,
        criteria: criteria.map((criterion, index) => ({
          criterionName: criterion.criterionName.trim(),
          maxScore: roundScore(criterion.maxScore),
          bloomLevel: effectiveBloomLevel,
          description: criterion.description.trim(),
          weight: roundWeight(criterion.maxScore),
          orderIndex: index + 1,
        })),
      }
      const requestPayload = {
        courseId: courseId.trim(),
        cloId: isEnglishCourse ? null : selectedCloId.trim() || null,
        ...(isQuestionTypeRequired ? { questionTypeId: selectedQuestionTypeId } : {}),
        title: title.trim(),
        content: content.trim(),
        sampleAnswer: effectiveSampleAnswer,
        keyPoints: splitTerms(keyPointsInput),
        difficulty: effectiveDifficulty,
        bloomLevel: effectiveBloomLevel,
        source: manualSource,
        usageScope: effectiveUsageScope,
        hasFollowUp: false,
        followUpPrompt: null,
        lecturerId: isUuid(user?.id ?? '') ? user?.id : undefined,
        imageUrl: safeImageUrl,
        imageDescription: safeImageDescription,
        ...(safeAudioObjectKey ? { audioObjectKey: safeAudioObjectKey } : {}),
        ...(safeAuthoringConfigJson ? { authoringConfigJson: safeAuthoringConfigJson } : {}),
        ...(serializedItems.length > 0 ? { items: serializedItems } : {}),
        ...(isReadingWordsArchetype ? {} : { rubric: manualRubric }),
      }
      const isDirectDepartmentHeadPublish = isDepartmentHead && !isExamScope
      let createdQuestionId: string | undefined
      if (isDirectDepartmentHeadPublish) {
        const batchResult = await questionService.batchApprove({
          courseId: courseId.trim(),
          approverId: isUuid(user?.id ?? '') ? user?.id : undefined,
          questions: [
            {
              title: title.trim(),
              content: content.trim(),
              difficulty: effectiveDifficulty,
              bloomLevel: effectiveBloomLevel,
              usageScope: 'practice',
              source: manualSource,
              modelAnswer: effectiveSampleAnswer,
              keyPoints: splitTerms(keyPointsInput),
              hasFollowUp: false,
              followUpPrompt: null,
              cloId: requestPayload.cloId,
              imageUrl: safeImageUrl,
              imageDescription: safeImageDescription,
              rubric: manualRubric,
            },
          ],
        })
        createdQuestionId = batchResult.questionIds?.[0]
        setSavedQuestionId(createdQuestionId ?? 'approved')
      } else {
        const result = isExamScope
          ? await questionService.createDraft(requestPayload)
          : await questionService.createPracticeQuestion(requestPayload)
        createdQuestionId = result.questionId
        setSavedQuestionId(result.questionId)
      }
      if (editingGeneratedTempId) {
        setSavedGeneratedIds((current) => new Set([...current, editingGeneratedTempId]))
        setSelectedGenerated((current) => {
          const next = new Set(current)
          next.delete(editingGeneratedTempId)
          return next
        })
        setAiNotice('')
        resetManualDraft()
        setMode('ai')
        setStep(2)
        onCreated?.(createdQuestionId)
        return
      }
      setManualNotice(
        isDirectDepartmentHeadPublish
          ? 'Đã lưu và duyệt thẳng câu hỏi vào kho luyện tập.'
          : isExamScope
            ? 'Đã lưu bản nháp câu hỏi vào kho đề thi thật.'
            : 'Đã lưu bản nháp luyện tập.',
      )
      onCreated?.(createdQuestionId)
      if (isDialog) onClose?.()
    } catch (saveError) {
      toast.error(getErrorMessage(saveError))
    } finally {
      setIsSaving(false)
    }
  }

  const submitSavedDraftForReview = async () => {
    if (!savedQuestionId || !isUuid(courseId.trim()) || isSubmittingReview) return
    if (!isUuid(user?.id ?? '')) {
      toast.error(SESSION_INVALID_MESSAGE)
      return
    }

    const validation = validateManualForm(true)
    setManualErrors(validation.errors)
    setCriterionErrors(validation.criterionErrors)
    setSubItemErrors(validation.subItemErrors)
    if (
      Object.keys(validation.errors).length > 0 ||
      Object.keys(validation.criterionErrors).length > 0 ||
      Object.keys(validation.subItemErrors).length > 0
    ) {
      if (validation.errors.authoringConfig || validation.errors.items) setStep(1)
      return
    }

    setIsSubmittingReview(true)
    setManualNotice('')
    try {
      const result = await questionService.batchSubmitForReview({
        courseId: courseId.trim(),
        questionIds: [savedQuestionId],
        submissionNotes: isExamScope
          ? 'Giảng viên gửi câu hỏi đề thi thật lên Trưởng Bộ môn thẩm định.'
          : 'Giảng viên gửi câu hỏi luyện tập lên Trưởng Bộ môn thẩm định.',
        lecturerId: user?.id,
      })
      setManualNotice(
        result.message ||
          (isExamScope
            ? 'Đã gửi câu hỏi đề thi thật lên Trưởng Bộ môn. Trạng thái: Chờ duyệt.'
            : 'Đã gửi câu hỏi luyện tập lên Trưởng Bộ môn. Trạng thái: Chờ duyệt.'),
      )
    } catch (submitError) {
      toast.error(getErrorMessage(submitError))
    } finally {
      setIsSubmittingReview(false)
    }
  }

  const toggleBloomLevel = (level: BloomLevel) => {
    setTargetBloomLevels((current) =>
      current.includes(level)
        ? current.length === 1
          ? current
          : current.filter((item) => item !== level)
        : [...current, level],
    )
  }

  const transcribeStimulusAudio = async (audioKey: string) => {
    const trimmedAudioKey = audioKey.trim()
    if (!isUuid(courseId.trim()) || !trimmedAudioKey) {
      setSourceAudioError('Chọn môn học và tải tệp âm thanh trước khi gỡ băng.')
      return
    }

    sourceAudioControllerRef.current?.abort()
    const controller = new AbortController()
    sourceAudioControllerRef.current = controller
    setIsTranscribingStimulusAudio(true)
    setSourceAudioError('')
    setSourceTranscript('')
    setSourceTranscriptReviewed(false)
    try {
      const result = await questionService.transcribeStimulusAudio(
        { courseId: courseId.trim(), audioObjectKey: trimmedAudioKey },
        controller.signal,
      )
      if (controller.signal.aborted) return
      setSourceTranscript(result.transcript)
      setSourceTranscriptReviewed(false)
    } catch (transcriptionError) {
      if (controller.signal.aborted) return
      setSourceAudioError(getErrorMessage(transcriptionError))
    } finally {
      if (sourceAudioControllerRef.current === controller) {
        sourceAudioControllerRef.current = null
        setIsTranscribingStimulusAudio(false)
      }
    }
  }

  const uploadStimulusAudio = async (file: File) => {
    if (!isUuid(courseId.trim())) {
      setSourceAudioError('Vui lòng chọn môn học trước khi tải âm thanh ngữ liệu.')
      return
    }
    if (!isAllowedStimulusAudioFile(file)) {
      setSourceAudioError('Chỉ hỗ trợ tệp âm thanh MP3 hoặc WAV.')
      return
    }

    sourceAudioControllerRef.current?.abort()
    const controller = new AbortController()
    sourceAudioControllerRef.current = controller
    setIsUploadingStimulusAudio(true)
    setSourceAudioError('')
    setSourceAudioObjectKey(null)
    setSourceAudioFileName('')
    setSourceTranscript('')
    setSourceTranscriptReviewed(false)
    try {
      const uploaded = await questionService.uploadQuestionAudio(
        file,
        courseId.trim(),
        controller.signal,
      )
      if (controller.signal.aborted) return
      setSourceAudioObjectKey(uploaded.audioObjectKey)
      setSourceAudioFileName(file.name)
      setIsUploadingStimulusAudio(false)
      if (sourceAudioControllerRef.current === controller) {
        sourceAudioControllerRef.current = null
      }
      await transcribeStimulusAudio(uploaded.audioObjectKey)
    } catch (uploadError) {
      if (controller.signal.aborted) return
      setSourceAudioError(getErrorMessage(uploadError))
    } finally {
      if (sourceAudioControllerRef.current === controller) {
        sourceAudioControllerRef.current = null
      }
      if (!controller.signal.aborted) setIsUploadingStimulusAudio(false)
    }
  }

  const uploadSourceImage = async (file: File) => {
    setSourceImageError('')
    setSourceImageObjectKey(null)
    setSourceImageUrl(null)
    setSourceImageFileName('')
    setIsUploadingSourceImage(true)
    try {
      const uploaded = await questionService.uploadQuestionImage(file)
      setSourceImageObjectKey(uploaded.objectKey)
      setSourceImageUrl(uploaded.imageUrl)
      setSourceImageFileName(uploaded.fileName || file.name)
    } catch (uploadError) {
      setSourceImageError(getErrorMessage(uploadError))
    } finally {
      setIsUploadingSourceImage(false)
    }
  }

  const generateQuestions = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isGenerating || isLoadingClos || (isQuestionTypeRequired && isLoadingQuestionTypes)) return
    const selectedClos = isEnglishCourse
      ? availableClos
      : availableClos.filter((clo) => selectedCloIds.includes(clo.id))
    const errors: AiFieldErrors = {}
    if (!isUuid(courseId.trim())) errors.courseId = 'Vui lòng chọn môn học hợp lệ.'
    if (!isEnglishCourse && selectedClos.length === 0) {
      errors.clo = 'Chọn ít nhất một CLO của môn học.'
    }
    if (isQuestionTypeRequired && !selectableAiQuestionTypes.some((qt) => qt.id === selectedQuestionTypeId)) {
      errors.questionTypeId =
        'Vui lòng chọn Loại câu hỏi đang hoạt động trước khi tạo bằng AI.'
    }
    const aiTotalCount = isEnglishCourse ? englishAiCount : numberOfQuestions
    if (
      isEnglishCourse
        ? !Number.isInteger(englishAiCount) || englishAiCount < 1 || englishAiCount > 10
        : [easyCount, mediumCount, hardCount].some((count) => !Number.isInteger(count) || count < 0) ||
          numberOfQuestions < 1 ||
          numberOfQuestions > 10
    ) {
      errors.numberOfQuestions = 'Số câu cần sinh phải từ 1 đến 10.'
    }
    const parsedSubItemCount = Number(subItemCountInput)
    const maxSubItemCount = selectedArchetypeMeta.supportsSubItems
      ? selectedArchetypeMeta.maxSubItemsCeiling
      : 1
    if (isEnglishCourse) {
      if (!cefrLevel) errors.cefrLevel = 'Chọn bậc CEFR để AI tạo nội dung phù hợp.'
      if (englishTopic.trim().length > 300) {
        errors.topic = 'Chủ đề không được vượt quá 300 ký tự.'
      }
      if (
        !Number.isInteger(parsedSubItemCount) ||
        parsedSubItemCount < 1 ||
        parsedSubItemCount > maxSubItemCount
      ) {
        errors.subItemCount = `Số câu hỏi con phải từ 1 đến ${maxSubItemCount} theo loại câu hỏi đã chọn.`
      }
      if (sourcePassage.trim().length > MAX_SOURCE_PASSAGE_LENGTH) {
        errors.sourcePassage = `Đoạn văn gốc không được vượt quá ${MAX_SOURCE_PASSAGE_LENGTH.toLocaleString()} ký tự.`
      }
      const hasSource = Boolean(
        sourcePassage.trim() || sourceImageObjectKey || (isListeningEnglishType && sourceAudioObjectKey),
      )
      if (!englishTopic.trim() && !hasSource) {
        errors.topic = 'Nhập chủ đề hoặc cung cấp học liệu gốc trước khi sinh câu hỏi.'
      }
      if (isListeningEnglishType) {
        if (!sourceAudioObjectKey) {
          errors.audioObjectKey = 'Tải tệp MP3/WAV ngữ liệu nghe trước khi sinh câu hỏi.'
        }
        if (!sourceTranscript.trim() || !sourceTranscriptReviewed) {
          errors.verifiedTranscript = 'Rà soát bản gỡ băng và xác nhận trước khi sinh câu hỏi.'
        } else if (sourceTranscript.trim().length > MAX_VERIFIED_TRANSCRIPT_LENGTH) {
          errors.verifiedTranscript = `Bản gỡ băng không được vượt quá ${MAX_VERIFIED_TRANSCRIPT_LENGTH.toLocaleString()} ký tự.`
        }
      }
      if (isUploadingSourceImage) {
        errors.imageObjectKey = 'Đợi ảnh học liệu tải xong rồi mới sinh câu hỏi.'
      }
    }
    setAiErrors(errors)
    if (Object.keys(errors).length > 0) return
    if (!isUuid(user?.id ?? '')) {
      toast.error(SESSION_INVALID_MESSAGE)
      return
    }

    setAiNotice('')
    setGeneration(null)
    setSelectedGenerated(new Set())
    setSavedGeneratedIds(new Set())
    setEditingGeneratedTempId('')
    setIsGenerating(true)
    try {
      const generationRequest = {
        courseId: courseId.trim(),
        selectedCloCodes: selectedClos.map((clo) => clo.cloCode),
        topics: [],
        numberOfQuestions: aiTotalCount,
        usageScope: effectiveUsageScope,
        targetBloomLevels: isEnglishCourse ? ['Understand' as BloomLevel] : targetBloomLevels,
        difficultyDistribution: isEnglishCourse
          ? { easy: 0, medium: aiTotalCount, hard: 0 }
          : { easy: easyCount, medium: mediumCount, hard: hardCount },
        requesterUserId: isUuid(user?.id ?? '') ? user?.id : undefined,
        ...(isEnglishCourse
          ? {
              targetBank: isExamScope ? ('OFFICIAL' as const) : ('PRACTICE' as const),
              questionTypeId: selectedQuestionTypeId,
              cefrLevel: cefrLevel as CefrLevel,
              topic: englishTopic.trim() || null,
              subItemCount: parsedSubItemCount,
              sourcePassage: sourcePassage.trim() || null,
              audioObjectKey: isListeningEnglishType ? sourceAudioObjectKey : null,
              verifiedTranscript: isListeningEnglishType ? sourceTranscript.trim() : null,
              imageObjectKey: sourceImageObjectKey,
            }
          : {}),
      }
      const result = await questionService.generateFromClo(generationRequest)
      setGeneration(result)
      setGeneratedClos(selectedClos)
      setStep(2)
      setSelectedGenerated(
        isComplexExamAiArchetype
          ? new Set()
          : new Set(
              result.questions
                .filter((question) => getGeneratedQuestionValidity(question))
                .map((question) => question.tempId),
            ),
      )
    } catch (generationError) {
      toast.error(getErrorMessage(generationError))
    } finally {
      setIsGenerating(false)
    }
  }

  const toggleGeneratedQuestion = (question: GeneratedQuestionDraft) => {
    if (
      isComplexExamAiArchetype ||
      !getGeneratedQuestionValidity(question) ||
      savedGeneratedIds.has(question.tempId)
    ) {
      return
    }
    setSelectedGenerated((current) => {
      const next = new Set(current)
      if (next.has(question.tempId)) next.delete(question.tempId)
      else next.add(question.tempId)
      return next
    })
  }

  const findGeneratedClo = (question: GeneratedQuestionDraft) => {
    const normalizedCloCode = (question.cloCode ?? '').trim().toLowerCase()
    return (
      (question.cloId
        ? generatedClos.find((clo) => clo.id === question.cloId)
        : undefined) ??
      (normalizedCloCode
        ? generatedClos.find(
            (clo) => (clo.cloCode ?? '').trim().toLowerCase() === normalizedCloCode,
          )
        : undefined) ??
      (generatedClos.length === 1 ? generatedClos[0] : undefined)
    )
  }

  const saveGeneratedDrafts = async () => {
    if (isComplexExamAiArchetype) {
      toast.error(
        'Loại câu hỏi thi thật này yêu cầu câu hỏi con hoặc cấu hình đặc thù. Vui lòng bấm "Chỉnh sửa trước khi lưu" trên từng câu để bổ sung đầy đủ trước khi lưu.',
      )
      return
    }
    if (!generation || selectedGenerated.size === 0 || isSavingGenerated || savingGeneratedRef.current) return
    if (!isUuid(user?.id ?? '')) {
      toast.error(SESSION_INVALID_MESSAGE)
      return
    }
    savingGeneratedRef.current = true
    setAiNotice('')
    setIsSavingGenerated(true)

    try {
      const selected = generation.questions.filter(
        (question) =>
          selectedGenerated.has(question.tempId) && !savedGeneratedIds.has(question.tempId),
      )
      if (selected.length === 0) {
        return
      }
      let savedCount = 0
      let failedCount = 0
      const failures: string[] = []
      const successfulIds = new Set<string>()
      const isDirectDepartmentHeadPublish = isDepartmentHead && !isExamScope

      if (isDirectDepartmentHeadPublish) {
        const readyItems: Array<{
          tempId: string
          payload: {
            title: string
            content: string
            difficulty: QuestionDifficulty
            bloomLevel: BloomLevel
            usageScope: 'practice'
            source: QuestionSource
            modelAnswer: string
            keyPoints: string[]
            hasFollowUp: boolean
            followUpPrompt: null
            cloId?: string | null
            rubric: {
              name: string
              description?: string | null
              totalMaxScore: number
              criteria: Array<{
                criterionName: string
                maxScore: number
                bloomLevel: BloomLevel
                description: string
                weight: number
                orderIndex: number
              }>
            }
          }
        }> = []

        for (const question of selected) {
          const clo =
            findGeneratedClo(question) ??
            availableClos.find(
              (item) =>
                item.cloCode.toLocaleLowerCase() === (question.cloCode ?? '').trim().toLocaleLowerCase(),
            )
          if (!clo && !isEnglishCourse) {
            failedCount += 1
            failures.push(`${question.title}: CLO chưa khớp. Mở bản nháp để chọn CLO trước khi lưu.`)
            continue
          }
          readyItems.push({
            tempId: question.tempId,
            payload: {
              title: question.title,
              content: question.content,
              difficulty: isEnglishCourse ? 'medium' : question.difficulty,
              bloomLevel: isEnglishCourse ? 'Understand' : question.bloomLevel,
              usageScope: 'practice',
              source: 'flm_api',
              modelAnswer: question.modelAnswer,
              keyPoints: question.keyPoints,
              hasFollowUp: false,
              followUpPrompt: null,
              cloId: isEnglishCourse ? null : clo?.id ?? null,
              rubric: {
                ...question.rubric,
                totalMaxScore: 10,
                criteria: question.rubric.criteria.map((criterion, index) => ({
                  ...criterion,
                  weight: criterion.maxScore / 10,
                  orderIndex: index + 1,
                })),
              },
            },
          })
        }

        if (readyItems.length > 0) {
          try {
            const result = await questionService.batchApprove({
              courseId: generation.courseId,
              approverId: isUuid(user?.id ?? '') ? user?.id : undefined,
              questions: readyItems.map((entry) => entry.payload),
            })
            const approvedCount = result.approvedCount ?? readyItems.length
            if (approvedCount > 0) {
              savedCount = approvedCount
              for (const entry of readyItems) successfulIds.add(entry.tempId)
            } else {
              failedCount += readyItems.length
              failures.push('Hệ thống không phê duyệt được câu hỏi nào. Vui lòng thử lại.')
            }
          } catch (saveError) {
            failedCount += readyItems.length
            failures.push(getErrorMessage(saveError))
          }
        }
      } else {
        for (const question of selected) {
          try {
            const clo =
              findGeneratedClo(question) ??
              availableClos.find(
                (item) =>
                  item.cloCode.toLocaleLowerCase() ===
                  (question.cloCode ?? '').trim().toLocaleLowerCase(),
              )
            if (!clo && !isEnglishCourse) {
              throw new Error('CLO chưa khớp. Mở bản nháp để chọn CLO trước khi lưu.')
            }
            if (
              isExamScope &&
              !availableQuestionTypes.some((qt) => qt.id === selectedQuestionTypeId)
            ) {
              throw new Error(
                'Bắt buộc chọn Loại câu hỏi thi thật đang hoạt động trước khi lưu vào kho đề thi thật.',
              )
            }
            const rubricPayload = {
              ...question.rubric,
              totalMaxScore: 10,
              criteria: question.rubric.criteria.map((criterion, index) => ({
                ...criterion,
                weight: criterion.maxScore / 10,
                orderIndex: index + 1,
              })),
            }
            const resolvedCloId = isEnglishCourse ? null : clo?.id ?? null
            const resolvedDiff = isEnglishCourse ? 'medium' : question.difficulty
            const resolvedBloom = isEnglishCourse ? 'Understand' : question.bloomLevel
            const generatedQuestionItems = question.items?.map((item) => ({
              orderIndex: item.orderIndex,
              promptText: item.promptText,
              expectedAnswer: item.expectedAnswer,
              scoringNotes: item.scoringNotes,
              internalWeight: item.internalWeight,
              promptTtsAudioKey: item.promptTtsAudioKey,
            }))
            const generatedAuthoringFields = {
              ...(isQuestionTypeRequired
                ? { questionTypeId: question.questionTypeId ?? selectedQuestionTypeId.trim() }
                : {}),
              ...(question.audioObjectKey ? { audioObjectKey: question.audioObjectKey } : {}),
              ...(question.authoringConfigJson
                ? { authoringConfigJson: question.authoringConfigJson }
                : {}),
              ...(generatedQuestionItems?.length ? { items: generatedQuestionItems } : {}),
            }
            if (isExamScope) {
              await questionService.createDraft({
                courseId: generation.courseId,
                cloId: resolvedCloId,
                ...generatedAuthoringFields,
                title: question.title,
                content: question.content,
                sampleAnswer: question.modelAnswer,
                keyPoints: question.keyPoints,
                difficulty: resolvedDiff,
                bloomLevel: resolvedBloom,
                source: 'flm_api',
                usageScope: 'exam',
                hasFollowUp: false,
                followUpPrompt: null,
                rubric: rubricPayload,
              })
            } else {
              await questionService.createPracticeQuestion({
                courseId: generation.courseId,
                cloId: resolvedCloId,
                ...generatedAuthoringFields,
                title: question.title,
                content: question.content,
                sampleAnswer: question.modelAnswer,
                keyPoints: question.keyPoints,
                difficulty: resolvedDiff,
                bloomLevel: resolvedBloom,
                source: 'flm_api',
                usageScope: 'practice',
                hasFollowUp: false,
                followUpPrompt: null,
                lecturerId: isUuid(user?.id ?? '') ? user?.id : undefined,
                rubric: rubricPayload,
              })
            }
            savedCount += 1
            successfulIds.add(question.tempId)
          } catch (saveError) {
            failedCount += 1
            failures.push(`${question.title}: ${getErrorMessage(saveError)}`)
          }
        }
      }

      if (savedCount > 0) {
        setAiNotice(
          isDirectDepartmentHeadPublish
            ? `Đã lưu và duyệt thẳng ${savedCount}/${selected.length} câu hỏi AI vào ngân hàng luyện tập.`
            : isExamScope
              ? `Đã lưu ${savedCount}/${selected.length} bản nháp câu hỏi AI vào kho đề thi thật. Tiếp tục gửi duyệt tại Ngân hàng câu hỏi.`
              : `Đã lưu ${savedCount}/${selected.length} bản nháp câu hỏi AI vào kho luyện tập. Tiếp tục gửi duyệt tại Ngân hàng câu hỏi luyện tập.`,
        )
        setSavedGeneratedIds((current) => new Set([...current, ...successfulIds]))
        setSelectedGenerated(
          (current) => new Set([...current].filter((tempId) => !successfulIds.has(tempId))),
        )
        onCreated?.()
      }
      if (failures.length > 0) {
        toast.error(`Không lưu được ${failedCount || failures.length} câu hỏi. ${failures[0]}`)
      }
    } finally {
      savingGeneratedRef.current = false
      setIsSavingGenerated(false)
    }
  }

  const dialogBusy =
    isSaving ||
    isSubmittingReview ||
    isGenerating ||
    isSavingGenerated ||
    isUploadingImage ||
    isUploadingAudio
  const metaLoading = isLoadingClos || (isQuestionTypeRequired && isLoadingQuestionTypes)
  const flowName = mode === 'manual' ? 'Soạn câu hỏi thủ công' : 'Tạo bộ câu hỏi bằng AI'
  const stepNames =
    mode === 'manual'
      ? ['Nội dung', 'Barem rubric']
      : ['Thiết lập', 'Rà soát']

  const chooseFlow = (flow: StudioMode) => {
    setMode(flow)
    setStep(1)
  }

  const flowPicker = (
    <section className="mx-auto w-full max-w-3xl" aria-label="Chọn cách tạo câu hỏi">
      <div className="grid gap-2.5">
        {([
          { id: 'manual', label: 'Soạn câu hỏi thủ công', hint: 'Tạo một câu, có thể đính kèm ảnh.', icon: FilePenLine },
          { id: 'ai', label: 'Tạo bộ câu hỏi bằng AI', hint: 'Tạo nhiều câu, rà soát trước khi lưu.', icon: WandSparkles },
        ] as const).map(({ id, label, hint, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => chooseFlow(id)}
            className="group flex items-center gap-3 rounded-xl border border-[#9EB7D2] bg-white p-3.5 text-left shadow-sm transition hover:border-[#4988C4] hover:bg-[#f4faff] hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
          >
            <span className={cn(
              'grid size-8 shrink-0 place-items-center rounded-xl',
              id === 'manual' ? 'bg-[#e5f1fc] text-[#1C4D8D]' : 'bg-violet-100 text-violet-700',
            )}>
              <Icon className="size-4" aria-hidden="true" />
            </span>
            <span className="flex min-w-0 flex-1 items-center gap-3">
              <span className="flex-1">
                <span className="block text-sm font-bold text-[#0F2854]">{label}</span>
                <span className="mt-1 block text-xs leading-snug text-[#1E3A5F]">{hint}</span>
              </span>
              <ChevronRight className="mt-0.5 size-4 shrink-0 text-[#1C4D8D] motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" aria-hidden="true" />
            </span>
          </button>
        ))}
      </div>
    </section>
  )

  const stepNavigation = (
    <div className="rounded-xl border border-[#c4d8ec] bg-white px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold tracking-tight text-[#0F2854]">{flowName}</h2>
        {!isDialog && (
        <button
          type="button"
          className={cn(ds.outlineButton, 'enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB]')}
          disabled={dialogBusy}
          onClick={() => {
            if (step === 2 && !savedQuestionId) {
              setStep(1)
            } else if (editingGeneratedTempId) {
              resetManualDraft()
              setMode('ai')
              setStep(2)
            } else {
              if (savedQuestionId) resetManualDraft()
              setMode(null)
            }
          }}
        >
          {step === 2 && !savedQuestionId ? 'Quay lại' : editingGeneratedTempId ? 'Về danh sách AI' : 'Đổi cách tạo'}
        </button>
        )}
      </div>
    </div>
  )

  const progress = mode && !(mode === 'manual' && isReadingWordsArchetype) && (
    <TwoStepProgress
      label="Tiến độ tạo câu hỏi"
      step={step}
      steps={[{ id: 1, title: stepNames[0] }, { id: 2, title: stepNames[1] }]}
      disabled={dialogBusy || Boolean(savedQuestionId)}
      canAdvance={mode === 'manual' || step === 2}
      onStepChange={(target) => {
        if (target === 1) setStep(1)
        else if (step === 1) document.querySelector<HTMLFormElement>('#create-practice-manual-form')?.requestSubmit()
      }}
    />
  )

  const dialogFooter = (
    <DialogFooter className="flex-row flex-wrap items-center justify-between gap-2 sm:justify-between">
      {mode && (
        <button
          type="button"
          className={cn(ds.outlineButton, 'enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB]')}
          disabled={dialogBusy}
          onClick={() => {
            if (step === 2 && !savedQuestionId) {
              setStep(1)
            } else if (editingGeneratedTempId) {
              resetManualDraft()
              setMode('ai')
              setStep(2)
            } else {
              if (savedQuestionId) resetManualDraft()
              setMode(null)
            }
          }}
        >
          {step === 2 && !savedQuestionId ? 'Quay lại' : editingGeneratedTempId ? 'Về danh sách AI' : 'Đổi cách tạo'}
        </button>
      )}
      {mode === 'manual' ? (
        <>
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {manualNotice && (
              <p
                className="mr-auto max-w-28 truncate text-xs font-semibold text-[#176f58]"
                title={manualNotice}
                role="status"
              >
                {manualNotice}
              </p>
            )}
            {(step === 2 || isReadingWordsArchetype) && savedQuestionId ? (
              <>
                <button type="button" onClick={resetManualDraft} disabled={dialogBusy} className={cn(ds.outlineButton, 'enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB]')}>
                  <RotateCcw className="size-3.5" />
                  Soạn câu khác
                </button>
                {!isDepartmentHead && (
                  <button
                    type="button"
                    onClick={() => void submitSavedDraftForReview()}
                    disabled={isSubmittingReview}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#16836a] px-4 text-sm font-bold text-white shadow-[0_8px_16px_rgba(22,131,106,0.22)] transition duration-200 hover:-translate-y-0.5 hover:bg-[#136f5a] disabled:pointer-events-none disabled:opacity-45 motion-reduce:transform-none"
                  >
                    {isSubmittingReview ? (
                      <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                    ) : (
                      <Send className="size-4" />
                    )}
                    {isSubmittingReview ? 'Đang gửi...' : 'Gửi duyệt'}
                  </button>
                )}
              </>
            ) : (
              <>
                <button type="button" onClick={onClose} disabled={dialogBusy} className={cn(ds.outlineButton, 'enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB]')}>
                  Hủy
                </button>
                <button type="submit" form="create-practice-manual-form" disabled={dialogBusy || metaLoading} className={cn(ds.primaryButton, 'border border-transparent enabled:hover:border-[#0F2854] enabled:hover:bg-[#0F2854]')}>
                  {isSaving ? (
                    <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <Save className="size-4" />
                  )}
                  {step === 1 && !isReadingWordsArchetype
                    ? 'Tiếp tục'
                    : isSaving
                      ? 'Đang lưu...'
                      : isDepartmentHead
                        ? 'Lưu vào kho luyện tập'
                        : 'Lưu bản nháp'}
                </button>
              </>
            )}
          </div>
        </>
      ) : mode === 'ai' ? (
        step === 1 ? (
          <button type="submit" form="create-practice-ai-form" disabled={dialogBusy || metaLoading} className={cn(ds.primaryButton, 'border border-transparent enabled:hover:border-[#0F2854] enabled:hover:bg-[#0F2854]')}>
            {isGenerating ? 'Đang tạo…' : 'Tạo bộ câu hỏi'}
          </button>
        ) : (
          <button type="button" onClick={() => void saveGeneratedDrafts()}
            disabled={dialogBusy || selectedGenerated.size === 0 || isComplexExamAiArchetype} className={cn(ds.primaryButton, 'border border-transparent enabled:hover:border-[#0F2854] enabled:hover:bg-[#0F2854]')}>
            {isSavingGenerated
              ? 'Đang lưu…'
              : isDepartmentHead
                ? `Lưu ${selectedGenerated.size} câu vào kho`
                : `Lưu ${selectedGenerated.size} bản nháp`}
          </button>
        )
      ) : null}
    </DialogFooter>
  )

  const pageChrome = !isDialog ? (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          to={
            isDepartmentHead
              ? ROUTE_PATHS.departmentHead.questionBank
              : ROUTE_PATHS.lecturer.questionBank
          }
          className="inline-flex min-h-10 w-fit items-center gap-1.5 text-sm font-bold text-[#1C4D8D] transition duration-200 hover:-translate-y-0.5 hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Quay lại ngân hàng đề
        </Link>
      </div>
    </>
  ) : null

  const formFields = mode === null ? flowPicker : (
    <div className="mx-auto w-full min-w-0 max-w-6xl space-y-[10px]">
      {!isDialog && progress}
      {!isDialog && stepNavigation}
      {step === 1 && <section
        className={cn(
          'min-w-0 rounded-2xl border border-[#9EB7D2] p-4',
          ds.panelShadow,
          isDialog ? 'bg-white' : 'bg-[#F4FBFD]',
        )}
      >
        <div
          className={cn(
            'grid min-w-0 gap-2 [&>*]:min-w-0',
            mode === 'manual' && 'sm:grid-cols-[minmax(0,7fr)_minmax(0,3fr)]',
          )}
        >
          <div className="block">
            <span
              className={cn(
                'block text-xs font-bold tracking-[0.07em] uppercase',
                (mode === 'manual' ? manualErrors.courseId : aiErrors.courseId)
                  ? 'text-[#9f1239]'
                  : 'text-[#1E3A5F]',
              )}
            >
              Môn học<RequiredMark />
            </span>
            <FilterDropMenu
              label="Chọn môn học"
              value={courseId}
              onChange={changeCourse}
              options={editingGeneratedTempId ? courseOptions.filter((option) => option.value === courseId) : courseOptions}
              emptyText="Chưa có môn được phân công"
              className={cn(
                'mt-1.5 w-full',
                (mode === 'manual' ? manualErrors.courseId : aiErrors.courseId) &&
                  'rounded-xl ring-2 ring-[#c2415b]/35',
              )}
            />
            <FieldError message={mode === 'manual' ? manualErrors.courseId : aiErrors.courseId} />
          </div>
          {!isDialog && (
            <div className="min-w-0 sm:col-span-full">
              <span className={fieldLabelClass(false)}>Kho lưu câu hỏi</span>
              <FilterDropMenu
                label="Kho lưu câu hỏi"
                value={isExamScope ? 'exam' : 'practice'}
                onChange={(value) => {
                  const nextScope = (value === 'exam' ? 'exam' : 'practice') as UsageScope
                  setUsageScope(nextScope)
                  if (nextScope === 'practice') {
                    setSelectedQuestionTypeId('')
                    setAudioObjectKey(null)
                    setAudioPreviewUrl(null)
                    setSubItems([])
                    setSubItemErrors({})
                    setMinWordsInput('')
                    setMaxWordsInput('')
                    clearManualError('questionTypeId', 'audioObjectKey', 'items', 'authoringConfig')
                    setAiErrors((current) => ({ ...current, questionTypeId: undefined }))
                  }
                }}
                options={[
                  { value: 'practice', label: 'Kho Luyện tập & Thi thử' },
                  ...(!isDepartmentHead ? [{ value: 'exam', label: 'Kho Đề thi thật' }] : []),
                ]}
                disabled={dialogBusy || Boolean(editingGeneratedTempId)}
                className="mt-1.5 w-full"
                menuMinWidth={0}
              />
            </div>
          )}
          {isQuestionTypeRequired && (
            <div className="min-w-0 sm:col-span-full">
              <span
                className={fieldLabelClass(
                  Boolean(
                    mode === 'manual' ? manualErrors.questionTypeId : aiErrors.questionTypeId,
                  ),
                )}
              >
                {isEnglishCourse && !isExamScope ? 'Loại câu hỏi luyện tập' : 'Loại câu hỏi thi thật'}
                <RequiredMark />
              </span>
              <FilterDropMenu
                label={isEnglishCourse && !isExamScope ? 'Chọn Loại câu hỏi luyện tập' : 'Chọn Loại câu hỏi thi thật'}
                value={selectedQuestionTypeId}
                onChange={(value) => {
                  setSelectedQuestionTypeId(value)
                  const nextQt = availableQuestionTypes.find((qt) => qt.id === value)
                  const nextArchetype = normalizeQuestionArchetype(nextQt?.archetypeCode)
                  const nextTypeDescription = `${nextQt?.code ?? ''} ${nextQt?.name ?? ''}`.toLocaleLowerCase()
                  const nextIsListeningType =
                    nextArchetype === 'AUDIO_PROMPT_ORAL' ||
                    (nextArchetype === 'STIMULUS_MULTI_ORAL' &&
                      (nextTypeDescription.includes('listening') ||
                        nextTypeDescription.includes('audio') ||
                        nextTypeDescription.includes('nghe')))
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
                  if (isEnglishCourse && !nextIsListeningType) {
                    sourceAudioControllerRef.current?.abort()
                    sourceAudioControllerRef.current = null
                    setSourceAudioObjectKey(null)
                    setSourceAudioFileName('')
                    setSourceTranscript('')
                    setSourceTranscriptReviewed(false)
                    setSourceAudioError('')
                    setIsUploadingStimulusAudio(false)
                    setIsTranscribingStimulusAudio(false)
                  }
                  if (isEnglishCourse) {
                    setSubItemCountInput(String(Math.max(1, getArchetypeMeta(nextArchetype).defaultMinSubItems)))
                    setAiErrors((current) => ({ ...current, subItemCount: undefined, audioObjectKey: undefined, verifiedTranscript: undefined }))
                  }
                  if (nextSupportsSubItems) {
                    if (nextArchetype === 'ORAL_CLOZE_READ_ALOUD') {
                      setSubItems((current) =>
                        current.filter((item) => item.promptText.trim() || item.expectedAnswer.trim()),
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
                  clearManualError('questionTypeId', 'audioObjectKey', 'items', 'authoringConfig')
                  setAiErrors((current) => ({ ...current, questionTypeId: undefined }))
                }}
                options={questionTypeOptionsForCurrentBank}
                menuMinWidth={0}
                wrapOptions
                disabled={dialogBusy || isLoadingQuestionTypes}
                invalid={Boolean(
                  mode === 'manual' ? manualErrors.questionTypeId : aiErrors.questionTypeId,
                )}
                emptyText={questionTypeStatus}
                className="mt-1.5 w-full"
              />
              {!selectedArchetypeMeta.isSimpleStandard && selectedQuestionType && (
                <p className="mt-1.5 text-xs text-[#1E3A5F]">
                  Kiểu tương tác:{' '}
                  <span className="font-semibold text-[#1C4D8D]">
                    {selectedArchetypeMeta.label}
                  </span>{' '}
                  · {selectedArchetypeMeta.description}
                </p>
              )}
              <FieldError
                message={
                  (mode === 'manual' ? manualErrors.questionTypeId : aiErrors.questionTypeId) ||
                  questionTypeLoadError
                }
              />
            </div>
          )}
          {mode === 'manual' && !isEnglishCourse && (
            <>
              <div className="block">
                <span className="block text-xs font-bold tracking-[0.07em] text-[#1E3A5F] uppercase">Độ khó<RequiredMark /></span>
                <FilterDropMenu
                  label="Chọn độ khó"
                  value={difficulty}
                  onChange={(value) => setDifficulty(value as QuestionDifficulty)}
                  menuMinWidth={0}
                  options={DIFFICULTIES}
                  className="mt-1.5 w-full"
                />
              </div>
              <div className="min-w-0">
                <span className={fieldLabelClass(Boolean(manualErrors.cloId))}>
                  Chuẩn đầu ra (CLO){!isEnglishCourse && <RequiredMark />}
                </span>
                <FilterDropMenu
                  label="Chọn CLO cho câu hỏi"
                  value={selectedCloId}
                  onChange={(value) => {
                    setSelectedCloId(value)
                    clearManualError('cloId')
                  }}
                  options={cloOptions}
                  menuMinWidth={0}
                  wrapOptions
                  disabled={dialogBusy || isLoadingClos}
                  invalid={Boolean(manualErrors.cloId)}
                  emptyText={cloStatus}
                  className="mt-1.5 w-full"
                />
                <FieldError message={manualErrors.cloId || cloLoadError} />
              </div>
              <div className="min-w-0">
                <span className={fieldLabelClass(false)}>Bloom của câu hỏi<RequiredMark /></span>
                <FilterDropMenu
                  label="Bloom của câu hỏi"
                  value={bloomLevel}
                  onChange={(value) => changeBloomLevel(value as BloomLevel)}
                  options={BLOOM_LEVELS.map((level) => ({ value: level, label: level }))}
                  disabled={dialogBusy}
                  className="mt-1.5 w-full"
                  menuMinWidth={0}
                />
              </div>
            </>
          )}
        </div>
        {!isDialog && (
          <p className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-[#1E3A5F]">
            <CircleHelp className="mt-0.5 size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
            {isExamScope
              ? 'Chọn môn học được phân công và Loại câu hỏi thi thật. Câu hỏi sẽ được lưu ở dạng bản nháp trong kho đề thi thật.'
              : 'Chọn môn học được phân công. Câu hỏi sẽ được lưu ở dạng bản nháp trong kho luyện tập.'}
          </p>
        )}
      </section>}

      {mode === 'manual' ? (
        <form
          noValidate
          onSubmit={saveManualDraft}
          id="create-practice-manual-form"
          className={cn(
            'grid gap-3',
            (step === 2 || (isReadingWordsArchetype && Boolean(savedQuestionId))) &&
              !isDialog &&
              'lg:grid-cols-[minmax(0,1fr)_270px]',
          )}
        >
          <div className="min-w-0 space-y-[10px]">
            {step === 2 && (
              <details className="group overflow-hidden rounded-xl border border-[#c4d8ec] bg-white">
                <summary className="flex cursor-pointer list-none items-center gap-2.5 px-3 py-2 text-sm font-semibold text-[#0F2854] hover:bg-[#f4faff] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1C4D8D] [&::-webkit-details-marker]:hidden">
                  <FilePenLine className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                  <span className="flex-1">Xem câu hỏi</span>
                  <ChevronRight className="size-4 shrink-0 text-[#1C4D8D] group-open:rotate-90" aria-hidden="true" />
                </summary>
                <div className="space-y-3 border-t border-[#c4d8ec] p-3 [overflow-wrap:anywhere]">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-[#0F2854]">{title}</h3>
                      <QuestionImage imageUrl={imageUrl} imageAlt={imageDescription} triggerLabel="Xem ảnh" />
                    </div>
                    <p className="whitespace-pre-wrap text-sm text-[#0F2854]">{content}</p>
                  </div>
                  <div className="space-y-1 rounded-lg bg-[#F8FBFD] p-2.5">
                    <h4 className="text-xs font-bold text-[#0F2854]">Đáp án mẫu</h4>
                    <p className="whitespace-pre-wrap text-sm text-[#0F2854]">{sampleAnswer}</p>
                  </div>
                </div>
              </details>
            )}
            {step === 1 && (
              <section
                ref={pasteScopeRef}
                onPaste={handleImagePaste}
                className={cn('min-w-0 space-y-[10px] rounded-2xl border border-[#9EB7D2] bg-white p-4', ds.panelShadow)}
              >
                <label className="block min-w-0">
                  <span className={fieldLabelClass(Boolean(manualErrors.title))}>Tiêu đề<RequiredMark /></span>
                  <input
                    value={title}
                    onChange={(event) => {
                      setTitle(event.target.value)
                      clearManualError('title')
                    }}
                    maxLength={300}
                    placeholder="Tên ngắn gọn giúp nhận diện câu hỏi"
                    aria-invalid={Boolean(manualErrors.title)}
                    className={cn(
                      'mt-1.5 min-h-11 w-full min-w-0 max-w-full rounded-xl border border-[#4988C4] bg-white px-3 text-sm text-[#0F2854] placeholder:text-[#27476E] transition outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30',
                      manualErrors.title && fieldInvalidClass,
                    )}
                  />
                  <FieldError message={manualErrors.title} />
                </label>
{!isReadingWordsArchetype && (<>              <TextareaField
                label={<>Nội dung câu hỏi<RequiredMark /></>}
                labelAction={showTtsPreview && (
                  <button
                    type="button"
                    onClick={() => void handlePreviewTts()}
                    disabled={!isTestingTts && (!content.trim() || dialogBusy)}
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
                value={content}
                rows={3}
                placeholder="Viết đầy đủ yêu cầu mà sinh viên cần trình bày..."
                onChange={(event) => {
                  setContent(event.target.value)
                  clearManualError('content')
                }}
                error={manualErrors.content}
              />
              {showTtsPreview && (<div className="flex flex-wrap items-center justify-between gap-2">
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
              </div>)}
              </>)}{(!isEnglishCourse || Boolean(imageUrl)) && (manualSource === 'manual' ? (
                <div className={cn(
                  'min-w-0 space-y-[10px] rounded-xl border border-[#9EB7D2] bg-[#F8FBFE] p-3.5',
                  manualErrors.imageUrl && fieldInvalidClass,
                )}>
                  <div className="flex min-h-7 flex-wrap items-center justify-between gap-2 border-b border-[#DCE8F2] pb-2">
                    <div className="flex items-center gap-1.5">
                      <ImagePlus className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                      <span className={fieldLabelClass(Boolean(manualErrors.imageUrl))}>Tệp hình ảnh</span>
                    </div>
                    <span className={ds.mutedChip}>Tùy chọn</span>
                  </div>
                  {imageUrl && <QuestionImage previewOnly imageUrl={imageUrl} imageAlt={imageDescription || 'Ảnh câu hỏi'} />}
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleImageFileChange}
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    aria-label="Chọn tệp hình ảnh"
                  />
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isUploadingImage}
                        onClick={() => fileInputRef.current?.click()}
                        className={cn(ds.outlineButton, 'h-8 rounded-lg px-2.5 text-xs')}
                      >
                        {isUploadingImage ? <LoaderCircle className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
                        {isUploadingImage ? 'Đang tải…' : imageUrl ? 'Đổi ảnh' : 'Thêm ảnh'}
                      </button>
                      {imageUrl && (
                        <button
                          type="button"
                          disabled={isUploadingImage}
                          onClick={handleRemoveImage}
                          className={cn(ds.dangerOutlineButton, 'h-8 rounded-lg px-2.5 text-xs')}
                        >
                          Bỏ ảnh
                        </button>
                      )}
                    </div>
                    <span className="break-words text-xs text-[#1E3A5F]">
                      {imageUrl ? 'Đã đính kèm ảnh' : 'PNG, JPG, WebP · Tối đa 5 MB · Có thể dán ảnh'}
                    </span>
                  </div>
                  <FieldError message={manualErrors.imageUrl} />
                  {imageUrl && (
                    <TextareaField
                      label="Mô tả ảnh"
                      rows={2}
                      maxLength={2000}
                      value={imageDescription}
                      placeholder="Mô tả nội dung trong ảnh"
                      className="h-[calc(2lh+1.25rem+2px)] min-h-0 resize-none overflow-y-auto"
                      error={manualErrors.imageDescription}
                      onChange={(event) => {
                        setImageDescription(event.target.value)
                        clearManualError('imageDescription')
                      }}
                    />
                  )}
                </div>
              ) : (
                <div className="mt-3 space-y-2 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] px-3 py-2.5">
                  <p className="text-xs text-[#1E3A5F]">
                    Câu hỏi nguồn AI không hỗ trợ đính kèm hình ảnh.
                  </p>
                  {(imageUrl || imageDescription.trim()) && (
                    <button
                      type="button"
                      onClick={handleRemoveImage}
                      className={ds.outlineButton}
                    >
                      Bỏ ảnh
                    </button>
                  )}
                  <FieldError message={manualErrors.imageUrl} />
                </div>
              ))}

              {showAudioField && (
                <div className="mt-3">
                  <QuestionAudioStimulusField
                    courseId={courseId || undefined}
                    audioObjectKey={audioObjectKey}
                    initialPreviewUrl={audioPreviewUrl}
                    required={requiresAudioStimulus}
                    disabled={dialogBusy}
                    error={manualErrors.audioObjectKey}
                    onUploading={setIsUploadingAudio}
                    onChange={({ audioObjectKey: nextKey, previewUrl }) => {
                      setAudioObjectKey(nextKey)
                      setAudioPreviewUrl(previewUrl ?? null)
                      clearManualError('audioObjectKey')
                    }}
                  />
                </div>
              )}

              {showSubItemsEditor && (
                <div className="mt-3">
                  {isReadingWordsArchetype ? (
                    <ClozePassagesEditor
                      freeform
                      passages={1}
                      total={Math.max(subItems.length, 1)}
                      content={content}
                      items={subItems}
                      disabled={dialogBusy}
                      error={manualErrors.items || manualErrors.content}
                      onChange={(nextContent, nextItems) => {
                        setContent(nextContent)
                        setSubItems(nextItems)
                        setSubItemErrors({})
                        clearManualError('items', 'content')
                      }}
                    />
                  ) : (
                    <QuestionSubItemsEditor
                      items={subItems}
                      minItems={requiresSubItems ? 1 : 0}
                      maxItems={20}
                      disabled={dialogBusy}
                      supportsItemAudio={
                        selectedArchetype === 'AUDIO_PROMPT_ORAL' ||
                        selectedArchetype === 'STIMULUS_MULTI_ORAL'
                      }
                      courseId={courseId || undefined}
                      courseCode={selectedCourseCode || undefined}
                      academicProgramCode={selectedAcademicProgramCode}
                      questionId={savedQuestionId || null}
                      onUploading={setIsUploadingAudio}
                      errors={{
                        ...(manualErrors.items ? { items: manualErrors.items } : {}),
                        ...subItemErrors,
                      }}
                      onChange={(nextItems) => {
                        setSubItems(nextItems)
                        setSubItemErrors({})
                        clearManualError('items')
                      }}
                    />
                  )}
                </div>
              )}

              {showPresentationFields && (
                <div className="mt-3">
                  <PaperPresentationFields
                    archetypeCode={selectedArchetype}
                    authoringConfigJson={authoringConfigJson}
                    requiresAudio={Boolean(audioObjectKey?.trim())}
                    requireComplete={!isExamScope || Boolean(manualErrors.authoringConfig)}
                    disabled={dialogBusy}
                    error={manualErrors.authoringConfig}
                    onChange={(nextJson) => {
                      setAuthoringConfigJson(nextJson)
                      clearManualError('authoringConfig')
                    }}
                  />
                </div>
              )}

              {showWritingConfig && (
                <div className="mt-3 space-y-2 rounded-xl border border-[#9EB7D2] bg-[#F8FBFE] p-3">
                  <p className={fieldLabelClass(Boolean(manualErrors.authoringConfig))}>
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
                        disabled={dialogBusy}
                        aria-label="Số từ tối thiểu"
                        placeholder="Ví dụ: 150"
                        onKeyDown={(event) => {
                          if (BLOCKED_INTEGER_KEYS.has(event.key)) event.preventDefault()
                        }}
                        onChange={(event) => {
                          const nextRaw = event.target.value.trim()
                          if (!NON_NEGATIVE_INT_PATTERN.test(nextRaw)) return
                          setMinWordsInput(nextRaw)
                          clearManualError('authoringConfig')
                        }}
                        className={cn(
                          'mt-1 min-h-9 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-xs text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30',
                          manualErrors.authoringConfig && fieldInvalidClass,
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
                        disabled={dialogBusy}
                        aria-label="Số từ tối đa"
                        placeholder="Ví dụ: 300"
                        onKeyDown={(event) => {
                          if (BLOCKED_INTEGER_KEYS.has(event.key)) event.preventDefault()
                        }}
                        onChange={(event) => {
                          const nextRaw = event.target.value.trim()
                          if (!NON_NEGATIVE_INT_PATTERN.test(nextRaw)) return
                          setMaxWordsInput(nextRaw)
                          clearManualError('authoringConfig')
                        }}
                        className={cn(
                          'mt-1 min-h-9 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-xs text-[#0F2854] outline-none focus:ring-2 focus:ring-[#4988C4]/30',
                          manualErrors.authoringConfig && fieldInvalidClass,
                        )}
                      />
                    </label>
                  </div>
                  <FieldError message={manualErrors.authoringConfig} />
                </div>
              )}

              {isReadingWordsArchetype ? (
                <div className="mt-3 space-y-2">
                  <div className="rounded-xl border border-[#CBD8E6] bg-[#F4FBFD] px-3 py-2 text-xs text-[#1E3A5F]">
                    <strong className="text-[#0F2854]">Đáp án chấm phát âm tự động:</strong>{' '}
                    {subItems.length > 0
                      ? `Hệ thống tự trích ${subItems.length} từ khuyết (${subItems.map((it, idx) => `(${idx + 1}) ${it.promptText}`).join(', ')}) làm khóa chấm Azure Speech & hậu kiểm — không cần nhập đáp án mẫu hay Barem Rubric.`
                      : 'Bôi đen ít nhất 1 từ trong đoạn văn ở trên để hệ thống tự sinh danh sách từ mục tiêu.'}
                  </div>
                </div>
              ) : (
              <label className="mt-3 block">
                <span
                  className={cn(
                    'flex items-center justify-between gap-3',
                    fieldLabelClass(Boolean(manualErrors.sampleAnswer)),
                  )}
                >
                  <span>Đáp án mẫu<RequiredMark /></span>
                  <span
                    className={cn(
                      'normal-case',
                      sampleAnswerIsValid ? 'text-[#0f765b]' : 'text-[#b03a46]',
                    )}
                  >
                    {sampleAnswer.trim().length}/50 ký tự tối thiểu
                  </span>
                </span>
                <textarea
                  rows={3}
                  aria-label="Đáp án mẫu"
                  value={sampleAnswer}
                  onChange={(event) => {
                    setSampleAnswer(event.target.value)
                    clearManualError('sampleAnswer')
                  }}
                  placeholder="Câu trả lời chuẩn mực dùng làm mốc chấm..."
                  aria-invalid={Boolean(manualErrors.sampleAnswer)}
                  className={cn(
                    'mt-1.5 h-[calc(3lh+1.25rem+2px)] w-full min-w-0 max-w-full resize-none overflow-y-auto rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-sm leading-relaxed text-[#0F2854] placeholder:text-[#27476E] transition outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30',
                    manualErrors.sampleAnswer && fieldInvalidClass,
                  )}
                />
                <FieldError message={manualErrors.sampleAnswer} />
              </label>
              )}

              <details className="min-w-0">
                <summary className="cursor-pointer text-sm font-semibold text-[#0F2854]">
                  Ý chính (tùy chọn)
                </summary>
                <textarea
                  aria-label="Ý chính, mỗi dòng một ý"
                  rows={3}
                  value={keyPointsInput}
                  onChange={(event) => setKeyPointsInput(event.target.value)}
                  placeholder={'Khái niệm trọng tâm\nLập luận cần có\nVí dụ hoặc tình huống'}
                  className="mt-1.5 h-[calc(3lh+1.25rem+2px)] w-full min-w-0 max-w-full resize-none overflow-y-auto rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-sm leading-relaxed text-[#0F2854] placeholder:text-[#27476E] transition outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30"
                />
              </details>

            </section>
            )}

            {step === 2 && (() => {
              const rubricDiff = Number((totalRubricScore - 10).toFixed(2))
              const rubricDeltaLabel =
                rubricDiff > 0
                  ? `Dư ${rubricDiff.toFixed(2)} đ`
                  : `Thiếu ${Math.abs(rubricDiff).toFixed(2)} đ`
              const allCriteriaScoresValid = criteria.every(
                (c) => Number.isFinite(c.maxScore) && c.maxScore >= 0.01 && c.maxScore <= 10,
              )
              const rubricHealthy = rubricIsValid && allCriteriaScoresValid
              return (
            <section className={cn('min-w-0 space-y-[10px] rounded-2xl border-2 bg-white p-3.5', rubricHealthy ? 'border-[#8bd6bd]' : 'border-[#c2415b]', ds.panelShadow)}>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-[#0F2854] sm:text-base">Tiêu chí chấm điểm</h2>
                    <p className="mt-0.5 text-xs text-[#1E3A5F]">
                      Tối thiểu hai tiêu chí, tổng điểm bằng 10.00.
                    </p>
                  </div>
                </div>
                <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold tabular-nums',
                      rubricHealthy
                        ? 'border-[#8bd6bd] bg-[#eaf9f4] text-[#14765c]'
                        : 'border-[#c2415b] bg-[#fff0f1] text-[#9f1239]',
                    )}
                  >
                    {rubricHealthy ? (
                      <Check className="size-3" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="size-3" aria-hidden="true" />
                    )}
                    {totalRubricScore.toFixed(2)} / 10.00 điểm
                    {!rubricIsValid && ` · ${rubricDeltaLabel}`}
                  </span>
                  {!rubricHealthy && criteria.length > 0 && (
                    <button
                      type="button"
                      onClick={distributeRubricEvenly}
                      className="inline-flex min-h-9 items-center justify-center rounded-xl border border-[#c2415b] bg-[#fff1f3] px-3 text-xs font-bold text-[#9f1239] transition-colors hover:bg-[#fdecec]"
                    >
                      Chia đều 10.00 đ
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={addCriterion}
                    className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-[#4988C4] bg-[#4988C4]/16 px-3 text-xs font-bold text-[#0F2854] transition duration-200 hover:-translate-y-0.5 hover:bg-[#f0f4fb] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none enabled:hover:border-[#1C4D8D]"
                  >
                    <Plus className="size-3.5" />
                    Thêm tiêu chí
                  </button>
                </div>
              </div>

              {!rubricHealthy && (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#c2415b] bg-[#fff1f3] px-3.5 py-2.5 text-xs font-semibold text-[#9f1239]">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    {!rubricIsValid ? (
                      <>
                        Tổng điểm các tiêu chí đang lệch (<strong>{rubricDeltaLabel}</strong>). Hãy
                        điều chỉnh các ô <strong>Điểm</strong> được đánh dấu đỏ bên dưới hoặc bấm{' '}
                        <strong>Chia đều 10.00 đ</strong>.
                      </>
                    ) : (
                      <>
                        Có tiêu chí đang có điểm không hợp lệ (cần từ 0.01 đến 10.00). Hãy chỉnh ô{' '}
                        <strong>Điểm</strong> được đánh dấu đỏ hoặc bấm{' '}
                        <strong>Chia đều 10.00 đ</strong>.
                      </>
                    )}
                  </span>
                </div>
              )}

              <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className={fieldLabelClass(Boolean(manualErrors.rubricName))}>Tên rubric<RequiredMark /></span>
                  <input
                    value={rubricName}
                    onChange={(event) => {
                      setRubricName(event.target.value)
                      clearManualError('rubricName')
                    }}
                    maxLength={200}
                    placeholder="Ví dụ: Rubric đánh giá kiến trúc"
                    aria-invalid={Boolean(manualErrors.rubricName)}
                    className={cn(
                      'mt-1.5 min-h-11 w-full min-w-0 max-w-full rounded-xl border border-[#4988C4] bg-white px-3 text-sm text-[#0F2854] placeholder:text-[#27476E] outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30',
                      manualErrors.rubricName && fieldInvalidClass,
                    )}
                  />
                  <FieldError message={manualErrors.rubricName} />
                </label>
                <label className="block">
                  <span className="text-xs font-bold text-[#1E3A5F] uppercase">Mô tả</span>
                  <input
                    value={rubricDescription}
                    onChange={(event) => setRubricDescription(event.target.value)}
                    placeholder="Mục tiêu đánh giá của rubric"
                    className="mt-1.5 min-h-11 w-full min-w-0 max-w-full rounded-xl border border-[#4988C4] bg-white px-3 text-sm text-[#0F2854] placeholder:text-[#27476E] outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30"
                  />
                </label>
              </div>

              <div className="mt-3 space-y-3">
                {criteria.map((criterion, index) => {
                  const scoreInvalid =
                    Boolean(criterionErrors[criterion.localId]?.score) ||
                    !Number.isFinite(criterion.maxScore) ||
                    criterion.maxScore < 0.01 ||
                    criterion.maxScore > 10 ||
                    !rubricIsValid
                  return (
                  <div key={criterion.localId} className="relative">
                    <details
                      open={
                        Boolean(criterionErrors[criterion.localId]) ||
                        !rubricIsValid ||
                        !collapsedCriteriaIds[criterion.localId]
                      }
                      onToggle={(event) => {
                        const isOpen = (event.currentTarget as HTMLDetailsElement).open
                        setCollapsedCriteriaIds((current) => {
                          const nextCollapsed = !isOpen
                          if (Boolean(current[criterion.localId]) === nextCollapsed) return current
                          return { ...current, [criterion.localId]: nextCollapsed }
                        })
                      }}
                      className={cn(
                        'min-w-0 rounded-2xl border bg-white p-3.5',
                        scoreInvalid ? 'border-[#e58fa1] bg-[#fffafa]' : 'border-[#9EB7D2]',
                      )}
                    >
                      <summary className="cursor-pointer rounded-lg py-1 pr-10 wrap-anywhere text-sm font-semibold text-[#0F2854]">
                        {criterion.criterionName || `Tiêu chí ${index + 1}`} ·{' '}
                        <span
                          className={cn(
                            'tabular-nums',
                            scoreInvalid &&
                              'rounded border border-[#c2415b] bg-[#fff1f3] px-1.5 py-0.5 font-extrabold text-[#9f1239]',
                          )}
                        >
                          {Number.isFinite(criterion.maxScore) ? criterion.maxScore : '—'} điểm
                        </span>
                      </summary>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_100px]">
                        <label className="block min-w-0">
                          <span className={fieldLabelClass(Boolean(criterionErrors[criterion.localId]?.name))}>
                            Tiêu chí {index + 1}<RequiredMark />
                          </span>
                          <input
                            value={criterion.criterionName}
                            onChange={(event) =>
                              updateCriterion(criterion.localId, 'criterionName', event.target.value)
                            }
                            maxLength={200}
                            placeholder="Tên tiêu chí đánh giá"
                            aria-invalid={Boolean(criterionErrors[criterion.localId]?.name)}
                            className={cn(
                              'mt-1 min-h-10 w-full min-w-0 max-w-full rounded-xl border border-[#4988C4] bg-white px-3 text-xs text-[#0F2854] placeholder:text-[#27476E] outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30',
                              criterionErrors[criterion.localId]?.name && fieldInvalidClass,
                            )}
                          />
                          <FieldError message={criterionErrors[criterion.localId]?.name} />
                        </label>
                        <label className="block">
                          <span className={fieldLabelClass(scoreInvalid)}>
                            Điểm<RequiredMark />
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
                            aria-invalid={scoreInvalid}
                            className={cn(
                              'mt-1 min-h-10 w-full min-w-0 max-w-full rounded-xl border px-2 text-center font-mono text-sm font-black outline-none',
                              scoreInvalid
                                ? 'border-[#c2415b] bg-[#fff1f3] text-[#9f1239] ring-2 ring-[#f3bdc9] focus:border-[#be123c]'
                                : 'border-[#4988C4] bg-white text-[#0F2854] focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30',
                            )}
                          />
                          <FieldError message={criterionErrors[criterion.localId]?.score} />
                        </label>
                      </div>
                      <label className="mt-3 block">
                        <span className="sr-only">Mô tả tiêu chí {index + 1}</span>
                        <textarea
                          rows={2}
                          value={criterion.description}
                          onChange={(event) =>
                            updateCriterion(criterion.localId, 'description', event.target.value)
                          }
                          placeholder="Mô tả biểu hiện đạt điểm của tiêu chí..."
                          className="w-full min-w-0 max-w-full resize-y rounded-lg border border-[#4988C4] bg-white px-3 py-2 text-xs leading-relaxed text-[#0F2854] placeholder:text-[#27476E] outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30"
                        />
                      </label>
                    </details>
                    <button
                      type="button"
                      onClick={() => removeCriterion(criterion.localId)}
                      disabled={criteria.length <= 2}
                      className="absolute top-3 right-3 flex size-8 items-center justify-center rounded-lg border border-rose-500 bg-red-50 text-red-700 transition-colors enabled:hover:border-red-500 enabled:hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-[#b43d49] disabled:cursor-not-allowed disabled:opacity-35"
                      aria-label={`Xóa tiêu chí ${index + 1}`}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                  )
                })}
                <FieldError message={manualErrors.criteria} />
                <FieldError message={manualErrors.rubricTotal} />
              </div>
            </section>
              )
            })()}
          </div>

          {(step === 2 || (isReadingWordsArchetype && Boolean(savedQuestionId))) && !isDialog && <aside
            className={cn(
              'space-y-3 self-start',
              isDialog ? 'lg:sticky lg:top-0' : 'xl:sticky xl:top-20',
            )}
          >

            {manualNotice && !isDialog && (
              <div
                className="rounded-2xl border border-[#bce4d7] bg-[#effaf6] p-4 text-xs leading-relaxed font-semibold text-[#176f58]"
                role="status"
              >
                {manualNotice}
              </div>
            )}

            {!isDialog && (
              <>
                <div className="space-y-2">
                  <button
                    type="submit"
                    disabled={isSaving || Boolean(savedQuestionId)}
                    className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#1C4D8D] px-4 text-sm font-bold text-white shadow-[0_10px_24px_rgba(36,94,234,0.24)] transition enabled:hover:-translate-y-0.5 enabled:hover:bg-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-60 border border-transparent enabled:hover:border-[#1C4D8D]"
                  >
                    {isSaving ? (
                      <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                    ) : savedQuestionId ? (
                      <CheckCircle2 className="size-4" />
                    ) : (
                      <Save className="size-4" />
                    )}
                    {isSaving
                      ? 'Đang lưu...'
                      : savedQuestionId
                        ? isDepartmentHead
                          ? 'Đã lưu vào kho luyện tập'
                          : 'Bản nháp đã được lưu'
                        : isDepartmentHead
                          ? 'Lưu vào kho luyện tập'
                          : 'Lưu thành bản nháp'}
                  </button>
                  {savedQuestionId && (
                    <>
                      {!isDepartmentHead && (
                        <button
                          type="button"
                          onClick={() => void submitSavedDraftForReview()}
                          disabled={isSubmittingReview}
                          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#16836a] px-4 text-sm font-bold text-white shadow-[0_8px_18px_rgba(22,131,106,0.22)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#136f5a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16836a] disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transform-none border border-transparent enabled:hover:border-[#1C4D8D]"
                        >
                          {isSubmittingReview ? (
                            <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                          ) : (
                            <Send className="size-4" />
                          )}
                          {isSubmittingReview ? 'Đang gửi duyệt...' : 'Gửi Trưởng Bộ môn duyệt'}
                        </button>
                      )}
                      <Link
                        to={
                          isDepartmentHead
                            ? ROUTE_PATHS.departmentHead.questionBank
                            : ROUTE_PATHS.lecturer.questionBank
                        }
                        className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#4988C4] bg-white px-4 text-xs font-bold text-[#1C4D8D] transition duration-200 hover:-translate-y-0.5 hover:border-[#1C4D8D] hover:bg-[#E7F3FB] hover:shadow-[0_8px_16px_rgba(15,40,84,0.14)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none"
                      >
                        {isExamScope ? 'Đến ngân hàng câu hỏi' : 'Đến ngân hàng luyện tập'}
                        <ChevronRight className="size-3.5" />
                      </Link>
                      <button
                        type="button"
                        onClick={resetManualDraft}
                        className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#4988C4] bg-white px-4 text-xs font-bold text-[#1E3A5F] transition duration-200 hover:-translate-y-0.5 hover:bg-[#4988C4]/18 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none enabled:hover:border-[#1C4D8D]"
                      >
                        <RotateCcw className="size-3.5" />
                        Soạn câu hỏi khác
                      </button>
                    </>
                  )}
                </div>

                <p className="rounded-xl border border-[#9EB7D2] bg-[#4988C4]/16 p-3 text-xs leading-relaxed text-[#1E3A5F]">
                  {isDepartmentHead
                    ? 'Câu hỏi luyện tập do Trưởng Bộ môn tạo sẽ được duyệt và đưa thẳng vào kho luyện tập để sử dụng ngay cho luyện tập, thi thử và ca thi trong lớp.'
                    : isExamScope
                      ? 'Câu hỏi sẽ được lưu ở dạng bản nháp trong kho đề thi thật. Sau khi lưu, nhấn “Gửi Trưởng Bộ môn duyệt” hoặc chọn nhiều bản nháp tại Ngân hàng câu hỏi.'
                      : 'Câu hỏi sẽ được lưu ở dạng bản nháp trong kho luyện tập. Sau khi lưu, nhấn “Gửi Trưởng Bộ môn duyệt” hoặc chọn nhiều bản nháp tại Ngân hàng câu hỏi luyện tập.'}
                </p>
              </>
            )}
          </aside>}
          {step === 1 && !isDialog && !savedQuestionId && (
            <button type="submit" disabled={dialogBusy || metaLoading} className={cn(ds.primaryButton, 'justify-self-start border border-transparent enabled:hover:border-[#0F2854] enabled:hover:bg-[#0F2854]')}>
              {isReadingWordsArchetype ? (
                <>
                  {isSaving ? (
                    <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <Save className="size-4" />
                  )}
                  {isSaving ? 'Đang lưu...' : 'Lưu thành bản nháp'}
                </>
              ) : (
                <>
                  Tiếp tục
                  <ChevronRight className="size-4" />
                </>
              )}
            </button>
          )}
        </form>
      ) : (
        <div className="space-y-4">
          {step === 1 && <form
            id="create-practice-ai-form"
            onSubmit={generateQuestions}
            className={cn(
              'grid min-w-0 grid-cols-1 gap-3',
              !isDialog && 'xl:grid-cols-[minmax(0,1fr)_330px]',
            )}
          >
            <section className={cn('min-w-0 rounded-2xl border border-[#9EB7D2] bg-white p-3 sm:p-4', ds.panelShadow)}>
              {isEnglishCourse ? (
                <div className="space-y-3">
                  <p className="text-xs leading-relaxed text-[#1E3A5F]">
                    Chọn loại câu hỏi, trình độ và chủ đề hoặc học liệu gốc. Bài nghe cần có tệp âm thanh và transcript đã được rà soát.
                  </p>
                  <label className="block">
                    <span className={fieldLabelClass(Boolean(aiErrors.numberOfQuestions))}>
                      Số lượng câu hỏi cần tạo (1–10)
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={englishAiCountInput}
                      onChange={(event) => {
                        setEnglishAiCountInput(event.target.value)
                        clearAiError('numberOfQuestions')
                      }}
                      aria-invalid={Boolean(aiErrors.numberOfQuestions)}
                      className={cn(
                        ds.field,
                        'mt-1.5 w-32 text-center tabular-nums',
                        aiErrors.numberOfQuestions && fieldInvalidClass,
                      )}
                    />
                    <FieldError message={aiErrors.numberOfQuestions} />
                  </label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block min-w-0">
                      <span className={fieldLabelClass(Boolean(aiErrors.cefrLevel))}>
                        Trình độ CEFR<RequiredMark />
                      </span>
                      <select
                        value={cefrLevel}
                        onChange={(event) => {
                          setCefrLevel(event.target.value as CefrLevel | '')
                          clearAiError('cefrLevel')
                        }}
                        aria-label="Trình độ CEFR"
                        aria-invalid={Boolean(aiErrors.cefrLevel)}
                        disabled={isGenerating}
                        className={cn(ds.field, 'mt-1.5 w-full', aiErrors.cefrLevel && fieldInvalidClass)}
                      >
                        <option value="">Chọn trình độ</option>
                        {(['A1', 'A2', 'B1', 'B2'] as const).map((level) => (
                          <option key={level} value={level}>{level}</option>
                        ))}
                      </select>
                      <FieldError message={aiErrors.cefrLevel} />
                    </label>
                    <label className="block min-w-0">
                      <span className={fieldLabelClass(Boolean(aiErrors.subItemCount))}>
                        Số câu hỏi con<RequiredMark />
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={selectedArchetypeMeta.supportsSubItems ? selectedArchetypeMeta.maxSubItemsCeiling : 1}
                        value={subItemCountInput}
                        onChange={(event) => {
                          setSubItemCountInput(event.target.value)
                          clearAiError('subItemCount')
                        }}
                        aria-label="Số câu hỏi con"
                        aria-invalid={Boolean(aiErrors.subItemCount)}
                        disabled={isGenerating || !selectedQuestionTypeId}
                        className={cn(ds.field, 'mt-1.5 w-full', aiErrors.subItemCount && fieldInvalidClass)}
                      />
                      <FieldError message={aiErrors.subItemCount} />
                    </label>
                  </div>
                  <label className="block">
                    <span className={fieldLabelClass(Boolean(aiErrors.topic))}>Chủ đề</span>
                    <input
                      type="text"
                      maxLength={300}
                      value={englishTopic}
                      onChange={(event) => {
                        setEnglishTopic(event.target.value)
                        clearAiError('topic')
                      }}
                      aria-label="Chủ đề câu hỏi"
                      aria-invalid={Boolean(aiErrors.topic)}
                      disabled={isGenerating}
                      placeholder="Ví dụ: Healthy habits, travel, technology..."
                      className={cn(ds.field, 'mt-1.5 w-full', aiErrors.topic && fieldInvalidClass)}
                    />
                    <span className="mt-1 block text-right text-[11px] text-[#496783]">{englishTopic.length}/300</span>
                    <FieldError message={aiErrors.topic} />
                  </label>
                  <label className="block">
                    <span className={fieldLabelClass(Boolean(aiErrors.sourcePassage))}>Đoạn văn / học liệu chữ</span>
                    <textarea
                      rows={5}
                      value={sourcePassage}
                      onChange={(event) => {
                        setSourcePassage(event.target.value)
                        clearAiError('sourcePassage', 'topic')
                      }}
                      aria-label="Đoạn văn học liệu gốc"
                      aria-invalid={Boolean(aiErrors.sourcePassage)}
                      disabled={isGenerating}
                      placeholder="Dán đoạn văn gốc nếu muốn câu hỏi bám theo học liệu này."
                      className={cn(ds.field, 'mt-1.5 min-h-28 w-full resize-y py-2.5', aiErrors.sourcePassage && fieldInvalidClass)}
                    />
                    <span className="mt-1 block text-right text-[11px] text-[#496783]">{sourcePassage.length}/{MAX_SOURCE_PASSAGE_LENGTH.toLocaleString()}</span>
                    <FieldError message={aiErrors.sourcePassage} />
                  </label>
                  {isListeningEnglishType && (
                    <fieldset className="space-y-2 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] p-3">
                      <legend className="px-1 text-xs font-bold text-[#1E3A5F]">Học liệu nghe<RequiredMark /></legend>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="file"
                          accept=".mp3,.wav,audio/mpeg,audio/mp3,audio/wav,audio/x-wav,audio/wave"
                          aria-label="Tải tệp âm thanh học liệu MP3 hoặc WAV"
                          disabled={isGenerating || isUploadingStimulusAudio || isTranscribingStimulusAudio}
                          onChange={(event) => {
                            const file = event.target.files?.[0]
                            event.target.value = ''
                            if (file) void uploadStimulusAudio(file)
                          }}
                          className="min-w-0 max-w-full text-xs text-[#1E3A5F] file:mr-2 file:min-h-9 file:rounded-lg file:border file:border-[#4988C4] file:bg-white file:px-3 file:font-bold file:text-[#1C4D8D]"
                        />
                        {sourceAudioObjectKey && (
                          <button
                            type="button"
                            onClick={() => void transcribeStimulusAudio(sourceAudioObjectKey)}
                            disabled={isGenerating || isUploadingStimulusAudio || isTranscribingStimulusAudio}
                            className={ds.outlineButton}
                          >
                            {isTranscribingStimulusAudio ? 'Đang gỡ băng...' : 'Gỡ băng lại'}
                          </button>
                        )}
                      </div>
                      {sourceAudioFileName && <p className="text-xs text-[#1E3A5F]">Tệp: <span className="font-semibold">{sourceAudioFileName}</span></p>}
                      {(isUploadingStimulusAudio || isTranscribingStimulusAudio) && (
                        <p className="text-xs font-semibold text-[#1C4D8D]" role="status">
                          {isUploadingStimulusAudio ? 'Đang tải học liệu âm thanh lên…' : 'Đang chuyển lời nói thành văn bản…'}
                        </p>
                      )}
                      {sourceTranscript && (
                        <>
                          <label className="block">
                            <span className={fieldLabelClass(Boolean(aiErrors.verifiedTranscript))}>Transcript để AI tham chiếu<RequiredMark /></span>
                            <textarea
                              rows={5}
                              value={sourceTranscript}
                              onChange={(event) => {
                                setSourceTranscript(event.target.value)
                                setSourceTranscriptReviewed(false)
                                clearAiError('verifiedTranscript')
                              }}
                              aria-label="Transcript học liệu nghe"
                              aria-invalid={Boolean(aiErrors.verifiedTranscript)}
                              disabled={isGenerating || isTranscribingStimulusAudio}
                              className={cn(ds.field, 'mt-1.5 min-h-28 w-full resize-y py-2.5', aiErrors.verifiedTranscript && fieldInvalidClass)}
                            />
                            <span className="mt-1 block text-right text-[11px] text-[#496783]">{sourceTranscript.length}/{MAX_VERIFIED_TRANSCRIPT_LENGTH.toLocaleString()}</span>
                          </label>
                          <label className="flex items-start gap-2 text-xs leading-relaxed text-[#1E3A5F]">
                            <input
                              type="checkbox"
                              checked={sourceTranscriptReviewed}
                              onChange={(event) => {
                                setSourceTranscriptReviewed(event.target.checked)
                                clearAiError('verifiedTranscript')
                              }}
                              disabled={isGenerating || isTranscribingStimulusAudio}
                              className="mt-0.5 size-4 shrink-0 accent-[#1C4D8D]"
                            />
                            <span>Tôi đã nghe và rà soát transcript, bao gồm tên riêng và thuật ngữ.</span>
                          </label>
                        </>
                      )}
                      <FieldError message={aiErrors.audioObjectKey || aiErrors.verifiedTranscript || sourceAudioError} />
                    </fieldset>
                  )}
                  <div className="space-y-2">
                    <span className={fieldLabelClass(Boolean(aiErrors.imageObjectKey))}>Ảnh học liệu (không bắt buộc)</span>
                    <input
                      ref={sourceImageInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      aria-label="Tải ảnh học liệu"
                      className="sr-only"
                      disabled={isGenerating || isUploadingSourceImage}
                      onChange={(event) => {
                        const file = event.target.files?.[0]
                        event.target.value = ''
                        if (file) void uploadSourceImage(file)
                      }}
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => sourceImageInputRef.current?.click()}
                        disabled={isGenerating || isUploadingSourceImage}
                        className={ds.outlineButton}
                      >
                        {isUploadingSourceImage ? 'Đang tải ảnh…' : sourceImageObjectKey ? 'Thay ảnh học liệu' : 'Tải ảnh học liệu'}
                      </button>
                      {sourceImageObjectKey && (
                        <button
                          type="button"
                          onClick={() => {
                            setSourceImageObjectKey(null)
                            setSourceImageUrl(null)
                            setSourceImageFileName('')
                            clearAiError('imageObjectKey')
                          }}
                          disabled={isGenerating || isUploadingSourceImage}
                          className={ds.outlineButton}
                        >
                          Xóa ảnh
                        </button>
                      )}
                    </div>
                    {sourceImageFileName && <p className="text-xs text-[#1E3A5F]">Ảnh: <span className="font-semibold">{sourceImageFileName}</span></p>}
                    {sourceImageUrl && <img src={sourceImageUrl} alt="Xem trước học liệu ảnh" className="max-h-56 rounded-lg border border-[#9EB7D2] object-contain" />}
                    <FieldError message={aiErrors.imageObjectKey || sourceImageError} />
                  </div>
                  <FieldError message={aiErrors.clo} />
                </div>
              ) : (
                <>
              <div className="min-w-0">
                <span className={fieldLabelClass(Boolean(aiErrors.clo))}>CLO của môn học<RequiredMark /></span>
                <FilterDropMenu
                  label="Chọn CLO"
                  value={selectedCloIds}
                  options={cloOptions}
                  menuMinWidth={0}
                  wrapOptions
                  onChange={(value) => {
                    setSelectedCloIds(selectedCloIds.includes(value)
                      ? selectedCloIds.filter((id) => id !== value)
                      : [...selectedCloIds, value])
                    clearAiError('clo')
                  }}
                  disabled={isGenerating || isLoadingClos}
                  invalid={Boolean(aiErrors.clo)}
                  emptyText={cloStatus}
                  className="mt-1.5 w-full"
                />
                <FieldError message={aiErrors.clo || cloLoadError} />
              </div>

              <div className="mt-3">
                <span className="text-xs font-bold text-[#1E3A5F] uppercase">
                  Bậc Bloom mục tiêu<RequiredMark />
                </span>
                <div className="mt-2 grid grid-cols-2 gap-1.5 min-[420px]:grid-cols-3">
                  {BLOOM_LEVELS.map((level) => {
                    const selected = targetBloomLevels.includes(level)
                    return (
                      <button
                        key={level}
                        type="button"
                        onClick={() => toggleBloomLevel(level)}
                        className={cn(
                          'inline-flex min-h-8 items-center justify-center gap-1 rounded-lg border px-1 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
                          selected
                            ? 'border-emerald-600 bg-emerald-100 text-emerald-900 hover:border-emerald-700 hover:bg-emerald-200'
                            : 'border-[#7290B0] bg-white text-[#1E3A5F] hover:border-[#4988C4] hover:bg-[#f3f6fa]',
                        )}
                        aria-pressed={selected}
                      >
                        {selected && <Check className="size-3" />}
                        {level}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="mt-3 border-t border-slate-200 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[#1E3A5F] uppercase">
                    Phân bổ độ khó<RequiredMark />
                  </span>
                  <span className="text-xs font-semibold tabular-nums text-[#1E3A5F]">{numberOfQuestions} câu</span>
                </div>
                <div className="mt-2 grid w-full grid-cols-3 items-end gap-2 sm:gap-3">
                  {[
                    { label: 'Dễ', value: easyCountInput, setValue: setEasyCountInput },
                    { label: 'Trung bình', value: mediumCountInput, setValue: setMediumCountInput },
                    { label: 'Khó', value: hardCountInput, setValue: setHardCountInput },
                  ].map(({ label, value, setValue }) => (
                    <label key={label} className="block min-w-0">
                      <span className="text-sm font-semibold text-[#1E3A5F]">{label}</span>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        value={value}
                        onChange={(event) => {
                          setValue(event.target.value)
                          clearAiError('numberOfQuestions')
                        }}
                        aria-invalid={Boolean(aiErrors.numberOfQuestions)}
                        className={cn(ds.field, 'mt-1.5 min-w-0 w-full px-2 text-center tabular-nums', aiErrors.numberOfQuestions && fieldInvalidClass)}
                      />
                    </label>
                  ))}
                  <FieldError message={aiErrors.numberOfQuestions} />
                </div>
              </div>

</>)}
            </section>

            {!isDialog && (
            <aside
              className={cn(
                'space-y-3 self-start',
                isDialog ? 'lg:sticky lg:top-0' : 'xl:sticky xl:top-20',
              )}
            >
              <button
                type="submit"
                disabled={isGenerating || metaLoading}
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#1C4D8D] px-4 text-sm font-bold text-white shadow-[0_10px_24px_rgba(28,77,141,0.28)] transition enabled:hover:-translate-y-0.5 enabled:hover:bg-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-60 border border-transparent enabled:hover:border-[#1C4D8D]"
              >
                {isGenerating ? (
                  <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                ) : (
                  <WandSparkles className="size-4" />
                )}
                {isGenerating ? 'AI đang phân tích...' : 'Tạo bộ câu hỏi bằng AI'}
              </button>
            </aside>
            )}
          </form>}

          {step === 2 && generation && (
            <section className={cn('overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white', ds.panelShadow)}>
              <div className="flex flex-col gap-3 border-b border-[#9EB7D2] bg-[#F4FBFD] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <div>
                  <p className="text-xs font-bold tracking-[0.08em] text-[#1C4D8D] uppercase">
                    Xem trước bản nháp AI · {generation.courseCode}
                  </p>
                  <h2 className="mt-1 text-base font-bold text-[#0F2854] sm:text-lg">
                    {generation.generatedCount} đề xuất cần giảng viên rà soát
                  </h2>
                </div>
                {!isDialog && (
                <button
                  type="button"
                  onClick={() => void saveGeneratedDrafts()}
                  disabled={selectedGenerated.size === 0 || isSavingGenerated || isComplexExamAiArchetype}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#1C4D8D] px-4 text-xs font-bold text-white shadow-[0_8px_20px_rgba(28,77,141,0.22)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#0F2854] enabled:hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transform-none border border-transparent enabled:hover:border-[#1C4D8D]"
                >
                  {isSavingGenerated ? (
                    <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <Save className="size-3.5" />
                  )}
                  {isDepartmentHead
                    ? `Lưu ${selectedGenerated.size} câu vào kho`
                    : `Lưu ${selectedGenerated.size} bản nháp đã chọn`}
                </button>
                )}
              </div>

              {isComplexExamAiArchetype && (
                <div
                  className="mx-4 mt-4 rounded-2xl border border-[#e7c48a] bg-[#fff8eb] p-4 text-xs leading-relaxed font-semibold text-[#8d5712]"
                  role="alert"
                >
                  Loại câu hỏi thi thật này ({selectedArchetypeMeta.label}) yêu cầu câu hỏi con hoặc cấu hình đặc thù nên không thể lưu trực tiếp từ bản nháp phẳng của AI. Hãy bấm{' '}
                  <strong>Chỉnh sửa trước khi lưu</strong> trên từng câu để bổ sung câu hỏi con/cấu hình rồi lưu.
                </div>
              )}

              {aiNotice && (
                <div
                  className="mx-4 mt-4 rounded-2xl border border-[#bce4d7] bg-[#effaf6] p-4 text-xs leading-relaxed font-semibold text-[#176f58]"
                  role="status"
                >
                  {aiNotice}
                </div>
              )}

              <div className="grid gap-2 p-3 sm:p-4">
                {generation.questions.map((question) => {
                  const valid = getGeneratedQuestionValidity(question)
                  const selected = selectedGenerated.has(question.tempId)
                  const alreadySaved = savedGeneratedIds.has(question.tempId)
                  const rubricTotal = question.rubric.criteria.reduce(
                    (sum, criterion) => sum + criterion.maxScore,
                    0,
                  )

                  return (
                    <article
                      key={question.tempId}
                      className={cn(
                        'relative rounded-2xl border p-4 transition',
                        selected
                          ? 'border-[#9EB7D2] bg-[#4988C4]/16 shadow-[0_8px_22px_rgba(36,94,234,0.08)]'
                          : 'border-[#9EB7D2] bg-white',
                        !valid && 'border-[#efc4c9] bg-[#fff7f7]',
                        alreadySaved && 'border-[#bce4d7] bg-[#f4fbf8]',
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <label
                          className={cn(
                            'flex min-w-0 flex-1 items-start gap-3',
                            alreadySaved ? 'cursor-not-allowed' : 'cursor-pointer',
                          )}
                        >
                          <input
                            type="checkbox"
                            checked={selected}
                            disabled={!valid || alreadySaved || isComplexExamAiArchetype}
                            onChange={() => toggleGeneratedQuestion(question)}
                            className="mt-0.5 size-4 accent-[#4988C4] disabled:cursor-not-allowed disabled:opacity-40"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              {!isEnglishCourse && (
                                <>
                                  <span className="rounded-full border border-[#9EB7D2] bg-[#4988C4]/16 px-2 py-1 text-xs font-bold text-[#1C4D8D]">
                                    {findGeneratedClo(question)?.cloCode ?? 'Cần chọn CLO'}
                                  </span>
                                  <span className="rounded-full border border-[#9EB7D2] bg-[#4988C4]/16 px-2 py-1 text-xs font-bold text-[#1C4D8D]">
                                    {question.bloomLevel}
                                  </span>
                                  <span className="rounded-full border border-[#9EB7D2] bg-white px-2 py-1 text-xs font-bold text-[#1E3A5F] shadow-sm">
                                    {getDifficultyLabel(question.difficulty)}
                                  </span>
                                </>
                              )}
                              {alreadySaved && (
                                <span className="rounded-full border border-[#b7e4cf] bg-[#eaf9f4] px-2 py-1 text-xs font-bold text-[#17745b]">
                                  Đã lưu
                                </span>
                              )}
                            </div>
                            <h3 className="mt-2 line-clamp-2 text-sm leading-snug font-bold text-[#0F2854]">
                              {question.title}
                            </h3>
                          </div>
                        </label>
                        <span
                          className={cn(
                            'shrink-0 rounded-xl px-2.5 py-1.5 font-mono text-xs font-black',
                            Math.abs(rubricTotal - 10) < 0.001
                              ? 'bg-[#eaf9f4] text-[#14765c]'
                              : 'bg-[#fff0f1] text-[#ae3945]',
                          )}
                        >
                          {rubricTotal.toFixed(1)}/10
                        </span>
                      </div>

                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs font-semibold text-[#1C4D8D]">Xem đáp án và barem</summary>
                        <div className={cn(ds.dividedRows, 'mt-2 rounded-xl border border-[#9EB7D2] bg-white')}>
                          <section className="p-3 sm:px-4">
                            <h4 className="text-xs font-bold text-[#1E3A5F] uppercase">Đề bài</h4>
                            <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere text-[#0F2854]">
                              {question.content}
                            </p>
                            <QuestionImage imageUrl={question.imageUrl} imageAlt={question.imageAlt} className="mt-3" />
                          </section>
                          <section className="p-3 sm:px-4">
                            <h4 className="text-xs font-bold text-[#1E3A5F] uppercase">Đáp án mẫu</h4>
                            <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere text-[#0F2854]">
                              {question.modelAnswer}
                            </p>
                          </section>
                          <section className="p-3 sm:px-4">
                            <h4 className="text-xs font-bold text-[#1E3A5F] uppercase">Barem chấm điểm</h4>
                            <ul className="mt-2 space-y-1.5">
                              {question.rubric.criteria.map((criterion, index) => (
                                <li key={index} className="flex items-start justify-between gap-3 rounded-lg bg-[#F4F8FC] px-3 py-2 text-sm text-[#0F2854]">
                                  <span className="min-w-0 wrap-anywhere">{criterion.criterionName}</span>
                                  <span className="shrink-0 font-semibold whitespace-nowrap tabular-nums text-[#1C4D8D]">
                                    {criterion.maxScore} điểm
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </section>
                        </div>
                      <div className="mt-2 -mb-2 flex flex-wrap items-center justify-between gap-2 border-t border-[#9EB7D2] pt-2 text-xs font-semibold text-[#1E3A5F]">
                        <span>{question.rubric.criteria.length} tiêu chí rubric</span>
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <span
                            className={
                              valid ? 'text-[#0f765b]' : 'flex items-center gap-1 text-[#b8404b]'
                            }
                          >
                            {valid ? (
                              'Đạt tiêu chuẩn lưu nháp'
                            ) : (
                              <>
                                <AlertCircle className="size-3" />
                                Cần chỉnh trước khi lưu
                              </>
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => editGeneratedDraft(question)}
                            disabled={alreadySaved}
                            className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#4988C4] bg-white px-2.5 text-xs font-bold text-[#1C4D8D] transition enabled:hover:bg-[#F4FBFD] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 enabled:hover:border-[#1C4D8D]"
                          >
                            <PencilLine className="size-3" />
                            Chỉnh sửa trước khi lưu
                          </button>
                        </div>
                      </div>
                      </details>
                    </article>
                  )
                })}
              </div>

              <div className="flex items-start gap-2 border-t border-[#9EB7D2] bg-[#fafbfe] px-4 py-3 text-xs leading-relaxed text-[#1E3A5F] sm:px-5">
                <Send className="mt-0.5 size-3.5 shrink-0 text-[#1C4D8D]" />
                {isDepartmentHead
                  ? 'Lưu ở đây sẽ duyệt và đưa thẳng câu hỏi vào ngân hàng luyện tập của môn học.'
                  : 'Lưu ở đây sẽ tạo bản nháp. Sau khi tự rà soát, giảng viên chọn các bản nháp trong Ngân hàng đề để gửi Trưởng Bộ môn thẩm định.'}
                {!isDialog && (
                  <Link
                    to={
                      isDepartmentHead
                        ? ROUTE_PATHS.departmentHead.questionBank
                        : ROUTE_PATHS.lecturer.questionBank
                    }
                    className="ml-auto inline-flex shrink-0 items-center gap-1 font-bold text-[#1C4D8D] hover:underline"
                  >
                    Đến ngân hàng đề
                    <ChevronRight className="size-3" />
                  </Link>
                )}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  )

  if (isDialog) {
    return (
      <FormDialog
        titleId="create-practice-question-title"
        eyebrow="Ngân hàng câu hỏi luyện tập"
        title={mode ? flowName : 'Chọn cách tạo câu hỏi'}
        icon={Sparkles}
        onClose={() => onClose?.()}
        busy={dialogBusy}
        size={mode ? 'xl' : 'sm'}
        maxHeight="max-h-[min(94dvh,800px)]"
        beforeBody={progress}
        footer={mode ? dialogFooter : undefined}
      >
        {formFields}
      </FormDialog>
    )
  }

  return (
    <div className={ds.page}>
      {pageChrome}
      {formFields}
    </div>
  )
}

export function CreatePracticeQuestionDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated?: (questionId?: string) => void
}) {
  if (!open) return null
  return (
    <CreatePracticeQuestionForm
      presentation="dialog"
      onClose={onClose}
      onCreated={onCreated}
    />
  )
}

/** Route `/lecturer/question-bank/create` chuyển về ngân hàng và mở popup tạo câu hỏi. */
export function CreateQuestionPage() {
  const navigate = useNavigate()
  useEffect(() => {
    navigate(ROUTE_PATHS.lecturer.questionBank, { replace: true, state: { openCreate: true } })
  }, [navigate])
  return null
}
