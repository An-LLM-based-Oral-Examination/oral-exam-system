import { PageRefreshProvider } from '@/components/common/PageRefresh'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { ErrorBoundary } from '@/components/common/ErrorBoundary'
import { ToastHost } from '@/components/common/toast'
import { AuthProvider } from '@/context/AuthContext'
import { appRoutes } from '@/routes/AppRoutes'

const router = createBrowserRouter(appRoutes)

export function App() {
  return (
    <ErrorBoundary scope="app" portalLabel="Hệ thống Vấn đáp AI">
      <AuthProvider>
        <PageRefreshProvider>
          <RouterProvider router={router} />
        </PageRefreshProvider>
        <ToastHost />
      </AuthProvider>
    </ErrorBoundary>
  )
}

export default App
