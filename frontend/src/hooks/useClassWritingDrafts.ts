import { useCallback, useEffect, useRef, useState } from 'react'
import { inClassShiftService } from '@/services/inClassShift.service'

type State = { text: string; status: 'saving' | 'saved' | 'failed' }

export function useClassWritingDrafts(shiftId: string, enabled: boolean) {
  const [states, setStates] = useState<Record<string, State>>({})
  const timers = useRef(new Map<string, number>())
  const queue = useRef(new Map<string, Promise<void>>())
  const edited = useRef(new Set<string>())

  const cancel = useCallback((key: string) => {
    window.clearTimeout(timers.current.get(key))
    timers.current.delete(key)
  }, [])

  const save = useCallback((key: string, text: string) => {
    cancel(key)
    const previous = queue.current.get(key)
    const task = (async () => {
      if (previous) await previous
      setStates(old => ({ ...old, [key]: { text, status: 'saving' } }))
      try {
        await inClassShiftService.saveWritingDraft(shiftId, key, text)
        setStates(old => ({ ...old, [key]: { text, status: 'saved' } }))
      } catch {
        setStates(old => ({ ...old, [key]: { text, status: 'failed' } }))
      }
    })()
    queue.current.set(key, task)
    void task.finally(() => {
      if (queue.current.get(key) === task) queue.current.delete(key)
    })
  }, [cancel, shiftId])

  const schedule = useCallback((key: string, text: string) => {
    edited.current.add(key)
    cancel(key)
    if (enabled) timers.current.set(key, window.setTimeout(() => save(key, text), 1000))
  }, [cancel, enabled, save])

  useEffect(() => {
    const pending = timers.current
    return () => {
      pending.forEach(timer => window.clearTimeout(timer))
      pending.clear()
    }
  }, [enabled, shiftId])

  // Final nonempty text is sent directly to submit-answer. Clear a deleted
  // essay explicitly so server-side timeout recovery cannot reuse an old draft.
  const prepare = useCallback(async (keys: string[], drafts: Record<string, string>) => {
    keys.forEach(cancel)
    await Promise.all(keys.map(key => queue.current.get(key)))
    for (const key of keys) {
      if (edited.current.has(key) && !drafts[key]?.trim()) {
        await inClassShiftService.saveWritingDraft(shiftId, key, '')
        edited.current.delete(key)
      }
    }
  }, [cancel, shiftId])

  return { states, schedule, save, prepare }
}
