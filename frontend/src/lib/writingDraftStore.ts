const DB_NAME = 'oralexam-writing-drafts-v1'
const DB_VERSION = 1
const STORE_NAME = 'drafts'
const SESSION_KEY_PREFIX = 'oralexam.writingDraft.v1:'

export interface LocalWritingDraftRecord {
  key: string
  userId?: string | null
  ticketId: string
  questionId: string
  questionItemId: string | null
  writtenAnswerText: string
  draftVersion: number
  contentHash: string
  timeSpentSeconds: number
  updatedAt: string
  syncedToServerVersion?: number
}

export type WritingDraftRecord = LocalWritingDraftRecord

export interface SaveLocalWritingDraftInput {
  userId?: string | null
  ticketId: string
  questionId: string
  questionItemId?: string | null
  writtenAnswerText: string
  draftVersion: number
  timeSpentSeconds: number
  contentHash?: string
  updatedAt?: string
  syncedToServerVersion?: number
}

const memoryDraftFallback = new Map<string, LocalWritingDraftRecord>()
let mutationQueue: Promise<void> = Promise.resolve()

function enqueueMutation<T>(task: () => Promise<T>): Promise<T> {
  const run = mutationQueue.then(task, task)
  mutationQueue = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function sanitizeNonNegativeInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0
}

function parseTimestampMs(value?: string | null): number {
  if (!value) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function normalizeUserId(userId?: string | null): string | null {
  return typeof userId === 'string' && userId.trim() ? userId.trim() : null
}

function matchesDraftUser(
  record: LocalWritingDraftRecord,
  expectedUserId: string | null,
): boolean {
  if (!expectedUserId) return true
  return normalizeUserId(record.userId) === expectedUserId
}

/**
 * So sánh 2 bản nháp cùng khóa theo thứ tự `(draftVersion, Date.parse(updatedAt))`.
 * Ưu tiên bản có `draftVersion` cao hơn; nếu bằng nhau chọn bản có `updatedAt` mới hơn;
 * nếu vẫn bằng nhau ưu tiên tham số `a` (memory / sessionStorage trước localStorage / IDB cũ).
 */
export function pickNewerDraft(
  a: LocalWritingDraftRecord | null | undefined,
  b: LocalWritingDraftRecord | null | undefined,
): LocalWritingDraftRecord | null {
  if (!a) return b ?? null
  if (!b) return a
  const versionA = sanitizeNonNegativeInt(a.draftVersion)
  const versionB = sanitizeNonNegativeInt(b.draftVersion)
  if (versionA !== versionB) {
    return versionA > versionB ? a : b
  }
  const timeA = parseTimestampMs(a.updatedAt)
  const timeB = parseTimestampMs(b.updatedAt)
  return timeB > timeA ? b : a
}

export function buildWritingDraftKey(
  ticketId: string,
  questionId: string,
  questionItemId?: string | null,
): string {
  const normalizedItemId = questionItemId?.trim() || 'root'
  return `${ticketId}:${questionId}:${normalizedItemId}`
}

/**
 * Hàm băm tất định đồng bộ 64-bit (2 làn FNV-1a độc lập -> 16 ký tự hex)
 * dùng để phát hiện bài viết có thực sự thay đổi trước khi sync server mỗi 45–60s.
 */
export function computeWritingContentHash(text: string): string {
  let hashA = 0x811c9dc5
  let hashB = 0x9e3779b1
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    hashA ^= code
    hashA = Math.imul(hashA, 0x01000193)
    hashB ^= (code + i) & 0xffff
    hashB = Math.imul(hashB, 0x85ebca6b)
  }
  const hexA = (hashA >>> 0).toString(16).padStart(8, '0')
  const hexB = (hashB >>> 0).toString(16).padStart(8, '0')
  return `${hexA}${hexB}`
}

function getSafeSessionStorage(): Storage | null {
  try {
    if (typeof sessionStorage === 'undefined') return null
    return sessionStorage
  } catch {
    return null
  }
}

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage
  } catch {
    return null
  }
}

