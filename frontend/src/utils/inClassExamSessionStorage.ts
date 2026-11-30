import type { InClassShift, StudentExamQuestion } from '@/types/inClassShift.types'
import { safeJsonParse } from '@/utils/json.utils'

const STORAGE_KEY = 'inClassExam.session.v1'
const ACTIVE_SHIFT_ID_KEY = 'inClassExam.activeShiftId.v1'
const COMPLETED_KEY = 'inClassExam.completedShiftIds.v1'
const DRAFT_KEY = 'inClassExam.drafts.v1'

const LEGACY_DEV_USER_IDS: Record<string, string> = {
  'usr-stu-01': '00000000-0000-0000-0000-000000000005',
  '44444444-4444-4444-4444-444444444444': '00000000-0000-0000-0000-000000000005',
  'usr-ins-01': '22222222-2222-2222-2222-222222222222',
  'usr-adm-01': '11111111-1111-1111-1111-111111111111',
}

function resolveCurrentUserId(explicitUserId?: string | null): string | null {
  if (typeof explicitUserId === 'string' && explicitUserId.trim()) {
    return explicitUserId.trim()
  }
  try {
    const raw = sessionStorage.getItem('user_profile')
    if (!raw) return null
    const parsed = safeJsonParse<{ id?: unknown } | null>(raw, null)
    const id = typeof parsed?.id === 'string' ? parsed.id.trim() : ''
    if (!id) return null
    return import.meta.env.DEV ? (LEGACY_DEV_USER_IDS[id] ?? id) : id
  } catch {
    return null
  }
}

function resolveStorageScope(userId?: string | null): string {
  return resolveCurrentUserId(userId) ?? 'anonymous'
}

function getDraftStorageKey(userId?: string | null): string {
  return `${DRAFT_KEY}:${resolveStorageScope(userId)}`
}

function getCompletedStorageKey(userId?: string | null): string {
  return `${COMPLETED_KEY}:${resolveStorageScope(userId)}`
}

function purgeLegacyUnscopedKeys() {
  try {
    localStorage.removeItem(DRAFT_KEY)
    localStorage.removeItem(COMPLETED_KEY)
  } catch {
    // Ignore storage access errors
  }
}

export type InClassExamSessionPayload = {
  userId?: string | null
  shift: InClassShift
  questions: StudentExamQuestion[]
  /** Epoch ms — nguồn dự phòng nếu thiếu examEndsAt. */
  startedAt: number
  /** Epoch ms hết giờ làm bài cá nhân (server JoinedAt + duration). */
  examEndsAt: number
  joinedAt?: string
}

export type InClassExamDraftPayload = {
  drafts: Record<string, string>
  submittedKeys?: Record<string, boolean>
  questionIndex: number
  updatedAt: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function saveInClassExamSession(payload: InClassExamSessionPayload, userId?: string | null) {
  const scopedUserId = resolveCurrentUserId(payload.userId ?? userId)
  sessionStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      ...payload,
      ...(scopedUserId ? { userId: scopedUserId } : {}),
    }),
  )
  if (payload.shift?.id?.trim()) {
    sessionStorage.setItem(ACTIVE_SHIFT_ID_KEY, payload.shift.id.trim())
  }
}

export function loadActiveInClassShiftId(userId?: string | null): string | null {
  try {
    const fromSession = loadInClassExamSession(userId)?.shift?.id?.trim()
    if (fromSession) return fromSession
    const raw = sessionStorage.getItem(ACTIVE_SHIFT_ID_KEY)?.trim()
    return raw || null
  } catch {
    return null
  }
}

export function loadInClassExamSession(userId?: string | null): InClassExamSessionPayload | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = safeJsonParse<unknown>(raw, null)
    if (!isRecord(parsed) || !isRecord(parsed.shift) || !Array.isArray(parsed.questions)) return null
    const currentUserId = resolveCurrentUserId(userId)
    const payloadUserId = typeof parsed.userId === 'string' && parsed.userId.trim() ? parsed.userId.trim() : null
    if (currentUserId && payloadUserId && payloadUserId !== currentUserId) {
      return null
    }
    const startedAt = typeof parsed.startedAt === 'number' ? parsed.startedAt : Date.now()
    const examEndsAt =
      typeof parsed.examEndsAt === 'number' && Number.isFinite(parsed.examEndsAt)
        ? parsed.examEndsAt
        : startedAt + 20 * 60 * 1000
    return {
      userId: payloadUserId,
      shift: parsed.shift as unknown as InClassShift,
      questions: parsed.questions as unknown as StudentExamQuestion[],
      startedAt,
      examEndsAt,
      joinedAt: typeof parsed.joinedAt === 'string' ? parsed.joinedAt : undefined,
    }
  } catch {
    return null
  }
}

export function clearInClassExamSession() {
  sessionStorage.removeItem(STORAGE_KEY)
  sessionStorage.removeItem(ACTIVE_SHIFT_ID_KEY)
  purgeLegacyUnscopedKeys()
}

