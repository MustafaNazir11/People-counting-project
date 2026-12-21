import { useCallback, useEffect, useState } from 'react'
import { Activity, Building2, Check, ChevronRight, LogOut, Plus } from 'lucide-react'
import Login from './Login'
import { apiFetch, apiPost, apiSend, loginManager } from '../api'

// Own storage keys so a platform-admin session never mixes with a store user's session.
const TOKEN_KEY = 'platform_admin_token'
const API = '/platform-admin'

const input = 'min-w-0 rounded-lg border border-line bg-ivory px-3 py-2 text-sm text-ink outline-none placeholder:text-faint focus:border-blue focus:ring-2 focus:ring-blue-soft'
const btn = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-navy px-4 py-2 text-sm font-medium text-white transition hover:bg-navy-hover disabled:cursor-not-allowed disabled:opacity-50'
const ghost = 'rounded-md border border-line bg-white px-2.5 py-1 text-xs font-medium text-body transition hover:bg-sand'
const th = 'px-4 py-2 text-start text-xs font-medium text-muted'
const td = 'px-4 py-3'

const NAV = [
  { id: 'orgs', label: 'Organizations', icon: Building2 },
  { id: 'health', label: 'System health', icon: Activity },
]

export default function PlatformAdmin() {
  const [token, setToken] = useState(() => sessionStorage.getItem(TOKEN_KEY))
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [tab, setTab] = useState('orgs')

  const logout = useCallback(() => {
    sessionStorage.removeItem(TOKEN_KEY)
    setToken(null)
  }, [])

  useEffect(() => {
    window.addEventListener('auth:expired', logout)
    return () => window.removeEventListener('auth:expired', logout)
  }, [logout])

  async function handleLogin({ email, password }) {
    setLoading(true)
    setError('')
    try {
      const data = await loginManager(email, password, `${API}/login`)
      sessionStorage.setItem(TOKEN_KEY, data.access_token)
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
        subtitle="Platform administration"
        note="Platform administrators only."
      />
    )
  }

  const navButton = ({ id, label, icon: Icon }) => (
    <button
      key={id}
      onClick={() => setTab(id)}
      aria-current={tab === id ? 'page' : undefined}
      className={`relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors ${
        tab === id
          ? 'bg-gold/12 font-medium text-white md:before:absolute md:before:inset-y-2 md:before:start-0 md:before:w-[3px] md:before:rounded-full md:before:bg-gold'
          : 'text-white/65 hover:bg-white/5 hover:text-white'
      }`}
    >
      <Icon size={18} strokeWidth={1.75} className={tab === id ? 'text-gold' : 'text-white/45'} aria-hidden="true" />
      {label}
    </button>
  )

  return (
    <div className="flex min-h-dvh flex-col bg-canvas md:flex-row">
      <aside className="flex shrink-0 flex-col gap-4 bg-navy p-4 text-white md:sticky md:top-0 md:h-dvh md:w-64 md:p-5">
        <div className="flex items-center gap-3 md:mb-6">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white">
            <img src="/logo.png" alt="" width="28" height="28" />
          </div>
          <div className="flex-1">
            <p className="font-semibold">People Counting</p>
            <p className="text-xs text-white/55">Platform administration</p>
          </div>
          <button onClick={logout} aria-label="Sign out" className="rounded-lg p-2 text-white/65 hover:bg-white/5 hover:text-white md:hidden">
            <LogOut size={18} />
          </button>
        </div>
        <nav className="flex gap-1 md:flex-1 md:flex-col">{NAV.map(navButton)}</nav>
        <button onClick={logout} className="hidden items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-white/65 hover:bg-white/5 hover:text-white md:flex">
          <LogOut size={18} strokeWidth={1.75} className="text-white/45" aria-hidden="true" />
          Sign out
        </button>
      </aside>

      <main className="min-w-0 flex-1 px-4 py-6 sm:px-6 md:px-8 md:py-8">
        {tab === 'orgs' ? <Organizations token={token} /> : <Health token={token} />}
      </main>
    </div>
  )
}

function useLoad(path, token) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const reload = useCallback(() => {
    apiFetch(path, token).then(
      (d) => { setData(d); setError('') },
      (e) => setError(e.message)
    )
  }, [path, token])
  useEffect(reload, [reload])
  return [data, reload, error]
}

