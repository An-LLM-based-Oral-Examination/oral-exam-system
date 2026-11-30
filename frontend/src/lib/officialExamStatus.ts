export interface OfficialTicketPublishMetadata {
  isGradesPublished?: boolean | null
  gradesPublishedAt?: string | null
  finalScore?: number | null
  isLocked?: boolean
}

/**
 * A result is visible only after the official grade has been published.
 * Earlier ticket states (including blur-locked tickets before grade publication)
 * belong to the exam workspace, not the results view.
 */
export function isPublishedOfficialTicket(
  status: string,
  metadata?: OfficialTicketPublishMetadata,
): boolean {
  if (metadata?.isGradesPublished === false) {
    return false
  }
  if (metadata?.isGradesPublished === true) {
    return true
  }

  const normalizedStatus = status.trim().toUpperCase()
  if (normalizedStatus === 'PUBLISHED') {
    return true
  }

  if (normalizedStatus === 'LOCKED') {
    if (metadata?.gradesPublishedAt) {
      return true
    }
    if (metadata && metadata.finalScore === null && metadata.isLocked === false) {
      return false
    }
    return true
  }

  return false
}
