import type { FilterDropMenuOption } from '@/components/common/FilterDropMenu'

export interface AcademicProgramFilterSource {
  academicProgramId?: string | null
  academicProgramCode?: string | null
  academicProgramName?: string | null
}

export function getAcademicProgramFilterOptions(
  sources: readonly AcademicProgramFilterSource[],
): FilterDropMenuOption[] {
  const programs = new Map<string, FilterDropMenuOption>()
  for (const source of sources) {
    const value = source.academicProgramId?.trim()
    if (!value) continue
    const code = source.academicProgramCode?.trim()
    const name = source.academicProgramName?.trim()
    const label = code && name ? `${code} · ${name}` : name || code || value
    programs.set(value, { value, label })
  }
  return [
    { value: 'ALL', label: 'Tất cả ngành' },
    ...[...programs.values()].sort((left, right) =>
      left.label.localeCompare(right.label, 'vi', { sensitivity: 'base' }),
    ),
  ]
}

export function matchesAcademicProgram(
  source: AcademicProgramFilterSource,
  selectedProgramId: string,
): boolean {
  return selectedProgramId === 'ALL' || source.academicProgramId === selectedProgramId
}
