import type {
  MockExamActiveFollowUp,
  StoredMockExamAnswer,
  StoredMockExamSession,
} from '@/types/mockExam.types'
import { normalizeExamInputMode } from '@/lib/examInputMode'
import { safeJsonParse } from '@/utils/json.utils'

const STORAGE_KEY = 'mf02_mock_exam_sessions'
const LEGACY_STORAGE_KEY = 'mf02_mock_exam_session'
const LAST_ACTIVE_KEY = 'mf02_mock_exam_last_active'
const QUEUED_FOLLOW_UP_KEY = 'mf02_mock_exam_queued_follow_ups'

const MANAGED_KEY_PREFIXES = [
  STORAGE_KEY,
  LEGACY_STORAGE_KEY,
  LAST_ACTIVE_KEY,
  QUEUED_FOLLOW_UP_KEY,
] as const

const LEGACY_DEV_USER_IDS: Record<string, string> = {
  'usr-stu-01': '00000000-0000-0000-0000-000000000005',
  '44444444-4444-4444-4444-444444444444': '00000000-0000-0000-0000-000000000005',
  'usr-ins-01': '22222222-2222-2222-2222-222222222222',
  'usr-adm-01': '11111111-1111-1111-1111-111111111111',
}

function safeGetItem(storage: Storage | undefined, key: string): string | null {
  if (!storage) return null
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

function safeSetItem(storage: Storage | undefined, key: string, value: string): void {
  if (!storage) return
  try {
    storage.setItem(key, value)
  } catch {
    // Bỏ qua QuotaExceededError / SecurityError để không làm sập phiên thi thử.
  }
}

function safeRemoveItem(storage: Storage | undefined, key: string): void {
  if (!storage) return
  try {
    storage.removeItem(key)
  } catch {
    // Bỏ qua lỗi truy cập storage.
  }
}

function safeListKeys(storage: Storage | undefined): string[] {
  if (!storage) return []
  try {
    const keys: string[] = []
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index)
      if (key !== null) keys.push(key)
    }
    return keys
  } catch {
    return []
  }
}

function getSessionStorage(): Storage | undefined {
  return typeof sessionStorage !== 'undefined' ? sessionStorage : undefined
}

function getLocalStorage(): Storage | undefined {
  return typeof localStorage !== 'undefined' ? localStorage : undefined
}

function normalizeUserId(rawId: string): string {
  const trimmed = rawId.trim()
  if (!trimmed) return ''
  return import.meta.env.DEV ? (LEGACY_DEV_USER_IDS[trimmed] ?? trimmed) : trimmed
}

function decodeJwtSubject(token: string | null): string | null {
  if (!token) return null
  const parts = token.split('.')
  if (parts.length !== 3 || !parts[1]) return null
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')
    const binary = atob(padded)
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
    const decoded = new TextDecoder().decode(bytes)
    const parsed = safeJsonParse<unknown>(decoded, null)
    if (!isRecord(parsed)) return null
    const rawSub =
      parsed.sub ??
      parsed.nameid ??
      parsed['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier']
    if (typeof rawSub !== 'string') return null
    const normalized = normalizeUserId(rawSub)
    return normalized || null
  } catch {
    return null
  }
}

function resolveCurrentUserId(): string | null {
  const store = getSessionStorage()
  const rawProfile = safeGetItem(store, 'user_profile')
  if (rawProfile) {
    const parsed = safeJsonParse<{ id?: unknown } | null>(rawProfile, null)
    if (typeof parsed?.id === 'string') {
      const normalized = normalizeUserId(parsed.id)
      if (normalized) return normalized
    }
  }

  const jwtSub = decodeJwtSubject(safeGetItem(store, 'access_token'))
  if (jwtSub) return jwtSub

  return null
}

function scopedKey(baseKey: string): string {
  return `${baseKey}:${resolveCurrentUserId() ?? 'anonymous'}`
}

