import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy } from 'lucide-react'
import { apiPost, apiSend } from '../../api'
import { toast, useAction } from '../platform-admin/admin'
import { Alert, Badge, Field, Modal, ModalBody, ModalFooter, SearchInput, btn, btnSecondary, inputCls } from '../platform-admin/ui'
import { countryName, countryOptions, groupByCountry } from '../../utils/hierarchy'

// Store, user and sensor forms shared by the Platform Admin and by organization admins. `base` is the API prefix,
// '/platform-admin' or '/organization': both serve the same paths below it.

const matches = (q, ...fields) => !q || fields.some((f) => f?.toLowerCase().includes(q.toLowerCase()))

function Footer({ busy, disabled, onClose, children }) {
  const { t } = useTranslation()
  return (
    <ModalFooter>
      <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>{t('common.cancel')}</button>
      <button className={btn} disabled={busy || disabled}>{busy ? t('manage.saving') : children}</button>
    </ModalFooter>
  )
}

const EMPTY_STORE = { name: '', location: '', country_code: '' }

// Adds a store at createPath, or edits `store`. With `users`, a new store can be given its managers at once.
export function StoreModal({ open, onClose, store, stores = [], users, token, base, createPath, reload, onSaved }) {
  const { t } = useTranslation()
  return (
    <Modal open={open} onClose={onClose} title={store ? t('manage.editNamed', { name: store.name }) : t('manage.addStore')} description={t('manage.storeHint')}>
      <StoreForm key={store?.id ?? 'new'} {...{ onClose, store, stores, users, token, base, createPath, reload, onSaved }} />
    </Modal>
  )
}

function StoreForm({ onClose, store, stores, users, token, base, createPath, reload, onSaved }) {
  const { t, i18n } = useTranslation()
  const locationsId = useId()
  const [run, error, busy] = useAction(reload)
  const [form, setForm] = useState(store ? { name: store.name, location: store.location ?? '', country_code: store.country_code } : EMPTY_STORE)
  const [managerIds, setManagerIds] = useState([])
  const locations = new Set(stores.filter((s) => s.location && (!form.country_code || s.country_code === form.country_code)).map((s) => s.location.trim()))
  async function submit(e) {
    e.preventDefault()
    const res = store
      ? await run(() => apiSend('PATCH', `${base}/stores/${store.id}`, token, form), t('manage.storeUpdated'))
      : await run(() => apiPost(createPath, token, { ...form, manager_ids: managerIds }), t('manage.storeAdded'))
    if (!res) return
    onClose()
    if (!store) onSaved?.(res.store.id)
  }
  return (
    <form onSubmit={submit}>
      <ModalBody>
        <Field label={t('manage.storeName')}>
          <input className={inputCls} required minLength={2} maxLength={255} autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label={t('org.country')}>
          <select className={inputCls} required value={form.country_code} onChange={(e) => setForm({ ...form, country_code: e.target.value })}>
            <option value="" disabled>{t('manage.selectCountry')}</option>
            {countryOptions(i18n.language).map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
          </select>
        </Field>
        <Field label={t('org.location')} hint={t('manage.locationHint')}>
          <input className={inputCls} list={locationsId} maxLength={500} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
          <datalist id={locationsId}>{[...locations].map((l) => <option key={l} value={l} />)}</datalist>
        </Field>
        {!store && users && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-ink">{t('manage.managers')}</legend>
            <ManagerPicker users={users} value={managerIds} onChange={setManagerIds} />
          </fieldset>
        )}
        <Alert>{error}</Alert>
      </ModalBody>
      <Footer busy={busy} onClose={onClose}>{store ? t('manage.saveChanges') : t('manage.addStore')}</Footer>
    </form>
  )
}

