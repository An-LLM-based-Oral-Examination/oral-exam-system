import { isPublishedOfficialTicket } from '@/lib/officialExamStatus'
import type { InClassShift } from '@/types/inClassShift.types'

export interface LiveOfficialExamSummary {
  ticketId: string
  shiftId: string
  courseCode: string
  courseName: string
  sessionTitle: string
  shiftName: string
  roomLab: string
  examDate: string
  startTime: string
  endTime: string
  seatNumber: number
  status: string
  shiftStatus?: string
  submittedAt?: string | null
  isAbsent?: boolean
  isSuspended?: boolean
  suspensionReason?: string | null
  hasNoAnswers?: boolean
  finalScore: number | null
  isLocked: boolean
  isGradesPublished?: boolean
  gradesPublishedAt?: string | null
  studentAcknowledgementStatus: string
}

/**
 * The official-grade endpoint deliberately rejects every state before publication.
 * Keep those tickets in the exam workspace, not in this published-results view.
 */
function unwrapDashboardPayload<T>(payload: unknown): T {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>
    return (record.value ?? record.Value ?? record.data ?? record.Data ?? payload) as T
  }
  return payload as T
}

export function readOfficialTickets(payload: unknown): LiveOfficialExamSummary[] {
  const dashboard = unwrapDashboardPayload<Record<string, unknown>>(payload)
  const raw = dashboard?.officialExamTickets ?? dashboard?.OfficialExamTickets
  const list = Array.isArray(raw) ? raw : []
  return list
      .filter((item) => item && typeof item === 'object')
      .map((value) => {
        const record = value as Record<string, unknown>
        const read = (key: string) =>
          record[key] ?? record[key.charAt(0).toUpperCase() + key.slice(1)]
        const rawIsGradesPublished = read('isGradesPublished')
        const rawGradesPublishedAt = read('gradesPublishedAt')
        return {
          ticketId: String(read('ticketId') ?? ''),
          shiftId: String(read('shiftId') ?? ''),
          courseCode: String(read('courseCode') ?? ''),
          courseName: String(read('courseName') ?? ''),
          sessionTitle: String(read('sessionTitle') ?? ''),
          shiftName: String(read('shiftName') ?? ''),
          roomLab: String(read('roomLab') ?? ''),
          examDate: String(read('examDate') ?? ''),
          startTime: String(read('startTime') ?? ''),
          endTime: String(read('endTime') ?? ''),
          seatNumber: Number(read('seatNumber') ?? 0),
          status: String(read('status') ?? ''),
          shiftStatus: typeof read('shiftStatus') === 'string' ? String(read('shiftStatus')) : undefined,
          submittedAt: typeof read('submittedAt') === 'string' ? String(read('submittedAt')) : null,
          isAbsent: read('isAbsent') === true,
          isSuspended: read('isSuspended') === true,
          suspensionReason:
            typeof read('suspensionReason') === 'string'
              ? String(read('suspensionReason'))
              : null,
          hasNoAnswers:
            typeof read('hasNoAnswers') === 'boolean' ? Boolean(read('hasNoAnswers')) : undefined,
          finalScore:
            typeof read('finalScore') === 'number' ? Number(read('finalScore')) : null,
          isLocked: Boolean(read('isLocked')),
          isGradesPublished:
            typeof rawIsGradesPublished === 'boolean' ? rawIsGradesPublished : undefined,
          gradesPublishedAt:
            typeof rawGradesPublishedAt === 'string'
              ? rawGradesPublishedAt
              : rawGradesPublishedAt === null
                ? null
                : undefined,
          studentAcknowledgementStatus: String(
            read('studentAcknowledgementStatus') ?? 'PENDING',
          ),
        }
      })
      .filter((item) => item.ticketId)
}

export const SUBMITTED_OR_FINISHED_TICKET_STATUSES = new Set([
  'SUBMITTED',
  'AI_GRADED',
  'AUDITED',
  'LOCKED',
  'PUBLISHED',
])
export function officialTicketStatus(ticket: LiveOfficialExamSummary, now: number) {
  if (isPublishedOfficialTicket(ticket.status, ticket)) return 'published'
  const shiftStatus = (ticket.shiftStatus ?? '').trim().toLowerCase()
  const ticketStatus = ticket.status.trim().toUpperCase()
  if (shiftStatus === 'cancelled') {
    return 'cancelled'
  }
  if (shiftStatus === 'completed' || shiftStatus === 'closed') {
    return 'awaiting'
  }
  if (Boolean(ticket.submittedAt) || SUBMITTED_OR_FINISHED_TICKET_STATUSES.has(ticketStatus)) {
    return 'awaiting'
  }
  if (Date.parse(ticket.endTime) <= now) return 'awaiting'
  if (shiftStatus === 'in_progress' || ticketStatus === 'IN_PROGRESS') return 'live'
  if (shiftStatus === 'scheduled') return 'upcoming'
  return Date.parse(ticket.startTime) <= now ? 'live' : 'upcoming'
}

export function participationDone(status?: string | null) {
  const normalized = (status ?? '').toUpperCase()
  return (
    normalized === 'SUBMITTED' ||
    normalized === 'GRADING' ||
    normalized === 'AI_GRADED' ||
    normalized === 'GRADED' ||
    normalized === 'AUDITED' ||
    normalized === 'FINALIZED' ||
    normalized === 'COMPLETED'
  )
}

export function canJoinStudentShift(shift: InClassShift) {
  return shift.status === 'ACTIVE' && !participationDone(shift.myParticipationStatus)
    && !['ABSENT', 'SUSPENDED'].includes(shift.myParticipationStatus?.toUpperCase() ?? '')
}
