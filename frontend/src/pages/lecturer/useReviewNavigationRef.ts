import { useLayoutEffect, useRef } from 'react'

/** Keep the sub-question tabs below the visible, variable-height navigation. */
export function useReviewNavigationRef() {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const navigation = ref.current
    const scrollArea = navigation?.closest<HTMLElement>('.review-scroll-area')
    if (!navigation || !scrollArea) return
    const updateHeight = () => scrollArea.style.setProperty('--review-navigation-height', `${navigation.getBoundingClientRect().height}px`)
    updateHeight()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateHeight)
    observer?.observe(navigation)
    window.addEventListener('resize', updateHeight)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', updateHeight)
      scrollArea.style.removeProperty('--review-navigation-height')
    }
  }, [])
  return ref
}
