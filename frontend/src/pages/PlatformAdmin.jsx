import { useCallback, useEffect, useState } from 'react'
import {
  Activity, ArrowRight, Ban, Building2, CalendarClock, ChevronRight, Cpu, LayoutDashboard, LogOut,
  Plus, Power, RefreshCw, Store, Trash2, Users,
} from 'lucide-react'
import Login from './Login'
import { apiFetch, apiPost, apiSend, loginManager } from '../api'
import { API, LICENSE, daysLeft, formatDate, initials, toast, useAction, useLoad } from '../components/platform-admin/admin'
import OrgDetail from '../components/platform-admin/OrgDetail'
import {
  Alert, Badge, Card, ConfirmDialog, EmptyState, Field, Menu, MetricCard, Modal, ModalBody, ModalFooter, PageHeader,
  SearchInput, SkeletonRows, Table, Toaster, btn, btnDanger, btnSecondary, inputCls, selectCls, td,
} from '../components/platform-admin/ui'

// Own storage keys so a platform-admin session never mixes with a store user's session.
const TOKEN_KEY = 'platform_admin_token'
const EMAIL_KEY = 'platform_admin_email'

// Re-authentication: arriving at this page through Back/Forward always asks for the password again.
const cameBack = () => performance.getEntriesByType('navigation')[0]?.type === 'back_forward'

const NAV = [
  { id: 'overview', label: 'Platform overview', icon: LayoutDashboard },
  { id: 'orgs', label: 'Organizations', icon: Building2 },
  { id: 'health', label: 'System health', icon: Activity },
]

export default function PlatformAdmin() {
  const [token, setToken] = useState(() => {
    if (cameBack()) sessionStorage.removeItem(TOKEN_KEY)
    return sessionStorage.getItem(TOKEN_KEY)
  })
  const savedEmail = sessionStorage.getItem(EMAIL_KEY) ?? ''
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [view, setView] = useState('orgs')
  // Selected organization lives here so the sidebar can return to the list and the overview can open one.
  const [selected, setSelected] = useState(null)

  // Lock keeps the email and the open view; only the token is dropped.
  const lock = useCallback(() => {
    sessionStorage.removeItem(TOKEN_KEY)
    setToken(null)
  }, [])
  const logout = useCallback(() => {
    sessionStorage.removeItem(EMAIL_KEY)
    lock()
  }, [lock])

  useEffect(() => {
    const onShow = (e) => { if (e.persisted) lock() } // page restored from the back/forward cache
    window.addEventListener('auth:expired', lock)
    window.addEventListener('pageshow', onShow)
    return () => {
      window.removeEventListener('auth:expired', lock)
      window.removeEventListener('pageshow', onShow)
    }
  }, [lock])

  async function handleLogin({ email, password }) {
    setLoading(true)
    setError('')
    try {
      const data = await loginManager(email, password, `${API}/login`)
      sessionStorage.setItem(TOKEN_KEY, data.access_token)
      sessionStorage.setItem(EMAIL_KEY, email)
      setToken(data.access_token)
    } catch (e) {
      setError(e instanceof TypeError ? 'Cannot reach the server.' : e.message)
    } finally {
      setLoading(false)
    }
  }

  if (!token) {
    return (
      <Login
        onLogin={handleLogin}
        error={error}
        loading={loading}
        subtitle={savedEmail ? 'Enter your password to continue' : 'Platform administration'}
        note="Platform administrators only."
        defaultEmail={savedEmail}
      />
    )
  }

  const go = (id) => { setView(id); setSelected(null) }
  const openOrg = (id, tab) => { setView('orgs'); setSelected({ id, tab }) }

  return (
    <div className="admin-theme flex min-h-dvh flex-col bg-canvas text-ink md:flex-row">
      <Sidebar token={token} view={view} onNavigate={go} onLogout={logout} />
      <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 md:px-10 md:py-8">
        <div className="mx-auto max-w-7xl">
          {view === 'overview' && <Overview token={token} onOpen={openOrg} onNavigate={go} />}
          {view === 'orgs' && <Organizations token={token} selected={selected} onSelect={setSelected} />}
          {view === 'health' && <Health token={token} />}
        </div>
      </main>
      <Toaster />
    </div>
  )
}