function purgeLegacyUnscopedKeys(): void {
  const sess = getSessionStorage()
  const loc = getLocalStorage()
  for (const key of MANAGED_KEY_PREFIXES) {
    safeRemoveItem(sess, key)
    safeRemoveItem(loc, key)
  }
  // Xóa mọi khóa scoped cũ trong localStorage (nếu tồn tại) để không bao giờ rò rỉ sang SV khác trên máy dùng chung.
  for (const key of safeListKeys(loc)) {
    if (MANAGED_KEY_PREFIXES.some((prefix) => key === prefix || key.startsWith(`${prefix}:`))) {
      safeRemoveItem(loc, key)
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStoredSession(value: unknown): value is StoredMockExamSession {
  if (!isRecord(value)) return false
  return (
    typeof value.sessionId === 'string' &&
    typeof value.courseId === 'string' &&
    typeof value.courseCode === 'string' &&
    typeof value.courseName === 'string' &&
    typeof value.hasFollowUp === 'boolean' &&
    typeof value.durationMinutes === 'number' &&
    typeof value.startedAt === 'string' &&
    typeof value.expiresAt === 'string' &&
    typeof value.usedQuota === 'number' &&
    typeof value.remainingQuota === 'number' &&
    typeof value.maxDailyQuota === 'number' &&
    Array.isArray(value.questions) &&
    Array.isArray(value.answers)
  )
}

function isQueuedFollowUp(value: unknown): value is MockExamActiveFollowUp {
  if (!isRecord(value)) return false
  return (
    typeof value.answerId === 'string' &&
    typeof value.questionId === 'string' &&
    typeof value.parentAnswerId === 'string' &&
    typeof value.prompt === 'string' &&
    typeof value.followUpIndex === 'number' &&
    typeof value.maxFollowUps === 'number'
  )
}

function readQueuedFollowUpMap(): Record<string, MockExamActiveFollowUp> {
  purgeLegacyUnscopedKeys()
  try {
    const raw = safeGetItem(getSessionStorage(), scopedKey(QUEUED_FOLLOW_UP_KEY))
    if (!raw) return {}
    const parsed = safeJsonParse<unknown>(raw, null)
    if (!isRecord(parsed)) return {}
    const next: Record<string, MockExamActiveFollowUp> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (isQueuedFollowUp(value)) next[key] = value
    }
    return next
  } catch {
    return {}
  }
}

function writeQueuedFollowUpMap(map: Record<string, MockExamActiveFollowUp>) {
  purgeLegacyUnscopedKeys()
  safeSetItem(getSessionStorage(), scopedKey(QUEUED_FOLLOW_UP_KEY), JSON.stringify(map))
}

export function readMockExamQueuedFollowUp(sessionId: string): MockExamActiveFollowUp | null {
  if (!sessionId) return null
  return readQueuedFollowUpMap()[sessionId] ?? null
}

export function saveMockExamQueuedFollowUp(
  sessionId: string,
  followUp: MockExamActiveFollowUp | null,
) {
  if (!sessionId) return
  const map = readQueuedFollowUpMap()
  if (followUp) {
    map[sessionId] = followUp
  } else {
    delete map[sessionId]
  }
  writeQueuedFollowUpMap(map)
}

function readSessionMap(): Record<string, StoredMockExamSession> {
  purgeLegacyUnscopedKeys()
  try {
    const raw = safeGetItem(getSessionStorage(), scopedKey(STORAGE_KEY))
    if (!raw) return {}
    const parsed = safeJsonParse<unknown>(raw, null)
    if (!isRecord(parsed)) return {}
    const next: Record<string, StoredMockExamSession> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (isStoredSession(value)) {
        next[key] = {
          ...value,
          examInputMode: normalizeExamInputMode(value.examInputMode),
        }
      }
    }
    return next
  } catch {
    return {}
  }
}

function writeSessionMap(map: Record<string, StoredMockExamSession>) {
  purgeLegacyUnscopedKeys()
  safeSetItem(getSessionStorage(), scopedKey(STORAGE_KEY), JSON.stringify(map))
}

function setLastActiveId(sessionId: string | null) {
  const key = scopedKey(LAST_ACTIVE_KEY)
  if (sessionId) {
    safeSetItem(getSessionStorage(), key, sessionId)
  } else {
    safeRemoveItem(getSessionStorage(), key)
  }
}

function getLastActiveId(): string | null {
  purgeLegacyUnscopedKeys()
  return safeGetItem(getSessionStorage(), scopedKey(LAST_ACTIVE_KEY))
}

export function getMockExamMonotonicNowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now()
  }
  return Date.now()
}

export function secondsUntilExpiry(expiresAt: string, serverNowUtc?: string | null) {
  const expiresAtMs = Date.parse(expiresAt)
  if (Number.isNaN(expiresAtMs)) return 0
  const referenceNowMs =
    serverNowUtc && Number.isFinite(Date.parse(serverNowUtc))
      ? Date.parse(serverNowUtc)
      : Date.now()
  return Math.max(0, Math.floor((expiresAtMs - referenceNowMs) / 1000))
}