// Store users as a checkbox list. Org admins reach every store, so they are not assigned.
function ManagerPicker({ users, value, onChange }) {
  const { t } = useTranslation()
  const choices = users.filter((u) => u.role === 'store_user' && (u.is_active || value.includes(u.id)))
  if (!choices.length) return <p className="text-sm text-muted">{t('manage.noManagersYet')}</p>
  return (
    <div className="max-h-52 divide-y divide-line overflow-y-auto rounded-lg border border-line">
      {choices.map((u) => (
        <label key={u.id} className="flex cursor-pointer items-center gap-2.5 px-3 py-2 text-sm text-ink hover:bg-subtle">
          <input type="checkbox" className="accent-navy" checked={value.includes(u.id)} onChange={() => onChange(value.includes(u.id) ? value.filter((id) => id !== u.id) : [...value, u.id])} />
          <span className="min-w-0 flex-1 truncate">{u.name} <span className="text-muted">· {u.email}</span></span>
          {!u.is_active && <Badge>{t('directory.inactive')}</Badge>}
        </label>
      ))}
    </div>
  )
}

export function StoreManagersForm({ token, base, store, users, reload, onClose }) {
  const { t } = useTranslation()
  const [run, error, busy] = useAction(reload)
  const [ids, setIds] = useState(users.filter((u) => u.store_ids.includes(store.id)).map((u) => u.id))
  async function submit(e) {
    e.preventDefault()
    if (await run(() => apiSend('PUT', `${base}/stores/${store.id}/managers`, token, { manager_ids: ids }), t('manage.managersUpdated'))) onClose()
  }
  return (
    <form onSubmit={submit}>
      <ModalBody>
        <ManagerPicker users={users} value={ids} onChange={setIds} />
        <Alert>{error}</Alert>
      </ModalBody>
      <Footer busy={busy} onClose={onClose}>{t('manage.saveChanges')}</Footer>
    </form>
  )
}

const emptySensor = { name: '', serial_number: '', model: 'VS125', firmware_version: '', ip_address: '' }

// Adds a sensor (to `store`, or to one chosen from `stores`), or edits `sensor`; its serial number is fixed.
export function SensorModal({ open, onClose, sensor, token, base, store, stores, reload, onCreated }) {
  const { t } = useTranslation()
  return (
    <Modal open={open} onClose={onClose} title={sensor ? t('manage.editNamed', { name: sensor.name }) : t('manage.addSensor')} description={sensor ? t('manage.serial', { serial: sensor.serial_number }) : t('manage.addSensorHint')}>
      <SensorForm key={sensor?.id ?? 'new'} {...{ sensor, onClose, token, base, store, stores, reload, onCreated }} />
    </Modal>
  )
}

function SensorForm({ sensor, onClose, token, base, store, stores, reload, onCreated }) {
  const { t } = useTranslation()
  const [run, error, busy] = useAction(reload)
  const [form, setForm] = useState(() => (sensor ? { ...emptySensor, ...sensor, firmware_version: sensor.firmware_version ?? '', ip_address: sensor.ip_address ?? '' } : emptySensor))
  const [storeId, setStoreId] = useState(store?.id ?? '')
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  async function submit(e) {
    e.preventDefault()
    const { name, serial_number, model, firmware_version, ip_address } = form
    if (sensor) {
      if (await run(() => apiSend('PATCH', `${base}/sensors/${sensor.id}`, token, { name, model, firmware_version, ip_address }), t('manage.sensorUpdated'))) onClose()
      return
    }
    const body = { name, serial_number, model, store_id: Number(storeId), firmware_version: firmware_version || null, ip_address: ip_address || null }
    const res = await run(() => apiPost(`${base}/stores/${storeId}/sensors`, token, body), t('manage.sensorAdded'))
    if (res) { onClose(); onCreated(res) }
  }

  return (
    <form onSubmit={submit}>
      <ModalBody>
        {!sensor && !store && <Field label={t('sensors.store')}><StoreSelect stores={stores} value={storeId} onChange={setStoreId} /></Field>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('manage.sensorName')}><input className={inputCls} required maxLength={255} autoFocus value={form.name} onChange={set('name')} /></Field>
          {!sensor && (
            <Field label={t('sensorDetails.serialNumber')} hint={t('manage.serialHint')}>
              <input className={`${inputCls} font-mono`} required maxLength={100} pattern="[^:\s]+" title={t('manage.serialHint')} value={form.serial_number} onChange={set('serial_number')} />
            </Field>
          )}
          <Field label={t('sensorDetails.model')}><input className={inputCls} maxLength={50} value={form.model ?? ''} onChange={set('model')} /></Field>
          <Field label={t('sensorDetails.firmware')}><input className={inputCls} maxLength={100} placeholder={t('manage.optional')} value={form.firmware_version} onChange={set('firmware_version')} /></Field>
          <Field label={t('sensorDetails.ipAddress')}><input className={`${inputCls} font-mono`} maxLength={45} placeholder={t('manage.optional')} value={form.ip_address} onChange={set('ip_address')} /></Field>
        </div>
        <Alert>{error}</Alert>
      </ModalBody>
      <Footer busy={busy} onClose={onClose}>{sensor ? t('manage.saveChanges') : t('manage.addSensor')}</Footer>
    </form>
  )
}

