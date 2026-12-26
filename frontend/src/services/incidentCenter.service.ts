import apiClient from './api.client'
export interface RoomReview {
  id: string
  ticketId: string
  kind: string
  status: string
  seenAt: string | null
  queuedAt: string
  decisionReason: string | null
}
export interface IncidentRow extends RoomReview {
  cause?: 'SYSTEM' | 'PERSONAL' | 'UNKNOWN' | null
  evidenceCode?: string | null
  shiftId: string
  shiftName: string
  roomLab: string
  courseCode: string
  sessionId: string
  sessionTitle: string
  studentCode: string
  fullName: string
  startTime: string
  endTime: string
  shiftStatus: string
  seatNumber: number | null
  proctorName: string | null
  proctorId: string | null
  groupId: string | null
  reason: string | null
  batchEligible: boolean
  exclusion: string | null
  bucket: 'pending' | 'waiting' | 'done' | 'denied'
}
export type BatchResult = { id: string; ok: boolean; error: string | null }
const url = '/official-exams/recovery/incidents'
export async function listIncidents(history = false): Promise<IncidentRow[]> {
  return (await apiClient.get<IncidentRow[]>(url, { params: { history } })).data
}
export async function incidentSummary() {
  return (
    await apiClient.get<{ id: string; roomLab: string; seatNumber: number | null; kind: string }[]>(
      url + '/summary',
    )
  ).data
}
export async function roomReviews(shiftId: string): Promise<RoomReview[]> {
  return (await apiClient.get<RoomReview[]>(url + '/room/' + encodeURIComponent(shiftId))).data
}
export async function markViewed(id: string) {
  await apiClient.post(url + '/' + encodeURIComponent(id) + '/seen')
}
export async function reviewDiscipline(id: string, suspend: boolean, reason: string) {
  await apiClient.post(url + '/' + encodeURIComponent(id) + '/discipline', { suspend, reason })
}
export async function approveGroup(ids: string[], reason: string): Promise<BatchResult[]> {
  return (
    await apiClient.post<BatchResult[]>(url + '/approve', { ids, reason }, { timeout: 120000 })
  ).data
}
export async function reportGroup(
  shiftId: string,
  ticketIds: string[],
  reason: string,
): Promise<BatchResult[]> {
  return (
    await apiClient.post<BatchResult[]>(
      url + '/room/' + encodeURIComponent(shiftId) + '/report',
      { ids: ticketIds, reason },
      { timeout: 120000 },
    )
  ).data
}
