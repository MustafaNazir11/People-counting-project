import { useState } from 'react'
import {
  AlertTriangle, Ban, Building2, CalendarClock, Check, ChevronRight, Copy, Cpu, KeyRound, LayoutGrid, Pencil,
  Plus, Power, Store, Trash2, UserCheck, UserX, Users,
} from 'lucide-react'
import { apiPost, apiSend } from '../../api'
import { API, LICENSE, daysLeft, formatDate, toast, useAction, useLoad } from './admin'
import StoreDirectory from './StoreDirectory'
import { countryName, countryOptions, groupByCountry } from '../../utils/hierarchy'
import {
  Alert, Badge, Card, ConfirmDialog, EmptyState, Field, Menu, MetricCard, Modal, ModalBody, ModalFooter,
  SearchInput, SkeletonRows, TabPanel, Table, Tabs, btn, btnSecondary, inputCls, selectCls, td,
} from './ui'

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const matches = (q, ...fields) => !q || fields.some((f) => f?.toLowerCase().includes(q.toLowerCase()))

export default function OrgDetail({ token, org, initialTab = 'overview', reloadOrgs, onBack, onToggleStatus, onDelete }) {
  const [tab, setTab] = useState(initialTab)
  const [storeId, setStoreId] = useState(null)
  const [editingLicense, setEditingLicense] = useState(false)
  const [storesData, reloadStoresOnly, storesError] = useLoad(`${API}/organizations/${org.id}/stores`, token)
  const [usersData, reloadUsersOnly, usersError] = useLoad(`${API}/organizations/${org.id}/managers`, token)
  // Org-list counts feed the header cards, so refresh them alongside each section.
  const reloadStores = () => { reloadStoresOnly(); reloadOrgs() }
  const reloadUsers = () => { reloadUsersOnly(); reloadOrgs() }

  const stores = storesData?.stores
  const users = usersData?.managers
  const license = LICENSE[org.license_status] ?? LICENSE.none
  const left = daysLeft(org.license_end_date)
  const openStore = (id) => { setStoreId(id); setTab('sensors') }

  const tabs = [
    { id: 'overview', label: 'Overview', icon: LayoutGrid },
    { id: 'stores', label: 'Stores', icon: Store, count: stores?.length },
    { id: 'sensors', label: 'Sensors', icon: Cpu, count: org.sensor_count },
    { id: 'users', label: 'Admins & Users', icon: Users, count: users?.length },
  ]

  return (
    <div className="space-y-6">
      <div>
        <nav aria-label="Breadcrumb" className="mb-3">
          <ol className="flex items-center gap-1.5 text-sm text-muted">
            <li><button onClick={onBack} className="rounded transition-colors hover:text-ink">Organizations</button></li>
            <li aria-hidden="true"><ChevronRight size={14} /></li>
            <li aria-current="page" className="truncate font-medium text-ink">{org.name}</li>
          </ol>
        </nav>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-navy text-white" aria-hidden="true">
              <Building2 size={22} strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-2xl font-semibold tracking-tight text-ink">{org.name}</h1>
                <Badge tone={org.is_active ? 'success' : 'danger'}>{org.is_active ? 'Active' : 'Suspended'}</Badge>
              </div>
              <p className="mt-0.5 text-sm text-muted">
                ID <span className="font-mono text-body">{org.id}</span>
                {org.created_at && <> · Created {formatDate(org.created_at.slice(0, 10))}</>}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button className={btnSecondary} onClick={() => { setTab('overview'); setEditingLicense(true) }}>
              <Pencil size={15} aria-hidden="true" /> Edit license
            </button>
            <Menu
              label="Organization actions"
              items={[
                { label: 'Manage stores', icon: Store, onSelect: () => setTab('stores') },
                { label: 'Manage users', icon: Users, onSelect: () => setTab('users') },
                org.is_active
                  ? { label: 'Suspend organization', icon: Ban, danger: true, divider: true, onSelect: () => onToggleStatus(org) }
                  : { label: 'Activate organization', icon: Power, divider: true, onSelect: () => onToggleStatus(org) },
                { label: 'Delete permanently', icon: Trash2, danger: true, onSelect: () => onDelete(org) },
              ]}
            />
          </div>
        </div>
      </div>

      {!org.is_active && (
        <div role="status" className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <Ban size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          This organization is suspended. Its users cannot sign in, and new stores and users cannot be added.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard icon={Store} label="Stores" value={stores?.length} hint={stores && `${stores.filter((s) => s.is_active).length} active`} />
        <MetricCard icon={Cpu} label="Sensors" value={org.sensor_count} hint="Registered across all stores" />
        <MetricCard
          icon={Users}
          label="Users"
          value={users?.length}
          hint={users && `${plural(users.filter((u) => u.role === 'org_admin').length, 'admin')} · ${plural(users.filter((u) => u.role !== 'org_admin').length, 'store user')}`}
        />
        <MetricCard
          icon={CalendarClock}
          label="License"
          value={<span className={{ success: 'text-emerald-700', warning: 'text-amber-700', danger: 'text-red-700', neutral: 'text-muted' }[license.tone]}>{license.label}</span>}
          hint={left == null ? 'No license term configured' : left >= 0 ? `${left} days remaining` : `Expired ${formatDate(org.license_end_date)}`}
        />
      </div>

      <Tabs label="Organization sections" tabs={tabs} value={tab} onChange={setTab} />

      <TabPanel id={tab}>
        {tab === 'overview' && (
          <div className="grid items-start gap-6 lg:grid-cols-3">
            <LicenseCard key={org.id} token={token} org={org} editing={editingLicense} setEditing={setEditingLicense} reload={reloadOrgs} />
            <SetupCard stores={stores} sensorCount={org.sensor_count} users={users} onGo={setTab} />
          </div>
        )}
        {tab === 'stores' && <StoresSection token={token} org={org} data={storesData} loadError={storesError} reload={reloadStores} onOpen={openStore} />}
        {tab === 'sensors' && <SensorsSection token={token} stores={stores} storeId={storeId} setStoreId={setStoreId} reload={reloadOrgs} onAddStore={() => setTab('stores')} />}
        {tab === 'users' && <UsersSection token={token} org={org} data={usersData} loadError={usersError || storesError} stores={stores} reload={reloadUsers} />}
      </TabPanel>
    </div>
  )
}

function LicenseCard({ token, org, editing, setEditing, reload }) {
  const [run, error, busy] = useAction(reload)
  const [form, setForm] = useState({ start: org.license_start_date ?? '', end: org.license_end_date ?? '' })
  const license = LICENSE[org.license_status] ?? LICENSE.none
  const left = daysLeft(org.license_end_date)
  const invalid = form.start && form.end && form.end < form.start
  const term = org.license_start_date && org.license_end_date
  const total = term ? Math.max(1, daysLeft(org.license_end_date) - daysLeft(org.license_start_date)) : 0
  const pct = term ? Math.min(100, Math.max(0, ((total - left) / total) * 100)) : 0

  async function save(e) {
    e.preventDefault()
    if (invalid) return
    const ok = await run(
      () => apiSend('PATCH', `${API}/organizations/${org.id}/license`, token, { license_start_date: form.start, license_end_date: form.end }),
      'License updated'
    )
    if (ok) setEditing(false)
  }

  const cancel = () => { setForm({ start: org.license_start_date ?? '', end: org.license_end_date ?? '' }); setEditing(false) }

  return (
    <Card
      className="lg:col-span-2"
      title="License"
      description="The subscription term. License status is tracked separately from organization status."
      actions={!editing && !term && (
        <button className={btnSecondary} onClick={() => setEditing(true)}>
          <Pencil size={15} aria-hidden="true" /> Set license
        </button>
      )}
    >
      {editing ? (
        <form onSubmit={save}>
          <div className="grid gap-4 px-5 py-5 sm:grid-cols-2">
            <Field label="Start date">
              <input className={inputCls} type="date" required value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
            </Field>
            <Field label="Expiry date" hint={invalid ? undefined : 'Last day the license is valid.'}>
              <input
                className={`${inputCls} ${invalid ? 'border-red-200 ring-2 ring-red-50' : ''}`}
                type="date"
                required
                min={form.start || undefined}
                aria-invalid={invalid || undefined}
                value={form.end}
                onChange={(e) => setForm({ ...form, end: e.target.value })}
              />
              {invalid && <span className="mt-1 block text-xs text-red-700">Expiry date must be on or after the start date.</span>}
            </Field>
            {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
          </div>
          <div className="flex justify-end gap-2 border-t border-line bg-subtle px-5 py-3">
            <button type="button" className={btnSecondary} onClick={cancel} disabled={busy}>Cancel</button>
            <button className={btn} disabled={busy || invalid}>{busy ? 'Saving…' : 'Save changes'}</button>
          </div>
        </form>
      ) : (
        <div className="px-5 py-5">
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
            {[
              ['Start date', formatDate(org.license_start_date)],
              ['Expiry date', formatDate(org.license_end_date)],
              ['License status', <Badge key="s" tone={license.tone}>{license.label}</Badge>],
              ['Days remaining', left == null ? '—' : Math.max(0, left)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs font-medium text-muted">{label}</dt>
                <dd className="mt-1 text-sm font-medium tabular-nums text-ink">{value}</dd>
              </div>
            ))}
          </dl>
          {term && (
            <div className="mt-5">
              <div className="flex justify-between text-xs text-muted">
                <span>Term elapsed</span>
                <span className="tabular-nums">{Math.round(pct)}%</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-sand" role="progressbar" aria-label="License term elapsed" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
                <div className={`h-full rounded-full ${{ success: 'bg-navy', warning: 'bg-amber-500', danger: 'bg-danger' }[license.tone] ?? 'bg-faint'}`} style={{ width: `${pct}%` }} />
              </div>
            </div>
          )}
          {org.is_active && org.license_status === 'expired' && (
            <p className="mt-5 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-50 px-3 py-2.5 text-sm text-amber-700">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
              The license has expired but the organization is still active. Expiry is not enforced automatically: renew the license or suspend the organization.
            </p>
          )}
        </div>
      )}
    </Card>
  )
}

function SetupCard({ stores, sensorCount, users, onGo }) {
  const steps = [
    { id: 'stores', label: 'Add a store', done: stores?.length > 0 },
    { id: 'sensors', label: 'Register sensors', done: sensorCount > 0 },
    { id: 'users', label: 'Create an organization admin', done: users?.some((u) => u.role === 'org_admin') },
  ]
  return (
    <Card title="Setup" description={`${steps.filter((s) => s.done).length} of ${steps.length} complete`}>
      <ul className="divide-y divide-line">
        {steps.map((s, i) => (
          <li key={s.id}>
            <button onClick={() => onGo(s.id)} className="flex w-full items-center gap-3 px-5 py-3 text-start text-sm transition-colors hover:bg-subtle">
              <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-medium ${s.done ? 'bg-emerald-50 text-emerald-700' : 'bg-sand text-muted'}`}>
                {s.done ? <Check size={13} aria-label="Done" /> : i + 1}
              </span>
              <span className={`flex-1 ${s.done ? 'text-muted' : 'font-medium text-ink'}`}>{s.label}</span>
              <ChevronRight size={15} className="text-faint" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function StoresSection({ token, org, data, loadError, reload, onOpen }) {
  const [run, error] = useAction(reload)
  const [query, setQuery] = useState('')
  const [country, setCountry] = useState('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const groups = groupByCountry(data?.stores ?? [])
  const shown = groups
    .filter((g) => !country || g.code === country)
    .map((g) => ({ ...g, stores: g.stores.filter((s) => matches(query, s.name, s.location, g.name)) }))
    .filter((g) => g.stores.length > 0)

  const toggle = (s) => {
    const send = () => run(() => apiSend('PATCH', `${API}/stores/${s.id}/status`, token, { is_active: !s.is_active }), `Store ${s.is_active ? 'deactivated' : 'activated'}`)
    if (!s.is_active) return send()
    setConfirm({ title: `Deactivate ${s.name}?`, message: 'The store will be marked inactive and hidden from new user assignments. You can activate it again later.', confirmLabel: 'Deactivate store', danger: true, onConfirm: send })
  }

  return (
    <Card
      title="Stores"
      description="Physical locations in this organization, grouped by country. Open a store to manage its sensors."
      actions={<>
        {groups.length > 1 && (
          <select className={selectCls} value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Filter by country">
            <option value="">All countries</option>
            {groups.map((g) => <option key={g.code} value={g.code}>{g.name}</option>)}
          </select>
        )}
        <SearchInput value={query} onChange={setQuery} placeholder="Search stores" />
        <button className={btn} onClick={() => setAdding(true)} disabled={!org.is_active} title={org.is_active ? undefined : 'Activate the organization to add stores'}>
          <Plus size={16} aria-hidden="true" /> Add store
        </button>
      </>}
    >
      {(loadError || error) && <div className="px-5 pt-4"><Alert>{loadError || error}</Alert></div>}
      {data?.stores.length === 0 ? (
        <EmptyState icon={Store} title="No stores yet" description="Add the first store, then register its sensors." />
      ) : (
        <Table head={['Store', 'Location', 'Status', { label: <span className="sr-only">Actions</span>, className: 'w-12' }]}>
          {!data && !loadError && <SkeletonRows cols={4} />}
          {shown.map((g) => [
            <tr key={g.code} className="bg-subtle/60">
              <th colSpan={4} scope="colgroup" className="px-4 py-2 text-start text-xs font-semibold text-muted">
                {g.name} <span className="font-normal">· {plural(g.stores.length, 'store')}</span>
              </th>
            </tr>,
            ...g.stores.map((s) => (
              <tr key={s.id} className="cursor-pointer transition-colors hover:bg-subtle" onClick={() => onOpen(s.id)}>
                <td className={td}>
                  <button className="font-medium text-ink hover:underline" onClick={(e) => { e.stopPropagation(); onOpen(s.id) }}>{s.name}</button>
                </td>
                <td className={`${td} text-muted`}>{s.location || '—'}</td>
                <td className={td}><Badge tone={s.is_active ? 'success' : 'neutral'}>{s.is_active ? 'Active' : 'Inactive'}</Badge></td>
                <td className={`${td} text-end`}>
                  <Menu
                    label={`Actions for ${s.name}`}
                    items={[
                      { label: 'View sensors', icon: Cpu, onSelect: () => onOpen(s.id) },
                      { label: 'Edit store', icon: Pencil, onSelect: () => setEditing(s) },
                      s.is_active
                        ? { label: 'Deactivate store', icon: Ban, danger: true, divider: true, onSelect: () => toggle(s) }
                        : { label: 'Activate store', icon: Power, divider: true, onSelect: () => toggle(s) },
                    ]}
                  />
                </td>
              </tr>
            )),
          ])}
          {data && shown.length === 0 && data.stores.length > 0 && (
            <tr><td colSpan={4} className="px-4 py-10 text-center text-sm text-muted">No stores match the filters.</td></tr>
          )}
        </Table>
      )}
      <StoreModal open={adding} onClose={() => setAdding(false)} token={token} org={org} reload={reload} onSaved={onOpen} />
      <StoreModal key={editing?.id} open={!!editing} store={editing} onClose={() => setEditing(null)} token={token} org={org} reload={reload} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </Card>
  )
}

const EMPTY_STORE = { name: '', location: '', country_code: '' }

// Adds a store, or edits `store` (name, location, country).
function StoreModal({ open, onClose, store, token, org, reload, onSaved }) {
  const [run, error, busy] = useAction(reload)
  const [form, setForm] = useState(store ? { name: store.name, location: store.location ?? '', country_code: store.country_code } : EMPTY_STORE)
  async function submit(e) {
    e.preventDefault()
    const res = store
      ? await run(() => apiSend('PATCH', `${API}/stores/${store.id}`, token, form), 'Store updated')
      : await run(() => apiPost(`${API}/organizations/${org.id}/stores`, token, form), 'Store added')
    if (!res) return
    onClose()
    if (!store) { setForm(EMPTY_STORE); onSaved(res.store.id) }
  }
  return (
    <Modal open={open} onClose={onClose} title={store ? `Edit ${store.name}` : 'Add store'} description={store ? `Store in ${org.name}.` : `New store in ${org.name}.`}>
      <form onSubmit={submit}>
        <ModalBody>
          <Field label="Store name">
            <input className={inputCls} required minLength={2} autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <Field label="Country" hint="Stores are grouped by country for admins and users.">
            <select className={inputCls} required value={form.country_code} onChange={(e) => setForm({ ...form, country_code: e.target.value })}>
              <option value="" disabled>Select a country</option>
              {countryOptions().map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Location" hint="Optional, e.g. mall or city.">
            <input className={inputCls} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
          </Field>
          <Alert>{error}</Alert>
        </ModalBody>
        <ModalFooter>
          <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>Cancel</button>
          <button className={btn} disabled={busy}>{busy ? 'Saving…' : store ? 'Save changes' : 'Add store'}</button>
        </ModalFooter>
      </form>
    </Modal>
  )
}

function SensorsSection({ token, stores, storeId, setStoreId, reload, onAddStore }) {
  const store = stores?.find((s) => s.id === storeId) ?? stores?.[0]

  if (stores?.length === 0) {
    return (
      <Card>
        <EmptyState icon={Cpu} title="No stores yet" description="Sensors belong to a store. Add a store first." action={<button className={btn} onClick={onAddStore}>Go to stores</button>} />
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="sensor-store" className="text-sm font-medium text-ink">Store</label>
        <select
          id="sensor-store"
          className={`${selectCls} min-w-56`}
          value={store?.id ?? ''}
          disabled={!stores}
          onChange={(e) => setStoreId(Number(e.target.value))}
        >
          {stores?.map((s) => <option key={s.id} value={s.id}>{s.name}{s.is_active ? '' : ' (inactive)'}</option>)}
        </select>
      </div>
      {store ? <StoreSensors key={store.id} token={token} store={store} reloadOrgs={reload} /> : <Card><table className="w-full"><tbody><SkeletonRows cols={4} /></tbody></table></Card>}
    </div>
  )
}

const emptySensor = { name: '', serial_number: '', model: 'VS125', firmware_version: '', ip_address: '' }

function StoreSensors({ token, store, reloadOrgs }) {
  const [data, reloadSensors, loadError] = useLoad(`${API}/stores/${store.id}/sensors`, token)
  const reload = () => { reloadSensors(); reloadOrgs() }
  const [run, error] = useAction(reload)
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState(null)
  const [created, setCreated] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const rows = data?.sensors.filter((s) => matches(query, s.name, s.serial_number, s.ip_address))

  const toggle = (s) => run(() => apiSend('PATCH', `${API}/sensors/${s.id}/status`, token, { is_enabled: !s.is_enabled }), `Sensor ${s.is_enabled ? 'disabled' : 'enabled'}`)
  const remove = (s) => setConfirm({
    title: `Delete ${s.name}?`,
    message: `Sensor ${s.serial_number} and its device credentials will be removed. This cannot be undone.`,
    confirmLabel: 'Delete sensor',
    danger: true,
    onConfirm: () => run(() => apiSend('DELETE', `${API}/sensors/${s.id}`, token), 'Sensor deleted'),
  })

  return (
    <Card
      title={`Sensors · ${store.name}`}
      description={data ? `${data.total_sensors} registered` : 'Loading…'}
      actions={<>
        <SearchInput value={query} onChange={setQuery} placeholder="Search sensors" />
        <button className={btn} onClick={() => setAdding(true)} disabled={!store.is_active} title={store.is_active ? undefined : 'Activate the store to add sensors'}>
          <Plus size={16} aria-hidden="true" /> Add sensor
        </button>
      </>}
    >
      {(loadError || error) && <div className="px-5 pt-4"><Alert>{loadError || error}</Alert></div>}
      {data?.sensors.length === 0 ? (
        <EmptyState icon={Cpu} title="No sensors in this store" description="Register a sensor to receive its device credentials." />
      ) : (
        <Table head={['Sensor', 'Model', 'Firmware', 'IP address', 'Status', { label: <span className="sr-only">Actions</span>, className: 'w-12' }]}>
          {!data && !loadError && <SkeletonRows cols={6} />}
          {rows?.map((s) => (
            <tr key={s.id} className="transition-colors hover:bg-subtle">
              <td className={td}>
                <p className="font-medium text-ink">{s.name}</p>
                <p className="font-mono text-xs text-muted">{s.serial_number}</p>
              </td>
              <td className={`${td} text-body`}>{s.model || '—'}</td>
              <td className={`${td} text-body`}>{s.firmware_version || '—'}</td>
              <td className={`${td} font-mono text-xs text-body`}>{s.ip_address || '—'}</td>
              <td className={td}>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone={s.status === 'online' ? 'success' : 'neutral'}>{s.status === 'online' ? 'Online' : 'Offline'}</Badge>
                  {!s.is_enabled && <Badge tone="warning" dot={false}>Disabled</Badge>}
                </div>
              </td>
              <td className={`${td} text-end`}>
                <Menu
                  label={`Actions for ${s.name}`}
                  items={[
                    { label: 'Edit details', icon: Pencil, onSelect: () => setEditing(s) },
                    { label: s.is_enabled ? 'Disable sensor' : 'Enable sensor', icon: Power, onSelect: () => toggle(s) },
                    { label: 'Delete sensor', icon: Trash2, danger: true, divider: true, onSelect: () => remove(s) },
                  ]}
                />
              </td>
            </tr>
          ))}
          {rows?.length === 0 && data.sensors.length > 0 && (
            <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-muted">No sensors match “{query}”.</td></tr>
          )}
        </Table>
      )}
      <SensorModal open={adding} onClose={() => setAdding(false)} token={token} store={store} reload={reload} onCreated={setCreated} />
      <SensorModal open={!!editing} sensor={editing} onClose={() => setEditing(null)} token={token} store={store} reload={reload} />
      <CredentialsModal created={created} onClose={() => setCreated(null)} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </Card>
  )
}

// Adds a sensor, or edits one when `sensor` is given (serial number is fixed after registration).
function SensorModal({ open, onClose, sensor, token, store, reload, onCreated }) {
  return (
    <Modal open={open} onClose={onClose} title={sensor ? `Edit ${sensor.name}` : 'Add sensor'} description={sensor ? `Serial ${sensor.serial_number}` : `Register a sensor in ${store.name}.`}>
      <SensorForm key={sensor?.id ?? 'new'} sensor={sensor} onClose={onClose} token={token} store={store} reload={reload} onCreated={onCreated} />
    </Modal>
  )
}

function SensorForm({ sensor, onClose, token, store, reload, onCreated }) {
  const [run, error, busy] = useAction(reload)
  const [form, setForm] = useState(() => (sensor ? { ...emptySensor, ...sensor, firmware_version: sensor.firmware_version ?? '', ip_address: sensor.ip_address ?? '' } : emptySensor))
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  async function submit(e) {
    e.preventDefault()
    if (sensor) {
      const { name, model, firmware_version, ip_address } = form
      if (await run(() => apiSend('PATCH', `${API}/sensors/${sensor.id}`, token, { name, model, firmware_version, ip_address }), 'Sensor updated')) onClose()
      return
    }
    const body = { ...form, store_id: store.id, firmware_version: form.firmware_version || null, ip_address: form.ip_address || null }
    const res = await run(() => apiPost(`${API}/stores/${store.id}/sensors`, token, body), 'Sensor added')
    if (res) { onClose(); onCreated(res) }
  }

  return (
    <form onSubmit={submit}>
      <ModalBody>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Sensor name"><input className={inputCls} required autoFocus value={form.name} onChange={set('name')} /></Field>
          {!sensor && (
            <Field label="Serial number" hint="No spaces or colons.">
              <input className={`${inputCls} font-mono`} required pattern="[^:\s]+" title="No spaces or colons" value={form.serial_number} onChange={set('serial_number')} />
            </Field>
          )}
          <Field label="Model"><input className={inputCls} value={form.model ?? ''} onChange={set('model')} /></Field>
          <Field label="Firmware"><input className={inputCls} placeholder="Optional" value={form.firmware_version} onChange={set('firmware_version')} /></Field>
          <Field label="IP address"><input className={`${inputCls} font-mono`} placeholder="Optional" value={form.ip_address} onChange={set('ip_address')} /></Field>
        </div>
        <Alert>{error}</Alert>
      </ModalBody>
      <ModalFooter>
        <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>Cancel</button>
        <button className={btn} disabled={busy}>{busy ? 'Saving…' : sensor ? 'Save changes' : 'Add sensor'}</button>
      </ModalFooter>
    </form>
  )
}

function CredentialsModal({ created, onClose }) {
  const copy = (text) => navigator.clipboard.writeText(text).then(() => toast('Copied to clipboard'))
  const auth = created?.device_basic_auth
  return (
    <Modal open={!!created} onClose={onClose} title={`Device credentials for ${created?.sensor.name}`} description="Shown only once. Copy them into the device now.">
      <ModalBody>
        <dl className="space-y-3">
          {[['Username', auth?.username], ['Password', auth?.password]].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs font-medium text-muted">{label}</dt>
              <dd className="mt-1 flex items-center gap-2 rounded-lg border border-line bg-subtle px-3 py-2">
                <span className="flex-1 break-all font-mono text-xs text-ink">{value}</span>
                <button type="button" className="shrink-0 rounded p-1 text-muted hover:bg-sand hover:text-ink" onClick={() => copy(value)} aria-label={`Copy ${label.toLowerCase()}`} title="Copy">
                  <Copy size={14} aria-hidden="true" />
                </button>
              </dd>
            </div>
          ))}
        </dl>
        {created?.token_note && <p className="text-sm text-body">{created.token_note}</p>}
      </ModalBody>
      <ModalFooter>
        <button type="button" className={btn} onClick={onClose}><Check size={16} aria-hidden="true" /> I saved them</button>
      </ModalFooter>
    </Modal>
  )
}

function UsersSection({ token, org, data, loadError, stores, reload }) {
  const [run, error] = useAction(reload)
  const [adding, setAdding] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [resetting, setResetting] = useState(null)
  const [editingAccess, setEditingAccess] = useState(null)

  const toggle = (m) => {
    const send = () => run(() => apiSend('PATCH', `${API}/managers/${m.id}/status`, token, { is_active: !m.is_active }), `${m.name} ${m.is_active ? 'deactivated' : 'activated'}`)
    if (!m.is_active) return send()
    setConfirm({ title: `Deactivate ${m.name}?`, message: `${m.email} will no longer be able to sign in. You can activate the account again later.`, confirmLabel: 'Deactivate user', danger: true, onConfirm: send })
  }

  return (
    <>
      <StoreDirectory
        title="Users & Access"
        description="Browse users by country and store. Org admins see every store; store users see only their assigned stores."
        actions={
          <button className={btn} onClick={() => setAdding(true)} disabled={!org.is_active} title={org.is_active ? undefined : 'Activate the organization to add users'}>
            <Plus size={16} aria-hidden="true" /> Add user
          </button>
        }
        orgName={org.name}
        stores={stores}
        users={data?.managers}
        error={loadError || error}
        rowMenu={(m) => [
          { label: 'Change password', icon: KeyRound, onSelect: () => setResetting(m) },
          m.role === 'store_user' && { label: 'Edit store access', icon: Store, onSelect: () => setEditingAccess(m) },
          m.is_active
            ? { label: 'Deactivate user', icon: UserX, danger: true, onSelect: () => toggle(m) }
            : { label: 'Activate user', icon: UserCheck, onSelect: () => toggle(m) },
        ]}
      />
      <Modal open={adding} onClose={() => setAdding(false)} title="Add user" description={`Create a sign-in for ${org.name}.`}>
        <AddUserForm token={token} org={org} stores={stores} reload={reload} onClose={() => setAdding(false)} />
      </Modal>
      <Modal open={!!resetting} onClose={() => setResetting(null)} title="Change password" description={resetting && `Set a new password for ${resetting.name} (${resetting.email}).`}>
        {resetting && <ChangePasswordForm token={token} user={resetting} onClose={() => setResetting(null)} />}
      </Modal>
      <Modal open={!!editingAccess} onClose={() => setEditingAccess(null)} title="Edit store access" description={editingAccess && `Stores ${editingAccess.name} can see.`}>
        {editingAccess && <EditAccessForm key={editingAccess.id} token={token} user={editingAccess} stores={stores} reload={reload} onClose={() => setEditingAccess(null)} />}
      </Modal>
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </>
  )
}

function EditAccessForm({ token, user, stores, reload, onClose }) {
  const [run, error, busy] = useAction(reload)
  const [storeIds, setStoreIds] = useState(user.store_ids)
  // Inactive stores cannot be newly assigned, but an existing assignment to one may be kept.
  const choices = stores?.filter((s) => s.is_active || user.store_ids.includes(s.id)) ?? []

  async function submit(e) {
    e.preventDefault()
    if (await run(() => apiSend('PUT', `${API}/managers/${user.id}/stores`, token, { store_ids: storeIds }), `Store access updated for ${user.name}`)) onClose()
  }

  return (
    <form onSubmit={submit}>
      <ModalBody>
        <StorePicker stores={choices} value={storeIds} onChange={setStoreIds} />
        {storeIds.length === 0 && <p className="text-xs text-muted">Select at least one store.</p>}
        <Alert>{error}</Alert>
      </ModalBody>
      <ModalFooter>
        <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>Cancel</button>
        <button className={btn} disabled={busy || storeIds.length === 0}>{busy ? 'Saving…' : 'Save access'}</button>
      </ModalFooter>
    </form>
  )
}

// Checkbox list of stores grouped by country, with search and select-all per country.
function StorePicker({ stores, value, onChange }) {
  const [query, setQuery] = useState('')
  const groups = groupByCountry(stores)
    .map((g) => ({ ...g, stores: g.stores.filter((s) => matches(query, s.name, s.location, g.name)) }))
    .filter((g) => g.stores.length > 0)
  const set = (ids, on) => onChange(on ? [...new Set([...value, ...ids])] : value.filter((id) => !ids.includes(id)))
  const selected = stores.filter((s) => value.includes(s.id))

  return (
    <div>
      <div className="overflow-hidden rounded-lg border border-line">
        {stores.length > 6 && (
          <div className="border-b border-line p-2">
            <SearchInput value={query} onChange={setQuery} placeholder="Search stores or countries" className="w-full" />
          </div>
        )}
        <div className="max-h-60 overflow-y-auto">
          {groups.map((g) => {
            const ids = g.stores.map((s) => s.id)
            const all = ids.every((id) => value.includes(id))
            const some = ids.some((id) => value.includes(id))
            return (
              <div key={g.code} role="group" aria-label={g.name} className="border-b border-line last:border-b-0">
                <label className="flex cursor-pointer items-center gap-2.5 bg-subtle px-3 py-1.5 text-xs font-semibold text-muted">
                  <input type="checkbox" className="accent-navy" checked={all} ref={(el) => { if (el) el.indeterminate = some && !all }} onChange={() => set(ids, !all)} aria-label={`All stores in ${g.name}`} />
                  {g.name} <span className="font-normal">· {plural(ids.length, 'store')}</span>
                </label>
                {g.stores.map((s) => (
                  <label key={s.id} className="flex cursor-pointer items-center gap-2.5 py-2 pe-3 ps-8 text-sm text-ink hover:bg-subtle">
                    <input type="checkbox" className="accent-navy" checked={value.includes(s.id)} onChange={() => set([s.id], !value.includes(s.id))} />
                    <span className="min-w-0 flex-1 truncate">
                      {s.name}
                      {s.location && <span className="text-muted"> · {s.location}</span>}
                    </span>
                    {!s.is_active && <Badge>Inactive</Badge>}
                  </label>
                ))}
              </div>
            )
          })}
          {groups.length === 0 && <p className="px-3 py-4 text-sm text-muted">No stores match “{query}”.</p>}
        </div>
      </div>
      {selected.length > 0 && (
        <p className="mt-1.5 text-xs text-muted">
          {plural(selected.length, 'store')} selected: {selected.map((s) => `${s.name} (${countryName(s.country_code)})`).join(', ')}
        </p>
      )}
    </div>
  )
}

function ChangePasswordForm({ token, user, onClose }) {
  const [run, error, busy] = useAction(() => {})
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const mismatch = confirmPassword !== '' && password !== confirmPassword

  async function submit(e) {
    e.preventDefault()
    if (password !== confirmPassword) return
    if (await run(() => apiSend('PATCH', `${API}/managers/${user.id}/password`, token, { password }), `Password changed for ${user.name}`)) onClose()
  }

  return (
    <form onSubmit={submit}>
      <ModalBody>
        <Field label="New password" hint="At least 8 characters. Share it securely with the user.">
          <input className={inputCls} required type="password" minLength={8} maxLength={128} autoFocus autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label="Confirm password" hint={mismatch ? 'Passwords do not match.' : undefined}>
          <input className={inputCls} required type="password" minLength={8} maxLength={128} autoComplete="new-password" aria-invalid={mismatch} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
        </Field>
        <Alert>{error}</Alert>
      </ModalBody>
      <ModalFooter>
        <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>Cancel</button>
        <button className={btn} disabled={busy || password !== confirmPassword}>{busy ? 'Saving…' : 'Change password'}</button>
      </ModalFooter>
    </form>
  )
}

function AddUserForm({ token, org, stores, reload, onClose }) {
  const [run, error, busy] = useAction(reload)
  const [form, setForm] = useState({ name: '', designation: '', email: '', password: '', role: 'org_admin', store_ids: [] })
  const activeStores = stores?.filter((s) => s.is_active) ?? []
  const needsStore = form.role === 'store_user' && form.store_ids.length === 0
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  async function submit(e) {
    e.preventDefault()
    if (needsStore) return
    const body = { ...form, store_ids: form.role === 'org_admin' ? [] : form.store_ids }
    const label = form.role === 'org_admin' ? 'Admin' : 'User'
    if (await run(() => apiPost(`${API}/organizations/${org.id}/managers`, token, body), `${label} ${form.name} added`)) onClose()
  }

  return (
    <form onSubmit={submit}>
      <ModalBody>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-ink">Role</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {[
              ['org_admin', 'Org admin', 'Sees every store in the organization.'],
              ['store_user', 'Store user', 'Sees only the stores assigned below.'],
            ].map(([value, label, help]) => (
              <label key={value} className={`flex cursor-pointer gap-3 rounded-lg border p-3 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-navy/20 ${form.role === value ? 'border-navy bg-navy/[0.03]' : 'border-line hover:bg-subtle'}`}>
                <input type="radio" name="role" value={value} checked={form.role === value} onChange={() => setForm({ ...form, role: value, store_ids: [] })} className="mt-0.5 accent-navy" />
                <span>
                  <span className="block text-sm font-medium text-ink">{label}</span>
                  <span className="block text-xs text-muted">{help}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name"><input className={inputCls} required minLength={2} autoFocus value={form.name} onChange={set('name')} /></Field>
          <Field label="Designation"><input className={inputCls} maxLength={120} placeholder="Optional" value={form.designation} onChange={set('designation')} /></Field>
        </div>
        <Field label="Email"><input className={inputCls} required type="email" autoComplete="off" value={form.email} onChange={set('email')} /></Field>
        <Field label="Initial password" hint="At least 8 characters. Share it securely; the user can change it after signing in.">
          <input className={inputCls} required type="password" minLength={8} autoComplete="new-password" value={form.password} onChange={set('password')} />
        </Field>
        {form.role === 'store_user' && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-ink">Store access</legend>
            {activeStores.length > 0 ? (
              <StorePicker stores={activeStores} value={form.store_ids} onChange={(ids) => setForm({ ...form, store_ids: ids })} />
            ) : (
              <p className="text-sm text-muted">{stores ? 'Add an active store first.' : 'Loading stores…'}</p>
            )}
            {needsStore && activeStores.length > 0 && <p className="mt-1 text-xs text-muted">Select at least one store.</p>}
          </fieldset>
        )}
        <Alert>{error}</Alert>
      </ModalBody>
      <ModalFooter>
        <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>Cancel</button>
        <button className={btn} disabled={busy || needsStore}>{busy ? 'Adding…' : form.role === 'org_admin' ? 'Add admin' : 'Add user'}</button>
      </ModalFooter>
    </form>
  )
}
