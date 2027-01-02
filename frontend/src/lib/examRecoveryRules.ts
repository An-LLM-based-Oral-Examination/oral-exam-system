export interface RecoveryCloseCheckIncident {
  kind?: string
  status: string
}

export interface RecoveryCloseCheckTicket {
  hasUnverifiedIncidents?: boolean
  examDeadlineUtc?: string | null
  compensatedSeconds?: number
  resumeState?: string | null
  status: string
  pendingCount: number
  lastSyncAt: string | null
  incidents: readonly RecoveryCloseCheckIncident[]
}

export const deliveryLabels: Record<string, string> = {
  SYNC_TIMEOUT: 'Quá hạn gửi bài',
  UPLOAD_PENDING: 'Máy chủ chưa xác nhận bài',
  NO_VALID_RECORDING: 'Bản ghi chưa hoàn tất',
}

export function isDeliveryIncident(kind: string) {
  return Object.hasOwn(deliveryLabels, kind)
}

type QueuedIssue = { kind: string; queuedAt: string }

function impactRank(kind: string) {
  if (kind === 'STORAGE_ERROR' || kind === 'VERSION_CONFLICT' || isDeliveryIncident(kind)) return 0
  if (kind === 'SESSION_INTERRUPTED') return 1
  if (kind === 'DISCIPLINE') return 2
  return 3
}

export function compareQueuedIssues(a: QueuedIssue, b: QueuedIssue) {
  return impactRank(a.kind) - impactRank(b.kind) || Date.parse(a.queuedAt) - Date.parse(b.queuedAt)
}

export function requiresOfficerReview(status: string) {
  return status === 'FORWARDED' || status === 'UPLOAD_REJECTED'
}

const SEALED_UPLOAD_GRACE_MS = 120_000

export function isSyncOnlyResumeState(resumeState?: string | null): boolean {
  return resumeState === 'SYNC_ONLY' || resumeState === 'SEALED_SYNC'
}

function parseTimestampMs(value?: string | null): number | null {
  if (!value) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function hasOutstandingRecoveryIncident(row: RecoveryCloseCheckTicket): boolean {
  if (row.status !== 'IN_PROGRESS') return false
  return (
    !!row.hasUnverifiedIncidents ||
    Boolean(
      row.resumeState &&
      row.resumeState !== 'ACTIVE' &&
      !isSyncOnlyResumeState(row.resumeState) &&
      row.resumeState !== 'BLOCKED',
    ) ||
    row.incidents.some((i) =>
      ['OPEN', 'LATE_ALLOWED', 'FORWARDED', 'UPLOAD_REJECTED', 'APPROVED'].includes(i.status),
    )
  )
}

export function isRecoveryDeviceTransferBlocked(row: RecoveryCloseCheckTicket): boolean {
  return row.pendingCount > 0 || hasDeviceBlockingIncident(row)
}

export function hasDeviceBlockingIncident(row: RecoveryCloseCheckTicket): boolean {
  if (row.hasUnverifiedIncidents || row.resumeState === 'HOLD') return true
  return row.incidents.some((i) => {
    const kind = (i.kind ?? '').trim().toUpperCase()
    if (kind === 'SESSION_INTERRUPTED') {
      return i.status === 'OPEN' || i.status === 'FORWARDED'
    }
    if (isDeliveryIncident(kind)) {
      return i.status === 'OPEN' || requiresOfficerReview(i.status) || i.status === 'LATE_ALLOWED'
    }
    return false
  })
}

export function isRecoveryTicketBlockingClose(
  row: RecoveryCloseCheckTicket,
  shiftEndTimeUtc?: string | null,
  nowMs: number = Date.now(),
): boolean {
  // Keep the close gate aligned with RecoveryGate.BlocksClose even for HOLD and open incidents.
  const shiftEndMs = parseTimestampMs(shiftEndTimeUtc)
  if (shiftEndMs !== null && nowMs > shiftEndMs + SEALED_UPLOAD_GRACE_MS) return false
  if (hasOutstandingRecoveryIncident(row)) return true
  const hasPendingOrSyncActivity =
    row.status === 'IN_PROGRESS' &&
    (isSyncOnlyResumeState(row.resumeState) ||
      row.pendingCount > 0 ||
      (row.compensatedSeconds ?? 0) > 0 ||
      row.lastSyncAt !== null)
  if (!hasPendingOrSyncActivity) return false

  const effectiveEndMs = shiftEndMs ?? parseTimestampMs(row.examDeadlineUtc)
  if (effectiveEndMs === null) return true
  return nowMs <= effectiveEndMs + SEALED_UPLOAD_GRACE_MS
}

export function getShiftCloseBlockReason(
  rows: readonly RecoveryCloseCheckTicket[],
  shiftEndTimeUtc?: string | null,
  nowMs: number = Date.now(),
): string {
  const count = rows.filter((row) =>
    isRecoveryTicketBlockingClose(row, shiftEndTimeUtc, nowMs),
  ).length
  return count
    ? `Chưa thể kết thúc ca. Còn ${count} vé chưa nộp xong, đang đồng bộ hoặc có sự cố.`
    : ''
}