export function resolveInitialMockExamSeconds(session: StoredMockExamSession): number {
  const record = session as unknown as Record<string, unknown>
  const explicitRemaining = record.remainingSeconds
  if (
    typeof explicitRemaining === 'number' &&
    Number.isFinite(explicitRemaining) &&
    explicitRemaining >= 0
  ) {
    return Math.floor(explicitRemaining)
  }

  const serverNowUtc =
    typeof record.serverNowUtc === 'string' && record.serverNowUtc.trim()
      ? record.serverNowUtc.trim()
      : null
  if (serverNowUtc && Number.isFinite(Date.parse(serverNowUtc))) {
    return secondsUntilExpiry(session.expiresAt, serverNowUtc)
  }

  const maxPossibleSeconds = Math.max(60, Math.round((session.durationMinutes || 30) * 60))
  const expiresAtMs = Date.parse(session.expiresAt)
  const startedAtMs = Date.parse(session.startedAt)
  const wallRemaining = Number.isFinite(expiresAtMs)
    ? Math.floor((expiresAtMs - Date.now()) / 1000)
    : Number.NaN

  // Nếu máy chủ vừa trả về phiên đang mở nhưng đồng hồ client lệch nhanh (<= 0) hoặc chậm (> max + 60s),
  // neo lại theo pausedRemainingSeconds / thời lượng cấu hình để tránh tự nộp bài 0đ oan khi vừa mở phòng.
  if (!Number.isFinite(wallRemaining) || wallRemaining <= 0 || wallRemaining > maxPossibleSeconds + 60) {
    if (
      typeof session.pausedRemainingSeconds === 'number' &&
      Number.isFinite(session.pausedRemainingSeconds) &&
      session.pausedRemainingSeconds > 0
    ) {
      return Math.min(maxPossibleSeconds, Math.floor(session.pausedRemainingSeconds))
    }
    if (Number.isFinite(expiresAtMs) && Number.isFinite(startedAtMs) && expiresAtMs > startedAtMs) {
      return Math.min(maxPossibleSeconds, Math.max(60, Math.floor((expiresAtMs - startedAtMs) / 1000)))
    }
    return maxPossibleSeconds
  }

  return Math.min(maxPossibleSeconds, wallRemaining)
}

/** Last focused in-progress session (for lobby banner). */
export function readMockExamSession(): StoredMockExamSession | null {
  const map = readSessionMap()
  const lastId = getLastActiveId()
  if (lastId && map[lastId]) return map[lastId]
  const sessions = Object.values(map)
  if (sessions.length === 0) return null
  return sessions.sort(
    (left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt),
  )[0]
}

export function readMockExamSessionById(sessionId: string): StoredMockExamSession | null {
  if (!sessionId) return null
  return readSessionMap()[sessionId] ?? null
}

export function listMockExamSessions(): StoredMockExamSession[] {
  return Object.values(readSessionMap()).sort(
    (left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt),
  )
}

export function saveMockExamSession(session: StoredMockExamSession) {
  const map = readSessionMap()
  map[session.sessionId] = {
    ...session,
    examInputMode: normalizeExamInputMode(session.examInputMode),
  }
  writeSessionMap(map)
  setLastActiveId(session.sessionId)
}

export function saveMockExamAnswer(answer: StoredMockExamAnswer, sessionId?: string) {
  const map = readSessionMap()
  const targetId = sessionId ?? getLastActiveId()
  if (!targetId || !map[targetId]) return
  const session = map[targetId]
  // Upsert theo answerId — câu chính và câu phụ cùng questionId không ghi đè nhau.
  const answers = session.answers.filter((item) => item.answerId !== answer.answerId)
  answers.push(answer)
  map[targetId] = { ...session, answers }
  writeSessionMap(map)
  setLastActiveId(targetId)
}

/** Xóa câu chính + mọi câu phụ cùng questionId (ghi âm lại câu chính từ đầu). */
export function removeMockExamAnswer(questionId: string, sessionId?: string) {
  const map = readSessionMap()
  const targetId = sessionId ?? getLastActiveId()
  if (!targetId || !map[targetId]) return
  const session = map[targetId]
  map[targetId] = {
    ...session,
    answers: session.answers.filter((item) => item.questionId !== questionId),
  }
  writeSessionMap(map)
  setLastActiveId(targetId)
  const queued = readMockExamQueuedFollowUp(targetId)
  if (queued?.questionId === questionId) {
    saveMockExamQueuedFollowUp(targetId, null)
  }
}

/** Xóa một answer theo answerId (ghi âm lại câu phụ, không đụng câu chính). */
export function removeMockExamAnswerById(answerId: string, sessionId?: string) {
  if (!answerId) return
  const map = readSessionMap()
  const targetId = sessionId ?? getLastActiveId()
  if (!targetId || !map[targetId]) return
  const session = map[targetId]
  map[targetId] = {
    ...session,
    answers: session.answers.filter((item) => item.answerId !== answerId),
  }
  writeSessionMap(map)
  setLastActiveId(targetId)
}

export function removeMockExamSession(sessionId: string) {
  const map = readSessionMap()
  saveMockExamQueuedFollowUp(sessionId, null)
  if (!map[sessionId]) return
  delete map[sessionId]
  writeSessionMap(map)
  if (getLastActiveId() === sessionId) {
    const next = Object.values(map).sort(
      (left, right) => Date.parse(right.startedAt) - Date.parse(left.startedAt),
    )[0]
    setLastActiveId(next ? next.sessionId : null)
  }
}

export function clearMockExamSession(sessionId?: string) {
  if (sessionId) {
    removeMockExamSession(sessionId)
    return
  }
  const sess = getSessionStorage()
  for (const key of safeListKeys(sess)) {
    if (MANAGED_KEY_PREFIXES.some((prefix) => key === prefix || key.startsWith(`${prefix}:`))) {
      safeRemoveItem(sess, key)
    }
  }
  purgeLegacyUnscopedKeys()
}
