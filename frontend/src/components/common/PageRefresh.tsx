import { useContext, useEffect, useState, type ReactNode } from 'react'
import { RefreshButton } from './RefreshButton'
import { Context, createRegistry } from './usePageRefresh'

export function PageRefreshProvider({ children }: { children: ReactNode }) {
  const [registry] = useState(createRegistry)
  return <Context.Provider value={registry}>{children}</Context.Provider>
}

export function PageRefreshAction() {
  const registry = useContext(Context)
  const [available, setAvailable] = useState(false)
  useEffect(() => {
    if (!registry) return
    const update = () => setAvailable(registry.available())
    update()
    return registry.subscribe(update)
  }, [registry])
  return registry && available ? <RefreshButton onClick={registry.refresh} /> : null
}
