import { useState } from 'react'
import {
  Ban, History, Building2, CalendarClock, Check, ChevronRight, Cpu, KeyRound, LayoutGrid, Pencil,
  Plus, Power, Store, Trash2, UserCheck, UserX, Users,
} from 'lucide-react'
import { apiSend } from '../../api'
import { API, formatDate, useAction, useLoad } from './admin'
import ActivityLogs from '../ActivityLogs'
import StoreDirectory from './StoreDirectory'
import { LicenseCell, SensorLicenseModal } from './SensorLicenses'
import { AddUserForm, ChangePasswordForm, CredentialsModal, EditAccessForm, SensorModal, StoreModal } from '../management/forms'
import { groupByCountry } from '../../utils/hierarchy'
import {
  Alert, Badge, Card, ConfirmDialog, EmptyState, Field, Menu, MetricCard, Modal,
  SearchInput, SkeletonRows, TabPanel, Table, Tabs, btn, inputCls, selectCls, td,
} from './ui'

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const matches = (q, ...fields) => !q || fields.some((f) => f?.toLowerCase().includes(q.toLowerCase()))

export default function OrgDetail({ token, org, initialTab = 'overview', reloadOrgs, onBack, onToggleStatus, onDelete }) {
  const [tab, setTab] = useState(initialTab)
  const [storeId, setStoreId] = useState(null)
  const [storesData, reloadStoresOnly, storesError] = useLoad(`${API}/organizations/${org.id}/stores`, token)
  const [usersData, reloadUsersOnly, usersError] = useLoad(`${API}/organizations/${org.id}/managers`, token)
  // Org-list counts feed the header cards, so refresh them alongside each section.
  const reloadStores = () => { reloadStoresOnly(); reloadOrgs() }
  const reloadUsers = () => { reloadUsersOnly(); reloadOrgs() }

  const stores = storesData?.stores
  const users = usersData?.managers
  const openStore = (id) => { setStoreId(id); setTab('sensors') }

  const tabs = [
    { id: 'overview', label: 'Overview', icon: LayoutGrid },
    { id: 'stores', label: 'Stores', icon: Store, count: stores?.length },
    { id: 'sensors', label: 'Sensors', icon: Cpu, count: org.sensor_count },
    { id: 'users', label: 'Admins & Users', icon: Users, count: users?.length },
    { id: 'activity', label: 'Admin activity', icon: History },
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

      <div className="grid gap-4 sm:grid-cols-3">
        <MetricCard icon={Store} label="Stores" value={stores?.length} hint={stores && `${stores.filter((s) => s.is_active).length} active`} />
        <MetricCard icon={Cpu} label="Sensors" value={org.sensor_count} hint="Registered across all stores" />
        <MetricCard
          icon={Users}
          label="Users"
          value={users?.length}
          hint={users && `${plural(users.filter((u) => u.role === 'org_admin').length, 'admin')} · ${plural(users.filter((u) => u.role !== 'org_admin').length, 'store user')}`}
        />
      </div>

      <Tabs label="Organization sections" tabs={tabs} value={tab} onChange={setTab} />

      <TabPanel id={tab}>
        {tab === 'overview' && (
          <div className="grid items-start gap-6 lg:grid-cols-3">
            <ProviderCard key={`provider-${org.id}`} token={token} org={org} reload={reloadOrgs} />
            <SetupCard stores={stores} sensorCount={org.sensor_count} users={users} onGo={setTab} />
          </div>
        )}
        {tab === 'stores' && <StoresSection token={token} org={org} data={storesData} loadError={storesError} reload={reloadStores} onOpen={openStore} />}
        {tab === 'sensors' && <SensorsSection token={token} stores={stores} storeId={storeId} setStoreId={setStoreId} reload={reloadOrgs} onAddStore={() => setTab('stores')} />}
        {tab === 'users' && <UsersSection token={token} org={org} data={usersData} loadError={usersError || storesError} stores={stores} reload={reloadUsers} />}
        {tab === 'activity' && (
          <ActivityLogs
            token={token} path={`${API}/activity-logs?organization_id=${org.id}`} stores={stores}
            title="Organization admin activity" hint="Sign-ins, comparisons and reports by this organization's admins. Store users' activity is visible to their own admins only."
          />
        )}
      </TabPanel>
    </div>
  )
}