function Sidebar({ token, view, onNavigate, onLogout }) {
  const [me, setMe] = useState(null)
  useEffect(() => { apiFetch(`${API}/me`, token).then(setMe, () => {}) }, [token])

  return (
    <aside className="flex shrink-0 flex-col bg-navy text-white md:sticky md:top-0 md:h-dvh md:w-60">
      <div className="flex items-center gap-3 px-4 py-4 md:px-5 md:py-5">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white">
          <img src="/logo.png" alt="" width="24" height="24" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">People Counting</p>
          <p className="truncate text-xs text-white/50">Platform admin</p>
        </div>
        <button onClick={onLogout} aria-label="Sign out" title="Sign out" className="rounded-md p-2 text-white/60 hover:bg-white/5 hover:text-white md:hidden">
          <LogOut size={18} aria-hidden="true" />
        </button>
      </div>

      <nav aria-label="Platform" className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-1 md:flex-col md:pb-0 md:pt-2">
        <p className="hidden px-2 pb-2 text-[11px] font-medium text-white/40 md:block">Administration</p>
        {NAV.map(({ id, label, icon: Icon }) => {
          const active = view === id
          return (
            <button
              key={id}
              onClick={() => onNavigate(id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex shrink-0 items-center gap-3 rounded-md px-2.5 py-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-gold/60 ${
                active
                  ? 'bg-white/8 font-medium text-white md:before:absolute md:before:inset-y-1.5 md:before:-start-3 md:before:w-[3px] md:before:rounded-e-full md:before:bg-gold'
                  : 'text-white/65 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon size={17} strokeWidth={1.75} className={active ? 'text-gold' : 'text-white/45'} aria-hidden="true" />
              {label}
            </button>
          )
        })}
      </nav>

      <div className="hidden border-t border-white/10 p-3 md:block">
        <div className="flex items-center gap-3 rounded-md px-2 py-2">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gold/15 text-xs font-semibold text-gold" aria-hidden="true">
            {me ? initials(me.name) : ''}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{me?.name ?? '\u00a0'}</p>
            <p className="truncate text-xs text-white/50" title={me?.email}>{me?.email ?? '\u00a0'}</p>
          </div>
        </div>
        <button onClick={onLogout} className="mt-1 flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-sm text-white/65 outline-none transition-colors hover:bg-white/5 hover:text-white focus-visible:ring-2 focus-visible:ring-gold/60">
          <LogOut size={17} strokeWidth={1.75} className="text-white/45" aria-hidden="true" />
          Sign out
        </button>
      </div>
    </aside>
  )
}

const sum = (orgs, key) => orgs?.reduce((n, o) => n + (o[key] ?? 0), 0)
const needsAttention = (o) => !o.is_active || o.license_status !== 'active'

function Overview({ token, onOpen, onNavigate }) {
  const [data, , error] = useLoad(`${API}/organizations`, token)
  const [health] = useLoad(`${API}/system-health`, token)
  const orgs = data?.organizations
  const attention = orgs?.filter(needsAttention)
  const checks = health?.checks
  const healthRows = checks && [
    ['Database', checks.database.ok],
    ['Sensors', checks.sensors?.ok],
    ['Aggregation jobs', checks.aggregation_jobs?.ok],
  ]

  return (
    <div className="space-y-6">
      <PageHeader title="Platform overview" description="Organizations, licenses and infrastructure at a glance." />
      <Alert>{error}</Alert>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard icon={Building2} label="Organizations" value={orgs?.length} hint={orgs && `${orgs.filter((o) => o.is_active).length} active · ${orgs.filter((o) => !o.is_active).length} suspended`} />
        <MetricCard icon={Store} label="Stores" value={sum(orgs, 'store_count')} hint="Across all organizations" />
        <MetricCard icon={Cpu} label="Sensors" value={sum(orgs, 'sensor_count')} hint={checks?.sensors && `${checks.sensors.online} online now`} />
        <MetricCard icon={Users} label="Users" value={sum(orgs, 'user_count')} hint="Admins and store users" />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="Needs attention" description="Suspended organizations and licenses that are expiring, expired or not set.">
          {attention?.length === 0 ? (
            <EmptyState icon={CalendarClock} title="All clear" description="Every organization is active with a valid license." />
          ) : (
            <ul className="divide-y divide-line">
              {!attention && <li className="px-5 py-4"><div className="h-4 w-1/2 rounded bg-sand motion-safe:animate-pulse" /></li>}
              {attention?.map((o) => {
                const license = LICENSE[o.license_status] ?? LICENSE.none
                return (
                  <li key={o.id}>
                    <button onClick={() => onOpen(o.id)} className="flex w-full items-center gap-3 px-5 py-3 text-start text-sm transition-colors hover:bg-subtle">
                      <span className="flex-1 truncate font-medium text-ink">{o.name}</span>
                      {!o.is_active && <Badge tone="danger">Suspended</Badge>}
                      {o.license_status !== 'active' && <Badge tone={license.tone} dot={false}>License: {license.label.toLowerCase()}</Badge>}
                      <ChevronRight size={15} className="text-faint" aria-hidden="true" />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        <Card title="System health" actions={<button className={btnSecondary} onClick={() => onNavigate('health')}>Details <ArrowRight size={15} aria-hidden="true" /></button>}>
          <ul className="divide-y divide-line">
            {(healthRows ?? [['Database'], ['Sensors'], ['Aggregation jobs']]).map(([label, ok]) => (
              <li key={label} className="flex items-center justify-between px-5 py-3 text-sm">
                <span className="text-ink">{label}</span>
                {ok === undefined ? <Badge>Checking</Badge> : <Badge tone={ok ? 'success' : 'danger'}>{ok ? 'Operational' : 'Problem'}</Badge>}
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  )
}

// Typing the exact name is the second confirmation; the backend checks it again.
function DeleteOrgDialog({ token, org, onClose, onDeleted }) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const close = () => { setName(''); setError(''); onClose() }
  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      await apiSend('DELETE', `${API}/organizations/${org.id}`, token, { confirm_name: name })
      toast(`${org.name} permanently deleted`)
      close()
      onDeleted()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open={!!org} onClose={close} title={`Delete ${org?.name ?? ''} permanently?`} size="max-w-md">
      <form onSubmit={submit}>
        <ModalBody>
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            This cannot be undone. It deletes the organization, all of its stores, admins and users, every sensor
            connected to it, and all of their footfall readings and daily aggregates. Other organizations are not affected.
            To keep the data, suspend the organization instead.
          </div>
          {error && <Alert>{error}</Alert>}
          <Field label={<>Type <span className="font-mono font-semibold">{org?.name}</span> to confirm</>}>
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoFocus />
          </Field>
        </ModalBody>
        <ModalFooter>
          <button type="button" className={btnSecondary} onClick={close} disabled={busy}>Cancel</button>
          <button type="submit" className={btnDanger} disabled={busy || name !== org?.name}>
            {busy ? 'Deleting…' : 'Delete permanently'}
          </button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

const FILTERS = {
  all: { label: 'All organizations', test: () => true },
  active: { label: 'Active', test: (o) => o.is_active },
  suspended: { label: 'Suspended', test: (o) => !o.is_active },
  license: { label: 'License needs attention', test: (o) => o.license_status !== 'active' },
}

function Organizations({ token, selected, onSelect }) {
  const [data, reload, loadError] = useLoad(`${API}/organizations`, token)
  const [run, error] = useAction(reload)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [adding, setAdding] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const orgs = data?.organizations
  const org = orgs?.find((o) => o.id === selected?.id)
  const rows = orgs?.filter((o) => FILTERS[filter].test(o) && (!query || o.name.toLowerCase().includes(query.toLowerCase())))
  const open = (id, tab) => onSelect({ id, tab })

  const toggleStatus = (o) => {
    const send = () => run(() => apiSend('PATCH', `${API}/organizations/${o.id}/status`, token, { is_active: !o.is_active }), `${o.name} ${o.is_active ? 'suspended' : 'activated'}`)
    if (!o.is_active) return send()
    setConfirm({
      title: `Suspend ${o.name}?`,
      message: 'All of its admins and users will be signed out and blocked from signing in until the organization is activated again. No data is deleted.',
      confirmLabel: 'Suspend organization',
      danger: true,
      onConfirm: send,
    })
  }

  const dialogs = (
    <>
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
      <DeleteOrgDialog token={token} org={deleting} onClose={() => setDeleting(null)} onDeleted={() => { onSelect(null); reload() }} />
      <Modal open={adding} onClose={() => setAdding(false)} title="Add organization" description="Create a client organization. You can add its license, stores and users next.">
        <AddOrgForm token={token} reload={reload} onClose={() => setAdding(false)} onCreated={(id) => open(id)} />
      </Modal>
    </>
  )

  if (selected && org) {
    return (
      <>
        {error && <div className="mb-4"><Alert>{error}</Alert></div>}
        <OrgDetail key={org.id} token={token} org={org} initialTab={selected.tab} reloadOrgs={reload} onBack={() => onSelect(null)} onToggleStatus={toggleStatus} onDelete={setDeleting} />
        {dialogs}
      </>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Organizations"
        description="Manage organizations, licenses, stores, sensors, and access."
        actions={<button className={btn} onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" /> Add organization</button>}
      />
      <Alert>{loadError || error}</Alert>

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <p className="me-auto text-sm text-muted">
            {orgs ? <><span className="font-semibold text-ink tabular-nums">{rows.length}</span>{rows.length !== orgs.length && ` of ${orgs.length}`} organizations</> : 'Loading…'}
          </p>
          <select className={selectCls} aria-label="Filter organizations" value={filter} onChange={(e) => setFilter(e.target.value)}>
            {Object.entries(FILTERS).map(([id, f]) => <option key={id} value={id}>{f.label}</option>)}
          </select>
          <SearchInput value={query} onChange={setQuery} placeholder="Search organizations" />
        </div>

        {orgs?.length === 0 ? (
          <EmptyState
            icon={Building2}
            title="No organizations yet"
            description="Create your first client organization to start adding stores and sensors."
            action={<button className={btn} onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" /> Add organization</button>}
          />
        ) : (
          <Table
            head={[
              'Organization', 'Status',
              { label: 'Stores', align: 'end', className: 'hidden md:table-cell' },
              { label: 'Sensors', align: 'end', className: 'hidden md:table-cell' },
              { label: 'Users', align: 'end', className: 'hidden md:table-cell' },
              'License',
              { label: <span className="sr-only">Actions</span>, className: 'w-12' },
            ]}
          >
            {!orgs && !loadError && <SkeletonRows cols={7} />}
            {rows?.map((o) => {
              const license = LICENSE[o.license_status] ?? LICENSE.none
              const left = daysLeft(o.license_end_date)
              const num = `${td} hidden text-end tabular-nums text-body md:table-cell`
              return (
                <tr key={o.id} className="cursor-pointer transition-colors hover:bg-subtle" onClick={() => open(o.id)}>
                  <td className={td}>
                    <div className="flex items-center gap-3">
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-sand text-xs font-semibold text-navy" aria-hidden="true">{initials(o.name)}</span>
                      <div className="min-w-0">
                        <button className="block max-w-64 truncate text-start font-medium text-ink hover:underline" onClick={(e) => { e.stopPropagation(); open(o.id) }}>{o.name}</button>
                        <p className="text-xs text-muted">ID {o.id}</p>
                      </div>
                    </div>
                  </td>
                  <td className={td}><Badge tone={o.is_active ? 'success' : 'danger'}>{o.is_active ? 'Active' : 'Suspended'}</Badge></td>
                  <td className={num}>{o.store_count}</td>
                  <td className={num}>{o.sensor_count}</td>
                  <td className={num}>{o.user_count}</td>
                  <td className={td}>
                    <div className="flex flex-col items-start gap-1">
                      <Badge tone={license.tone} dot={false}>{license.label}</Badge>
                      {o.license_end_date && (
                        <span className="whitespace-nowrap text-xs text-muted" title={left >= 0 ? `${left} days remaining` : undefined}>
                          {left >= 0 ? 'Expires' : 'Expired'} {formatDate(o.license_end_date)}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className={`${td} text-end`}>
                    <Menu
                      label={`Actions for ${o.name}`}
                      items={[
                        { label: 'Open organization', icon: ArrowRight, onSelect: () => open(o.id) },
                        { label: 'Manage stores', icon: Store, onSelect: () => open(o.id, 'stores') },
                        { label: 'Manage users', icon: Users, onSelect: () => open(o.id, 'users') },
                        o.is_active
                          ? { label: 'Suspend organization', icon: Ban, danger: true, divider: true, onSelect: () => toggleStatus(o) }
                          : { label: 'Activate organization', icon: Power, divider: true, onSelect: () => toggleStatus(o) },
                        { label: 'Delete permanently', icon: Trash2, danger: true, onSelect: () => setDeleting(o) },
                      ]}
                    />
                  </td>
                </tr>
              )
            })}
            {rows?.length === 0 && orgs.length > 0 && (
              <tr><td colSpan={7} className="px-4 py-12 text-center text-sm text-muted">No organizations match your search or filter.</td></tr>
            )}
          </Table>
        )}
      </Card>
      {dialogs}
    </div>
  )
}

function AddOrgForm({ token, reload, onClose, onCreated }) {
  const [run, error, busy] = useAction(reload)
  const [name, setName] = useState('')
  async function submit(e) {
    e.preventDefault()
    const res = await run(() => apiPost(`${API}/organizations`, token, { name }), 'Organization created')
    if (res) { onClose(); onCreated(res.organization.id) }
  }
  return (
    <form onSubmit={submit}>
      <ModalBody>
        <Field label="Organization name">
          <input className={inputCls} required minLength={2} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Alert>{error}</Alert>
      </ModalBody>
      <ModalFooter>
        <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>Cancel</button>
        <button className={btn} disabled={busy}>{busy ? 'Creating…' : 'Create organization'}</button>
      </ModalFooter>
    </form>
  )
}

function Health({ token }) {
  const [data, reload, error] = useLoad(`${API}/system-health`, token)
  const [api, setApi] = useState(null)

  useEffect(() => {
    // Public liveness endpoints, checked alongside the authenticated health report.
    Promise.allSettled([apiFetch('/health'), apiFetch('/ready')]).then(([h, r]) =>
      setApi({ health: h.status === 'fulfilled', ready: r.status === 'fulfilled' })
    )
  }, [data])

  const c = data?.checks
  const rows = [
    ['API server', api?.health, api && (api.health ? 'Responding' : 'Not responding')],
    ['API readiness', api?.ready, api && (api.ready ? 'Ready' : 'Not ready')],
    ['Database', c?.database.ok, c && (c.database.ok ? `${c.database.latency_ms} ms` : c.database.error)],
    ['Sensors', c?.sensors?.ok, c?.sensors && `${c.sensors.online}/${c.sensors.enabled} enabled online · ${c.sensors.total} total`],
    ['Aggregation jobs', c?.aggregation_jobs?.ok, c?.aggregation_jobs && (c.aggregation_jobs.error || `Scheduler ${c.aggregation_jobs.scheduler_enabled ? 'enabled' : 'disabled'}`)],
  ]

  return (
    <div className="space-y-6">
      <PageHeader
        title="System health"
        description={data ? `Checked ${new Date(data.checked_at).toLocaleString()}` : 'Checking services…'}
        actions={<button className={btnSecondary} onClick={reload}><RefreshCw size={15} aria-hidden="true" /> Refresh</button>}
      />
      <Alert>{error}</Alert>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map(([label, ok, detail]) => (
          <div key={label} className="rounded-xl border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-ink">{label}</p>
              {ok === undefined ? <Badge>Checking</Badge> : <Badge tone={ok ? 'success' : 'danger'}>{ok ? 'Operational' : 'Problem'}</Badge>}
            </div>
            <p className="mt-2 text-sm text-muted">{detail ?? 'Checking…'}</p>
          </div>
        ))}
      </div>

      {c?.aggregation_jobs?.jobs?.length > 0 && (
        <Card title="Aggregation jobs">
          <Table head={['Job', 'Last success', 'Last error']}>
            {c.aggregation_jobs.jobs.map((j) => (
              <tr key={j.job_name}>
                <td className={`${td} font-mono text-xs text-ink`}>{j.job_name}</td>
                <td className={`${td} text-body`}>{j.last_success_at ? new Date(j.last_success_at).toLocaleString() : 'Never'}</td>
                <td className={`${td} ${j.last_error ? 'text-red-700' : 'text-muted'}`}>{j.last_error || '—'}</td>
              </tr>
            ))}
          </Table>
        </Card>
      )}
    </div>
  )
}
