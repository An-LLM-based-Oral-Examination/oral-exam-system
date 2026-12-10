import type { SemesterOption } from '@/types/class.types'

function dateKey(value?: string | null): number | null {
  if (!value) return null
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  if (!year || !month || !day) return null
  return year * 10000 + month * 100 + day
}

function compareActiveThenDateDesc<
  T extends Pick<SemesterOption, 'startDate' | 'endDate' | 'code' | 'isActive'>,
>(a: T, b: T): number {
  const startA = dateKey(a.startDate) ?? -1
  const startB = dateKey(b.startDate) ?? -1
  if (startA !== startB) return startB - startA

  const endA = dateKey(a.endDate) ?? -1
  const endB = dateKey(b.endDate) ?? -1
  if (endA !== endB) return endB - endA

  if (Boolean(a.isActive) !== Boolean(b.isActive)) {
    return a.isActive ? -1 : 1
  }

  return (b.code ?? '').localeCompare(a.code ?? '', 'vi')
}

export function sortSemestersNewestFirst<
  T extends Pick<SemesterOption, 'startDate' | 'endDate' | 'code' | 'isActive'>,
>(semesters: readonly T[]): T[] {
  return [...semesters].sort(compareActiveThenDateDesc)
}

/**
 * Chọn học kỳ phù hợp/gần nhất theo 4 tầng ưu tiên:
 * 1. Học kỳ đang diễn ra (startDate <= today <= endDate), ưu tiên isActive = true và mới nhất.
 * 2. Học kỳ sắp diễn ra gần nhất (startDate > today), ưu tiên isActive = true và startDate gần nhất.
 * 3. Học kỳ vừa kết thúc gần nhất (endDate < today), ưu tiên isActive = true và endDate gần nhất.
 * 4. Fallback: học kỳ isActive mới nhất → học kỳ mới nhất theo startDate (nếu fallbackToFirst = true).
 */
export function pickCurrentSemester<T extends SemesterOption>(
  semesters: readonly T[],
  fallbackToFirst = true,
  now: Date = new Date(),
): T | undefined {
  if (semesters.length === 0) return undefined

  const todayKey = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate()

  // Tầng 1: Đang diễn ra (khi fallbackToFirst=false chỉ xét kỳ đang active)
  const coveringPool = fallbackToFirst
    ? semesters
    : semesters.filter((item) => item.isActive)
  const covering = coveringPool.filter((item) => {
    const start = dateKey(item.startDate)
    const end = dateKey(item.endDate)
    return start !== null && end !== null && todayKey >= start && todayKey <= end
  })
  if (covering.length > 0) {
    const sortedCovering = [...covering].sort((a, b) => {
      if (Boolean(a.isActive) !== Boolean(b.isActive)) return a.isActive ? -1 : 1
      return compareActiveThenDateDesc(a, b)
    })
    return sortedCovering[0]
  }

  // Tầng 2: Sắp diễn ra gần nhất (khoảng nghỉ trước kỳ mới)
  const upcomingPool = fallbackToFirst
    ? semesters
    : semesters.filter((item) => item.isActive)
  const upcoming = upcomingPool.filter((item) => {
    const start = dateKey(item.startDate)
    return start !== null && start > todayKey
  })
  if (upcoming.length > 0) {
    const sortedUpcoming = [...upcoming].sort((a, b) => {
      if (Boolean(a.isActive) !== Boolean(b.isActive)) return a.isActive ? -1 : 1
      const startA = dateKey(a.startDate) ?? Number.MAX_SAFE_INTEGER
      const startB = dateKey(b.startDate) ?? Number.MAX_SAFE_INTEGER
      if (startA !== startB) return startA - startB
      return compareActiveThenDateDesc(a, b)
    })
    return sortedUpcoming[0]
  }

  // Tầng 3: Vừa kết thúc gần nhất (khi fallbackToFirst=false chỉ xét kỳ còn isActive)
  const pastPool = fallbackToFirst
    ? semesters
    : semesters.filter((item) => item.isActive)
  const past = pastPool.filter((item) => {
    const end = dateKey(item.endDate)
    return end !== null && end < todayKey
  })
  if (past.length > 0) {
    const sortedPast = [...past].sort((a, b) => {
      if (Boolean(a.isActive) !== Boolean(b.isActive)) return a.isActive ? -1 : 1
      const endA = dateKey(a.endDate) ?? -1
      const endB = dateKey(b.endDate) ?? -1
      if (endA !== endB) return endB - endA
      return compareActiveThenDateDesc(a, b)
    })
    return sortedPast[0]
  }

  // Tầng 4: Fallback (dữ liệu thiếu ngày)
  const newestFirst = sortSemestersNewestFirst(semesters)
  return newestFirst.find((item) => item.isActive) ?? (fallbackToFirst ? newestFirst[0] : undefined)
}
