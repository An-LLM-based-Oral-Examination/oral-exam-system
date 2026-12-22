const SECTION_PREFIX_PATTERN = /^(?:phần\s+\d+|part\s+\d+\s*[:.–—-])/i

/**
 * Định dạng tiêu đề phần thi mà không nhân đôi tiền tố "Phần X:"
 * khi tên phần từ backend đã tự chứa "Phần 1: ..." / "Phần 1. ..." / "Phần 1 - ...".
 */
export function formatSectionHeading(orderIndex?: number | null, title?: string | null): string {
  const trimmed = title?.trim() ?? ''
  if (trimmed && SECTION_PREFIX_PATTERN.test(trimmed)) {
    return trimmed
  }

  if (typeof orderIndex === 'number' && Number.isFinite(orderIndex) && orderIndex > 0) {
    const normalizedOrder = Math.trunc(orderIndex)
    return trimmed ? `Phần ${normalizedOrder}: ${trimmed}` : `Phần ${normalizedOrder}`
  }

  return trimmed
}
