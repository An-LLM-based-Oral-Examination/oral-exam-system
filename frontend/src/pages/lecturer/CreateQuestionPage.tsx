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
  Trash2,
  ImageIcon,
  WandSparkles,
  X,
} from 'lucide-react'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { QuestionImage } from '@/components/question/QuestionImage'
import { useAuth } from '@/hooks/useAuth'
import { courseService } from '@/services/course.service'
import { courseCloService } from '@/services/courseClo.service'
import { questionService } from '@/services/question.service'
import type { CourseClo } from '@/types/courseClo.types'
import type {
  BloomLevel,
  GenerateQuestionsFromFlmResponse,
  GeneratedQuestionDraft,
  QuestionDifficulty,
  QuestionSource,
  RubricCriterionDraft,
  UsageScope,
} from '@/types/rubric.types'
import { cn } from '@/lib/utils'
import { extractClipboardImageFile, useDocumentImagePaste } from '@/lib/questionImageClipboard'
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
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'

export interface CreatePracticeQuestionFormProps {
  presentation?: 'page' | 'dialog'
  onClose?: () => void
  onCreated?: (questionId?: string) => void
}

type StudioMode = 'manual' | 'ai'

interface CriterionForm extends RubricCriterionDraft {
  localId: string
}

const SESSION_INVALID_MESSAGE =
  'Phiên đăng nhập không có mã người dùng hợp lệ. Vui lòng đăng xuất và đăng nhập lại.'

type ManualFieldErrors = {
  courseId?: string
  cloId?: string
  title?: string
  content?: string
  imageUrl?: string
  imageDescription?: string
  sampleAnswer?: string
  rubricName?: string
  criteria?: string
  rubricTotal?: string
}

type CriterionFieldErrors = Record<string, { name?: string; score?: string }>

