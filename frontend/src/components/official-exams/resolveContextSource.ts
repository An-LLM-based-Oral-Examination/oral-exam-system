type SourceSlot = { localId: string; sectionIndex: number; archetype: string }

export function resolveContextSource(
  slots: readonly SourceSlot[],
  targetSection: number | undefined,
  selected: string,
): string {
  if (targetSection == null) return ''
  const previous = slots.filter(slot => slot.sectionIndex < targetSection)
  if (previous.some(slot => slot.localId === selected)) return selected
  return previous.reverse().find(slot => slot.archetype === 'TEXT_WRITING')?.localId ?? ''
}