// Runs a mutation, reloads on success, returns the result (undefined on error, which is shown).
function useAction(reload) {
  const [error, setError] = useState('')
  const run = async (fn) => {
    setError('')
    try {
      const result = await fn()
      reload()
      return result
    } catch (e) {
      setError(e.message)
    }
  }
  return [run, error]
}

function Card({ title, description, children, error }) {
  return (
    <section className="overflow-hidden rounded-xl border border-line bg-surface">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
        <div>
          <h2 className="font-semibold text-ink">{title}</h2>
          {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
        </div>
      </header>
      {error && <p role="alert" className="mx-5 mt-4 rounded-lg bg-red-50 p-3 text-sm text-danger">{error}</p>}
      {children}
    </section>
  )
}

// Inline "add" form row shown under a card header.
function AddForm({ onSubmit, children, label, disabled }) {
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-2 border-b border-line bg-subtle px-5 py-3">
      {children}
      <button className={btn} disabled={disabled}><Plus size={16} aria-hidden="true" />{label}</button>
    </form>
  )
}

function Empty({ children }) {
  return <p className="px-5 py-8 text-center text-sm text-muted">{children}</p>
}

function StatusBadge({ on, onLabel = 'Active', offLabel = 'Inactive' }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${on ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-muted'}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-emerald-500' : 'bg-faint'}`} aria-hidden="true" />
      {on ? onLabel : offLabel}
    </span>
  )
}

const STEPS = [
  { id: 'stores', label: 'Stores' },
  { id: 'sensors', label: 'Sensors' },
  { id: 'admins', label: 'Organization admins' },
]

function Organizations({ token }) {
  const [data, reload, loadError] = useLoad(`${API}/organizations`, token)
  const [run, error] = useAction(reload)
  const [name, setName] = useState('')
  const [orgId, setOrgId] = useState(null)
  const [storeId, setStoreId] = useState(null)
  const [step, setStep] = useState('stores')
  const org = data?.organizations.find((o) => o.id === orgId)

  const openOrg = (id) => { setOrgId(id); setStoreId(null); setStep('stores') }
  const openStore = (id) => { setStoreId(id); setStep('sensors') }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[300px_1fr]">
      <Card title="Organizations" description={data && `${data.total} total`} error={loadError || error}>
        <AddForm
          label="Add"
          onSubmit={async (e) => {
            e.preventDefault()
            const res = await run(() => apiPost(`${API}/organizations`, token, { name }))
            if (res) { setName(''); openOrg(res.organization.id) }
          }}
        >
          <input className={`${input} flex-1`} required minLength={2} placeholder="New organization" aria-label="New organization name" value={name} onChange={(e) => setName(e.target.value)} />
        </AddForm>
        <ul className="max-h-[60dvh] divide-y divide-line overflow-y-auto">
          {data?.organizations.map((o) => (
            <li key={o.id}>
              <button
                onClick={() => openOrg(o.id)}
                aria-current={o.id === orgId ? 'true' : undefined}
                className={`flex w-full items-center gap-3 px-5 py-3 text-start transition ${o.id === orgId ? 'bg-gold-soft' : 'hover:bg-subtle'}`}
              >
                <span className="flex-1 truncate text-sm font-medium text-ink">{o.name}</span>
                <StatusBadge on={o.is_active} offLabel="Suspended" />
                <ChevronRight size={16} className="text-faint" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
        {data?.organizations.length === 0 && <Empty>Add your first organization above.</Empty>}
      </Card>

      {org ? (
        <div className="min-w-0 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm text-muted">Organization</p>
              <h1 className="text-xl font-semibold text-ink">{org.name}</h1>
            </div>
            <button
              className={ghost}
              onClick={() => run(() => apiSend('PATCH', `${API}/organizations/${org.id}/status`, token, { is_active: !org.is_active }))}
            >
              {org.is_active ? 'Suspend organization' : 'Activate organization'}
            </button>
          </div>

          <ol className="flex flex-wrap gap-2" aria-label="Setup steps">
            {STEPS.map((s, i) => {
              const current = s.id === step
              const done = STEPS.findIndex((x) => x.id === step) > i
              return (
                <li key={s.id}>
                  <button
                    onClick={() => setStep(s.id)}
                    aria-current={current ? 'step' : undefined}
                    className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition ${
                      current ? 'border-navy bg-navy text-white' : 'border-line bg-white text-body hover:bg-sand'
                    }`}
                  >
                    <span className={`grid h-5 w-5 place-items-center rounded-full text-xs ${current ? 'bg-gold text-navy' : done ? 'bg-emerald-50 text-emerald-700' : 'bg-sand text-muted'}`}>
                      {done ? <Check size={12} aria-hidden="true" /> : i + 1}
                    </span>
                    {s.label}
                  </button>
                </li>
              )
            })}
          </ol>

          {step === 'stores' && <Stores key={org.id} token={token} org={org} onOpen={openStore} />}
          {step === 'sensors' && (
            <Sensors key={org.id} token={token} org={org} storeId={storeId} setStoreId={setStoreId} onNext={() => setStep('admins')} />
          )}
          {step === 'admins' && <Managers key={org.id} token={token} org={org} />}
        </div>
      ) : (
        <div className="grid min-h-64 place-items-center rounded-xl border border-dashed border-line-strong p-8 text-center">
          <div>
            <Building2 className="mx-auto text-faint" size={32} aria-hidden="true" />
            <p className="mt-3 font-medium text-ink">Select or create an organization</p>
            <p className="mt-1 text-sm text-muted">Then add its stores, sensors and admins step by step.</p>
          </div>
        </div>
      )}
    </div>
  )
}

