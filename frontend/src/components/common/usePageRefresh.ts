import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { LOAD_FAILURE_TOAST, toast } from './toastStore'

export function notifyLoadFailure() {
  toast.error(LOAD_FAILURE_TOAST)
}

type Retry = { run: { current: () => void }; disabled?: boolean }
export function createRegistry() {
  const entries = new Set<Retry>()
  const listeners = new Set<() => void>()
  const emit = () => listeners.forEach(listener => listener())
  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    register(entry: Retry) {
      if (!entries.size) notifyLoadFailure()
      entries.add(entry)
      emit()
      return () => { entries.delete(entry); emit() }
    },
    available: () => Array.from(entries).some(entry => !entry.disabled),
    refresh() {
      const callbacks = new Set(Array.from(entries).filter(entry => !entry.disabled).map(entry => entry.run.current))
      callbacks.forEach(run => run())
    },
  }
}

export const Context = createContext<ReturnType<typeof createRegistry> | null>(null)

export function usePageLoadFailure(failed: boolean, run: () => void) {
  const registry = useContext(Context)
  const latest = useRef(run)
  useLayoutEffect(() => { latest.current = run }, [run])
  useEffect(() => {
    if (!failed) return
    if (!registry) return notifyLoadFailure()
    return registry.register({ run: latest })
  }, [failed, registry])
}

export function useSectionRetry(run: () => void, disabled?: boolean, hasRefresh?: boolean) {
  const registry = useContext(Context)
  const element = useRef<HTMLDivElement>(null)
  const [local, setLocal] = useState(!registry)
  const latest = useRef(run)
  useLayoutEffect(() => { latest.current = run }, [run])
  useEffect(() => {
    // A modal blocks interaction with the portal header.
    if (!registry || element.current?.closest('[role="dialog"],dialog,[role="alertdialog"]')) {
      setLocal(true)
      notifyLoadFailure()
      return
    }
    if (hasRefresh) return notifyLoadFailure()
    return registry.register({ run: latest, disabled })
  }, [registry, disabled, hasRefresh])
  return { element, local }
}

