import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ChartNoAxesCombined, Cpu, Eye, Pencil, Plus, Power, Store, Trash2, Users } from 'lucide-react'
import { apiSend } from '../api'
import { StoreManagersForm, StoreModal } from '../components/management/forms'
import useSensorActions from '../components/management/useSensorActions'
import { formatInstant } from '../components/org-overview/format'
import { useAction, useLoad } from '../components/platform-admin/admin'
import {
  Alert, Avatar, Badge, Card, ConfirmDialog, EmptyState, Menu, Modal, PageHeader, SearchInput, SkeletonRows, Table, Toaster,
  btn, btnSecondary, selectCls, td,
} from '../components/platform-admin/ui'
import { countryName } from '../utils/hierarchy'
import { groupLocations } from '../utils/orgOverview'
import { sensorOperation } from '../utils/sensorOperation'

const BASE = '/organization'
const EMPTY = []

// Org admins only: the organization's stores with their managers and sensors. onNavigate opens another page.
export default function OrgStores({ token, onNavigate }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language
  const [directory, reloadDirectory, directoryError] = useLoad('/account/directory', token)
  const [sensorData, reloadSensors, sensorError] = useLoad('/sensors/', token)
  const reload = () => { reloadDirectory(); reloadSensors() }
  const [run, error] = useAction(reload)
  const [openId, setOpenId] = useState(null)
  const [query, setQuery] = useState('')
  const [place, setPlace] = useState('') // a country code or a location key
  const [status, setStatus] = useState('all')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState(null)
  const [assigning, setAssigning] = useState(null)
  const [confirm, setConfirm] = useState(null)

  const stores = directory?.stores ?? EMPTY
  const users = directory?.users ?? EMPTY
  const sensors = sensorData ?? EMPTY
  const managersOf = (s) => users.filter((u) => u.store_ids.includes(s.id))
  const sensorsOf = (s) => sensors.filter((x) => x.store_id === s.id)
  const countries = groupLocations(stores, locale)
  const group = countries.flatMap((c) => [c, ...c.malls]).find((g) => g.key === place)
  const q = query.trim().toLowerCase()
  const rows = (group?.stores ?? countries.flatMap((c) => c.stores)).filter((s) => (status === 'all' || s.is_active === (status === 'active'))
    && (!q || [s.name, s.location, ...managersOf(s).map((u) => u.name)].some((v) => v?.toLowerCase().includes(q))))
  const open = stores.find((s) => s.id === openId)

  const toggle = (s) => {
    const send = () => run(() => apiSend('PATCH', `${BASE}/stores/${s.id}/status`, token, { is_active: !s.is_active }), t(s.is_active ? 'manage.storeDeactivated' : 'manage.storeActivated', { name: s.name }))
    if (!s.is_active) return send()
    setConfirm({ title: t('manage.deactivateNamed', { name: s.name }), message: t('manage.deactivateStoreHint'), confirmLabel: t('manage.deactivate'), danger: true, onConfirm: send })
  }
  const remove = (s) => setConfirm({
    title: t('manage.deleteNamed', { name: s.name }), message: t('manage.deleteStoreHint'), confirmLabel: t('manage.delete'), danger: true,
    onConfirm: async () => { if (await run(() => apiSend('DELETE', `${BASE}/stores/${s.id}`, token), t('manage.deleted', { name: s.name }))) setOpenId(null) },
  })
  const menuFor = (s) => [
    { label: t('common.edit'), icon: Pencil, onSelect: () => setEditing(s) },
    { label: t('manage.assignManagers'), icon: Users, onSelect: () => setAssigning(s) },
    { label: t('manage.viewAnalytics'), icon: ChartNoAxesCombined, onSelect: () => onNavigate('Analytics', { storeId: s.id }) },
    { label: t(s.is_active ? 'manage.deactivate' : 'manage.activate'), icon: Power, divider: true, onSelect: () => toggle(s) },
    { label: t('manage.delete'), icon: Trash2, danger: true, onSelect: () => remove(s) },
  ]
  const loadError = directoryError || sensorError

  return (
    <div className="space-y-6">
      {open ? (
        <StoreDetail key={open.id} {...{ token, store: open, stores, reload, menuFor, onNavigate }} managers={managersOf(open)} sensors={sensorsOf(open)} error={error || loadError} onAssign={() => setAssigning(open)} onBack={() => setOpenId(null)} />
      ) : (
        <>
          <PageHeader title={t('common.stores')} description={t('manage.storesSubtitle')} actions={<button className={btn} onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" /> {t('manage.addStore')}</button>} />
          <Alert>{error || loadError}</Alert>
          <Card>
            <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
              <SearchInput value={query} onChange={setQuery} placeholder={t('manage.searchStoreList')} />
              <select className={`${selectCls} max-w-60`} value={place} onChange={(e) => setPlace(e.target.value)} aria-label={t('org.location')}>
                <option value="">{t('sensors.allLocations')}</option>
                {countries.map((c) => (
                  <optgroup key={c.key} label={c.name}>
                    <option value={c.key}>{t('sensors.allOf', { name: c.name })}</option>
                    {c.malls.map((m) => <option key={m.key} value={m.key}>{m.name || t('directory.noLocation')}</option>)}
                  </optgroup>
                ))}
              </select>
              <select className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('directory.status')}>
                {['all', 'active', 'inactive'].map((v) => <option key={v} value={v}>{t(v === 'all' ? 'directory.allStatuses' : `directory.${v}`)}</option>)}
              </select>
            </div>
            {directory && stores.length === 0 ? (
              <EmptyState icon={Store} title={t('directory.noStores')} description={t('manage.noStoresHint')} />
            ) : (
              <Table head={[t('sensors.store'), t('org.location'), t('manage.managers'), t('common.sensors'), t('directory.status'), { label: <span className="sr-only">{t('directory.actions')}</span>, className: 'sticky end-0 w-12 bg-subtle' }]}>
                {!directory && !loadError && <SkeletonRows cols={6} />}
                {rows.map((s) => {
                  const own = sensorsOf(s)
                  const names = managersOf(s).map((u) => u.name)
                  return (
                    <tr key={s.id} className="transition-colors hover:bg-subtle">
                      <td className={td}><button type="button" className="text-start font-medium text-ink hover:underline" onClick={() => setOpenId(s.id)}><bdi>{s.name}</bdi></button></td>
                      <td className={`${td} text-body`}><bdi>{s.location?.trim() || t('directory.noLocation')}</bdi><span className="block text-xs text-muted">{countryName(s.country_code, locale)}</span></td>
                      <td className={td}>{names.length ? <span className="line-clamp-2 max-w-56 text-body" title={names.join(', ')}>{names.join(', ')}</span> : <Badge tone="warning">{t('manage.noManager')}</Badge>}</td>
                      <td className={`${td} whitespace-nowrap text-body`}>{sensorData && t('manage.operationalOf', { n: own.filter((x) => sensorOperation(x, s).key === 'active').length, total: own.length })}</td>
                      <td className={td}><Badge tone={s.is_active ? 'success' : 'neutral'}>{t(s.is_active ? 'directory.active' : 'directory.inactive')}</Badge></td>
                      <td className={`${td} sticky end-0 bg-surface text-end`}><Menu label={t('directory.actionsFor', { name: s.name })} items={[{ label: t('manage.viewDetails'), icon: Eye, onSelect: () => setOpenId(s.id) }, ...menuFor(s)]} /></td>
                    </tr>
                  )
                })}
                {directory && rows.length === 0 && <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-muted">{t('manage.noStoresMatch')}</td></tr>}
              </Table>
            )}
          </Card>
        </>
      )}
      <StoreModal open={adding} onClose={() => setAdding(false)} token={token} base={BASE} createPath={`${BASE}/stores`} stores={stores} users={users} reload={reload} onSaved={setOpenId} />
      <StoreModal open={!!editing} store={editing} onClose={() => setEditing(null)} token={token} base={BASE} stores={stores} reload={reload} />
      <Modal open={!!assigning} onClose={() => setAssigning(null)} title={t('manage.managersOf', { name: assigning?.name })} description={t('manage.managersHint')}>
        {assigning && <StoreManagersForm token={token} base={BASE} store={assigning} users={users} reload={reload} onClose={() => setAssigning(null)} />}
      </Modal>
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
      <Toaster />
    </div>
  )
}

function StoreDetail({ token, store, stores, managers, sensors, error, reload, menuFor, onNavigate, onAssign, onBack }) {
  const { t, i18n } = useTranslation()
  const actions = useSensorActions({ token, stores, store, reload })
  return (
    <>
      <button type="button" onClick={onBack} className="inline-flex items-center gap-2 text-sm font-medium text-muted hover:text-ink"><ArrowLeft size={16} className="rtl:rotate-180" aria-hidden="true" /> {t('manage.allStores')}</button>
      <PageHeader
        title={store.name}
        description={`${store.location?.trim() || t('directory.noLocation')} · ${countryName(store.country_code, i18n.language)}`}
        actions={<>
          <Badge tone={store.is_active ? 'success' : 'neutral'}>{t(store.is_active ? 'directory.active' : 'directory.inactive')}</Badge>
          <button className={btnSecondary} onClick={() => onNavigate('Analytics', { storeId: store.id })}><ChartNoAxesCombined size={16} aria-hidden="true" /> {t('manage.viewAnalytics')}</button>
          <Menu label={t('directory.actionsFor', { name: store.name })} items={menuFor(store)} />
        </>}
      />
      <Alert>{error || actions.error}</Alert>
      <Card title={t('common.sensors')} description={t('manage.licenseRule')} actions={<button className={btn} disabled={!store.is_active} onClick={actions.add}><Plus size={16} aria-hidden="true" /> {t('manage.addSensor')}</button>}>
        {sensors.length === 0 ? <EmptyState icon={Cpu} title={t('manage.noSensors')} /> : (
          <Table head={[t('common.sensor'), t('manage.operation'), t('sensors.license'), t('manage.connection'), t('sensors.lastCount'), { label: <span className="sr-only">{t('directory.actions')}</span>, className: 'sticky end-0 w-12 bg-subtle' }]}>
            {sensors.map((s) => {
              const op = sensorOperation(s, store)
              return (
                <tr key={s.id}>
                  <td className={td}>
                    <button type="button" className="text-start font-medium text-ink hover:underline" onClick={() => onNavigate('Sensors', { sensorId: s.id })}><bdi>{s.name}</bdi></button>
                    <p className="font-mono text-xs text-muted"><bdi>{s.serial_number}</bdi></p>
                  </td>
                  <td className={td}><Badge tone={op.tone}>{t(`manage.state.${op.key}`)}</Badge>{op.key !== 'active' && <p className="mt-0.5 max-w-56 text-xs text-muted">{t(`manage.why.${op.key}`)}</p>}</td>
                  <td className={`${td} whitespace-nowrap text-body`}>{t(`sensors.licenseStatus.${s.license_status}`)}{s.license_end_date && <bdi dir="ltr" className="block text-xs tabular-nums text-muted">{s.license_end_date}</bdi>}</td>
                  <td className={td}><Badge tone={s.status === 'online' ? 'success' : 'neutral'}>{t(s.status === 'online' ? 'sensors.online' : 'sensors.offline')}</Badge></td>
                  <td className={`${td} whitespace-nowrap text-body`}>{s.last_reading_at ? formatInstant(s.last_reading_at) : t('sensors.never')}</td>
                  <td className={`${td} sticky end-0 bg-surface text-end`}><Menu label={t('directory.actionsFor', { name: s.name })} items={actions.menuFor(s)} /></td>
                </tr>
              )
            })}
          </Table>
        )}
      </Card>
      <Card title={t('manage.managers')} actions={<button className={btnSecondary} onClick={onAssign}><Users size={16} aria-hidden="true" /> {t('manage.assignManagers')}</button>}>
        {managers.length === 0 ? <EmptyState icon={Users} title={t('manage.noManager')} /> : (
          <ul className="divide-y divide-line">
            {managers.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 px-5 py-3 text-sm">
                <Avatar name={u.name} />
                <span className="min-w-0 flex-1"><span className="block font-medium text-ink">{u.name}</span><span className="block truncate text-muted">{u.email}</span></span>
                <Badge tone={u.is_active ? 'success' : 'neutral'}>{t(u.is_active ? 'directory.active' : 'directory.inactive')}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
      {actions.dialogs}
    </>
  )
}
