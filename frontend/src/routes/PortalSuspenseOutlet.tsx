import { Suspense } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { PortalPageFallback } from '@/routes/AppRoutePages'

export function PortalSuspenseOutlet({ label }: { label?: string }) {
  const location = useLocation()
  const segments = location.pathname.split('/').filter(Boolean)
  const routeBoundaryKey = `/${segments.slice(0, 2).join('/')}`
  return (
    <Suspense key={routeBoundaryKey} fallback={<PortalPageFallback label={label} />}>
      <Outlet />
    </Suspense>
  )
}