function Stores({ token, org, onOpen }) {
  const [data, reload, loadError] = useLoad(`${API}/organizations/${org.id}/stores`, token)
  const [run, error] = useAction(reload)
  const [form, setForm] = useState({ name: '', location: '' })

  return (
    <Card title="Stores" description="Add a store, then open it to set up its sensors." error={loadError || error}>
      <AddForm
        label="Add store"
        disabled={!org.is_active}
        onSubmit={async (e) => {
          e.preventDefault()
          const res = await run(() => apiPost(`${API}/organizations/${org.id}/stores`, token, form))
          if (res) { setForm({ name: '', location: '' }); onOpen(res.store.id) }
        }}
      >
        <input className={input} required minLength={2} placeholder="Store name" aria-label="Store name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input className={`${input} flex-1`} placeholder="Location (optional)" aria-label="Location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
      </AddForm>
      {data?.stores.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-subtle"><tr><th className={th}>Name</th><th className={th}>Location</th><th className={th}>Status</th><th className={th} /></tr></thead>
            <tbody className="divide-y divide-line">
              {data.stores.map((s) => (
                <tr key={s.id} className="hover:bg-subtle">
                  <td className={`${td} font-medium text-ink`}>{s.name}</td>
                  <td className={`${td} text-muted`}>{s.location || '—'}</td>
                  <td className={td}><StatusBadge on={s.is_active} /></td>
                  <td className={`${td} space-x-1 whitespace-nowrap text-end`}>
                    <button className={ghost} onClick={() => run(() => apiSend('PATCH', `${API}/stores/${s.id}/status`, token, { is_active: !s.is_active }))}>
                      {s.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                    <button className={`${ghost} border-navy bg-navy text-white hover:bg-navy-hover`} onClick={() => onOpen(s.id)}>Sensors →</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data?.stores.length === 0 && <Empty>No stores yet.</Empty>}
    </Card>
  )
}

const emptySensor = { name: '', serial_number: '', model: 'VS125', firmware_version: '', ip_address: '' }

function Sensors({ token, org, storeId, setStoreId, onNext }) {
  const [storesData] = useLoad(`${API}/organizations/${org.id}/stores`, token)
  const stores = storesData?.stores ?? []
  const store = stores.find((s) => s.id === storeId)

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="sensor-store" className="text-sm font-medium text-body">Store</label>
        <select
          id="sensor-store"
          className={input}
          value={storeId ?? ''}
          onChange={(e) => setStoreId(e.target.value ? Number(e.target.value) : null)}
        >
          <option value="">Choose a store…</option>
          {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <button className={`${ghost} ms-auto`} onClick={onNext}>Next: organization admins →</button>
      </div>
      {store ? (
        <StoreSensors key={store.id} token={token} store={store} />
      ) : (
        <p className="rounded-xl border border-dashed border-line-strong p-8 text-center text-sm text-muted">
          {stores.length ? 'Choose a store to add and configure its sensors.' : 'Add a store first.'}
        </p>
      )}
    </div>
  )
}

function StoreSensors({ token, store }) {
  const [data, reload, loadError] = useLoad(`${API}/stores/${store.id}/sensors`, token)
  const [run, error] = useAction(reload)
  const [form, setForm] = useState(emptySensor)
  const [created, setCreated] = useState(null)
  const [editing, setEditing] = useState(null)
  const field = (key, placeholder, extra = {}) => (
    <input className={input} placeholder={placeholder} aria-label={placeholder} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} {...extra} />
  )

  async function save(e) {
    e.preventDefault()
    const { id, name, model, firmware_version, ip_address } = editing
    if (await run(() => apiSend('PATCH', `${API}/sensors/${id}`, token, { name, model, firmware_version, ip_address }))) setEditing(null)
  }

  return (
    <Card
      title={`Sensors — ${store.name}`}
      description={data && `${data.total_sensors} registered`}
      error={loadError || error}
    >
      <AddForm
        label="Add sensor"
        disabled={!store.is_active}
        onSubmit={async (e) => {
          e.preventDefault()
          const body = { ...form, store_id: store.id, firmware_version: form.firmware_version || null, ip_address: form.ip_address || null }
          const res = await run(() => apiPost(`${API}/stores/${store.id}/sensors`, token, body))
          if (res) { setCreated(res); setForm(emptySensor) }
        }}
      >
        {field('name', 'Sensor name', { required: true })}
        {field('serial_number', 'Serial number', { required: true, pattern: '[^:\\s]+', title: 'No spaces or colons' })}
        {field('model', 'Model', { className: `${input} w-28` })}
        {field('firmware_version', 'Firmware', { className: `${input} w-28` })}
        {field('ip_address', 'IP address', { className: `${input} w-36` })}
      </AddForm>

      {created && (
        <div role="status" className="mx-5 mt-4 rounded-lg border border-gold-line bg-gold-soft p-4 text-sm">
          <p className="font-medium text-ink">Device credentials for {created.sensor.name}, shown only once. Copy them now.</p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-xs">
            <dt className="text-muted">Username</dt><dd className="break-all text-ink">{created.device_basic_auth.username}</dd>
            <dt className="text-muted">Password</dt><dd className="break-all text-ink">{created.device_basic_auth.password}</dd>
          </dl>
          <p className="mt-2 text-body">{created.token_note}</p>
          <button className={`${ghost} mt-3`} onClick={() => setCreated(null)}>I saved them</button>
        </div>
      )}

      {data?.sensors.length > 0 && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-subtle">
              <tr><th className={th}>Name</th><th className={th}>Serial</th><th className={th}>Model</th><th className={th}>Firmware</th><th className={th}>IP</th><th className={th}>Status</th><th className={th} /></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.sensors.map((s) =>
                editing?.id === s.id ? (
                  <tr key={s.id} className="bg-ivory">
                    <td colSpan={7} className={td}>
                      <form className="flex flex-wrap items-center gap-2" onSubmit={save}>
                        {[['name', 'Name'], ['model', 'Model'], ['firmware_version', 'Firmware'], ['ip_address', 'IP address']].map(([k, label]) => (
                          <input key={k} aria-label={label} placeholder={label} className={input} required={k === 'name'} value={editing[k] || ''} onChange={(e) => setEditing({ ...editing, [k]: e.target.value })} />
                        ))}
                        <button className={btn}>Save</button>
                        <button type="button" className={ghost} onClick={() => setEditing(null)}>Cancel</button>
                      </form>
                    </td>
                  </tr>
                ) : (
                  <tr key={s.id} className="hover:bg-subtle">
                    <td className={`${td} font-medium text-ink`}>{s.name}</td>
                    <td className={`${td} font-mono text-xs text-body`}>{s.serial_number}</td>
                    <td className={`${td} text-body`}>{s.model || '—'}</td>
                    <td className={`${td} text-body`}>{s.firmware_version || '—'}</td>
                    <td className={`${td} font-mono text-xs text-body`}>{s.ip_address || '—'}</td>
                    <td className={`${td} space-x-1 whitespace-nowrap`}>
                      <StatusBadge on={s.status === 'online'} onLabel="Online" offLabel="Offline" />
                      {!s.is_enabled && <StatusBadge on={false} offLabel="Disabled" />}
                    </td>
                    <td className={`${td} space-x-1 whitespace-nowrap text-end`}>
                      <button className={ghost} onClick={() => setEditing(s)}>Edit</button>
                      <button className={ghost} onClick={() => run(() => apiSend('PATCH', `${API}/sensors/${s.id}/status`, token, { is_enabled: !s.is_enabled }))}>
                        {s.is_enabled ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        className={`${ghost} text-danger hover:bg-red-50`}
                        onClick={() => window.confirm(`Delete sensor "${s.name}"? This cannot be undone.`) && run(() => apiSend('DELETE', `${API}/sensors/${s.id}`, token))}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        </div>
      )}
      {data?.sensors.length === 0 && <Empty>No sensors in this store yet.</Empty>}
    </Card>
  )
}

function Managers({ token, org }) {
  const [data, reload, loadError] = useLoad(`${API}/organizations/${org.id}/managers`, token)
  const [run, error] = useAction(reload)
  const empty = { name: '', email: '', password: '' }
  const [form, setForm] = useState(empty)

  return (
    <Card title="Organization admins" description="They sign in to the store dashboard and see every store in this organization." error={loadError || error}>
      <AddForm
        label="Add admin"
        disabled={!org.is_active}
        onSubmit={async (e) => {
          e.preventDefault()
          const body = { ...form, role: 'org_admin', store_ids: [] }
          if (await run(() => apiPost(`${API}/organizations/${org.id}/managers`, token, body))) setForm(empty)
        }}
      >
        <input className={input} required minLength={2} placeholder="Name" aria-label="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        <input className={input} required type="email" placeholder="Email" aria-label="Email" autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        <input className={input} required type="password" minLength={8} placeholder="Initial password" aria-label="Initial password" autoComplete="new-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
      </AddForm>
      {data?.managers.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-subtle"><tr><th className={th}>Name</th><th className={th}>Email</th><th className={th}>Role</th><th className={th}>Status</th><th className={th} /></tr></thead>
            <tbody className="divide-y divide-line">
              {data.managers.map((m) => (
                <tr key={m.id} className="hover:bg-subtle">
                  <td className={`${td} font-medium text-ink`}>{m.name}</td>
                  <td className={`${td} text-body`}>{m.email}</td>
                  <td className={`${td} text-muted`}>{m.role === 'org_admin' ? 'Org admin' : 'Store user'}</td>
                  <td className={td}><StatusBadge on={m.is_active} /></td>
                  <td className={`${td} text-end`}>
                    <button className={ghost} onClick={() => run(() => apiSend('PATCH', `${API}/managers/${m.id}/status`, token, { is_active: !m.is_active }))}>
                      {m.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data?.managers.length === 0 && <Empty>No users yet.</Empty>}
    </Card>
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
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">System health</h1>
          {data && <p className="text-sm text-muted">Checked {new Date(data.checked_at).toLocaleString()}</p>}
        </div>
        <button className={ghost} onClick={reload}>Refresh</button>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-danger">{error}</p>}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {rows.map(([label, ok, detail]) => (
          <div key={label} className="rounded-xl border border-line bg-surface p-4">
            <div className="flex items-center gap-2">
              <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${ok === undefined ? 'bg-faint' : ok ? 'bg-emerald-500' : 'bg-danger'}`} />
              <p className="text-sm font-medium text-ink">{label}</p>
              <span className={`ms-auto text-xs font-medium ${ok === undefined ? 'text-muted' : ok ? 'text-emerald-700' : 'text-danger'}`}>
                {ok === undefined ? 'Checking' : ok ? 'OK' : 'Problem'}
              </span>
            </div>
            <p className="mt-2 text-sm text-body">{detail ?? 'Checking…'}</p>
          </div>
        ))}
      </div>

      {c?.aggregation_jobs?.jobs?.length > 0 && (
        <Card title="Aggregation jobs">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-subtle"><tr><th className={th}>Job</th><th className={th}>Last success</th><th className={th}>Last error</th></tr></thead>
              <tbody className="divide-y divide-line">
                {c.aggregation_jobs.jobs.map((j) => (
                  <tr key={j.job_name}>
                    <td className={`${td} font-mono text-xs text-ink`}>{j.job_name}</td>
                    <td className={`${td} text-body`}>{j.last_success_at ? new Date(j.last_success_at).toLocaleString() : 'Never'}</td>
                    <td className={`${td} text-danger`}>{j.last_error || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  )
}
