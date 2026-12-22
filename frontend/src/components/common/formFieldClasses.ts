import { cn } from '@/lib/utils'

/** Viền/nền khi input không hợp lệ — dùng với `ds.field`. */
export const fieldInvalidClass = 'border-[#c2415b] bg-[#fff7f8] focus:ring-[#c2415b]/25'

/** Viền/nền khi input không hợp lệ trên nền tối — dùng cho form dark mode. */
export const darkFieldInvalidClass =
  'border-[#fda4af] bg-[#3b1526]/85 text-white placeholder:text-[#fecdd3] focus:border-[#fecdd3] focus:ring-[#fda4af]/35'

export function fieldLabelClass(invalid?: boolean, disabled = false) {
  return cn(
    'text-xs font-bold tracking-[0.04em] uppercase',
    invalid ? 'text-[#9f1239]' : disabled ? 'text-slate-500' : 'text-[#1E3A5F]',
  )
}
