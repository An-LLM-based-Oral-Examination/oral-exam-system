export interface DeadLetterQueueTask {
  id: string
  taskType: string
  flowType?: string | null
  managedByRole?: string | null
  payloadJson: string
  errorMessage: string
  retryCount: number
  status: string
  createdAt: string
  resolvedAt: string | null
  jobId?: string | null
  studentName?: string | null
  studentCode?: string | null
  courseCode?: string | null
  courseName?: string | null
  ticketId?: string | null
  submissionId?: string | null
  shiftId?: string | null
  shiftName?: string | null
  roomLab?: string | null
}

export interface ReplayDeadLetterQueueResponse {
  id: string
  dlqId: string
  status: string
  message: string
}

export interface ResolveDeadLetterQueueResponse {
  id: string
  dlqId: string
  status: string
  message: string
}