function readDraftMap(userId?: string | null): Record<string, InClassExamDraftPayload> {
  purgeLegacyUnscopedKeys()
  try {
    const raw = localStorage.getItem(getDraftStorageKey(userId))
    if (!raw) return {}
    const parsed = safeJsonParse<unknown>(raw, null)
    if (!isRecord(parsed)) return {}
    const result: Record<string, InClassExamDraftPayload> = {}
    for (const [shiftId, value] of Object.entries(parsed)) {
      if (!isRecord(value) || !isRecord(value.drafts)) continue
      const drafts: Record<string, string> = {}
      for (const [qid, text] of Object.entries(value.drafts)) {
        if (typeof text === 'string') drafts[qid] = text
      }
      const submittedKeys: Record<string, boolean> = {}
      if (isRecord(value.submittedKeys)) {
        for (const [k, flag] of Object.entries(value.submittedKeys)) {
          if (flag === true) submittedKeys[k] = true
        }
      }
      result[shiftId] = {
        drafts,
        submittedKeys,
        questionIndex: typeof value.questionIndex === 'number' ? value.questionIndex : 0,
        updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : Date.now(),
      }
    }
    return result
  } catch {
    return {}
  }
}

export function saveInClassExamDrafts(
  shiftId: string,
  payload: {
    drafts: Record<string, string>
    submittedKeys?: Record<string, boolean>
    questionIndex: number
  },
  userId?: string | null,
) {
  if (!shiftId.trim()) return
  const all = readDraftMap(userId)
  const prevSubmitted = all[shiftId]?.submittedKeys ?? {}
  all[shiftId] = {
    drafts: payload.drafts,
    submittedKeys: payload.submittedKeys
      ? { ...prevSubmitted, ...payload.submittedKeys }
      : prevSubmitted,
    questionIndex: payload.questionIndex,
    updatedAt: Date.now(),
  }
  localStorage.setItem(getDraftStorageKey(userId), JSON.stringify(all))
}

export function loadInClassExamDrafts(
  shiftId: string,
  userId?: string | null,
): InClassExamDraftPayload | null {
  if (!shiftId.trim()) return null
  return readDraftMap(userId)[shiftId] ?? null
}

export function clearInClassExamDrafts(shiftId: string, userId?: string | null) {
  if (!shiftId.trim()) return
  const all = readDraftMap(userId)
  if (!(shiftId in all)) return
  delete all[shiftId]
  localStorage.setItem(getDraftStorageKey(userId), JSON.stringify(all))
}

function readCompletedShiftIds(userId?: string | null): Set<string> {
  purgeLegacyUnscopedKeys()
  try {
    const raw = localStorage.getItem(getCompletedStorageKey(userId))
    if (!raw) return new Set()
    const parsed = safeJsonParse<unknown>(raw, null)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0))
  } catch {
    return new Set()
  }
}

export function markInClassShiftCompleted(shiftId: string, userId?: string | null) {
  if (!shiftId.trim()) return
  const next = readCompletedShiftIds(userId)
  next.add(shiftId)
  localStorage.setItem(getCompletedStorageKey(userId), JSON.stringify([...next]))
  clearInClassExamDrafts(shiftId, userId)
}

export function clearCompletedInClassShift(shiftId: string, userId?: string | null) {
  if (!shiftId.trim()) return
  const next = readCompletedShiftIds(userId)
  if (!next.delete(shiftId)) return
  localStorage.setItem(getCompletedStorageKey(userId), JSON.stringify([...next]))
}

function isServerSubmitted(status?: string | null) {
  const current = (status ?? '').toUpperCase()
  return (
    current === 'SUBMITTED' ||
    current === 'GRADING' ||
    current === 'AI_GRADED' ||
    current === 'GRADED' ||
    current === 'AUDITED' ||
    current === 'FINALIZED' ||
    current === 'COMPLETED'
  )
}

/** Chỉ hiện “đã nộp” local khi máy chủ cũng đã chốt, hoặc đang chờ đồng bộ sau lần nộp vừa xong. */
export function applyCompletedInClassShifts(
  shifts: InClassShift[],
  userId?: string | null,
): InClassShift[] {
  const completed = readCompletedShiftIds(userId)
  if (completed.size === 0) return shifts
  return shifts.map((shift) => {
    if (!completed.has(shift.id)) return shift
    if (isServerSubmitted(shift.myParticipationStatus)) return shift
    return { ...shift, myParticipationStatus: 'SUBMITTED' }
  })
}

/** Gọi finish lại các ca local đã đánh dấu nộp nhưng máy chủ vẫn JOINED/IN_PROGRESS. */
export async function reconcileCompletedInClassShifts(
  shifts: InClassShift[],
  finish: (shiftId: string) => Promise<void>,
  userId?: string | null,
): Promise<void> {
  const completed = readCompletedShiftIds(userId)
  if (completed.size === 0) return

  await Promise.all(
    shifts.map(async (shift) => {
      if (!completed.has(shift.id) || isServerSubmitted(shift.myParticipationStatus)) return
      try {
        await finish(shift.id)
      } catch {
        clearCompletedInClassShift(shift.id, userId)
      }
    }),
  )
}