function StoreSelect({ stores, value, onChange }) {
  const { t, i18n } = useTranslation()
  return (
    <select className={inputCls} required value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="" disabled>{t('manage.selectStore')}</option>
      {groupByCountry(stores.filter((s) => s.is_active), i18n.language).map((g) => (
        <optgroup key={g.code} label={g.name}>
          {g.stores.map((s) => <option key={s.id} value={s.id}>{s.name}{s.location ? ` · ${s.location}` : ''}</option>)}
        </optgroup>
      ))}
    </select>
  )
}

export function MoveSensorForm({ token, base, sensor, stores, reload, onClose }) {
  const { t } = useTranslation()
  const [run, error, busy] = useAction(reload)
  const [storeId, setStoreId] = useState('')
  const [history, setHistory] = useState(false)
  const counted = !!sensor.last_reading_at
  async function submit(e) {
    e.preventDefault()
    if (await run(() => apiSend('PUT', `${base}/sensors/${sensor.id}/store`, token, { store_id: Number(storeId), move_history: history }), t('manage.sensorMoved'))) onClose()
  }
  return (
    <form onSubmit={submit}>
      <ModalBody>
        <Field label={t('manage.newStore')}><StoreSelect stores={stores.filter((s) => s.id !== sensor.store_id)} value={storeId} onChange={setStoreId} /></Field>
        {counted && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-50 px-3 py-2.5 text-sm text-amber-700">
            <input type="checkbox" required className="mt-0.5 accent-navy" checked={history} onChange={(e) => setHistory(e.target.checked)} />
            {t('manage.moveHistory')}
          </label>
        )}
        <Alert>{error}</Alert>
      </ModalBody>
      <Footer busy={busy} onClose={onClose}>{t('manage.moveSensor')}</Footer>
    </form>
  )
}

