import { useEffect, useRef, useState, type PointerEvent } from 'react'

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)')?.matches)
}

/**
 * Chuẩn hóa chuỗi tiếng Việt không dấu (đ -> d, chữ thường) phục vụ tìm nhanh Command Palette.
 */
export function stripVietnameseDiacritics(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim()
}

/**
 * Đếm số mượt GPU 60 FPS (ease-out cubic) cho các thẻ KPI.
 * Tôn trọng prefers-reduced-motion và trả giá trị ngay lập tức trong môi trường test để không gây flaky.
 */
export function useAnimatedNumber(target: number, durationMs = 380): number {
  const isInstant =
    !Number.isFinite(target) ||
    durationMs <= 0 ||
    import.meta.env.MODE === 'test' ||
    typeof window === 'undefined' ||
    typeof window.requestAnimationFrame !== 'function' ||
    prefersReducedMotion()

  const [display, setDisplay] = useState<number>(() => (Number.isFinite(target) ? target : 0))
  const previousRef = useRef<number>(Number.isFinite(target) ? target : 0)

  useEffect(() => {
    if (isInstant) {
      previousRef.current = Number.isFinite(target) ? target : 0
      return
    }
    const from = previousRef.current
    const delta = target - from
    if (delta === 0) return

    let frameId = 0
    const startTime = performance.now()

    const step = (now: number) => {
      const elapsed = now - startTime
      const progress = Math.min(1, elapsed / durationMs)
      const eased = 1 - Math.pow(1 - progress, 3)
      const nextValue = progress >= 1 ? target : Math.round(from + delta * eased)
      setDisplay(nextValue)
      if (progress < 1) {
        frameId = window.requestAnimationFrame(step)
      } else {
        previousRef.current = target
      }
    }

    frameId = window.requestAnimationFrame(step)
    return () => {
      window.cancelAnimationFrame(frameId)
      previousRef.current = target
    }
  }, [target, durationMs, isInstant])

  return isInstant ? (Number.isFinite(target) ? target : 0) : display
}

/**
 * Cập nhật tọa độ con trỏ chuột trực tiếp qua CSS Custom Properties (--eo-mx / --eo-my)
 * cho hiệu ứng cursor spotlight 60 FPS mà không gây React re-render.
 */
export function handleEoSpotlightMove(event: PointerEvent<HTMLElement>): void {
  const target = event?.currentTarget
  if (!target || event.pointerType !== 'mouse' || prefersReducedMotion()) return
  const rect = target.getBoundingClientRect()
  const x = Math.round(event.clientX - rect.left)
  const y = Math.round(event.clientY - rect.top)
  if (!Number.isFinite(x) || !Number.isFinite(y)) return
  target.style.setProperty('--eo-mx', `${x}px`)
  target.style.setProperty('--eo-my', `${y}px`)
}

export function handleEoSpotlightLeave(event: PointerEvent<HTMLElement>): void {
  const target = event?.currentTarget
  if (!target) return
  target.style.removeProperty('--eo-mx')
  target.style.removeProperty('--eo-my')
}

export const eoSpotlightHandlers = {
  onPointerMove: handleEoSpotlightMove,
  onPointerLeave: handleEoSpotlightLeave,
} as const
