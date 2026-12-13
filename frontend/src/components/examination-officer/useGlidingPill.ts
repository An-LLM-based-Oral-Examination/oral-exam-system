import {
  useCallback,
  useLayoutEffect,
  useRef,
  type PointerEvent,
  type RefObject,
} from 'react'

interface RelativeRect {
  left: number
  top: number
  width: number
  height: number
}

interface UseGlidingPillOptions {
  containerRef: RefObject<HTMLElement | null>
  activeKey: string | number
  activeSelector: string
  disabled?: boolean
  activeDurationMs?: number
  hoverDurationMs?: number
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false
  }
  return Boolean(window.matchMedia('(prefers-reduced-motion: reduce)')?.matches)
}

function measureRelativeRect(container: HTMLElement, target: HTMLElement): RelativeRect {
  const cRect = container.getBoundingClientRect()
  const tRect = target.getBoundingClientRect()
  return {
    left: tRect.left - cRect.left - container.clientLeft + container.scrollLeft,
    top: tRect.top - cRect.top - container.clientTop + container.scrollTop,
    width: tRect.width,
    height: tRect.height,
  }
}

function animateFlip(
  pillEl: HTMLSpanElement,
  container: HTMLElement,
  nextRect: RelativeRect,
  durationMs: number,
  animRef: RefObject<Animation | null>,
  shouldAnimate: boolean,
): void {
  const cRect = container.getBoundingClientRect()
  const prevBox = pillEl.getBoundingClientRect()
  const prevX = prevBox.left - cRect.left - container.clientLeft + container.scrollLeft
  const prevY = prevBox.top - cRect.top - container.clientTop + container.scrollTop
  const prevW = prevBox.width
  const prevH = prevBox.height

  if (animRef.current) {
    animRef.current.cancel()
    animRef.current = null
  }

  pillEl.style.width = `${nextRect.width}px`
  pillEl.style.height = `${nextRect.height}px`
  pillEl.style.transform = `translate3d(${nextRect.left}px, ${nextRect.top}px, 0)`
  pillEl.style.opacity = '1'

  if (
    !shouldAnimate ||
    prefersReducedMotion() ||
    typeof pillEl.animate !== 'function' ||
    prevW <= 0 ||
    prevH <= 0 ||
    nextRect.width <= 0 ||
    nextRect.height <= 0
  ) {
    return
  }

  const moved =
    Math.abs(prevX - nextRect.left) > 0.5 ||
    Math.abs(prevY - nextRect.top) > 0.5 ||
    Math.abs(prevW - nextRect.width) > 0.5 ||
    Math.abs(prevH - nextRect.height) > 0.5

  if (!moved) return

  const sx = prevW / nextRect.width
  const sy = prevH / nextRect.height
  animRef.current = pillEl.animate(
    [
      { transform: `translate3d(${prevX}px, ${prevY}px, 0) scale(${sx}, ${sy})` },
      { transform: `translate3d(${nextRect.left}px, ${nextRect.top}px, 0) scale(1, 1)` },
    ],
    {
      duration: durationMs,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    },
  )
}

/**
 * Pure GPU FLIP gliding indicator (active pill + hover ghost pill) using transform & opacity only.
 * Toggles `data-gliding-ready="true"` on the container so static fallback classes apply seamlessly in SSR/jsdom.
 */
export function useGlidingPill({
  containerRef,
  activeKey,
  activeSelector,
  disabled = false,
  activeDurationMs = 280,
  hoverDurationMs = 200,
}: UseGlidingPillOptions) {
  const activePillRef = useRef<HTMLSpanElement | null>(null)
  const hoverPillRef = useRef<HTMLSpanElement | null>(null)
  const activeAnimRef = useRef<Animation | null>(null)
  const hoverAnimRef = useRef<Animation | null>(null)
  const hasMeasuredActiveRef = useRef(false)
  const hoverVisibleRef = useRef(false)

  useLayoutEffect(() => {
    const container = containerRef.current
    const pillEl = activePillRef.current

    const hideActive = () => {
      if (activeAnimRef.current) {
        activeAnimRef.current.cancel()
        activeAnimRef.current = null
      }
      if (pillEl) {
        pillEl.style.opacity = '0'
      }
      if (container) {
        delete container.dataset.glidingReady
      }
      hasMeasuredActiveRef.current = false
    }

    if (disabled || !container || !pillEl) {
      hideActive()
      return
    }

    const syncActive = (allowAnimate: boolean) => {
      const target = container.querySelector<HTMLElement>(activeSelector)
      if (!target) {
        hideActive()
        return
      }
      const nextRect = measureRelativeRect(container, target)
      if (nextRect.width <= 0 || nextRect.height <= 0) {
        hideActive()
        return
      }
      animateFlip(
        pillEl,
        container,
        nextRect,
        activeDurationMs,
        activeAnimRef,
        allowAnimate && hasMeasuredActiveRef.current,
      )
      container.dataset.glidingReady = 'true'
      hasMeasuredActiveRef.current = true
    }

    syncActive(true)

    const onSilentResize = () => syncActive(false)
    const resizeObserver =
      typeof ResizeObserver === 'function' ? new ResizeObserver(onSilentResize) : null
    resizeObserver?.observe(container)
    window.addEventListener('resize', onSilentResize)

    return () => {
      resizeObserver?.disconnect()
      window.removeEventListener('resize', onSilentResize)
    }
  }, [containerRef, activeKey, activeSelector, disabled, activeDurationMs])

  useLayoutEffect(() => {
    const activeAnim = activeAnimRef
    const hoverAnim = hoverAnimRef
    return () => {
      activeAnim.current?.cancel()
      hoverAnim.current?.cancel()
    }
  }, [])

  const hideHover = useCallback(() => {
    if (hoverAnimRef.current) {
      hoverAnimRef.current.cancel()
      hoverAnimRef.current = null
    }
    if (hoverPillRef.current) {
      hoverPillRef.current.style.opacity = '0'
    }
    hoverVisibleRef.current = false
  }, [])

  const handleItemPointerEnter = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (disabled || event.pointerType !== 'mouse') return
      const container = containerRef.current
      const hoverEl = hoverPillRef.current
      const target = event.currentTarget
      if (!container || !hoverEl || !target) return

      const isActiveItem =
        target.getAttribute('aria-selected') === 'true' ||
        target.getAttribute('aria-current') === 'page'

      if (isActiveItem) {
        hideHover()
        return
      }

      const nextRect = measureRelativeRect(container, target)
      if (nextRect.width <= 0 || nextRect.height <= 0) {
        hideHover()
        return
      }

      animateFlip(
        hoverEl,
        container,
        nextRect,
        hoverDurationMs,
        hoverAnimRef,
        hoverVisibleRef.current,
      )
      hoverVisibleRef.current = true
    },
    [containerRef, disabled, hideHover, hoverDurationMs],
  )

  const handleContainerPointerLeave = useCallback(() => {
    hideHover()
  }, [hideHover])

  return {
    activePillRef,
    hoverPillRef,
    handleItemPointerEnter,
    handleContainerPointerLeave,
  }
}
