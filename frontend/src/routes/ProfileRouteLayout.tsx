import { AppLayout } from '@/components/layout/AppLayout'
import { AdminLayout } from '@/layouts/AdminLayout'
import { ExaminationOfficerLayout } from '@/layouts/ExaminationOfficerLayout'
import { Navigate } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { canonicalRole } from '@/routes/routeAccess'

export function ProfileRouteLayout() {
  const { user } = useAuth()
  const role = user ? canonicalRole(user.role) : null

  if (!user) return <Navigate to="/login" replace />
  if (!role) return <Navigate to="/unauthorized" replace />
  if (role === 'ExaminationOfficer') return <ExaminationOfficerLayout />
  if (role === 'Admin') return <AdminLayout />
  if (role === 'Proctor') {
    return (
      <AppLayout
        showSidebar={false}
        canvasClassName="bg-[#F1F5FA]"
        headerClassName="bg-[#F1F5FA]/95 backdrop-blur-sm border-b border-[#D5E1EE]/70"
      />
    )
  }
  return <AppLayout />
}