type AiFieldErrors = {
  courseId?: string
  clo?: string
  numberOfQuestions?: string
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
    weight: maxScore / 10,
    bloomLevel,
    description: '',
  }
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
  onClose,
  onCreated,
}: CreatePracticeQuestionFormProps) {
  const { user } = useAuth()
  const isDialog = presentation === 'dialog'
  const [mode, setMode] = useState<StudioMode | null>(null)
  const [step, setStep] = useState<1 | 2>(1)
  const [courseId, setCourseId] = useState('')
  /** Luồng này cố định kho luyện tập (practice_questions). */
  const usageScope: UsageScope = 'practice'
  const [availableCourses, setAvailableCourses] = useState<Array<{ id: string; code: string; name: string }>>([])
  const [availableClos, setAvailableClos] = useState<CourseClo[]>([])
  const [selectedCloId, setSelectedCloId] = useState('')
  const [isLoadingClos, setIsLoadingClos] = useState(false)
  const [cloLoadError, setCloLoadError] = useState('')
  const [isSubmittingReview, setIsSubmittingReview] = useState(false)
  const firstCloId = availableClos[0]?.id
  const cloOptions = useMemo(
    () => availableClos.map((clo) => ({ value: clo.id, label: `${clo.cloCode} · ${clo.description}` })),
    [availableClos],
  )
  const cloStatus =
    cloLoadError ||
    (!courseId
      ? 'Chọn môn học để xem CLO.'
      : isLoadingClos
        ? 'Đang tải CLO…'
        : 'Môn học chưa có CLO đang hoạt động.')

  useEffect(() => {
    let active = true
    void courseService
      .getLecturerCourses()
      .then((courses) => {
        if (!active) return
        setAvailableCourses(courses)
        setIsLoadingClos(Boolean(courses[0]?.id))
        setCourseId((current) => current || courses[0]?.id || '')
      })
      .catch(() => {
        // Fallback: vẫn cho nhập UUID nếu API môn phân công lỗi
      })
    return () => {
      active = false
    }
  }, [])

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
  const [manualNotice, setManualNotice] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [savedQuestionId, setSavedQuestionId] = useState('')
  const [imageUrl, setImageUrl] = useState<string | null>(null)
  const [imageDescription, setImageDescription] = useState('')
  const [isUploadingImage, setIsUploadingImage] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const pasteScopeRef = useRef<HTMLElement>(null)
  const isUploadingImageRef = useRef(false)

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
    if (manualSource !== 'manual' || isSaving || isUploadingImage || isUploadingImageRef.current) {
      return
    }
    const file = extractClipboardImageFile(event)
    if (!file) return
    event.preventDefault()
    void uploadImageFile(file)
  }

  useDocumentImagePaste(
    mode === 'manual' && step === 1 && manualSource === 'manual' && !isSaving && !isUploadingImage,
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
  const [easyCount, setEasyCount] = useState(1)
  const [mediumCount, setMediumCount] = useState(1)
  const [hardCount, setHardCount] = useState(1)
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
    () => criteria.reduce((sum, criterion) => sum + criterion.maxScore, 0),
    [criteria],
  )
  const rubricIsValid = Math.abs(totalRubricScore - 10) < 0.001
  const sampleAnswerIsValid = sampleAnswer.trim().length >= 50
  const numberOfQuestions = easyCount + mediumCount + hardCount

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
    setAvailableClos([])
    setSelectedCloId('')
    setSelectedCloIds(undefined)
    setGeneration(null)
    setSelectedGenerated(new Set())
    setSavedGeneratedIds(new Set())
    setCloLoadError('')
    setIsLoadingClos(isUuid(value))
    setCourseId(value)
    clearManualError('courseId', 'cloId')
    clearAiError('courseId', 'clo')
  }

  const updateCriterion = <Key extends keyof CriterionForm>(
    localId: string,
    key: Key,
    value: CriterionForm[Key],
  ) => {
    if (key === 'criterionName') clearCriterionError(localId, 'name')
    if (key === 'maxScore') {
      clearCriterionError(localId, 'score')
      clearManualError('rubricTotal')
    }
    setCriteria((current) =>
      current.map((criterion) => {
        if (criterion.localId !== localId) return criterion
        const next = { ...criterion, [key]: value }
        if (key === 'maxScore') next.weight = Number(value) / 10
        return next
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
    if (fileInputRef.current) fileInputRef.current.value = ''
    setManualErrors({})
    setCriterionErrors({})
    setManualNotice('')
  }

  const editGeneratedDraft = (question: GeneratedQuestionDraft) => {
    if (generation) setCourseId(generation.courseId)
    const normalizedCloCode = (question.cloCode ?? '').trim().toLocaleLowerCase()
    setSelectedCloId(
      findGeneratedClo(question)?.id ??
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
        description: criterion.description ?? '',
        weight: criterion.maxScore / 10,
        bloomLevel: nextBloom,
      })),
    )
    setManualSource('flm_api')
    setEditingGeneratedTempId(question.tempId)
    setSavedQuestionId('')
    setImageUrl(null)
    setImageDescription('')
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

  const validateManualForm = () => {
    const errors: ManualFieldErrors = {}
    const nextCriterionErrors: CriterionFieldErrors = {}

    if (!isUuid(courseId.trim())) errors.courseId = 'Vui lòng chọn môn học hợp lệ.'
    if (!availableClos.some((clo) => clo.id === selectedCloId)) {
      errors.cloId = 'Chọn CLO đang hoạt động của môn học trước khi lưu câu hỏi.'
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
    if (!sampleAnswerIsValid) errors.sampleAnswer = 'Đáp án mẫu bắt buộc có ít nhất 50 ký tự.'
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

    return { errors, criterionErrors: nextCriterionErrors }
  }

  const saveManualDraft = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isSaving || isUploadingImage || savedQuestionId) return
    if (step === 1) {
      const { courseId, cloId, title, content, imageUrl: imageUrlError, imageDescription: imageDescError, sampleAnswer } =
        validateManualForm().errors
      setManualErrors({
        courseId,
        cloId,
        title,
        content,
        imageUrl: imageUrlError,
        imageDescription: imageDescError,
        sampleAnswer,
      })
      if (
        !courseId &&
        !cloId &&
        !title &&
        !content &&
        !imageUrlError &&
        !imageDescError &&
        !sampleAnswer
      )
        setStep(2)
      return
    }
    const validation = validateManualForm()
    setManualErrors(validation.errors)
    setCriterionErrors(validation.criterionErrors)
    if (Object.keys(validation.errors).length > 0 || Object.keys(validation.criterionErrors).length > 0) {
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

    setManualNotice('')
    setIsSaving(true)
    try {
      const result = await questionService.createPracticeQuestion({
        courseId: courseId.trim(),
        cloId: selectedCloId,
        title: title.trim(),
        content: content.trim(),
        sampleAnswer: sampleAnswer.trim(),
        keyPoints: splitTerms(keyPointsInput),
        difficulty,
        bloomLevel,
        source: manualSource,
        usageScope: 'practice',
        hasFollowUp: false,
        followUpPrompt: null,
        lecturerId: isUuid(user?.id ?? '') ? user?.id : undefined,
        imageUrl: safeImageUrl,
        imageDescription: safeImageDescription,
        rubric: {
          name: rubricName.trim(),
          description: rubricDescription.trim() || null,
          totalMaxScore: 10,
          criteria: criteria.map((criterion, index) => ({
            criterionName: criterion.criterionName.trim(),
            maxScore: roundScore(criterion.maxScore),
            bloomLevel,
            description: criterion.description.trim(),
            weight: roundWeight(criterion.maxScore),
            orderIndex: index + 1,
          })),
        },
      })
      setSavedQuestionId(result.questionId)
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
        onCreated?.(result.questionId)
        return
      }
      setManualNotice(
        `Đã lưu bản nháp luyện tập.`,
      )
      onCreated?.(result.questionId)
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

    setIsSubmittingReview(true)
    setManualNotice('')
    try {
      const result = await questionService.batchSubmitForReview({
        courseId: courseId.trim(),
        questionIds: [savedQuestionId],
        submissionNotes: 'Giảng viên gửi câu hỏi luyện tập lên Trưởng Bộ môn thẩm định.',
        lecturerId: user?.id,
      })
      setManualNotice(
        result.message ||
          'Đã gửi câu hỏi luyện tập lên Trưởng Bộ môn. Trạng thái: Chờ duyệt.',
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

  const generateQuestions = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const selectedClos = availableClos.filter((clo) => selectedCloIds.includes(clo.id))
    const errors: AiFieldErrors = {}
    if (!isUuid(courseId.trim())) errors.courseId = 'Vui lòng chọn môn học hợp lệ.'
    if (selectedClos.length === 0) errors.clo = 'Chọn ít nhất một CLO của môn học.'
    if ([easyCount, mediumCount, hardCount].some((count) => !Number.isInteger(count) || count < 0) || numberOfQuestions < 1 || numberOfQuestions > 10) {
      errors.numberOfQuestions = 'Số câu cần sinh phải từ 1 đến 10.'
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
      const result = await questionService.generateFromClo({
        courseId: courseId.trim(),
        selectedCloCodes: selectedClos.map((clo) => clo.cloCode),
        topics: [],
        numberOfQuestions,
        usageScope,
        targetBloomLevels,
        difficultyDistribution: {
          easy: easyCount,
          medium: mediumCount,
          hard: hardCount,
        },
        requesterUserId: isUuid(user?.id ?? '') ? user?.id : undefined,
      })
      setGeneration(result)
      setGeneratedClos(selectedClos)
      setStep(2)
      setSelectedGenerated(
        new Set(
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
    if (!getGeneratedQuestionValidity(question) || savedGeneratedIds.has(question.tempId)) return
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
    if (!generation || selectedGenerated.size === 0) return
    if (!isUuid(user?.id ?? '')) {
      toast.error(SESSION_INVALID_MESSAGE)
      return
    }
    setAiNotice('')
    setIsSavingGenerated(true)

    const selected = generation.questions.filter(
      (question) =>
        selectedGenerated.has(question.tempId) && !savedGeneratedIds.has(question.tempId),
    )
    if (selected.length === 0) {
      setIsSavingGenerated(false)
      return
    }
    let savedCount = 0
    const failures: string[] = []
    const successfulIds = new Set<string>()

    for (const question of selected) {
      try {
        const clo =
          findGeneratedClo(question) ??
          availableClos.find(
            (item) => item.cloCode.toLocaleLowerCase() === (question.cloCode ?? '').trim().toLocaleLowerCase(),
          )
        if (!clo) throw new Error('CLO chưa khớp. Mở bản nháp để chọn CLO trước khi lưu.')
        await questionService.createPracticeQuestion({
          courseId: generation.courseId,
          cloId: clo.id,
          title: question.title,
          content: question.content,
          sampleAnswer: question.modelAnswer,
          keyPoints: question.keyPoints,
          difficulty: question.difficulty,
          bloomLevel: question.bloomLevel,
          source: 'flm_api',
          usageScope: 'practice',
          hasFollowUp: false,
          followUpPrompt: null,
          lecturerId: isUuid(user?.id ?? '') ? user?.id : undefined,
          rubric: {
            ...question.rubric,
            totalMaxScore: 10,
            criteria: question.rubric.criteria.map((criterion, index) => ({
              ...criterion,
              weight: criterion.maxScore / 10,
              orderIndex: index + 1,
            })),
          },
        })
        savedCount += 1
        successfulIds.add(question.tempId)
      } catch (saveError) {
        failures.push(`${question.title}: ${getErrorMessage(saveError)}`)
      }
    }

    if (savedCount > 0) {
      setAiNotice(
        `Đã lưu ${savedCount}/${selected.length} bản nháp câu hỏi AI vào kho luyện tập. Tiếp tục gửi duyệt tại Ngân hàng câu hỏi luyện tập.`,
      )
      setSavedGeneratedIds((current) => new Set([...current, ...successfulIds]))
      setSelectedGenerated(
        (current) => new Set([...current].filter((tempId) => !successfulIds.has(tempId))),
      )
      onCreated?.()
    }
    if (failures.length > 0) {
      toast.error(`Không lưu được ${failures.length} câu hỏi. ${failures[0]}`)
    }
    setIsSavingGenerated(false)
  }

  const dialogBusy = isSaving || isSubmittingReview || isGenerating || isSavingGenerated || isUploadingImage
  const flowName = mode === 'manual' ? 'Soạn câu hỏi thủ công' : 'Tạo bộ câu hỏi bằng AI'
  const stepNames = mode === 'manual' ? ['Nội dung', 'Barem và gửi duyệt'] : ['Thiết lập', 'Rà soát']

  const chooseFlow = (flow: StudioMode) => {
    setMode(flow)
    setStep(1)
  }

  const flowPicker = (
    <section className="mx-auto w-full max-w-3xl" aria-label="Chọn cách tạo câu hỏi">
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        {([
          { id: 'manual', label: 'Soạn câu hỏi thủ công', hint: 'Tạo một câu, có thể đính kèm ảnh.', icon: FilePenLine },
          { id: 'ai', label: 'Tạo bộ câu hỏi bằng AI', hint: 'Tạo nhiều câu, rà soát trước khi lưu.', icon: WandSparkles },
        ] as const).map(({ id, label, hint, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => chooseFlow(id)}
            className="group flex flex-col items-start gap-2 rounded-xl border border-[#7290B0] bg-white p-2.5 sm:flex-row sm:gap-3 sm:p-4 text-left shadow-sm transition hover:border-[#4988C4] hover:bg-[#f4faff] hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
          >
            <span className={cn(
              'grid size-8 shrink-0 place-items-center rounded-xl',
              id === 'manual' ? 'bg-[#e5f1fc] text-[#1C4D8D]' : 'bg-violet-100 text-violet-700',
            )}>
              <Icon className="size-4" aria-hidden="true" />
            </span>
            <span className="flex w-full items-start gap-3">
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

  const progress = mode && (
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
    <DialogFooter className="flex-row flex-nowrap items-center justify-between overflow-x-auto bg-white [&_button]:shrink-0 [&_button]:whitespace-nowrap sm:flex-nowrap sm:justify-between">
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
          <div className="ml-auto flex min-w-max flex-1 flex-nowrap items-center justify-end gap-2">
            {manualNotice && (
              <p
                className="mr-auto max-w-28 truncate text-xs font-semibold text-[#176f58]"
                title={manualNotice}
                role="status"
              >
                {manualNotice}
              </p>
            )}
            {step === 2 && savedQuestionId ? (
              <>
                <button type="button" onClick={resetManualDraft} disabled={dialogBusy} className={cn(ds.outlineButton, 'enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB]')}>
                  <RotateCcw className="size-3.5" />
                  Soạn câu khác
                </button>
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
                <button type="button" onClick={onClose} disabled={dialogBusy} className={cn(ds.outlineButton, 'enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB]')}>
                  Đóng
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={onClose} disabled={dialogBusy} className={cn(ds.outlineButton, 'enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB]')}>
                  Hủy
                </button>
                <button type="submit" form="create-practice-manual-form" disabled={dialogBusy} className={cn(ds.primaryButton, 'border border-transparent enabled:hover:border-[#0F2854] enabled:hover:bg-[#0F2854]')}>
                  {isSaving ? (
                    <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <Save className="size-4" />
                  )}
                  {step === 1 ? 'Tiếp tục' : isSaving ? 'Đang lưu...' : 'Lưu bản nháp'}
                </button>
              </>
            )}
          </div>
        </>
      ) : mode === 'ai' ? (
        step === 1 ? (
          <button type="submit" form="create-practice-ai-form" disabled={dialogBusy} className={cn(ds.primaryButton, 'border border-transparent enabled:hover:border-[#0F2854] enabled:hover:bg-[#0F2854]')}>
            {isGenerating ? 'Đang tạo…' : 'Tạo bộ câu hỏi'}
          </button>
        ) : (
          <button type="button" onClick={() => void saveGeneratedDrafts()}
            disabled={dialogBusy || selectedGenerated.size === 0} className={cn(ds.primaryButton, 'border border-transparent enabled:hover:border-[#0F2854] enabled:hover:bg-[#0F2854]')}>
            {isSavingGenerated ? 'Đang lưu…' : `Lưu ${selectedGenerated.size} bản nháp`}
          </button>
        )
      ) : null}
    </DialogFooter>
  )

  const pageChrome = !isDialog ? (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Link
          to="/question-bank"
          className="inline-flex min-h-10 w-fit items-center gap-1.5 text-sm font-bold text-[#1C4D8D] transition duration-200 hover:-translate-y-0.5 hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Quay lại ngân hàng đề
        </Link>
      </div>
    </>
  ) : null

  const formFields = mode === null ? flowPicker : (
    <div className="mx-auto w-full max-w-6xl space-y-3">
      {!isDialog && progress}
      {!isDialog && stepNavigation}
      {step === 1 && <section
        className={cn(
          'rounded-2xl border border-[#9EB7D2] p-4',
          ds.panelShadow,
          isDialog ? 'bg-white' : 'bg-[#F4FBFD]',
        )}
      >
        <div
          className={cn(
            'grid gap-3',
            mode === 'manual' && 'sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]',
          )}
        >
          <div className="block">
            <span
              className={cn(
                'flex items-center gap-2 text-xs font-bold tracking-[0.07em] uppercase',
                (mode === 'manual' ? manualErrors.courseId : aiErrors.courseId)
                  ? 'text-[#9f1239]'
                  : 'text-[#1E3A5F]',
              )}
            >
              Môn học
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
          {mode === 'manual' && (
            <>
              <div className="block">
                <span className="flex items-center text-xs font-bold tracking-[0.07em] text-[#1E3A5F] uppercase">Độ khó</span>
                <FilterDropMenu
                  label="Chọn độ khó"
                  value={difficulty}
                  onChange={(value) => setDifficulty(value as QuestionDifficulty)}
                  options={DIFFICULTIES}
                  className="mt-1.5 w-full"
                />
              </div>
              <div className="min-w-0 sm:col-span-full">
                <span className={fieldLabelClass(Boolean(manualErrors.cloId))}>
                  Chuẩn đầu ra (CLO)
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
                  disabled={dialogBusy}
                  invalid={Boolean(manualErrors.cloId)}
                  emptyText={cloStatus}
                  className="mt-1.5 w-full"
                />
                <FieldError message={manualErrors.cloId || cloLoadError} />
                {availableClos.find((clo) => clo.id === selectedCloId) && (
                  <p className="mt-1.5 text-xs text-[#1E3A5F]">
                    Bloom mục tiêu của CLO:{' '}
                    <span className="font-semibold text-[#1C4D8D]">
                      {availableClos.find((clo) => clo.id === selectedCloId)?.bloomLevel}
                    </span>{' '}
                    · Thông tin tham khảo
                  </p>
                )}
              </div>
              <div className="min-w-0 sm:col-span-full">
                <span className={fieldLabelClass(false)}>Bloom của câu hỏi</span>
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
            Chọn môn học được phân công. Câu hỏi sẽ được lưu ở dạng bản nháp trong kho luyện tập.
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
            step === 2 && !isDialog && 'lg:grid-cols-[minmax(0,1fr)_270px]',
          )}
        >
          <div className="space-y-3">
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
                className={cn('rounded-2xl border border-[#9EB7D2] bg-white p-3 sm:p-4', ds.panelShadow)}
              >
              <div
                className={cn(
                  'grid gap-3',
                )}
              >
                <label className="block">
                  <span className={fieldLabelClass(Boolean(manualErrors.title))}>Tiêu đề</span>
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
              </div>

              <label className="mt-3 block">
                <span className={fieldLabelClass(Boolean(manualErrors.content))}>
                  Nội dung câu hỏi
                </span>
                <textarea
                  rows={2}
                  value={content}
                  onChange={(event) => {
                    setContent(event.target.value)
                    clearManualError('content')
                  }}
                  placeholder="Viết đầy đủ yêu cầu mà sinh viên cần trình bày..."
                  aria-invalid={Boolean(manualErrors.content)}
                  className={cn(
                    'mt-1.5 min-h-[calc(2lh+1.25rem+2px)] w-full min-w-0 max-w-full resize-y [field-sizing:content] rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-sm leading-relaxed text-[#0F2854] placeholder:text-[#27476E] transition outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30',
                    manualErrors.content && fieldInvalidClass,
                  )}
                />
                <FieldError message={manualErrors.content} />
              </label>

              {manualSource === 'manual' ? (
                <div className="mt-3 space-y-2">
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleImageFileChange}
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                  />
                  {imageUrl && (
                    <div className="relative w-full">
                      <img
                        src={imageUrl}
                        alt={imageDescription || 'Ảnh đính kèm'}
                        className="h-auto w-full rounded-lg border border-slate-200 object-contain"
                      />
                      <button
                        type="button"
                        aria-label="Xóa ảnh đính kèm"
                        title="Xóa ảnh đính kèm"
                        onClick={handleRemoveImage}
                        disabled={isUploadingImage}
                        className="absolute top-2 right-2 grid size-7 place-items-center rounded-full border border-rose-500 bg-red-50 text-red-700 enabled:hover:border-red-500 enabled:hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50"
                      >
                        <X className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isUploadingImage}
                      onClick={() => fileInputRef.current?.click()}
                      className={cn(
                        ds.outlineButton,
                        'enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB]',
                      )}
                    >
                      {isUploadingImage ? (
                        <LoaderCircle className="size-4 animate-spin" />
                      ) : (
                        <ImageIcon className="size-4" />
                      )}
                      {isUploadingImage ? 'Đang tải…' : imageUrl ? 'Thay ảnh' : 'Thêm ảnh'}
                    </button>
                    {imageUrl ? (
                      <input
                        aria-label="Mô tả ảnh"
                        maxLength={2000}
                        value={imageDescription}
                        onChange={(event) => {
                          setImageDescription(event.target.value)
                          clearManualError('imageDescription')
                        }}
                        placeholder="Mô tả ảnh"
                        aria-invalid={Boolean(manualErrors.imageDescription)}
                        className={cn(
                          ds.field,
                          'min-w-40 flex-1',
                          manualErrors.imageDescription && fieldInvalidClass,
                        )}
                      />
                    ) : (
                      <span className="text-xs text-[#1E3A5F]">
                        PNG, JPG, WebP · tối đa 5 MB · Dán ảnh bằng Ctrl+V
                      </span>
                    )}
                  </div>
                  <FieldError message={manualErrors.imageUrl || manualErrors.imageDescription} />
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
              )}

              <label className="mt-3 block">
                <span
                  className={cn(
                    'flex items-center justify-between gap-3',
                    fieldLabelClass(Boolean(manualErrors.sampleAnswer)),
                  )}
                >
                  Đáp án mẫu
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
                  rows={2}
                  value={sampleAnswer}
                  onChange={(event) => {
                    setSampleAnswer(event.target.value)
                    clearManualError('sampleAnswer')
                  }}
                  placeholder="Câu trả lời chuẩn mực dùng làm mốc chấm..."
                  aria-invalid={Boolean(manualErrors.sampleAnswer)}
                  className={cn(
                    'mt-1.5 min-h-[calc(2lh+1.25rem+2px)] w-full min-w-0 max-w-full resize-y [field-sizing:content] rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-sm leading-relaxed text-[#0F2854] placeholder:text-[#27476E] transition outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30',
                    manualErrors.sampleAnswer && fieldInvalidClass,
                  )}
                />
                <FieldError message={manualErrors.sampleAnswer} />
              </label>

              <details className="mt-3">
                <summary className="cursor-pointer text-sm font-semibold text-[#0F2854]">
                  Ý chính (tùy chọn)
                </summary>
                <textarea
                  aria-label="Ý chính, mỗi dòng một ý"
                  value={keyPointsInput}
                  onChange={(event) => setKeyPointsInput(event.target.value)}
                  placeholder={'Khái niệm trọng tâm\nLập luận cần có\nVí dụ hoặc tình huống'}
                  className="mt-1.5 min-h-24 w-full min-w-0 max-w-full resize-y rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-sm leading-relaxed text-[#0F2854] placeholder:text-[#27476E] transition outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30"
                />
              </details>

            </section>
            )}

            {step === 2 && <section className={cn('rounded-2xl border-2 bg-white p-3 sm:p-4', rubricIsValid ? 'border-[#8bd6bd]' : 'border-[#e46a74]', ds.panelShadow)}>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <div>
                    <h2 className="text-sm font-bold text-[#0F2854] sm:text-base">Tiêu chí chấm điểm</h2>
                    <p className="mt-0.5 text-xs text-[#1E3A5F]">
                      Tối thiểu hai tiêu chí, tổng điểm bằng chính xác 10.0.
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold tabular-nums',
                      rubricIsValid ? 'bg-[#eaf9f4] text-[#14765c]' : 'bg-[#fff0f1] text-[#ae3945]',
                    )}
                  >
                    {rubricIsValid && <Check className="size-3" aria-hidden="true" />}
                    {totalRubricScore.toFixed(1)} / 10 điểm
                  </span>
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

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className={fieldLabelClass(Boolean(manualErrors.rubricName))}>Tên rubric</span>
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
                {criteria.map((criterion, index) => (
                  <div key={criterion.localId} className="relative">
                    <details
                      open={criterionErrors[criterion.localId] ? true : undefined}
                      className="min-w-0 rounded-2xl border border-[#9EB7D2] bg-white p-3.5"
                    >
                      <summary className="cursor-pointer rounded-lg py-1 pr-10 wrap-anywhere text-sm font-semibold text-[#0F2854]">
                        {criterion.criterionName || `Tiêu chí ${index + 1}`} · {criterion.maxScore} điểm
                      </summary>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_100px]">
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
                          <span className={fieldLabelClass(Boolean(criterionErrors[criterion.localId]?.score))}>
                            Điểm
                          </span>
                          <input
                            type="number"
                            min="0.01"
                            max="10"
                            step="0.01"
                            value={criterion.maxScore}
                            onChange={(event) =>
                              updateCriterion(
                                criterion.localId,
                                'maxScore',
                                Number(event.target.value),
                              )
                            }
                            aria-invalid={Boolean(criterionErrors[criterion.localId]?.score)}
                            className={cn(
                              'mt-1 min-h-10 w-full min-w-0 max-w-full rounded-xl border border-[#4988C4] bg-white px-2 text-center font-mono text-sm font-black text-[#0F2854] outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30',
                              criterionErrors[criterion.localId]?.score && fieldInvalidClass,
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
                ))}
                <FieldError message={manualErrors.criteria} />
                <FieldError message={manualErrors.rubricTotal} />
              </div>
            </section>}
          </div>

          {step === 2 && !isDialog && <aside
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
                    className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#1C4D8D] px-4 text-sm font-bold text-white shadow-[0_10px_24px_rgba(36,94,234,0.24)] transition hover:-translate-y-0.5 hover:bg-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-60 border border-transparent enabled:hover:border-[#1C4D8D]"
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
                        ? 'Bản nháp đã được lưu'
                        : 'Lưu thành bản nháp'}
                  </button>
                  {savedQuestionId && (
                    <>
                      <button
                        type="button"
                        onClick={() => void submitSavedDraftForReview()}
                        disabled={isSubmittingReview}
                        className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#16836a] px-4 text-sm font-bold text-white shadow-[0_8px_18px_rgba(22,131,106,0.22)] transition duration-200 hover:-translate-y-0.5 hover:bg-[#136f5a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#16836a] disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transform-none border border-transparent enabled:hover:border-[#1C4D8D]"
                      >
                        {isSubmittingReview ? (
                          <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                        ) : (
                          <Send className="size-4" />
                        )}
                        {isSubmittingReview ? 'Đang gửi duyệt...' : 'Gửi Trưởng Bộ môn duyệt'}
                      </button>
                      <Link
                        to="/question-bank"
                        className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-[#4988C4] bg-white px-4 text-xs font-bold text-[#1C4D8D] transition duration-200 hover:-translate-y-0.5 hover:border-[#1C4D8D] hover:bg-[#E7F3FB] hover:shadow-[0_8px_16px_rgba(15,40,84,0.14)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none"
                      >
                        Đến ngân hàng luyện tập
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
                  Câu hỏi sẽ được lưu ở dạng bản nháp trong kho luyện tập. Sau khi lưu, nhấn
                  “Gửi Trưởng Bộ môn duyệt” hoặc chọn nhiều bản nháp tại Ngân hàng câu hỏi luyện tập.
                </p>
              </>
            )}
          </aside>}
          {step === 1 && !isDialog && (
            <button type="submit" disabled={dialogBusy} className={cn(ds.primaryButton, 'justify-self-start border border-transparent enabled:hover:border-[#0F2854] enabled:hover:bg-[#0F2854]')}>
              Tiếp tục
              <ChevronRight className="size-4" />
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
              <div className="min-w-0">
                <span className={fieldLabelClass(Boolean(aiErrors.clo))}>CLO của môn học</span>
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
                  disabled={isGenerating}
                  invalid={Boolean(aiErrors.clo)}
                  emptyText={cloStatus}
                  className="mt-1.5 w-full"
                />
                <FieldError message={aiErrors.clo || cloLoadError} />
              </div>

              <div className="mt-3">
                <span className="text-xs font-bold text-[#1E3A5F] uppercase">
                  Bậc Bloom mục tiêu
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
                    Phân bổ độ khó
                  </span>
                  <span className="text-xs font-semibold tabular-nums text-[#1E3A5F]">{numberOfQuestions} câu</span>
                </div>
                <div className="mt-2 grid w-full grid-cols-3 gap-x-3 sm:gap-x-8">
                  {[
                    { label: 'Dễ', value: easyCount, setValue: setEasyCount },
                    { label: 'Trung bình', value: mediumCount, setValue: setMediumCount },
                    { label: 'Khó', value: hardCount, setValue: setHardCount },
                  ].map(({ label, value, setValue }) => (
                    <label key={label} className="grid min-w-0 grid-cols-[minmax(0,max-content)_auto] items-center gap-1.5 first:justify-self-start last:justify-self-end nth-2:justify-self-center">
                      <span aria-hidden="true" className="invisible col-start-1 row-start-1 text-sm font-bold">Trung bình:</span>
                      <span className="col-start-1 row-start-1 text-sm font-bold text-[#0F2854]">{label}:</span>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        value={value}
                        onChange={(event) => {
                          setValue(Number(event.target.value))
                          clearAiError('numberOfQuestions')
                        }}
                        aria-invalid={Boolean(aiErrors.numberOfQuestions)}
                        className={cn(ds.field, 'min-h-9 min-w-0 w-10 shrink px-1 text-center tabular-nums sm:w-16', aiErrors.numberOfQuestions && fieldInvalidClass)}
                      />
                    </label>
                  ))}
                  <FieldError message={aiErrors.numberOfQuestions} />
                </div>
              </div>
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
                disabled={isGenerating}
                className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#1C4D8D] px-4 text-sm font-bold text-white shadow-[0_10px_24px_rgba(28,77,141,0.28)] transition hover:-translate-y-0.5 hover:bg-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-60 border border-transparent enabled:hover:border-[#1C4D8D]"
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
                  disabled={selectedGenerated.size === 0 || isSavingGenerated}
                  className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-[#1C4D8D] px-4 text-xs font-bold text-white shadow-[0_8px_20px_rgba(28,77,141,0.22)] transition duration-200 hover:-translate-y-0.5 hover:bg-[#0F2854] hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transform-none border border-transparent enabled:hover:border-[#1C4D8D]"
                >
                  {isSavingGenerated ? (
                    <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                  ) : (
                    <Save className="size-3.5" />
                  )}
                  Lưu {selectedGenerated.size} bản nháp đã chọn
                </button>
                )}
              </div>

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
                            disabled={!valid || alreadySaved}
                            onChange={() => toggleGeneratedQuestion(question)}
                            className="mt-0.5 size-4 accent-[#4988C4] disabled:cursor-not-allowed disabled:opacity-40"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded-full bg-[#4988C4]/16 px-2 py-1 text-xs font-bold text-[#1C4D8D]">
                                {findGeneratedClo(question)?.cloCode ?? 'Cần chọn CLO'}
                              </span>
                              <span className="rounded-full bg-[#4988C4]/16 px-2 py-1 text-xs font-bold text-[#1C4D8D]">
                                {question.bloomLevel}
                              </span>
                              <span className="rounded-full bg-white px-2 py-1 text-xs font-bold text-[#1E3A5F] shadow-sm">
                                {getDifficultyLabel(question.difficulty)}
                              </span>
                              {alreadySaved && (
                                <span className="rounded-full bg-[#eaf9f4] px-2 py-1 text-xs font-bold text-[#17745b]">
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
                        <div className="mt-2 divide-y divide-[#CBD8E6] rounded-xl border border-[#9EB7D2] bg-white">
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
                            className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#4988C4] bg-white px-2.5 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#F4FBFD] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 enabled:hover:border-[#1C4D8D]"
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
                Lưu ở đây sẽ tạo bản nháp. Sau khi tự rà soát, giảng viên chọn các bản nháp trong Ngân
                hàng đề để gửi Trưởng Bộ môn thẩm định.
                {!isDialog && (
                  <Link
                    to="/question-bank"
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
        eyebrow="Câu hỏi luyện tập"
        title={mode ? flowName : 'Chọn cách tạo câu hỏi'}
        icon={Sparkles}
        onClose={() => onClose?.()}
        busy={dialogBusy}
        size="md"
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

/** Route `/question-bank/create` chuyển về ngân hàng và mở popup tạo câu hỏi. */
export function CreateQuestionPage() {
  const navigate = useNavigate()
  useEffect(() => {
    navigate('/question-bank', { replace: true, state: { openCreate: true } })
  }, [navigate])
  return null
}
