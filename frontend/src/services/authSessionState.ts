const SESSION_EPOCH_KEY = 'oes_auth_session_epoch'
let memoryEpochFallback: string | null = null

function createEpoch(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function readStoredEpoch(): string | null {
  try {
    if (typeof sessionStorage === 'undefined') return memoryEpochFallback
    return sessionStorage.getItem(SESSION_EPOCH_KEY)
  } catch {
    return memoryEpochFallback
  }
}

function writeStoredEpoch(value: string): void {
  memoryEpochFallback = value
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(SESSION_EPOCH_KEY, value)
    }
  } catch {
    // Bỏ qua SecurityError / QuotaExceededError và giữ epoch trong bộ nhớ RAM.
  }
}

export function getSessionEpoch(): string {
  const current = readStoredEpoch()
  if (current) {
    memoryEpochFallback = current
    return current
  }
  const created = createEpoch()
  writeStoredEpoch(created)
  return created
}

export function rotateSessionEpoch(): string {
  const next = createEpoch()
  writeStoredEpoch(next)
  return next
}

export function isSessionEpochCurrent(expected: string): boolean {
  return readStoredEpoch() === expected
}
