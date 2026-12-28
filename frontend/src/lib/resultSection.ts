export interface ResultSection {
  sectionOrderIndex?: number | null
  sectionTitle?: string | null
  sectionId?: string | null
}

export function readResultSection(row: Record<string, unknown>): ResultSection {
  const order = row.sectionOrderIndex ?? row.SectionOrderIndex
  const title = row.sectionTitle ?? row.SectionTitle
  const id = row.sectionId ?? row.SectionId
  return {
    sectionOrderIndex: typeof order === 'number' && Number.isInteger(order) ? order : undefined,
    sectionTitle: typeof title === 'string' ? title.trim() || undefined : undefined,
    sectionId: typeof id === 'string' ? id.trim() || undefined : undefined,
  }
}
