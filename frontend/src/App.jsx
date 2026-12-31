import { useEffect, useState } from 'react'
import DashboardLayout from './components/layout/DashboardLayout'
import Login from './pages/Login'
import Overview from './pages/Overview'
import OrgOverview from './pages/OrgOverview'
import { DEFAULT_FILTERS } from './utils/orgOverview'
import Stores from './pages/Stores'
import OrgStores from './pages/OrgStores'
import Analytics from './pages/Analytics'
import { apiFetch, loginManager } from './api'
import Sensors from './pages/Sensors'
import Reports from './pages/Reports'
import Comparison from './pages/Comparison'
import Events from './pages/Events'
import Profile from './pages/Profile'
import Team from './pages/Team'


function readStoredUser() {
  try {
    return JSON.parse(sessionStorage.getItem('auth_user') || 'null')
  } catch {
    sessionStorage.removeItem('access_token')
    sessionStorage.removeItem('auth_user')
    return null
  }
}

export default function App() {
  const [activePage, setActivePage] = useState('Overview')
  const [reportEvent, setReportEvent] = useState(null) // saved event Reports opens with
  const [target, setTarget] = useState({}) // store or sensor the next page opens with
  // Kept here so drilling into a store and coming back does not lose the Overview filters.
  const [overviewFilters, setOverviewFilters] = useState(DEFAULT_FILTERS)
  const [issueCount, setIssueCount] = useState(null) // sensors needing attention, for the header bell
  const navigate = (page, nextTarget = {}) => { setReportEvent(null); setTarget(nextTarget); setActivePage(page) }
  const [auth, setAuth] = useState(() => ({
    token: sessionStorage.getItem('access_token'),
    user: readStoredUser(),
  }))
  const [loginError, setLoginError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    function expireSession() {
      sessionStorage.removeItem('access_token')
      sessionStorage.removeItem('auth_user')
      setAuth({ token: null, user: null })
    }

    window.addEventListener('auth:expired', expireSession)
    return () => window.removeEventListener('auth:expired', expireSession)
  }, [])

  // Page access can change while signed in, so it is re-read on every page change. The server enforces it either way.
  useEffect(() => {
    if (!auth.token) return
    const controller = new AbortController()
    apiFetch('/account/profile', auth.token, { signal: controller.signal })
      .then(({ disabled_features }) => setAuth((a) => ({ ...a, user: { ...a.user, disabled_features } })))
      .catch(() => {})
    return () => controller.abort()
  }, [auth.token, activePage])

  async function handleLogin({ email, password }) {
    setLoading(true)
    setLoginError('')

    try {
      const data = await loginManager(email, password)
      sessionStorage.setItem('access_token', data.access_token)
      sessionStorage.setItem('auth_user', JSON.stringify(data.user))
      setOverviewFilters(DEFAULT_FILTERS)
      setIssueCount(null)
      setAuth({ token: data.access_token, user: data.user })
    } catch (error) {
      setLoginError(
        error instanceof TypeError
          ? 'Cannot reach the server. Check that the backend is running.'
          : error.message || 'Unable to sign in.'
      )
    } finally {
      setLoading(false)
    }
  }

  function handleLogout() {
    sessionStorage.removeItem('access_token')
    sessionStorage.removeItem('auth_user')
    setAuth({ token: null, user: null })
  }

  if (!auth.token || !auth.user) {
    return (
      <Login
        onLogin={handleLogin}
        error={loginError}
        loading={loading}
      />
    )
  }

  const disabled = auth.user.disabled_features ?? []
  const page = disabled.includes(activePage) ? 'Overview' : activePage

  return (
    <DashboardLayout
      activePage={page}
      setActivePage={navigate}
      user={auth.user}
      onLogout={handleLogout}
      issueCount={issueCount}
    >
      {page === 'Analytics' ? (
        <Analytics token={auth.token} initialStoreId={target.storeId} initialRange={target.range} />
      ) : page === 'Stores' && auth.user.role === 'org_admin' ? (
        <OrgStores token={auth.token} onNavigate={navigate} />
      ) : page === 'Stores' ? (
        <Stores token={auth.token} />
      ) : page === 'Sensors' ? (
        <Sensors token={auth.token} canManage={auth.user.role === 'org_admin'} initialSensorId={target.sensorId} />
      ) : page === 'Comparison' ? (
        <Comparison token={auth.token} />
      ) : page === 'Events' ? (
        <Events token={auth.token} onOpenReport={disabled.includes('Reports') ? null : (ev) => { setReportEvent(ev); setActivePage('Reports') }} />
      ) : page === 'Team' && auth.user.role === 'org_admin' ? (
        <Team token={auth.token} userId={auth.user.id} />
      ) : page === 'Profile' ? (
        <Profile token={auth.token} />
      ) : page === 'Reports' ? (
        <Reports token={auth.token} initialEvent={reportEvent} />
      ) : auth.user.role === 'org_admin' ? (
        <OrgOverview token={auth.token} filters={overviewFilters} onFilters={setOverviewFilters} onNavigate={navigate} onIssues={setIssueCount} />
      ) : (
        <Overview token={auth.token} />
      )}
    </DashboardLayout>
  )
}
