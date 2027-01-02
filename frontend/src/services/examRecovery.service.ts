import { z } from 'zod'
import apiClient from './api.client'

export function isArchivedRecording(kind: string) {
  return kind === 'RECORDING_REFUND' || kind === 'RECORDING_INTERRUPTED'
}

const incident = z.object({
  id: z.string(),
  pendingDisciplineId: z.string().nullish(),
  kind: z.string(),
  questionId: z.string().nullish(),
  questionItemId: z.string().nullish(),
  captureId: z.string().nullish(),
  detectedAt: z.string(),
  reportedAt: z.string(),
  consumedAt: z.string().nullish(),
  compensationSeconds: z.number().nonnegative().nullish(),
  recoveryMode: z.string().nullish(),
  remainingAtInterruptionSeconds: z.number().int().nonnegative().nullish(),
  cause: z.enum(['SYSTEM', 'ROOM_INFRASTRUCTURE', 'PERSONAL', 'UNKNOWN']).nullish(),
  evidenceCode: z.string().nullish(),
  affectedCount: z.number().int().nonnegative().nullish(),
  status: z.enum([
    'REJECTED',
    'UPLOAD_REJECTED',
    'FORWARDED',
    'APPROVED',
    'DENIED',
    'RESUMED',
    'OPEN',
    'LATE_ALLOWED',
    'RESOLVED',
  ]),
  history: z.array(
    z.object({
      actorId: z.string(),
      at: z.string(),
      reason: z.string(),
      action: z.string(),
    }),
  ),
})

const ticket = z.object({
  ticketId: z.string(),
  hasUnverifiedIncidents: z.boolean().optional(),
  serverNow: z.string().optional(),
  shiftEndUtc: z.string().optional(),
  hasUnresolvedRisk: z.boolean().optional(),
  examDeadlineUtc: z.string().nullish(),
  compensatedSeconds: z.number().int().nonnegative().optional(),
  resumeState: z
    .enum(['ACTIVE', 'HOLD', 'BLOCKED', 'RESUME_READY', 'SYNC_ONLY', 'SEALED_SYNC'])
    .nullish(),
  seatNumber: z.number().nullable(),
  studentId: z.string(),
  status: z.string(),
  pendingCount: z.number().int().nonnegative(),
  lastSyncAt: z.string().nullable(),
  incidents: z.preprocess(
    (items) =>
      Array.isArray(items) ? items.filter((item) => !isArchivedRecording(item?.kind)) : items,
    z.array(incident),
  ),
})

export type RecoveryIncident = z.infer<typeof incident>
const recordingHistory = z.array(
  z.object({
    submissionId: z.string(),
    questionOrder: z.number().int(),
    itemOrder: z.number().int().nullish(),
    followUpIndex: z.number().int(),
    recordingCount: z.number().int().nonnegative(),
    selectedTakeNumber: z.number().int(),
    finalized: z.boolean(),
    legacy: z.boolean(),
    acceptedAtUtc: z.string(),
    takes: z.array(
      z.object({ number: z.number().int(), clientRecordedAtUtc: z.string().nullish() }),
    ),
  }),
)

export async function readRecordingHistory(shiftId: string, ticketId: string, signal: AbortSignal) {
  const response = await apiClient.get<unknown>(
    `/official-exams/shifts/${encodeURIComponent(shiftId)}/tickets/${encodeURIComponent(ticketId)}/recording-history`,
    { signal, suppressNetworkToast: true },
  )
  return recordingHistory.parse(response.data)
}

export type RecoveryTicket = z.infer<typeof ticket> & { receivedAt?: number }
export type Decision =
  'FORWARD' | 'APPROVE_RESUME' | 'DENY_RESUME' | 'ALLOW_LATE' | 'RESOLVE' | 'REJECT'

export async function readRecovery(shiftId: string, signal: AbortSignal) {
  const result = await apiClient.get<unknown>(
    `/official-exams/shifts/${encodeURIComponent(shiftId)}/recovery`,
    { signal, suppressNetworkToast: true },
  )
  return z.array(ticket).parse(result.data)
}

export async function decideIncident(id: string, action: Decision, reason: string) {
  await apiClient.post(`/official-exams/recovery/${encodeURIComponent(id)}/decision`, {
    action,
    reason: reason.trim(),
  })
}

export async function reportInterruption(shiftId: string, ticketId: string, reason: string) {
  await apiClient.post(
    '/official-exams/shifts/' + encodeURIComponent(shiftId) + '/recovery/report',
    { ticketId, reason: reason.trim() },
  )
}

export {
  getShiftCloseBlockReason,
  hasOutstandingRecoveryIncident,
  isRecoveryTicketBlockingClose,
} from '@/lib/examRecoveryRules'
