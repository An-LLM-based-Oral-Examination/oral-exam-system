import { Outlet, useLocation } from 'react-router-dom'

export function DepartmentHeadMotionOutlet() {
  const location = useLocation()
  const transitionKey = location.pathname.startsWith('/department-head/question-review')
    ? '/department-head/question-review'
    : location.pathname

  return (
    <div key={transitionKey} className="eo-view-enter">
      <Outlet />
    </div>
  )
}
