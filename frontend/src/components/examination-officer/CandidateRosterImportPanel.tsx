import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  LoaderCircle,
  Search,
  Trash2,
  UploadCloud,
  UserPlus,
  UsersRound,
  XCircle,
} from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import type {
  AddSessionCandidatesResponse,
  CandidateImportMode,
  CandidateImportPreviewResponse,
  ExamAttemptType,
  OfficialExamStudentLookup,
  RetakeCandidatesFromFeResponse,
  SessionCandidateItem,
  SessionCandidatesResponse,
} from '@/types/officialExam.types'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { ListPagination } from '@/components/common/ListPagination'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import { formatAttemptTypeLabel, formatRoomLabLabel } from './eoFormatters'
import { eoUi } from './eoUi'

const MAX_CANDIDATE_FILE_BYTES = 2 * 1024 * 1024
const ACCEPTED_EXTENSIONS = ['.csv', '.xlsx']
const CANDIDATE_SEARCH_DEBOUNCE_MS = 250
const PREVIEW_PAGE_SIZE = 50
const MAX_MANUAL_BATCH_SIZE = 200

type CandidatePreviewFilter = 'all' | 'invalid' | 'valid'

function parseManualStudentCodes(raw: string) {
  const tokens = raw.match(/[^\s,;]+/g) ?? []
  const unique = new Set<string>()
  const duplicates = new Set<string>()
  const codes: string[] = []
  const invalid: string[] = []
  for (const token of tokens) {
    const code = token.replace(/[a-z]/g, letter => letter.toUpperCase())
    if (unique.has(code)) {
      duplicates.add(code)
      continue
    }
    unique.add(code)
    if (/^[A-Z]{2}[0-9]{6}$/.test(code)) codes.push(code)
    else invalid.push(code)
  }
  return {
    total: tokens.length,
    codes,
    invalid,
    duplicates: Array.from(duplicates),
    repeated: tokens.length - unique.size,
    overLimit: unique.size > MAX_MANUAL_BATCH_SIZE,
  }
}

function CodeExamples({ items }: { items: string[] }) {
  const limit = 3
  return (
    <div className="mt-1 break-all font-mono">
      {items.slice(0, limit).join(', ')}
      {items.length > limit && (
        <details>
          <summary className="cursor-pointer font-sans font-medium">Xem thêm {items.length - limit} mã</summary>
          <p className="max-h-24 overflow-y-auto">{items.slice(limit).join(', ')}</p>
        </details>
      )}
    </div>
  )
}

interface CandidateRosterImportPanelProps {
  readOnly?: boolean
  checkSetupAccess?: () => Promise<boolean>
  sessionId: string
  examAttemptType: ExamAttemptType
  onRosterChanged: () => Promise<void> | void
  refreshTrigger?: number
}

function isConflictStatusError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  if ('status' in error && error.status === 409) return true
  if (
    'response' in error &&
    typeof error.response === 'object' &&
    error.response !== null &&
    'status' in error.response &&
    error.response.status === 409
  ) {
    return true
  }
  return false
}

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  URL.revokeObjectURL(url)
}