function ProviderCard({ token, org, reload }) {
  const [run, error, busy] = useAction(reload)
  const saved = { name: org.service_provider_name ?? '', email: org.service_provider_email ?? '' }
  const [form, setForm] = useState(saved)
  const changed = form.name.trim() !== saved.name || form.email.trim() !== saved.email

  async function save(e) {
    e.preventDefault()
    const res = await run(() => apiSend('PATCH', `${API}/organizations/${org.id}/service-provider`, token, { service_provider_name: form.name, service_provider_email: form.email }), 'Service provider updated')
    if (res) setForm({ name: res.service_provider_name ?? '', email: res.service_provider_email ?? '' }) // as normalized by the server
  }

  return (
    <Card className="lg:col-span-2" title="Service provider" description="The distributor that supplies our software to this organization and asks us for its renewals. Shown on its users' profile pages.">
      <form onSubmit={save}>
        <div className="grid gap-4 px-5 py-5 sm:grid-cols-2">
          <Field label="Name"><input className={inputCls} maxLength={255} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Email"><input className={inputCls} type="email" maxLength={254} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          {error && <div className="sm:col-span-2"><Alert>{error}</Alert></div>}
        </div>
        <div className="flex justify-end border-t border-line bg-subtle px-5 py-3">
          <button className={btn} disabled={busy || !changed}>{busy ? 'Saving…' : 'Save changes'}</button>
        </div>
      </form>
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
      <StoreModal open={adding} stores={data?.stores} onClose={() => setAdding(false)} token={token} createPath={`${API}/organizations/${org.id}/stores`} reload={reload} onSaved={onOpen} />
      <StoreModal open={!!editing} stores={data?.stores} store={editing} onClose={() => setEditing(null)} token={token} base={API} reload={reload} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </Card>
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

const licensed = (s) => ['active', 'expiring_soon'].includes(s.license_status)

function StoreSensors({ token, store, reloadOrgs }) {
  const [data, reloadSensors, loadError] = useLoad(`${API}/stores/${store.id}/sensors`, token)
  const reload = () => { reloadSensors(); reloadOrgs() }
  const [run, error] = useAction(reload)
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState(null)
  const [licensing, setLicensing] = useState(null)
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
        <Table head={['Sensor', 'Model', 'Firmware', 'IP address', 'License', 'Status', { label: <span className="sr-only">Actions</span>, className: 'w-12' }]}>
          {!data && !loadError && <SkeletonRows cols={7} />}
          {rows?.map((s) => (
            <tr key={s.id} className="transition-colors hover:bg-subtle">
              <td className={td}>
                <p className="font-medium text-ink">{s.name}</p>
                <p className="font-mono text-xs text-muted">{s.serial_number}</p>
              </td>
              <td className={`${td} text-body`}>{s.model || '—'}</td>
              <td className={`${td} text-body`}>{s.firmware_version || '—'}</td>
              <td className={`${td} font-mono text-xs text-body`}>{s.ip_address || '—'}</td>
              <td className={td}><LicenseCell status={s.license_status} end={s.license_end_date} /></td>
              <td className={td}>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone={s.status === 'online' ? 'success' : 'neutral'}>{s.status === 'online' ? 'Online' : 'Offline'}</Badge>
                  {!s.is_enabled && <Badge tone="warning" dot={false}>{licensed(s) ? 'Not activated' : 'Pending license'}</Badge>}
                  {s.is_enabled && ['expired', 'scheduled'].includes(s.license_status) && <Badge tone="danger" dot={false}>Stopped: license</Badge>}
                </div>
              </td>
              <td className={`${td} text-end`}>
                <Menu
                  label={`Actions for ${s.name}`}
                  items={[
                    { label: 'Edit details', icon: Pencil, onSelect: () => setEditing(s) },
                    { label: 'Set license', icon: CalendarClock, onSelect: () => setLicensing(s) },
                    { label: s.is_enabled ? 'Disable sensor' : 'Enable sensor', icon: Power, disabled: !s.is_enabled && !licensed(s), onSelect: () => toggle(s) },
                    { label: 'Delete sensor', icon: Trash2, danger: true, divider: true, onSelect: () => remove(s) },
                  ]}
                />
              </td>
            </tr>
          ))}
          {rows?.length === 0 && data.sensors.length > 0 && (
            <tr><td colSpan={7} className="px-4 py-10 text-center text-sm text-muted">No sensors match “{query}”.</td></tr>
          )}
        </Table>
      )}
      <SensorModal open={adding} onClose={() => setAdding(false)} token={token} base={API} store={store} reload={reload} onCreated={setCreated} />
      <SensorModal open={!!editing} sensor={editing} onClose={() => setEditing(null)} token={token} base={API} reload={reload} />
      <SensorLicenseModal sensor={licensing} token={token} reload={reload} onClose={() => setLicensing(null)} />
      <CredentialsModal created={created} onClose={() => setCreated(null)} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </Card>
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
        description="Browse users by country, location and store. Org admins see every store; store users see only their assigned stores."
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
        <AddUserForm token={token} createPath={`${API}/organizations/${org.id}/managers`} stores={stores} reload={reload} onClose={() => setAdding(false)} />
      </Modal>
      <Modal open={!!resetting} onClose={() => setResetting(null)} title="Change password" description={resetting && `Set a new password for ${resetting.name} (${resetting.email}).`}>
        {resetting && <ChangePasswordForm token={token} base={API} user={resetting} onClose={() => setResetting(null)} />}
      </Modal>
      <Modal open={!!editingAccess} onClose={() => setEditingAccess(null)} title="Edit store access" description={editingAccess && `Stores ${editingAccess.name} can see.`}>
        {editingAccess && <EditAccessForm key={editingAccess.id} token={token} base={API} user={editingAccess} stores={stores} reload={reload} onClose={() => setEditingAccess(null)} />}
      </Modal>
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </>
  )
}