function parseDraftRecord(raw: string | null): LocalWritingDraftRecord | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    const candidate = parsed as Partial<LocalWritingDraftRecord>
    if (
      typeof candidate.key !== 'string' ||
      !candidate.key.trim() ||
      typeof candidate.ticketId !== 'string' ||
      typeof candidate.questionId !== 'string' ||
      typeof candidate.writtenAnswerText !== 'string'
    ) {
      return null
    }
    const normalizedUserId = normalizeUserId(candidate.userId)
    return {
      key: candidate.key,
      ...(normalizedUserId ? { userId: normalizedUserId } : {}),
      ticketId: candidate.ticketId,
      questionId: candidate.questionId,
      questionItemId:
        typeof candidate.questionItemId === 'string' && candidate.questionItemId.trim()
          ? candidate.questionItemId.trim()
          : null,
      writtenAnswerText: candidate.writtenAnswerText,
      draftVersion: sanitizeNonNegativeInt(candidate.draftVersion),
      contentHash:
        typeof candidate.contentHash === 'string' && candidate.contentHash
          ? candidate.contentHash
          : computeWritingContentHash(candidate.writtenAnswerText),
      timeSpentSeconds: sanitizeNonNegativeInt(candidate.timeSpentSeconds),
      updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : '',
      ...(candidate.syncedToServerVersion !== undefined
        ? { syncedToServerVersion: sanitizeNonNegativeInt(candidate.syncedToServerVersion) }
        : {}),
    }
  } catch {
    return null
  }
}

function writeFallbackRecord(record: LocalWritingDraftRecord): void {
  memoryDraftFallback.set(record.key, record)
  const storage = getSafeSessionStorage()
  if (!storage) return
  try {
    storage.setItem(`${SESSION_KEY_PREFIX}${record.key}`, JSON.stringify(record))
  } catch {
    // Bỏ qua QuotaExceededError / SecurityError, đã có memoryDraftFallback.
  }
}

function readFallbackRecord(key: string): LocalWritingDraftRecord | null {
  let best: LocalWritingDraftRecord | null = memoryDraftFallback.get(key) ?? null
  for (const storage of [getSafeSessionStorage(), getSafeLocalStorage()]) {
    if (!storage) continue
    try {
      const parsed = parseDraftRecord(storage.getItem(`${SESSION_KEY_PREFIX}${key}`))
      if (parsed) {
        best = pickNewerDraft(best, parsed)
      }
    } catch {
      // Bỏ qua SecurityError / lỗi đọc storage.
    }
  }
  if (best) {
    memoryDraftFallback.set(key, best)
  }
  return best
}

function deleteFallbackRecord(key: string): void {
  memoryDraftFallback.delete(key)
  for (const storage of [getSafeSessionStorage(), getSafeLocalStorage()]) {
    if (!storage) continue
    try {
      storage.removeItem(`${SESSION_KEY_PREFIX}${key}`)
    } catch {
      // Bỏ qua lỗi truy cập storage.
    }
  }
}

function collectStorageKeysWithPrefix(storage: Storage, prefix: string): string[] {
  const keys: string[] = []
  try {
    for (let i = 0; i < storage.length; i += 1) {
      const storageKey = storage.key(i)
      if (storageKey && storageKey.startsWith(prefix)) {
        keys.push(storageKey)
      }
    }
  } catch {
    // Bỏ qua SecurityError.
  }
  return keys
}

function listFallbackRecordsForTicket(ticketId: string): LocalWritingDraftRecord[] {
  const results = new Map<string, LocalWritingDraftRecord>()
  const prefix = `${ticketId}:`

  for (const [key, value] of memoryDraftFallback.entries()) {
    if (key.startsWith(prefix)) {
      results.set(key, value)
    }
  }

  const storagePrefix = `${SESSION_KEY_PREFIX}${prefix}`
  for (const storage of [getSafeSessionStorage(), getSafeLocalStorage()]) {
    if (!storage) continue
    const matchingKeys = collectStorageKeysWithPrefix(storage, storagePrefix)
    for (const storageKey of matchingKeys) {
      try {
        const parsed = parseDraftRecord(storage.getItem(storageKey))
        if (!parsed) continue
        const winner = pickNewerDraft(results.get(parsed.key), parsed)
        if (winner) {
          results.set(parsed.key, winner)
        }
      } catch {
        // Bỏ qua SecurityError / bản ghi hỏng.
      }
    }
  }

  return Array.from(results.values())
}

function openDraftDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null)
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' })
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
      request.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<{ ok: true; value: T } | { ok: false }> {
  const db = await openDraftDatabase()
  if (!db) return { ok: false }

  return new Promise((resolve) => {
    let completed = false
    let hasRequestResult = false
    let requestValue: T | undefined

    const finish = (outcome: { ok: true; value: T } | { ok: false }) => {
      if (completed) return
      completed = true
      try {
        db.close()
      } catch {
        // Bỏ qua lỗi đóng DB.
      }
      resolve(outcome)
    }

    try {
      const tx = db.transaction(STORE_NAME, mode)
      const store = tx.objectStore(STORE_NAME)
      const request = run(store)

      request.onsuccess = () => {
        hasRequestResult = true
        requestValue = request.result
        if (mode === 'readonly') {
          finish({ ok: true, value: request.result })
        }
      }
      request.onerror = () => finish({ ok: false })
      tx.oncomplete = () => {
        if (mode === 'readwrite') {
          finish(hasRequestResult ? { ok: true, value: requestValue as T } : { ok: false })
        }
      }
      tx.onerror = () => finish({ ok: false })
      tx.onabort = () => finish({ ok: false })
    } catch {
      finish({ ok: false })
    }
  })
}

async function deleteByPredicateInIdb(
  shouldDelete: (key: string, value: Partial<LocalWritingDraftRecord> | null | undefined) => boolean,
  clearAllShortcut = false,
): Promise<void> {
  const db = await openDraftDatabase()
  if (!db) return

  await new Promise<void>((resolve) => {
    let completed = false
    const finish = () => {
      if (completed) return
      completed = true
      try {
        db.close()
      } catch {
        // Bỏ qua lỗi đóng DB.
      }
      resolve()
    }

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite')
      const store = tx.objectStore(STORE_NAME)
      if (clearAllShortcut) {
        store.clear()
      } else {
        const cursorRequest = store.openCursor()
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result
          if (!cursor) return
          const recordKey = typeof cursor.key === 'string' ? cursor.key : String(cursor.key ?? '')
          const value = cursor.value as Partial<LocalWritingDraftRecord> | null | undefined
          if (shouldDelete(recordKey, value)) {
            cursor.delete()
          }
          cursor.continue()
        }
        cursorRequest.onerror = () => {
          // tx.onerror / tx.onabort sẽ kết thúc promise.
        }
      }
      tx.oncomplete = finish
      tx.onerror = finish
      tx.onabort = finish
    } catch {
      finish()
    }
  })
}

export function saveWritingDraftLocal(
  input: SaveLocalWritingDraftInput,
  userId?: string | null,
): Promise<LocalWritingDraftRecord> {
  return enqueueMutation(async () => {
    const questionItemId = input.questionItemId?.trim() || null
    const normalizedUserId = normalizeUserId(input.userId ?? userId)
    const key = buildWritingDraftKey(input.ticketId, input.questionId, questionItemId)
    const record: LocalWritingDraftRecord = {
      key,
      ...(normalizedUserId ? { userId: normalizedUserId } : {}),
      ticketId: input.ticketId,
      questionId: input.questionId,
      questionItemId,
      writtenAnswerText: input.writtenAnswerText,
      draftVersion: sanitizeNonNegativeInt(input.draftVersion),
      contentHash: input.contentHash ?? computeWritingContentHash(input.writtenAnswerText),
      timeSpentSeconds: sanitizeNonNegativeInt(input.timeSpentSeconds),
      updatedAt: input.updatedAt ?? new Date().toISOString(),
      ...(input.syncedToServerVersion !== undefined
        ? { syncedToServerVersion: sanitizeNonNegativeInt(input.syncedToServerVersion) }
        : {}),
    }

    writeFallbackRecord(record)
    await withStore('readwrite', (store) => store.put(record))
    return record
  })
}

export const saveDraft = saveWritingDraftLocal

export async function loadWritingDraftLocal(
  ticketId: string,
  questionId: string,
  questionItemId?: string | null,
  userId?: string | null,
): Promise<LocalWritingDraftRecord | null> {
  const key = buildWritingDraftKey(ticketId, questionId, questionItemId)
  const expectedUserId = normalizeUserId(userId)
  const fallback = readFallbackRecord(key)
  const idbResult = await withStore<LocalWritingDraftRecord | undefined>('readonly', (store) =>
    store.get(key),
  )
  const idbRecord = idbResult.ok ? idbResult.value ?? null : null
  const winner = pickNewerDraft(fallback, idbRecord)
  if (!winner) return null
  if (!matchesDraftUser(winner, expectedUserId)) {
    return null
  }
  memoryDraftFallback.set(key, winner)
  return winner
}

