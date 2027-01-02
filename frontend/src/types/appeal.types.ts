export type AppealStatus =
  | 'SUBMITTED_TO_EXAM_OFFICE'
  | 'ASSIGNED_TO_LECTURER'
  | 'REGRADED_BY_LECTURER'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED'
  | string

export interface Appeal {
  paperStatus?: string | null
  id: string
  ticketId: string
  studentId: string
  studentCode: string
  studentName: string
  sessionId: string
  sessionTitle: string
  targetQuestionId?: string | null
  targetItemId?: string | null
  courseId?: string | null
  courseCode?: string | null
  courseName?: string | null
  semesterId?: string | null
  semesterCode?: string | null
  academicProgramId?: string | null
  academicProgramCode?: string | null
  academicProgramName?: string | null
  submissionId: string | null
  reason: string
  status: AppealStatus
  assignedTo?: string | null
  assignedToName: string
  initialExaminerUserId?: string | null
  initialAuditorUserId?: string | null
  reviewedBy: string | null
  reviewedByName: string | null
  decision: string | null
  originalScore: number | null
  proposedScore: number | null
  reviewNotes: string | null
  decisionNotes?: string | null
  createdAt: string
  updatedAt: string
  resolvedAt: string | null
  pendingHours?: number | null
  isOverdueSla?: boolean
}

export interface CreateAppealRequest {
  ticketId: string
  studentId?: string | null
  targetQuestionId?: string | null
  targetItemId?: string | null
  submissionId?: string | null
  reason: string
}

export interface GetAppealsParams {
  status?: string
  sessionId?: string
  courseId?: string
  semesterId?: string
  studentId?: string
  assignedTo?: string
}

export interface GetAllocationProposalParams {
  sessionId?: string
  courseId?: string
  semesterId?: string
}

export interface ReviewAppealRequest {
  decision: string
  proposedScore?: number | null
  reviewNotes: string
  reviewerId?: string | null
}

export interface AssignAppealLecturerRequest {
  lecturerId: string
}

export type RegradeAppealRequest = { reviewNotes: string } & (
  | { newScore: number; answerScores?: never }
  | { newScore?: never; answerScores: { examQuestionId: string; questionItemId: string | null; score: number }[] }
)

export interface LecturerAllocationSummary {
  lecturerId: string
  lecturerName: string
  email: string
  assignedCount: number
  existingActiveCount?: number
  remainingQuota?: number
  courseStudentCount?: number
  remainingCourseStudentQuota?: number
}

export interface AppealAssignmentProposalItem {
  appealId: string
  ticketId: string
  studentCode: string
  studentName: string
  sessionId: string
  sessionTitle: string
  courseId?: string | null
  courseCode?: string | null
  courseName?: string | null
  semesterId?: string | null
  semesterCode?: string | null
  initialExaminerUserId: string | null
  initialExaminerName: string | null
  proposedLecturerId: string | null
  proposedLecturerName: string | null
  originalScore: number | null
  reason: string
  eligibleLecturerIds?: string[]
}

export interface AppealAllocationProposal {
  totalAppeals: number
  totalLecturers: number
  exceedsStandardQuota: boolean
  lecturerSummaries: LecturerAllocationSummary[]
  items: AppealAssignmentProposalItem[]
}

export interface AppealAssignmentItem {
  appealId: string
  lecturerId: string
}

export interface BatchAssignAppealsRequest {
  assignments: AppealAssignmentItem[]
}

export interface BatchAssignAppealsResponse {
  totalAssigned: number
  assignedCount: number
  failedCount: number
  assignedAppeals: Appeal[]
}