export function CredentialsModal({ created, onClose }) {
  const { t } = useTranslation()
  const copy = (text) => navigator.clipboard.writeText(text).then(() => toast(t('manage.copied')))
  const auth = created?.device_basic_auth
  return (
    <Modal open={!!created} onClose={onClose} title={t('manage.credentialsTitle', { name: created?.sensor.name })} description={t('manage.credentialsHint')}>
      <ModalBody>
        <dl className="space-y-3">
          {[[t('manage.username'), auth?.username], [t('manage.password'), auth?.password]].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs font-medium text-muted">{label}</dt>
              <dd dir="ltr" className="mt-1 flex items-center gap-2 rounded-lg border border-line bg-subtle px-3 py-2">
                <span className="flex-1 break-all font-mono text-xs text-ink">{value}</span>
                <button type="button" className="shrink-0 rounded p-1 text-muted hover:bg-sand hover:text-ink" onClick={() => copy(value)} aria-label={t('manage.copy', { name: label })} title={t('manage.copy', { name: label })}>
                  <Copy size={14} aria-hidden="true" />
                </button>
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-body">{t('manage.credentialsNote')}</p>
        <p className="rounded-lg border border-amber-500/30 bg-amber-50 px-3 py-2.5 text-sm text-amber-700">{t('manage.pendingNote')}</p>
      </ModalBody>
      <ModalFooter>
        <button type="button" className={btn} onClick={onClose}><Check size={16} aria-hidden="true" /> {t('manage.savedThem')}</button>
      </ModalFooter>
    </Modal>
  )
}

export function EditAccessForm({ token, base, user, stores, reload, onClose }) {
  const { t } = useTranslation()
  const [run, error, busy] = useAction(reload)
  const [storeIds, setStoreIds] = useState(user.store_ids)
  // Inactive stores cannot be newly assigned, but an existing assignment to one may be kept.
  const choices = stores?.filter((s) => s.is_active || user.store_ids.includes(s.id)) ?? []

  async function submit(e) {
    e.preventDefault()
    if (await run(() => apiSend('PUT', `${base}/managers/${user.id}/stores`, token, { store_ids: storeIds }), t('manage.accessUpdated', { name: user.name }))) onClose()
  }

  return (
    <form onSubmit={submit}>
      <ModalBody>
        <StorePicker stores={choices} value={storeIds} onChange={setStoreIds} />
        {storeIds.length === 0 && <p className="text-xs text-muted">{t('manage.selectOneStore')}</p>}
        <Alert>{error}</Alert>
      </ModalBody>
      <Footer busy={busy} disabled={storeIds.length === 0} onClose={onClose}>{t('manage.saveChanges')}</Footer>
    </form>
  )
}

// Checkbox list of stores grouped by country, with search and select-all per country.
function StorePicker({ stores, value, onChange }) {
  const { t, i18n } = useTranslation()
  const [query, setQuery] = useState('')
  const groups = groupByCountry(stores, i18n.language)
    .map((g) => ({ ...g, stores: g.stores.filter((s) => matches(query, s.name, s.location, g.name)) }))
    .filter((g) => g.stores.length > 0)
  const set = (ids, on) => onChange(on ? [...new Set([...value, ...ids])] : value.filter((id) => !ids.includes(id)))
  const selected = stores.filter((s) => value.includes(s.id))

  return (
    <div>
      <div className="overflow-hidden rounded-lg border border-line">
        {stores.length > 6 && (
          <div className="border-b border-line p-2">
            <SearchInput value={query} onChange={setQuery} placeholder={t('manage.searchStores')} className="w-full" />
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
                  <input type="checkbox" className="accent-navy" checked={all} ref={(el) => { if (el) el.indeterminate = some && !all }} onChange={() => set(ids, !all)} aria-label={t('sensors.allOf', { name: g.name })} />
                  {g.name} <span className="font-normal">· {t('directory.storeCount', { count: ids.length })}</span>
                </label>
                {g.stores.map((s) => (
                  <label key={s.id} className="flex cursor-pointer items-center gap-2.5 py-2 pe-3 ps-8 text-sm text-ink hover:bg-subtle">
                    <input type="checkbox" className="accent-navy" checked={value.includes(s.id)} onChange={() => set([s.id], !value.includes(s.id))} />
                    <span className="min-w-0 flex-1 truncate">
                      {s.name}
                      {s.location && <span className="text-muted"> · {s.location}</span>}
                    </span>
                    {!s.is_active && <Badge>{t('directory.inactive')}</Badge>}
                  </label>
                ))}
              </div>
            )
          })}
          {groups.length === 0 && <p className="px-3 py-4 text-sm text-muted">{t('manage.noStoresMatch')}</p>}
        </div>
      </div>
      {selected.length > 0 && (
        <p className="mt-1.5 text-xs text-muted">
          {t('manage.selected')}: {selected.map((s) => `${s.name} (${countryName(s.country_code, i18n.language)})`).join(', ')}
        </p>
      )}
    </div>
  )
}

export function ChangePasswordForm({ token, base, user, onClose }) {
  const { t } = useTranslation()
  const [run, error, busy] = useAction(() => {})
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const mismatch = confirmPassword !== '' && password !== confirmPassword

  async function submit(e) {
    e.preventDefault()
    if (password !== confirmPassword) return
    if (await run(() => apiSend('PATCH', `${base}/managers/${user.id}/password`, token, { password }), t('manage.passwordChanged', { name: user.name }))) onClose()
  }

  return (
    <form onSubmit={submit}>
      <ModalBody>
        <Field label={t('manage.newPassword')} hint={t('manage.passwordHint')}>
          <input className={inputCls} required type="password" minLength={8} maxLength={128} autoFocus autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label={t('manage.confirmPassword')} hint={mismatch ? t('manage.passwordMismatch') : undefined}>
          <input className={inputCls} required type="password" minLength={8} maxLength={128} autoComplete="new-password" aria-invalid={mismatch} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} />
        </Field>
        <Alert>{error}</Alert>
      </ModalBody>
      <Footer busy={busy} disabled={password !== confirmPassword} onClose={onClose}>{t('manage.changePassword')}</Footer>
    </form>
  )
}

