import type { PointerEvent } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { eoSpotlightHandlers, handleEoSpotlightLeave, handleEoSpotlightMove } from '../eoMotion'

function createMockPointerEvent(
  element: HTMLElement,
  overrides: Partial<{ pointerType: string; clientX: number; clientY: number }> = {},
): PointerEvent<HTMLElement> {
  return {
    pointerType: overrides.pointerType ?? 'mouse',
    clientX: overrides.clientX ?? 140,
    clientY: overrides.clientY ?? 95,
    currentTarget: element,
  } as unknown as PointerEvent<HTMLElement>
}

describe('eoMotion cursor spotlight handlers', () => {
  const originalMatchMedia = window.matchMedia

  afterEach(() => {
    window.matchMedia = originalMatchMedia
    vi.restoreAllMocks()
  })

  it('updates --eo-mx and --eo-my relative to element bounding rect for mouse pointer', () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false })
    const el = document.createElement('div')
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 50,
      right: 300,
      bottom: 200,
      width: 200,
      height: 150,
      x: 100,
      y: 50,
      toJSON: () => ({}),
    })

    handleEoSpotlightMove(createMockPointerEvent(el, { pointerType: 'mouse', clientX: 145.6, clientY: 82.2 }))

    expect(el.style.getPropertyValue('--eo-mx')).toBe('46px')
    expect(el.style.getPropertyValue('--eo-my')).toBe('32px')

    handleEoSpotlightLeave(createMockPointerEvent(el))
    expect(el.style.getPropertyValue('--eo-mx')).toBe('')
    expect(el.style.getPropertyValue('--eo-my')).toBe('')
  })

  it('skips non-mouse pointers (touch/pen)', () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false })
    const el = document.createElement('div')
    handleEoSpotlightMove(createMockPointerEvent(el, { pointerType: 'touch' }))
    handleEoSpotlightMove(createMockPointerEvent(el, { pointerType: 'pen' }))

    expect(el.style.getPropertyValue('--eo-mx')).toBe('')
    expect(el.style.getPropertyValue('--eo-my')).toBe('')
  })

  it('respects prefers-reduced-motion: reduce', () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true })
    const el = document.createElement('div')
    handleEoSpotlightMove(createMockPointerEvent(el, { pointerType: 'mouse' }))

    expect(el.style.getPropertyValue('--eo-mx')).toBe('')
    expect(el.style.getPropertyValue('--eo-my')).toBe('')
  })

  it('exposes stable pointer handler bindings', () => {
    expect(eoSpotlightHandlers.onPointerMove).toBe(handleEoSpotlightMove)
    expect(eoSpotlightHandlers.onPointerLeave).toBe(handleEoSpotlightLeave)
  })

  it('safely handles missing or undefined matchMedia results and null/NaN pointer inputs', () => {
    const el = document.createElement('div')
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      left: 10,
      top: 20,
      right: 110,
      bottom: 120,
      width: 100,
      height: 100,
      x: 10,
      y: 20,
      toJSON: () => ({}),
    })

    // matchMedia returning undefined
    window.matchMedia = vi.fn().mockReturnValue(undefined)
    handleEoSpotlightMove(createMockPointerEvent(el, { clientX: 50, clientY: 60 }))
    expect(el.style.getPropertyValue('--eo-mx')).toBe('40px')
    expect(el.style.getPropertyValue('--eo-my')).toBe('40px')

    // matchMedia missing completely
    Object.defineProperty(window, 'matchMedia', { value: undefined, configurable: true, writable: true })
    handleEoSpotlightMove(createMockPointerEvent(el, { clientX: 70, clientY: 80 }))
    expect(el.style.getPropertyValue('--eo-mx')).toBe('60px')
    expect(el.style.getPropertyValue('--eo-my')).toBe('60px')

    // NaN coordinates should not overwrite valid CSS custom properties
    handleEoSpotlightMove(createMockPointerEvent(el, { clientX: Number.NaN, clientY: Number.NaN }))
    expect(el.style.getPropertyValue('--eo-mx')).toBe('60px')
    expect(el.style.getPropertyValue('--eo-my')).toBe('60px')

    // Null currentTarget should not throw
    expect(() =>
      handleEoSpotlightMove({ pointerType: 'mouse', clientX: 10, clientY: 10, currentTarget: null } as unknown as PointerEvent<HTMLElement>),
    ).not.toThrow()
    expect(() =>
      handleEoSpotlightLeave({ currentTarget: null } as unknown as PointerEvent<HTMLElement>),
    ).not.toThrow()
  })
})