export function deleteWritingDraftLocal(
  ticketId: string,
  questionId: string,
  questionItemId?: string | null,
): Promise<void> {
  return enqueueMutation(async () => {
    const key = buildWritingDraftKey(ticketId, questionId, questionItemId)
    deleteFallbackRecord(key)
    await withStore('readwrite', (store) => store.delete(key))
  })
}

export async function listWritingDraftsForTicketLocal(
  ticketId: string,
  userId?: string | null,
): Promise<LocalWritingDraftRecord[]> {
  const expectedUserId = normalizeUserId(userId)
  const merged = new Map<string, LocalWritingDraftRecord>()
  for (const fallbackItem of listFallbackRecordsForTicket(ticketId)) {
    const winner = pickNewerDraft(merged.get(fallbackItem.key), fallbackItem)
    if (winner) {
      merged.set(fallbackItem.key, winner)
    }
  }

  const idbResult = await withStore<LocalWritingDraftRecord[]>('readonly', (store) =>
    store.getAll(),
  )
  if (idbResult.ok && Array.isArray(idbResult.value)) {
    const prefix = `${ticketId}:`
    for (const item of idbResult.value) {
      if (item && typeof item.key === 'string' && item.key.startsWith(prefix)) {
        const winner = pickNewerDraft(merged.get(item.key), item)
        if (winner) {
          merged.set(item.key, winner)
        }
      }
    }
  }

  return Array.from(merged.values()).filter((item) => matchesDraftUser(item, expectedUserId))
}

export function clearWritingDraftsForTicketLocal(ticketId: string): Promise<void> {
  return enqueueMutation(async () => {
    const prefix = `${ticketId}:`
    for (const key of Array.from(memoryDraftFallback.keys())) {
      if (key.startsWith(prefix)) {
        memoryDraftFallback.delete(key)
      }
    }
    const storagePrefix = `${SESSION_KEY_PREFIX}${prefix}`
    for (const storage of [getSafeSessionStorage(), getSafeLocalStorage()]) {
      if (!storage) continue
      for (const storageKey of collectStorageKeysWithPrefix(storage, storagePrefix)) {
        try {
          storage.removeItem(storageKey)
        } catch {
          // Bỏ qua lỗi truy cập storage.
        }
      }
    }
    await deleteByPredicateInIdb((key) => key.startsWith(prefix))
  })
}

export const clearTicketDrafts = clearWritingDraftsForTicketLocal

function purgeSyncDraftStores(normalizedCurrent: string | null): void {
  for (const [key, item] of Array.from(memoryDraftFallback.entries())) {
    const recordUserId = normalizeUserId(item.userId)
    if (!normalizedCurrent || recordUserId !== normalizedCurrent) {
      memoryDraftFallback.delete(key)
    }
  }

  for (const storage of [getSafeSessionStorage(), getSafeLocalStorage()]) {
    if (!storage) continue
    const draftKeys = collectStorageKeysWithPrefix(storage, SESSION_KEY_PREFIX)
    for (const storageKey of draftKeys) {
      try {
        if (!normalizedCurrent) {
          storage.removeItem(storageKey)
          continue
        }
        const parsed = parseDraftRecord(storage.getItem(storageKey))
        if (!parsed || normalizeUserId(parsed.userId) !== normalizedCurrent) {
          storage.removeItem(storageKey)
        }
      } catch {
        // Bỏ qua lỗi truy cập storage.
      }
    }
  }
}

/**
 * Bảo vệ máy phòng lab dùng chung:
 * - Khi `currentUserId` có giá trị: xóa toàn bộ bản nháp của thí sinh khác, bản nháp cũ không gắn `userId`, và các khóa JSON hỏng có prefix bản nháp.
 * - Khi `currentUserId` rỗng/null: dọn sạch toàn bộ bản nháp cục bộ.
 */
export function clearDraftsForOtherUsers(
  currentUserId: string | null | undefined,
): Promise<void> {
  const normalizedCurrent = normalizeUserId(currentUserId)
  // Dọn ngay bộ nhớ đệm & Web Storage đồng bộ để tránh race khi clearSession() gọi fire-and-forget.
  purgeSyncDraftStores(normalizedCurrent)

  return enqueueMutation(async () => {
    purgeSyncDraftStores(normalizedCurrent)

    await deleteByPredicateInIdb((_key, value) => {
      if (!normalizedCurrent) return true
      const recordUserId = normalizeUserId(value?.userId)
      return recordUserId !== normalizedCurrent
    }, !normalizedCurrent)
  })
}