export function EditUserForm({ token, base, user, reload, onClose }) {
  const { t } = useTranslation()
  const [run, error, busy] = useAction(reload)
  const [form, setForm] = useState({ name: user.name, designation: user.designation ?? '', email: user.email })
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })
  async function submit(e) {
    e.preventDefault()
    if (await run(() => apiSend('PATCH', `${base}/managers/${user.id}`, token, form), t('manage.userUpdated', { name: form.name }))) onClose()
  }
  return (
    <form onSubmit={submit}>
      <ModalBody>
        <Field label={t('profile.name')}><input className={inputCls} required minLength={2} maxLength={255} autoFocus value={form.name} onChange={set('name')} /></Field>
        <Field label={t('profile.designation')}><input className={inputCls} maxLength={120} placeholder={t('manage.optional')} value={form.designation} onChange={set('designation')} /></Field>
        <Field label={t('profile.email')} hint={t('manage.emailHint')}><input className={inputCls} required type="email" maxLength={254} autoComplete="off" value={form.email} onChange={set('email')} /></Field>
        <Alert>{error}</Alert>
      </ModalBody>
      <Footer busy={busy} onClose={onClose}>{t('manage.saveChanges')}</Footer>
    </form>
  )
}

export function AddUserForm({ token, createPath, stores, defaultRole = 'org_admin', reload, onClose }) {
  const { t } = useTranslation()
  const [run, error, busy] = useAction(reload)
  const [form, setForm] = useState({ name: '', designation: '', email: '', password: '', role: defaultRole, store_ids: [] })
  const activeStores = stores?.filter((s) => s.is_active) ?? []
  const needsStore = form.role === 'store_user' && form.store_ids.length === 0
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value })

  async function submit(e) {
    e.preventDefault()
    if (needsStore) return
    const body = { ...form, store_ids: form.role === 'org_admin' ? [] : form.store_ids }
    if (await run(() => apiPost(createPath, token, body), t('manage.userAdded', { name: form.name }))) onClose()
  }

  return (
    <form onSubmit={submit}>
      <ModalBody>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium text-ink">{t('directory.role')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {['org_admin', 'store_user'].map((value) => (
              <label key={value} className={`flex cursor-pointer gap-3 rounded-lg border p-3 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-navy/20 ${form.role === value ? 'border-navy bg-navy/[0.03]' : 'border-line hover:bg-subtle'}`}>
                <input type="radio" name="role" value={value} checked={form.role === value} onChange={() => setForm({ ...form, role: value, store_ids: [] })} className="mt-0.5 accent-navy" />
                <span>
                  <span className="block text-sm font-medium text-ink">{t(`profile.roles.${value}`)}</span>
                  <span className="block text-xs text-muted">{t(`manage.roleHint.${value}`)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('profile.name')}><input className={inputCls} required minLength={2} maxLength={255} autoFocus value={form.name} onChange={set('name')} /></Field>
          <Field label={t('profile.designation')}><input className={inputCls} maxLength={120} placeholder={t('manage.optional')} value={form.designation} onChange={set('designation')} /></Field>
        </div>
        <Field label={t('profile.email')}><input className={inputCls} required type="email" autoComplete="off" value={form.email} onChange={set('email')} /></Field>
        <Field label={t('manage.initialPassword')} hint={t('manage.passwordHint')}>
          <input className={inputCls} required type="password" minLength={8} maxLength={128} autoComplete="new-password" value={form.password} onChange={set('password')} />
        </Field>
        {form.role === 'store_user' && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-ink">{t('manage.storeAccess')}</legend>
            {activeStores.length > 0 ? (
              <StorePicker stores={activeStores} value={form.store_ids} onChange={(ids) => setForm({ ...form, store_ids: ids })} />
            ) : (
              <p className="text-sm text-muted">{stores ? t('manage.addStoreFirst') : t('common.loading')}</p>
            )}
            {needsStore && activeStores.length > 0 && <p className="mt-1 text-xs text-muted">{t('manage.selectOneStore')}</p>}
          </fieldset>
        )}
        <Alert>{error}</Alert>
      </ModalBody>
      <Footer busy={busy} disabled={needsStore} onClose={onClose}>{t('manage.addUser')}</Footer>
    </form>
  )
}
