import { AppLayout } from '@/components/layout/AppLayout'
import { useAuth } from '@/hooks/useAuth'
import { canonicalRole } from '@/routes/routeAccess'

export function ProctorRouteLayout() {
  const { user } = useAuth()
  const role = user ? canonicalRole(user.role) : null
  return <AppLayout showSidebar={role !== 'Proctor'} />
}
