export function PaperTabPoints({ points, onDark = false }: { points?: number; onDark?: boolean }) {
  if (points == null) return null
  return (
    <span className={`ml-1.5 text-sm font-bold whitespace-nowrap text-[#086445] tabular-nums ${onDark ? 'rounded-full bg-[#E6F8EF] px-1.5' : ''}`}>
      ({points.toFixed(2)} đ)
    </span>
  )
}