export function CandidateRosterImportPanel({
  sessionId,
  readOnly = false,
  checkSetupAccess,
  examAttemptType,
  onRosterChanged,
  refreshTrigger = 0,
}: CandidateRosterImportPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const manualSearchInputRef = useRef<HTMLInputElement>(null)
  const loadEpochRef = useRef(0)
  const lookupEpochRef = useRef(0)
  const previewEpochRef = useRef(0)
  const previewPendingRef = useRef(false)
  const commitPendingRef = useRef(false)
  const removePendingRef = useRef(false)
  const manualAddPendingRef = useRef(false)
  const [entryMode, setEntryMode] = useState<'file' | 'manual'>('file')
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [mode, setMode] = useState<CandidateImportMode>('REPLACE')
  const [preview, setPreview] = useState<CandidateImportPreviewResponse | null>(null)
  const [previewPage, setPreviewPage] = useState(1)
  const [previewFilter, setPreviewFilter] = useState<CandidatePreviewFilter>('all')
  const [candidatesPage, setCandidatesPage] = useState<SessionCandidatesResponse | null>(null)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [pageNumber, setPageNumber] = useState(1)
  const [loadingList, setLoadingList] = useState(true)
  const [downloadingFormat, setDownloadingFormat] = useState<'csv' | 'xlsx' | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [showCommitConfirm, setShowCommitConfirm] = useState(false)
  const [removingCandidate, setRemovingCandidate] = useState<SessionCandidateItem | null>(null)
  const [removingBusy, setRemovingBusy] = useState(false)
  const [error, setError] = useState('')
  const [isReplaceConflictError, setIsReplaceConflictError] = useState(false)
  const [notice, setNotice] = useState('')
  const [manualQuery, setManualQuery] = useState('')
  const [debouncedManualQuery, setDebouncedManualQuery] = useState('')
  const [lookupResults, setLookupResults] = useState<OfficialExamStudentLookup[]>([])
  const [lookupLoading, setLookupLoading] = useState(false)
  const [lookupError, setLookupError] = useState('')
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([])
  const [manualCodesInput, setManualCodesInput] = useState('')
  const [manualAdding, setManualAdding] = useState(false)
  const [manualResult, setManualResult] = useState<AddSessionCandidatesResponse | null>(null)
  const [retakeCandidates, setRetakeCandidates] = useState<RetakeCandidatesFromFeResponse | null>(null)
  const [retakeSelectedStudentIds, setRetakeSelectedStudentIds] = useState<string[]>([])
  const [retakeLoading, setRetakeLoading] = useState(false)

  const canManualAdd = !readOnly && typeof officialExamService.addSessionCandidates === 'function'
  const canSearchStudents = typeof officialExamService.searchStudents === 'function'
  const parsedManualCodes = useMemo(() => parseManualStudentCodes(manualCodesInput), [manualCodesInput])
  const hasCodeErrors = parsedManualCodes.invalid.length > 0 || parsedManualCodes.overLimit

  useEffect(() => {
    const trimmed = search.trim()
    if (trimmed === debouncedSearch) return
    const timer = window.setTimeout(
      () => {
        setDebouncedSearch(trimmed)
        setPageNumber(1)
      },
      trimmed === '' ? 0 : CANDIDATE_SEARCH_DEBOUNCE_MS,
    )
    return () => window.clearTimeout(timer)
  }, [debouncedSearch, search])

  const loadCandidates = useCallback(async () => {
    const epoch = ++loadEpochRef.current
    if (!sessionId || typeof officialExamService.getSessionCandidates !== 'function') {
      setLoadingList(false)
      return
    }
    setLoadingList(true)
    try {
      const response = await officialExamService.getSessionCandidates(sessionId, {
        search: debouncedSearch || undefined,
        pageNumber,
        pageSize: 100,
      })
      if (epoch !== loadEpochRef.current) return
      setCandidatesPage(response)
    } catch (loadError) {
      if (epoch !== loadEpochRef.current) return
      setError(userMessage(loadError, 'Không tải được danh sách thí sinh đã import.'))
    } finally {
      if (epoch === loadEpochRef.current) {
        setLoadingList(false)
      }
    }
  }, [debouncedSearch, pageNumber, sessionId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCandidates()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
    }
  }, [loadCandidates, refreshTrigger])

  useEffect(() => {
    const trimmed = manualQuery.trim()
    if (trimmed === debouncedManualQuery) return
    const timer = window.setTimeout(
      () => setDebouncedManualQuery(trimmed),
      trimmed === '' ? 0 : CANDIDATE_SEARCH_DEBOUNCE_MS,
    )
    return () => window.clearTimeout(timer)
  }, [debouncedManualQuery, manualQuery])

  const loadStudentLookup = useCallback(
    async (signal?: AbortSignal) => {
      if (!sessionId || !canSearchStudents) return
      const epoch = ++lookupEpochRef.current
      setLookupLoading(true)
      setLookupError('')
      try {
        const rows = await officialExamService.searchStudents(
          {
            q: debouncedManualQuery || undefined,
            sessionId,
            pageSize: 20,
          },
          signal,
        )
        if (epoch !== lookupEpochRef.current) return
        setLookupResults(rows)
      } catch (searchError) {
        if (signal?.aborted || epoch !== lookupEpochRef.current) return
        setLookupError(userMessage(searchError, 'Không tìm kiếm được danh sách sinh viên.'))
      } finally {
        if (epoch === lookupEpochRef.current) {
          setLookupLoading(false)
        }
      }
    },
    [canSearchStudents, debouncedManualQuery, sessionId],
  )

  useEffect(() => {
    if (entryMode !== 'manual' || !canSearchStudents) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void loadStudentLookup(controller.signal)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
      lookupEpochRef.current += 1
    }
  }, [canSearchStudents, entryMode, loadStudentLookup, refreshTrigger])

  const toggleStudentSelection = (studentId: string) => {
    setSelectedStudentIds((prev) =>
      prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId],
    )
  }

  const submitManualCandidates = async (payload: {
    studentIds?: string[]
    studentCodes?: string[]
  }) => {
    if (!canManualAdd || manualAddPendingRef.current || manualAdding) return
    const idCount = payload.studentIds?.length ?? 0
    const codeCount = payload.studentCodes?.length ?? 0
    if (idCount === 0 && codeCount === 0) {
      setError('Vui lòng chọn ít nhất một sinh viên hoặc nhập ít nhất một MSSV.')
      return
    }
    if (idCount + codeCount > MAX_MANUAL_BATCH_SIZE) {
      setError(
        `Mỗi lần thêm thủ công tối đa ${MAX_MANUAL_BATCH_SIZE} thí sinh. Với danh sách lớn hơn, hãy dùng tệp Excel/CSV.`,
      )
      return
    }
    manualAddPendingRef.current = true
    setManualAdding(true)
    setError('')
    setNotice('')
    setManualResult(null)
    try {
      if (checkSetupAccess && !(await checkSetupAccess())) return
      const response = await officialExamService.addSessionCandidates(sessionId, payload)
      if (retakeCandidates) excludeSavedRetakes(response)
      setManualResult(response)
      if (idCount > 0) setSelectedStudentIds([])
      if (codeCount > 0) setManualCodesInput('')
      if (response.addedCount > 0) {
        const msg = `Đã thêm thủ công ${response.addedCount} thí sinh vào đợt ${formatAttemptTypeLabel(response.examAttemptType)} (tổng ${response.totalCandidateCount} SV · đề xuất ${response.recommendedTotalRooms} phòng).`
        setNotice(msg)
        toast.success(`Đã thêm ${response.addedCount} thí sinh vào đợt thi.`)
      } else {
        setNotice(
          `Không có thí sinh mới nào được thêm (tổng hiện tại ${response.totalCandidateCount} SV).`,
        )
      }
      if (pageNumber !== 1) {
        setPageNumber(1)
      } else {
        await loadCandidates()
      }
      if (canSearchStudents) {
        void loadStudentLookup()
      }
      await Promise.resolve(onRosterChanged())
    } catch (addError) {
      setError(userMessage(addError, 'Không thể thêm thí sinh thủ công vào đợt thi.'))
    } finally {
      manualAddPendingRef.current = false
      setManualAdding(false)
    }
  }

  const excludeSavedRetakes = (result: AddSessionCandidatesResponse) => {
    const savedCodes = new Set(
      [...result.addedStudentCodes, ...result.alreadyExistsStudentCodes].map((code) => code.trim().toUpperCase()),
    )
    const savedIds = new Set(retakeCandidates?.candidates
      .filter((candidate) => savedCodes.has(candidate.studentCode.trim().toUpperCase()))
      .map((candidate) => candidate.studentId))
    if (!savedIds.size) return
    setRetakeCandidates((current) => current && ({
      ...current,
      candidates: current.candidates.filter((candidate) => !savedIds.has(candidate.studentId)),
    }))
    setRetakeSelectedStudentIds((current) => current.filter((id) => !savedIds.has(id)))
  }

  const loadRetakeCandidates = async () => {
    if (
      readOnly ||
      examAttemptType !== 'RE' ||
      retakeLoading ||
      typeof officialExamService.getRetakeCandidatesFromFe !== 'function'
    ) {
      return
    }
    setRetakeLoading(true)
    setError('')
    setRetakeCandidates(null)
    setRetakeSelectedStudentIds([])
    try {
      const response = await officialExamService.getRetakeCandidatesFromFe(sessionId)
      const remaining = new Set(response.candidates.map((candidate) => candidate.studentId))
      for (let page = 1; remaining.size > 0; page++) {
        const roster = await officialExamService.getSessionCandidates(sessionId, {
          pageNumber: page,
          pageSize: 100,
        })
        for (const student of roster.items) remaining.delete(student.studentId)
        if (!roster.items.length || page * roster.pageSize >= roster.totalCount) break
      }
      setRetakeCandidates({
        ...response,
        candidates: response.candidates.filter((candidate) => remaining.has(candidate.studentId)),
      })
      setRetakeSelectedStudentIds([...remaining])
    } catch (retakeError) {
      setError(userMessage(retakeError, 'Không tải được danh sách thí sinh vắng thi hoặc chưa đạt từ đợt FE.'))
    } finally {
      setRetakeLoading(false)
    }
  }

  const addSelectedRetakeCandidates = async () => {
    if (
      readOnly ||
      examAttemptType !== 'RE' ||
      !canManualAdd ||
      manualAddPendingRef.current ||
      retakeSelectedStudentIds.length === 0
    ) {
      return
    }
    manualAddPendingRef.current = true
    setManualAdding(true)
    setError('')
    setNotice('')
    setManualResult(null)
    const candidateById = new Map(
      (retakeCandidates?.candidates ?? []).map((candidate) => [candidate.studentId, candidate]),
    )
    const selectedCandidates = retakeSelectedStudentIds
      .map((studentId) => candidateById.get(studentId))
      .filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== undefined)
    let addedCount = 0
    let latestResponse: AddSessionCandidatesResponse | null = null
    const addedStudentCodes: string[] = []

    try {
      if (checkSetupAccess && !(await checkSetupAccess())) return
      for (let offset = 0; offset < selectedCandidates.length; offset += MAX_MANUAL_BATCH_SIZE) {
        const batch = selectedCandidates.slice(offset, offset + MAX_MANUAL_BATCH_SIZE)
        const response = await officialExamService.addSessionCandidates(sessionId, {
          studentIds: batch.map((candidate) => candidate.studentId),
        })
        latestResponse = response
        excludeSavedRetakes(response)
        addedCount += response.addedCount
        addedStudentCodes.push(...response.addedStudentCodes)
      }
      if (latestResponse) {
        setManualResult({
          ...latestResponse,
          addedCount,
          addedStudentCodes,
          alreadyExistsStudentCodes: [],
          notFoundStudentCodes: [],
          unenrolledWarningCodes: Array.from(
            new Set(selectedCandidates.flatMap((candidate) =>
              latestResponse?.unenrolledWarningCodes?.includes(candidate.studentCode)
                ? [candidate.studentCode]
                : [],
            )),
          ),
        })
      }
      setRetakeSelectedStudentIds([])
      setNotice(
        addedCount > 0
          ? `Đã thêm ${addedCount} thí sinh vắng thi/chưa đạt từ đợt FE vào danh sách RE.`
          : 'Không có thí sinh mới được thêm; các mã đã chọn có thể đã nằm trong đợt RE.',
      )
      if (pageNumber !== 1) setPageNumber(1)
      else await loadCandidates()
      await Promise.resolve(onRosterChanged())
    } catch (addError) {
      setError(
        addedCount > 0
          ? `Đã thêm ${addedCount} thí sinh trước khi phần còn lại gặp lỗi: ${userMessage(addError, 'Không thể thêm danh sách thi lại.')}`
          : userMessage(addError, 'Không thể thêm danh sách thí sinh thi lại.'),
      )
      if (addedCount > 0) await loadCandidates()
    } finally {
      manualAddPendingRef.current = false
      setManualAdding(false)
    }
  }

  const runPreview = useCallback(
    async (file: File, targetMode: CandidateImportMode) => {
      if (commitPendingRef.current || committing) return
      const epoch = ++previewEpochRef.current
      previewPendingRef.current = true
      setPreviewing(true)
      setError('')
      setIsReplaceConflictError(false)
      setNotice('')
      try {
        const result = await officialExamService.previewCandidateImport(sessionId, file, targetMode)
        if (epoch !== previewEpochRef.current) return
        setPreview(result)
        setPreviewPage(1)
        setPreviewFilter(result.invalidCount > 0 ? 'invalid' : 'all')
      } catch (previewError) {
        if (epoch !== previewEpochRef.current) return
        setPreview(null)
        setPreviewPage(1)
        setPreviewFilter('all')
        const message = userMessage(previewError, 'Không thể kiểm tra tệp danh sách thí sinh.')
        setError(message)
        setIsReplaceConflictError(targetMode === 'REPLACE' && isConflictStatusError(previewError))
      } finally {
        if (epoch === previewEpochRef.current) {
          previewPendingRef.current = false
          setPreviewing(false)
        }
      }
    },
    [committing, sessionId],
  )

  const selectFile = (file: File | undefined) => {
    if (!file || commitPendingRef.current || committing) {
      return
    }
    const dotIndex = file.name.lastIndexOf('.')
    const ext = dotIndex >= 0 ? file.name.slice(dotIndex).toLowerCase() : ''
    if (!ACCEPTED_EXTENSIONS.includes(ext)) {
      previewEpochRef.current += 1
      previewPendingRef.current = false
      setPreviewing(false)
      setSelectedFile(null)
      setPreview(null)
      setPreviewPage(1)
      setPreviewFilter('all')
      setIsReplaceConflictError(false)
      setError('Chỉ hỗ trợ tệp danh sách thí sinh định dạng .xlsx hoặc .csv.')
      return
    }
    if (file.size > MAX_CANDIDATE_FILE_BYTES) {
      previewEpochRef.current += 1
      previewPendingRef.current = false
      setPreviewing(false)
      setSelectedFile(null)
      setPreview(null)
      setPreviewPage(1)
      setPreviewFilter('all')
      setIsReplaceConflictError(false)
      setError('Dung lượng file danh sách thí sinh không được vượt quá 2 MB.')
      return
    }
    setSelectedFile(file)
    setPreview(null)
    setPreviewPage(1)
    setPreviewFilter('all')
    setError('')
    setIsReplaceConflictError(false)
    setNotice('')
    void runPreview(file, mode)
  }

  const handleModeChange = (nextMode: CandidateImportMode) => {
    if (committing || commitPendingRef.current) return
    setMode(nextMode)
    setPreview(null)
    setPreviewPage(1)
    setPreviewFilter('all')
    setError('')
    setIsReplaceConflictError(false)
    if (selectedFile) {
      void runPreview(selectedFile, nextMode)
    }
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    selectFile(event.dataTransfer.files?.[0])
  }

  const handleDownloadTemplate = async (format: 'csv' | 'xlsx') => {
    if (downloadingFormat || committing || commitPendingRef.current) return
    setDownloadingFormat(format)
    setError('')
    try {
      const file = await officialExamService.downloadCandidateTemplate(format)
      triggerDownload(file.blob, file.fileName)
      toast.success(`Đã tải tệp mẫu danh sách thí sinh (${format.toUpperCase()}).`)
    } catch (downloadError) {
      const message = userMessage(downloadError, 'Không thể tải file mẫu danh sách thí sinh.')
      setIsReplaceConflictError(false)
      setError(message)
    } finally {
      setDownloadingFormat(null)
    }
  }

  const handlePreview = async () => {
    if (
      !selectedFile ||
      previewPendingRef.current ||
      commitPendingRef.current ||
      previewing ||
      committing
    ) {
      return
    }
    await runPreview(selectedFile, mode)
  }

  const netNewCandidatesCount = preview
    ? preview.mode === 'APPEND'
      ? Math.max(0, preview.projectedTotalCandidates - preview.existingCandidateCount)
      : preview.validCount
    : 0
  const hasNoNewAppendCandidates = Boolean(
    preview && preview.mode === 'APPEND' && preview.validCount > 0 && netNewCandidatesCount === 0,
  )
  const canCommitPreview = Boolean(
    preview?.canCommit && preview.mode === mode && !hasNoNewAppendCandidates,
  )

  const handleCommit = async () => {
    if (readOnly) return
    if (
      !selectedFile ||
      !canCommitPreview ||
      commitPendingRef.current ||
      previewPendingRef.current ||
      committing
    ) {
      return
    }
    commitPendingRef.current = true
    setCommitting(true)
    setError('')
    try {
      if (checkSetupAccess && !(await checkSetupAccess())) return
      const result = await officialExamService.commitCandidateImport(sessionId, selectedFile, mode)
      if (retakeCandidates) {
        setRetakeCandidates(null)
        setRetakeSelectedStudentIds([])
      }
      setShowCommitConfirm(false)
      setSelectedFile(null)
      setPreview(null)
      setPreviewPage(1)
      if (fileInputRef.current) fileInputRef.current.value = ''
      const revokedSuffix =
        (result.revokedTicketCount ?? 0) > 0
          ? ` (đã thu hồi ${result.revokedTicketCount} ghế chưa sử dụng của thí sinh không còn trong danh sách mới)`
          : ''
      const successMsg =
        result.mode === 'APPEND'
          ? `Đã thêm ${result.importedCount} thí sinh mới vào đợt ${formatAttemptTypeLabel(result.examAttemptType)} (tổng ${result.totalCandidateCount} SV · đề xuất ${result.recommendedTotalRooms} phòng).`
          : `Đã cập nhật danh sách gồm ${result.importedCount} thí sinh cho đợt ${formatAttemptTypeLabel(result.examAttemptType)} (tổng ${result.totalCandidateCount} SV · đề xuất ${result.recommendedTotalRooms} phòng)${revokedSuffix}.`
      setNotice(successMsg)
      toast.success(
        result.mode === 'APPEND'
          ? `Đã thêm ${result.importedCount} thí sinh mới vào đợt thi.`
          : `Đã thay thế danh sách thí sinh (${result.totalCandidateCount} SV).`,
      )
      if (pageNumber !== 1) {
        setPageNumber(1)
      } else {
        await loadCandidates()
      }
      await Promise.resolve(onRosterChanged())
    } catch (commitError) {
      setShowCommitConfirm(false)
      const message = userMessage(commitError, 'Không thể lưu danh sách thí sinh dự thi.')
      setError(message)
      setIsReplaceConflictError(mode === 'REPLACE' && isConflictStatusError(commitError))
    } finally {
      commitPendingRef.current = false
      setCommitting(false)
    }
  }

  const handleConfirmRemove = async () => {
    if (readOnly) return
    if (!removingCandidate || removePendingRef.current || removingBusy) return
    removePendingRef.current = true
    setRemovingBusy(true)
    setError('')
    try {
      if (checkSetupAccess && !(await checkSetupAccess())) return
      await officialExamService.removeSessionCandidate(sessionId, removingCandidate.studentId)
      toast.success(
        `Đã gỡ thí sinh ${removingCandidate.studentCode} khỏi đợt ${formatAttemptTypeLabel(examAttemptType)}.`,
      )
      setRemovingCandidate(null)
      await loadCandidates()
      await Promise.resolve(onRosterChanged())
    } catch (removeError) {
      setRemovingCandidate(null)
      const message = userMessage(
        removeError,
        'Không thể gỡ thí sinh (có thể thí sinh đã được cấp vé thi).',
      )
      setIsReplaceConflictError(false)
      setError(message)
    } finally {
      removePendingRef.current = false
      setRemovingBusy(false)
    }
  }

  const items = candidatesPage?.items ?? []
  const sessionTotalCount = candidatesPage
    ? Math.max(candidatesPage.totalCount, candidatesPage.allocatedCount + candidatesPage.unallocatedCount)
    : 0
  const isSearching = debouncedSearch.length > 0
  const attemptLabel = formatAttemptTypeLabel(examAttemptType)
  const modeLabel = mode === 'REPLACE' ? 'Thay thế danh sách cũ' : 'Thêm vào danh sách hiện có'
  const previewRows = preview?.rows ?? []
  const outOfClassValidCount = previewRows.filter(
    (row) => row.isValid && !row.isEnrolledInSemester,
  ).length
  const previewUnenrolledCodes = preview?.unenrolledWarningCodes?.length
    ? preview.unenrolledWarningCodes
    : previewRows.filter((row) => row.isValid && !row.isEnrolledInSemester).map((row) => row.studentCode)
  const filteredPreviewRows = previewRows.filter((row) => {
    if (previewFilter === 'invalid') return !row.isValid
    if (previewFilter === 'valid') return row.isValid
    return true
  })
  const previewPageCount = Math.max(1, Math.ceil(filteredPreviewRows.length / PREVIEW_PAGE_SIZE))
  const safePreviewPage = Math.min(previewPage, previewPageCount)
  const pagedPreviewRows = filteredPreviewRows.slice(
    (safePreviewPage - 1) * PREVIEW_PAGE_SIZE,
    safePreviewPage * PREVIEW_PAGE_SIZE,
  )
  const previewIssueGroups = useMemo(() => {
    const issueCounts = new Map<string, number>()
    for (const issue of preview?.issues ?? []) {
      issueCounts.set(issue.message, (issueCounts.get(issue.message) ?? 0) + 1)
    }
    return Array.from(issueCounts, ([message, count]) => ({ message, count }))
  }, [preview?.issues])
  const previewSummaryItems = preview
    ? [
        { label: 'Tổng dòng đọc', value: String(preview.totalRows), tone: 'text-[#0F2854]' },
        { label: 'Hợp lệ', value: String(preview.validCount), tone: 'text-[#14765e]' },
        { label: 'Không hợp lệ', value: String(preview.invalidCount), tone: 'text-[#b8344b]' },
        ...(preview.duplicateCount > 0
          ? [{ label: 'Trùng lặp', value: String(preview.duplicateCount), tone: 'text-[#9A5B00]' }]
          : []),
        ...(canCommitPreview
          ? [
              {
                label: 'Đề xuất phòng',
                value: `${preview.recommendedTotalRooms} phòng`,
                tone: 'text-[#0F2854]',
              },
            ]
          : []),
      ]
    : []

  return (
    <div className="space-y-4">
      <section className={eoUi.card} aria-labelledby="eo-step-2-import-heading">
        <div
          className={cn(
            eoUi.cardHeader,
            'flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between',
          )}
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 id="eo-step-2-import-heading" className={eoUi.cardTitle}>
                Danh sách thí sinh dự thi · {attemptLabel}
              </h3>
              <span className={eoUi.pillBrand}>{sessionTotalCount} thí sinh</span>
              <span className={eoUi.pillNeutral}>
                {isSearching
                  ? `${candidatesPage?.totalCount ?? 0} khớp · ${candidatesPage?.allocatedCount ?? 0}/${sessionTotalCount} đã xếp phòng`
                  : `${candidatesPage?.allocatedCount ?? 0}/${sessionTotalCount} đã xếp phòng`}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative block w-full sm:w-56">
              <span className="sr-only">Tìm kiếm thí sinh theo MSSV hoặc họ tên</span>
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#314D70]"
                aria-hidden="true"
              />
              <input
                type="search"
                className={cn(eoUi.inputField, 'h-9 pl-9 text-xs')}
                placeholder="Tìm MSSV hoặc họ tên…"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value)
                  setPageNumber(1)
                }}
              />
            </label>
            {!readOnly && (
              <>
                <button
                  type="button"
                  className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                  disabled={downloadingFormat !== null || committing}
                  onClick={() => void handleDownloadTemplate('xlsx')}
                >
                  {downloadingFormat === 'xlsx' ? (
                    <LoaderCircle className="size-3.5 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="size-3.5" />
                  )}
                  Tải mẫu Excel (.xlsx)
                </button>
                {canManualAdd ? (
                  <div
                    role="tablist"
                    aria-label="Phương thức thêm thí sinh"
                    className="inline-flex h-9 items-center rounded-xl border border-[#8AB4DC] bg-[#EDF5FD] p-0.5"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={entryMode === 'file'}
                      onClick={() => {
                        setEntryMode('file')
                        setError('')
                      }}
                      className={cn(
                        'inline-flex h-full items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors',
                        entryMode === 'file'
                          ? 'bg-[#1C4D8D] text-white shadow-xs'
                          : 'text-[#1C4D8D] hover:bg-white/70',
                      )}
                    >
                      <UploadCloud className="size-3.5" aria-hidden="true" /> Nhập tệp Excel/CSV
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={entryMode === 'manual'}
                      onClick={() => {
                        setEntryMode('manual')
                        setError('')
                      }}
                      className={cn(
                        'inline-flex h-full items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-colors',
                        entryMode === 'manual'
                          ? 'bg-[#1C4D8D] text-white shadow-xs'
                          : 'text-[#1C4D8D] hover:bg-white/70',
                      )}
                    >
                      <UserPlus className="size-3.5" aria-hidden="true" /> Thêm thủ công
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>

        {readOnly && error ? <p role="alert" className="px-5 py-3 text-sm text-rose-700">{error}</p> : null}
        {!readOnly && (
        <div className="space-y-3 border-b border-[#DCEBF7] bg-[#F7FBFF] px-5 py-3">
          {entryMode === 'file' ? (
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="text-xs font-semibold text-[#314D70]">Cách cập nhật:</span>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#0F2854]">
                  <input
                    type="radio"
                    name={`candidate-import-mode-${sessionId}`}
                    value="REPLACE"
                    disabled={committing}
                    checked={mode === 'REPLACE'}
                    onChange={() => handleModeChange('REPLACE')}
                    className="accent-[#1C4D8D]"
                  />
                  Thay thế danh sách cũ
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#0F2854]">
                  <input
                    type="radio"
                    name={`candidate-import-mode-${sessionId}`}
                    value="APPEND"
                    disabled={committing}
                    checked={mode === 'APPEND'}
                    onChange={() => handleModeChange('APPEND')}
                    className="accent-[#1C4D8D]"
                  />
                  Thêm vào danh sách hiện có
                </label>
              </div>

              <div
                className={cn(
                  'rounded-xl border border-dashed border-[#4988C4]/70 bg-white px-3.5 py-2 transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#EAF4FC]',
                  (previewing || committing) && 'pointer-events-none opacity-60',
                )}
                onDragOver={(event) => event.preventDefault()}
                onDrop={handleDrop}
              >
                <input
                  ref={fileInputRef}
                  id={`candidate-roster-input-${sessionId}`}
                  aria-label="Chọn tệp danh sách thí sinh"
                  type="file"
                  accept=".csv,.xlsx"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0]
                    event.currentTarget.value = ''
                    selectFile(file)
                  }}
                />
                <label
                  htmlFor={`candidate-roster-input-${sessionId}`}
                  className="flex cursor-pointer flex-wrap items-center gap-2 text-[#1C4D8D]"
                >
                  <UploadCloud className="size-4 shrink-0" aria-hidden="true" />
                  <strong className="text-xs font-semibold">
                    Kéo thả hoặc chọn tệp Excel/CSV
                  </strong>
                  <span className="text-[11px] font-medium text-[#526D8F]">
                    (chỉ cần cột MSSV · tối đa 2 MB)
                  </span>
                </label>
              </div>
            </div>
          ) : null}
          {error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
            >
              <span>{error}</span>
              {entryMode === 'file' &&
              mode === 'REPLACE' &&
              selectedFile &&
              isReplaceConflictError ? (
                <button
                  type="button"
                  disabled={previewing || committing}
                  onClick={() => handleModeChange('APPEND')}
                  className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-3 text-xs')}
                >
                  Chuyển sang &ldquo;Thêm vào danh sách hiện có&rdquo;
                </button>
              ) : null}
            </div>
          ) : null}

          {notice ? (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800"
            >
              <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </div>
          ) : null}

        {manualResult?.unenrolledWarningCodes?.length ? (
          <div role="status" className="mx-5 mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900">
            FE: {manualResult.unenrolledWarningCodes.length} thí sinh ngoài danh sách lớp học phần ({manualResult.unenrolledWarningCodes.join(', ')}). Việc nhập vẫn được phép; hãy xác nhận đây là trường hợp thi ghép/đặc cách.
          </div>
        ) : null}
        {manualResult?.passedInFeCodes?.length ? (
          <div role="alert" className="mx-5 mt-3 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
            RE: phát hiện {manualResult.passedInFeCodes.length} thí sinh đã đạt FE ({manualResult.passedInFeCodes.join(', ')}). Vui lòng kiểm tra danh sách trước khi tiếp tục.
          </div>
        ) : null}

        {examAttemptType === 'RE' && !readOnly && typeof officialExamService.getRetakeCandidatesFromFe === 'function' ? (
          <div className="mx-5 mt-3 rounded-xl border border-[#B8D1EA] bg-[#F5FAFE] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#0F2854]">Đối chiếu với đợt FE cùng môn và học kỳ</p>
                <p className="mt-0.5 text-xs text-[#526D8F]">Lấy sinh viên vắng thi hoặc chưa đạt từ dữ liệu kết quả FE đã công bố.</p>
              </div>
              <button
                type="button"
                disabled={retakeLoading || manualAdding}
                onClick={() => void loadRetakeCandidates()}
                className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
              >
                {retakeLoading ? <LoaderCircle className="size-3.5 animate-spin" /> : <UsersRound className="size-3.5" />}
                {retakeLoading ? 'Đang lấy danh sách…' : 'Lấy tự động từ đợt FE'}
              </button>
            </div>
            {retakeCandidates &&
            ((retakeCandidates.unpublishedFeTicketCount ?? 0) > 0 || retakeCandidates.warningMessage) ? (
              <p role="alert" className="mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                {retakeCandidates.warningMessage ||
                  `Đợt FE còn ${retakeCandidates.unpublishedFeTicketCount} vé chưa công bố điểm. Hãy công bố nốt để danh sách thi lại đầy đủ.`}
              </p>
            ) : null}
            {retakeCandidates ? (
              retakeCandidates.candidates.length === 0 ? (
                <p role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                  Không còn thí sinh từ đợt FE để thêm vào danh sách thi lại.
                </p>
              ) : (
                <div className="mt-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-[#314D70]">
                      Nguồn: {retakeCandidates.feSessionTitle ?? 'Đợt FE cùng môn/học kỳ'} · {retakeCandidates.candidates.length} thí sinh
                    </span>
                    <button
                      type="button"
                      disabled={manualAdding || retakeSelectedStudentIds.length === 0}
                      onClick={() => void addSelectedRetakeCandidates()}
                      className={cn(eoUi.btnPrimary, 'h-8 px-3 text-xs')}
                    >
                      {manualAdding ? <LoaderCircle className="size-3.5 animate-spin" /> : <UserPlus className="size-3.5" />}
                      Thêm {retakeSelectedStudentIds.length} SV đã chọn
                    </button>
                  </div>
                  <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-[#D0E2F3] bg-white p-2">
                    {retakeCandidates.candidates.map((candidate) => {
                      const isSelected = retakeSelectedStudentIds.includes(candidate.studentId)
                      const reasonLabel = candidate.retakeReason === 'ABSENT'
                        ? 'Vắng thi'
                        : candidate.retakeReason === 'FAILED_BELOW_5'
                          ? 'Chưa đạt'
                          : candidate.retakeReason === 'SUSPENDED'
                            ? 'Đình chỉ'
                            : 'Cần đối chiếu'
                      return (
                        <label key={candidate.studentId} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-[#F2F7FC]">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={manualAdding}
                            onChange={() => setRetakeSelectedStudentIds((current) =>
                              isSelected
                                ? current.filter((id) => id !== candidate.studentId)
                                : [...current, candidate.studentId],
                            )}
                            className="size-4 accent-[#1C4D8D]"
                          />
                          <span className="min-w-0 flex-1 truncate font-semibold text-[#0F2854]">
                            {candidate.studentCode} · {candidate.fullName}
                          </span>
                          <span className={cn(eoUi.pillWarning, 'shrink-0')}>{reasonLabel}</span>
                          <span className="shrink-0 text-[#526D8F]">
                            {candidate.feScore === null ? '—' : `${candidate.feScore.toFixed(2)}đ`}
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </div>
              )
            ) : null}
          </div>
        ) : null}

          {entryMode === 'manual' && canManualAdd ? (
            <div className="grid gap-4 lg:grid-cols-2">
              {canSearchStudents ? (
                <div className={cn(eoUi.modalSection, 'flex flex-col justify-between gap-3 p-4')}>
                  <div className="space-y-3">
                    <div>
                      <h4 className="text-sm font-semibold text-[#0F2854]">
                        Tìm và chọn sinh viên trực tiếp
                      </h4>
                      <p className="mt-0.5 text-xs text-[#314D70]">
                        Ưu tiên sinh viên đang học môn này trong học kỳ. Tích chọn để thêm nhanh vào đợt thi.
                      </p>
                    </div>
                    <label className="relative block">
                      <span className="sr-only">Tìm sinh viên theo MSSV, họ tên hoặc email</span>
                      <Search
                        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#314D70]"
                        aria-hidden="true"
                      />
                      <input
                        ref={manualSearchInputRef}
                        type="search"
                        className={cn(eoUi.inputField, 'h-9 pl-9 text-xs')}
                        placeholder="Nhập MSSV, họ tên hoặc email để tìm…"
                        value={manualQuery}
                        onChange={(event) => setManualQuery(event.target.value)}
                      />
                    </label>

                    {lookupError ? (
                      <div
                        role="alert"
                        className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                      >
                        {lookupError}
                      </div>
                    ) : null}

                    <div className={cn(eoUi.innerCard, 'max-h-64 divide-y divide-[#DCEBF7] overflow-y-auto')}>
                      {lookupLoading ? (
                        <div className="flex items-center justify-center gap-2 p-6 text-xs font-medium text-[#314D70]">
                          <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" />
                          Đang tìm kiếm sinh viên…
                        </div>
                      ) : lookupResults.length === 0 ? (
                        <p className="p-5 text-center text-xs text-[#314D70]">
                          Không tìm thấy sinh viên đang hoạt động phù hợp từ khóa.
                        </p>
                      ) : (
                        lookupResults.map((student) => {
                          const isChecked = selectedStudentIds.includes(student.studentId)
                          return (
                            <label
                              key={student.studentId}
                              className={cn(
                                'flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 text-xs transition-colors',
                                student.isAlreadyCandidate
                                  ? 'cursor-not-allowed bg-slate-50/80 opacity-65'
                                  : isChecked
                                    ? 'bg-[#E6F2FD]'
                                    : 'hover:bg-[#F4F9FD]',
                              )}
                            >
                              <span className="flex min-w-0 items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  disabled={student.isAlreadyCandidate || manualAdding}
                                  checked={student.isAlreadyCandidate || isChecked}
                                  onChange={() => toggleStudentSelection(student.studentId)}
                                  className="size-4 shrink-0 accent-[#1C4D8D]"
                                />
                                <span className="min-w-0">
                                  <span className="flex flex-wrap items-center gap-1.5">
                                    <strong className="font-mono font-semibold text-[#1C4D8D]">
                                      {student.studentCode || '—'}
                                    </strong>
                                    <span className="truncate font-semibold text-[#0F2854]">
                                      {student.fullName}
                                    </span>
                                  </span>
                                  {student.email ? (
                                    <span className="block truncate text-[11px] text-[#314D70]">
                                      {student.email}
                                    </span>
                                  ) : null}
                                </span>
                              </span>
                              <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                                {student.isAlreadyCandidate ? (
                                  <span className={eoUi.pillNeutral}>Đã có</span>
                                ) : student.isEnrolledInCourse ? (
                                  <span className={eoUi.pillSuccess}>Trong môn</span>
                                ) : (
                                  <span className={eoUi.pillWarning}>Ngoài lớp</span>
                                )}
                              </span>
                            </label>
                          )
                        })
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DCEBF7] pt-3">
                    <span className="text-xs font-medium text-[#475569]">
                      Đã chọn:{' '}
                      <strong className="font-semibold text-[#0F2854] tabular-nums">
                        {selectedStudentIds.length}
                      </strong>{' '}
                      sinh viên
                    </span>
                    <div className="flex items-center gap-2">
                      {selectedStudentIds.length > 0 ? (
                        <button
                          type="button"
                          disabled={manualAdding}
                          onClick={() => setSelectedStudentIds([])}
                          className={cn(eoUi.btnOutline, 'h-8 px-2.5 text-xs')}
                        >
                          Bỏ chọn
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={selectedStudentIds.length === 0 || manualAdding}
                        onClick={() =>
                          void submitManualCandidates({ studentIds: selectedStudentIds })
                        }
                        className={cn(eoUi.btnPrimary, 'h-8 px-3 text-xs')}
                      >
                        {manualAdding ? (
                          <LoaderCircle className="size-3.5 animate-spin" />
                        ) : (
                          <UserPlus className="size-3.5" />
                        )}
                        Thêm {selectedStudentIds.length > 0 ? `${selectedStudentIds.length} ` : ''}thí sinh
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              <div className={cn(eoUi.modalSection, 'flex flex-col justify-between gap-3 p-4')}>
                <div className="space-y-2.5">
                  <div>
                    <h4 className="text-sm font-semibold text-[#0F2854]">
                      Nhập nhanh danh sách MSSV
                    </h4>
                    <p className="mt-0.5 text-xs text-[#314D70]">
                      Tối đa {MAX_MANUAL_BATCH_SIZE} MSSV khác nhau. Tách bằng dấu phẩy, chấm phẩy, khoảng trắng hoặc xuống dòng.
                    </p>
                  </div>
                  <label className="block" htmlFor={`manual-student-codes-${sessionId}`}>
                    <span className="sr-only">Danh sách mã số sinh viên nhập thủ công</span>
                    <textarea
                      id={`manual-student-codes-${sessionId}`}
                      rows={6}
                      disabled={manualAdding}
                      aria-invalid={hasCodeErrors}
                      aria-describedby={`manual-code-summary-${sessionId}`}
                      className={cn(eoUi.textareaField, 'min-h-[152px] resize-none font-mono text-xs', hasCodeErrors && 'border-rose-500')}
                      placeholder={'SE180001, SE180002\nSE180003'}
                      value={manualCodesInput}
                      onChange={(event) => {
                        setManualCodesInput(event.target.value)
                        setManualResult(null)
                        if (error) setError('')
                      }}
                    />
                  </label>
                  <div id={`manual-code-summary-${sessionId}`} aria-live="polite" className="space-y-2 text-xs">
                    {parsedManualCodes.total > 0 && (
                      <p className="flex flex-wrap gap-x-3 gap-y-1 font-medium text-[#314D70]">
                        <span>Đã nhập {parsedManualCodes.total}</span>
                        <span>{parsedManualCodes.codes.length} MSSV đúng định dạng</span>
                      </p>
                    )}
                    {parsedManualCodes.invalid.length > 0 && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
                        <strong>{parsedManualCodes.invalid.length} mã sai định dạng.</strong> MSSV gồm 2 chữ cái và 6 chữ số.
                        <CodeExamples items={parsedManualCodes.invalid} />
                      </div>
                    )}
                    {parsedManualCodes.repeated > 0 && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
                        Bỏ qua {parsedManualCodes.repeated} lượt nhập trùng. Mỗi mã chỉ tính một lần.
                        <CodeExamples items={parsedManualCodes.duplicates} />
                      </div>
                    )}
                    {parsedManualCodes.overLimit && (
                      <p className="font-medium text-rose-800">Vượt giới hạn {MAX_MANUAL_BATCH_SIZE} MSSV. Hãy chia nhỏ danh sách hoặc dùng Excel/CSV.</p>
                    )}
                  </div>
                  {manualResult &&
                  (manualResult.alreadyExistsStudentCodes.length > 0 ||
                    manualResult.notFoundStudentCodes.length > 0) ? (
                    <div
                      role="status"
                      className="space-y-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800"
                    >
                      {manualResult.alreadyExistsStudentCodes.length > 0 ? (
                        <p>
                          Đã có trong đợt thi ({manualResult.alreadyExistsStudentCodes.length}):{' '}
                          <span className="font-mono">
                            {manualResult.alreadyExistsStudentCodes.join(', ')}
                          </span>
                        </p>
                      ) : null}
                      {manualResult.notFoundStudentCodes.length > 0 ? (
                        <p>
                          Không tìm thấy tài khoản sinh viên ({manualResult.notFoundStudentCodes.length}):{' '}
                          <span className="font-mono">
                            {manualResult.notFoundStudentCodes.join(', ')}
                          </span>
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#DCEBF7] pt-3">
                  <span className="text-xs font-medium text-[#475569]">
                    {parsedManualCodes.total === 0 ? 'Chưa nhập MSSV' : 'Chưa xác minh tài khoản'}
                  </span>
                  <button
                    type="button"
                    disabled={hasCodeErrors || parsedManualCodes.codes.length === 0 || manualAdding}
                    onClick={() =>
                      void submitManualCandidates({ studentCodes: parsedManualCodes.codes })
                    }
                    className={cn(eoUi.btnPrimary, 'h-8 px-3 text-xs')}
                  >
                    {manualAdding ? (
                      <LoaderCircle className="size-3.5 animate-spin" />
                    ) : (
                      <UserPlus className="size-3.5" />
                    )}
                    Thêm theo MSSV
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
          {selectedFile ? (
            <div className={cn(eoUi.insetBox, 'flex flex-wrap items-center justify-between gap-3 px-4 py-3')}>
              <div>
                <strong className="block text-sm font-semibold text-[#0F2854]">{selectedFile.name}</strong>
                <span className="text-xs text-[#314D70]">
                  {Math.ceil(selectedFile.size / 1024)} KB · {modeLabel}
                </span>
              </div>
              <button
                type="button"
                aria-label="Kiểm tra tệp"
                disabled={previewing || committing}
                onClick={() => void handlePreview()}
                className={eoUi.btnOutline}
              >
                {previewing ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <ClipboardCheck className="size-4" />
                )}
                {previewing ? 'Đang kiểm tra tệp…' : preview ? 'Kiểm tra lại' : 'Kiểm tra tệp'}
              </button>
            </div>
          ) : null}

          {preview ? (
            <div className={cn(eoUi.modalSection, 'eo-step-enter space-y-4 p-4')}>
              <div
                role="group"
                aria-label="Tóm tắt kiểm tra danh sách"
                className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5"
              >
                {previewSummaryItems.map(({ label, value, tone }) => (
                  <div
                    key={label}
                    className="flex min-h-12 items-center justify-between gap-2 rounded-xl border border-[#C6D9EC] bg-white px-3 py-2"
                  >
                    <span className="text-xs font-medium text-[#314D70]">{label}</span>
                    <strong className={cn('shrink-0 font-mono text-sm font-bold tabular-nums', tone)}>
                      {value}
                    </strong>
                  </div>
                ))}
              </div>

              {preview.issues.length > 0 ? (
                <div
                  role="alert"
                  id={`candidate-import-errors-${sessionId}`}
                  className="flex flex-col gap-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-800 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="font-semibold">
                      Chưa thể lưu danh sách · {preview.invalidCount} dòng cần sửa
                    </p>
                    <p className="text-rose-700">
                      Chỉnh sửa tệp Excel/CSV và tải lại để tiếp tục.
                    </p>
                    {previewIssueGroups.length > 0 ? (
                      <ul className="flex flex-wrap gap-x-3 gap-y-1 pt-0.5 text-rose-700">
                        {previewIssueGroups.slice(0, 4).map(({ message, count }) => (
                          <li key={message}>
                            {message} <span className="font-semibold">({count} dòng)</span>
                          </li>
                        ))}
                        {previewIssueGroups.length > 4 ? (
                          <li className="font-semibold">
                            Còn {previewIssueGroups.length - 4} loại lỗi khác
                          </li>
                        ) : null}
                      </ul>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    disabled={previewing || committing}
                    onClick={() => fileInputRef.current?.click()}
                    className={cn(eoUi.btnOutline, 'shrink-0 self-start sm:self-center')}
                  >
                    Chọn tệp đã sửa
                  </button>
                </div>
              ) : null}
              {outOfClassValidCount > 0 ? (
                <div
                  role="status"
                  className="rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-900"
                >
                  <p className="font-semibold">
                    {outOfClassValidCount} thí sinh chưa được ghi nhận đăng ký trong học phần này.
                  </p>
                  <p className="mt-1 text-amber-800">
                    Kiểm tra danh sách cảnh báo trước khi xác nhận lưu.
                  </p>
                  {previewUnenrolledCodes.length > 0 ? (
                    <p className="mt-1 break-words font-mono text-[11px] text-amber-800">
                      MSSV: {previewUnenrolledCodes.join(', ')}
                    </p>
                  ) : null}
                </div>
              ) : null}
              {preview?.passedInFeCodes?.length && examAttemptType === 'RE' ? (
                <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
                  Cần kiểm tra trước khi nhập RE: {preview.passedInFeCodes.length} thí sinh đã đạt FE ({preview.passedInFeCodes.join(', ')}).
                </div>
              ) : null}

              {preview.mode === 'REPLACE' && (preview.willRevokeTicketCount ?? 0) > 0 ? (
                <div
                  role="status"
                  className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900"
                >
                  Thay thế danh sách sẽ giữ nguyên vị trí ghế của{' '}
                  <strong>{preview.preservedTicketCount ?? 0} thí sinh</strong> vẫn có mặt trong tệp mới
                  và tự động thu hồi{' '}
                  <strong>{preview.willRevokeTicketCount} ghế chưa sử dụng</strong> của thí sinh không còn
                  trong tệp mới.
                </div>
              ) : null}

              {hasNoNewAppendCandidates ? (
                <div
                  role="status"
                  className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-medium text-amber-800"
                >
                  Tất cả {preview.validCount} thí sinh hợp lệ trong tệp đều đã tồn tại trong đợt thi
                  này (0 thí sinh mới cần thêm).
                </div>
              ) : null}

              {preview.invalidCount > 0 ? (
                <div
                  role="group"
                  className="flex flex-wrap gap-2"
                  aria-label="Lọc kết quả kiểm tra"
                >
                  {([
                    ['all', 'Tất cả', preview.totalRows],
                    ['invalid', 'Không hợp lệ', preview.invalidCount],
                    ['valid', 'Hợp lệ', preview.validCount],
                  ] as const).map(([filter, label, count]) => (
                    <button
                      key={filter}
                      type="button"
                      aria-pressed={previewFilter === filter}
                      onClick={() => {
                        setPreviewFilter(filter)
                        setPreviewPage(1)
                      }}
                      className={cn(
                        'inline-flex min-h-9 items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#4988C4]/50',
                        previewFilter === filter
                          ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                          : 'border-[#B8CFE6] bg-white text-[#1C4D8D] hover:bg-[#EAF4FC]',
                      )}
                    >
                      {label}
                      <span
                        className={cn(
                          'rounded-full px-1.5 py-0.5 font-mono tabular-nums',
                          previewFilter === filter ? 'bg-white/15' : 'bg-[#E7F3FC]',
                        )}
                      >
                        {count}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}

              <div className={cn(eoUi.innerCard, 'max-h-72 overflow-auto')}>
                <table className="w-full min-w-[680px] text-left text-xs">
                  <thead className={eoUi.tableHead}>
                    <tr>
                      <th className="px-3 py-2.5">Dòng</th>
                      <th className="px-3 py-2.5">MSSV</th>
                      <th className="px-3 py-2.5">Họ tên</th>
                      <th className="px-3 py-2.5">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className={eoUi.tableBody}>
                    {pagedPreviewRows.map((row) => (
                      <tr
                        key={`${row.sourceRow}-${row.studentCode}`}
                        className={row.isValid ? eoUi.tableRow : 'bg-rose-50/70'}
                      >
                        <td className="px-3 py-2 font-mono text-[#314D70]">{row.sourceRow}</td>
                        <td className="px-3 py-2 font-mono font-semibold text-[#0F2854]">
                          {row.studentCode || '—'}
                        </td>
                        <td className="px-3 py-2 text-[#475569]">
                          {row.fullName || '—'}
                        </td>
                        <td className="px-3 py-2">
                          {row.isValid ? (
                            <span className={eoUi.pillSuccess}>
                              <CheckCircle2 className="mr-1 inline size-3" /> Hợp lệ
                            </span>
                          ) : (
                            <div className="space-y-1 font-medium text-rose-700">
                              <span className={cn(eoUi.pillDanger, 'whitespace-normal text-left')}>
                                <XCircle className="size-3 shrink-0" />
                                {row.issues[0] ?? 'Không hợp lệ'}
                              </span>
                              {row.issues.length > 1 ? (
                                <details className="text-[11px]">
                                  <summary className="w-fit cursor-pointer font-semibold underline decoration-dotted underline-offset-2">
                                    Xem thêm {row.issues.length - 1} lỗi
                                  </summary>
                                  <ul className="mt-1 list-disc space-y-0.5 pl-4">
                                    {row.issues.slice(1).map((message, issueIndex) => (
                                      <li key={`${row.sourceRow}-${issueIndex}`}>{message}</li>
                                    ))}
                                  </ul>
                                </details>
                              ) : null}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {previewPageCount > 1 ? (
                <div className={cn(eoUi.insetBox, 'flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between')}>
                  <p className="px-4 pt-2.5 text-xs font-medium text-[#475569] sm:py-2.5">
                    Xem {pagedPreviewRows.length}/{filteredPreviewRows.length} dòng phù hợp · Trang{' '}
                    {safePreviewPage}/{previewPageCount}
                  </p>
                  <ListPagination
                    label="Phân trang xem trước danh sách thí sinh"
                    page={safePreviewPage}
                    pageCount={previewPageCount}
                    onPageChange={setPreviewPage}
                  />
                </div>
              ) : null}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!canCommitPreview || committing}
                  aria-describedby={preview.issues.length > 0 ? `candidate-import-errors-${sessionId}` : undefined}
                  onClick={() => {
                    const needsDestructiveConfirm =
                      mode === 'REPLACE' &&
                      (preview.existingCandidateCount > 0 || (preview.willRevokeTicketCount ?? 0) > 0)
                    if (needsDestructiveConfirm) {
                      setShowCommitConfirm(true)
                    } else {
                      void handleCommit()
                    }
                  }}
                  className={eoUi.btnPrimary}
                >
                  {committing ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="size-4" />
                  )}{' '}
                  {committing
                    ? 'Đang lưu danh sách…'
                    : preview.invalidCount > 0
                      ? 'Xác nhận lưu'
                      : hasNoNewAppendCandidates
                        ? 'Không có thí sinh mới'
                    : mode === 'APPEND'
                      ? `Xác nhận lưu ${netNewCandidatesCount} thí sinh mới`
                      : `Xác nhận lưu ${preview.validCount} thí sinh`}
                </button>
              </div>
            </div>
          ) : null}
            </>
          )}
        </div>
        )}

        <div aria-label="Danh sách thí sinh đã thêm">

        {loadingList ? (
          <div className="flex items-center justify-center gap-2 p-8 text-xs font-medium text-[#314D70]">
            <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" />
            Đang tải danh sách thí sinh…
          </div>
        ) : items.length === 0 ? (
          <div className="p-5">
            <EmptyState
              compact
              icon={UsersRound}
              title={isSearching ? 'Không tìm thấy thí sinh phù hợp' : 'Chưa có thí sinh nào'}
              description={
                isSearching
                  ? 'Thử đổi từ khóa MSSV hoặc họ tên để tìm lại trong danh sách.'
                  : readOnly ? 'Đợt thi này chưa có thí sinh.' : 'Kéo thả tệp Excel/CSV hoặc bấm "Thêm thủ công" ở thanh phía trên để thêm thí sinh vào đợt thi này.'
              }
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[740px] text-left text-sm">
                <thead className={eoUi.tableHead}>
                  <tr>
                    <th className="px-5 py-3">MSSV</th>
                    <th className="px-5 py-3">Họ tên</th>
                    <th className="px-5 py-3">Phân bổ phòng / ghế</th>
                    {!readOnly && (
                      <th className="px-5 py-3 text-right">Thao tác</th>
                    )}
                  </tr>
                </thead>
                <tbody className={eoUi.tableBody}>
                  {items.map((candidate) => (
                    <tr key={candidate.studentId} className={eoUi.tableRow}>
                      <td className="px-5 py-3 font-mono font-semibold text-[#1C4D8D]">
                        {candidate.studentCode}
                      </td>
                      <td className="px-5 py-3">
                        <strong className="block font-medium text-[#0F2854]">{candidate.fullName}</strong>
                        {candidate.email ? (
                          <span className="text-xs text-[#314D70]">{candidate.email}</span>
                        ) : null}
                      </td>
                      <td className="px-5 py-3">
                        {candidate.isAllocated ? (
                          <span className={eoUi.pillSuccess}>
                            {candidate.roomLab ? formatRoomLabLabel(candidate.roomLab) : 'Đã xếp phòng'} · Ghế #{candidate.seatNumber ?? '—'}
                          </span>
                        ) : (
                          <span className={eoUi.pillBrand}>Chưa xếp phòng</span>
                        )}
                      </td>
                      {!readOnly && (
                        <td className="px-5 py-3 text-right">
                          <button
                            type="button"
                            disabled={candidate.isAllocated || removingBusy}
                            onClick={() => setRemovingCandidate(candidate)}
                            className={cn(eoUi.btnDangerOutline, 'h-8 px-2.5 text-xs')}
                          >
                            <Trash2 className="size-3.5" /> Gỡ
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {(() => {
              const totalCount = candidatesPage?.totalCount ?? items.length
              const pageSize = candidatesPage?.pageSize || 100
              const pageCount = Math.max(1, Math.ceil(totalCount / pageSize))
              if (pageCount <= 1) return null
              return (
                <div className="flex flex-col gap-2 border-t-[1.5px] border-[#78A5D4] bg-[#EDF5FD] sm:flex-row sm:items-center sm:justify-between">
                  <p className="px-5 pt-3 text-xs font-medium text-[#475569] sm:py-3">
                    Hiển thị {items.length}/{totalCount} thí sinh · Trang {pageNumber}/{pageCount}
                  </p>
                  <ListPagination
                    label="Phân trang danh sách thí sinh"
                    page={pageNumber}
                    pageCount={pageCount}
                    onPageChange={setPageNumber}
                  />
                </div>
              )
            })()}
          </>
        )}
        </div>
      </section>

      {!readOnly && showCommitConfirm && preview ? (
        <ConfirmDialog
          variant="calm"
          tone={mode === 'REPLACE' ? 'warning' : 'info'}
          eyebrow="XÁC NHẬN LƯU DANH SÁCH THÍ SINH"
          title={
            mode === 'APPEND'
              ? `Lưu ${netNewCandidatesCount} thí sinh mới (${modeLabel.toLowerCase()})?`
              : `Lưu ${preview.validCount} thí sinh (${modeLabel.toLowerCase()})?`
          }
          message={
            mode === 'REPLACE' && (preview.willRevokeTicketCount ?? 0) > 0
              ? `Sau khi thay thế, đợt ${formatAttemptTypeLabel(preview.examAttemptType)} sẽ có ${preview.projectedTotalCandidates} thí sinh (giữ nguyên ghế của ${preview.preservedTicketCount ?? 0} thí sinh còn trong tệp và thu hồi ${preview.willRevokeTicketCount} ghế chưa sử dụng của thí sinh bị loại).`
              : `Sau khi lưu, đợt ${formatAttemptTypeLabel(preview.examAttemptType)} sẽ có dự kiến ${preview.projectedTotalCandidates} thí sinh (đề xuất ${preview.recommendedTotalRooms} phòng chuẩn ${preview.maxStudentsPerRoom} SV/phòng).`
          }
          confirmLabel="Xác nhận lưu danh sách"
          cancelLabel="Kiểm tra lại"
          pending={committing}
          onConfirm={() => void handleCommit()}
          onCancel={() => !committing && setShowCommitConfirm(false)}
        />
      ) : null}

      {!readOnly && removingCandidate ? (
        <ConfirmDialog
          variant="calm"
          tone="danger"
          eyebrow="GỠ THÍ SINH KHỎI ĐỢT THI"
          title={`Gỡ thí sinh ${removingCandidate.studentCode}?`}
          message={`Gỡ ${removingCandidate.fullName} (${removingCandidate.studentCode}) khỏi danh sách thí sinh đợt ${attemptLabel}.`}
          confirmLabel="Xác nhận gỡ"
          cancelLabel="Hủy"
          pending={removingBusy}
          onConfirm={() => void handleConfirmRemove()}
          onCancel={() => !removingBusy && setRemovingCandidate(null)}
        />
      ) : null}
    </div>
  )
}
