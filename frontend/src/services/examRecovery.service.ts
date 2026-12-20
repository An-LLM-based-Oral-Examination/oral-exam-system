import { z } from 'zod'
import apiClient from './api.client'

const incident = z.object({
  id: z.string(),
  kind: z.string(),
  questionId: z.string().nullish(),
  questionItemId: z.string().nullish(),
  captureId: z.string().nullish(),
  detectedAt: z.string(),
  reportedAt: z.string(),
  consumedAt: z.string().nullish(),
  compensationSeconds: z.number().nonnegative().nullish(),
  status: z.enum([
    'FORWARDED',
    'APPROVED',
    'DENIED',
    'RESUMED',
    'OPEN',
    'RECORDING_GRANTED',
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
  examDeadlineUtc: z.string().nullish(),
  resumeState: z.enum(['ACTIVE', 'HOLD', 'BLOCKED', 'RESUME_READY', 'SYNC_ONLY']).nullish(),
  seatNumber: z.number().nullable(),
  studentId: z.string(),
  status: z.string(),
  pendingCount: z.number().int().nonnegative(),
  lastSyncAt: z.string().nullable(),
  incidents: z.array(incident),
})

export type RecoveryIncident = z.infer<typeof incident>
export type RecoveryTicket = z.infer<typeof ticket>
export type Decision =
  | 'FORWARD'
  | 'APPROVE_RESUME'
  | 'DENY_RESUME'
  | 'GRANT_RECORDING'
  | 'ALLOW_LATE'
  | 'RESOLVE'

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
