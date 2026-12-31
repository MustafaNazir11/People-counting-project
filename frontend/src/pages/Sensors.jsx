import { useMemo, useState } from 'react'
import {
  AlertCircle,
  Camera,
  ChevronRight,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { apiSend } from '../api'
import { arNum } from '../utils/arNum'
import SensorDetails from '../components/sensors/SensorDetails'
import useSensorDetails from '../hooks/useSensorDetails'
import useSensors from '../hooks/useSensors'
import useStores from '../hooks/useStores'
import { countryName } from '../utils/hierarchy'
import { countsDelayed, groupLocations } from '../utils/orgOverview'
import { formatInstant } from '../components/org-overview/format'
import { sensorOperation } from '../utils/sensorOperation'
import useSensorActions from '../components/management/useSensorActions'
import { Alert, Badge, Menu, Toaster, btn } from '../components/platform-admin/ui'

function StatusBadge({ status }) {
  const { t } = useTranslation()
  const normalizedStatus = String(status || '').toLowerCase()
  const online = normalizedStatus === 'online'
  const offline = normalizedStatus === 'offline'

  return (
    <span className={`inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-xs font-semibold ${
      online ? 'bg-emerald-50 text-emerald-700' : offline ? 'bg-slate-100 text-slate-600' : 'bg-amber-50 text-amber-700'
    }`}>
      <span className={`h-1.5 w-1.5 rounded-full ${online ? 'bg-emerald-500' : offline ? 'bg-slate-400' : 'bg-amber-500'}`} />
      {online ? t('sensors.online') : offline ? t('sensors.offline') : t('sensors.statusUnavailable')}
    </span>
  )
}

const LICENSE_COLOR = { active: 'text-emerald-700', expiring_soon: 'text-amber-700', expired: 'text-red-700', scheduled: 'text-slate-700', none: 'text-slate-500' }

// Org admins only: the sensor's license and, once it needs renewing, the request to the platform admin.
function SensorLicense({ sensor, token, onRequested }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { license_status: status, license_end_date: end, license_request: request } = sensor

  async function send() {
    setBusy(true)
    setError('')
    try {
      await apiSend('POST', `/sensors/${sensor.id}/license-request`, token)
      onRequested()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="border-t border-slate-100 px-5 py-3 text-xs">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <p className="text-slate-500">
          {t('sensors.license')}: <span className={`font-semibold ${LICENSE_COLOR[status]}`}>{t(`sensors.licenseStatus.${status}`)}</span>
          {end && <> · <bdi dir="ltr" className="tabular-nums">{end}</bdi></>}
        </p>
        {request === 'pending' ? (
          <span className="font-medium text-slate-600">{t('sensors.renewalPending')}</span>
        ) : !['active', 'scheduled'].includes(status) && (
          <button type="button" onClick={send} disabled={busy} aria-label={t(end ? 'sensors.requestRenewalFor' : 'manage.requestLicenseFor', { name: sensor.name })} className="rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60">
            {t(end ? 'sensors.requestRenewal' : 'manage.requestLicense')}
          </button>
        )}
      </div>
      {request === 'declined' && status !== 'active' && <p className="mt-1 text-amber-700">{t('sensors.renewalDeclined')}</p>}
      {error && <p role="alert" className="mt-1 text-red-700">{error}</p>}
    </div>
  )
}

// Org admins only: whether the sensor may count, why not, and what can be done with it.
function SensorOperation({ sensor, actions }) {
  const { t } = useTranslation()
  const op = sensorOperation(sensor, sensor.store)
  return (
    <div className="flex items-start justify-between gap-2 border-t border-slate-100 px-5 py-3">
      <div className="min-w-0">
        <Badge tone={op.tone}>{t(`manage.state.${op.key}`)}</Badge>
        {op.key !== 'active' && <p className="mt-1 text-xs text-slate-500">{t(`manage.why.${op.key}`)}</p>}
      </div>
      <Menu label={t('directory.actionsFor', { name: sensor.name })} items={actions.menuFor(sensor)} />
    </div>
  )
}

function SensorCard({ sensor, onSelect, children }) {
  const { t, i18n } = useTranslation()
  const { store } = sensor
  const time = (value) => (value ? formatInstant(value) : t('sensors.never'))
  return (
    <div className="flex flex-col rounded-xl border border-slate-200 bg-white transition hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md">
    <button
      type="button"
      onClick={onSelect}
      className="group flex-1 rounded-xl p-5 text-start focus:outline-none focus:ring-2 focus:ring-slate-300"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="rounded-lg bg-slate-100 p-3 text-slate-600 transition group-hover:bg-slate-900 group-hover:text-white">
            <Camera size={20} />
          </span>
          <div className="min-w-0">
            <h2 className="truncate font-semibold text-slate-900">{sensor.name || `${t('sensors.title')} ${sensor.id}`}</h2>
            <p className="mt-1 text-xs text-slate-500">{t('sensors.sensorId')} {sensor.id}</p>
          </div>
        </div>
        <ChevronRight size={18} className="mt-1 shrink-0 text-slate-400 transition group-hover:text-slate-700 rtl:rotate-180" />
      </div>
      <div className="mt-5 border-t border-slate-100 pt-4 text-sm">
        <p className="truncate font-medium text-slate-700"><bdi>{store?.name ?? `${t('sensors.store')} ${sensor.store_id ?? t('sensors.notAssigned')}`}</bdi></p>
        {store && <p className="mt-0.5 truncate text-xs text-slate-500"><bdi>{store.location?.trim() || t('directory.noLocation')}</bdi> · {countryName(store.country_code, i18n.language)}</p>}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <StatusBadge status={sensor.status} />
        {sensor.delayed && <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-700">{t('sensors.countsDelayed')}</span>}
      </div>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs text-slate-500">
        <dt>{t('sensors.lastSeen')}</dt><dd className="text-end tabular-nums text-slate-700">{time(sensor.last_seen_at)}</dd>
        <dt>{t('sensors.lastCount')}</dt><dd className="text-end tabular-nums text-slate-700">{time(sensor.last_reading_at)}</dd>
      </dl>
      <p className="mt-3 text-xs text-slate-400">{t('sensors.viewSensorInfo')}</p>
    </button>
    {children}
    </div>
  )
}

export default function Sensors({ token, canManage = false, initialSensorId = null }) {
  const { t, i18n } = useTranslation()
  const {
    sensors: rawSensors,
    loading,
    error,
    refresh: refreshSensors,
  } = useSensors(token)
  const { stores } = useStores(token)
  const actions = useSensorActions({ token, stores, reload: refreshSensors })
  const countries = useMemo(() => groupLocations(stores, i18n.language), [stores, i18n.language])
  // Judged when the list arrives, like the server's own online/offline status.
  const sensors = useMemo(() => {
    const now = new Date().getTime()
    const byId = new Map(stores.map((s) => [s.id, s]))
    return rawSensors.map((s) => ({ ...s, store: byId.get(s.store_id), delayed: countsDelayed(s, now) }))
  }, [rawSensors, stores])
  const [search, setSearch] = useState('')
  const [place, setPlace] = useState('') // a country code or a location key
  const [statusFilter, setStatusFilter] = useState('all')
  const [selectedId, setSelectedId] = useState(initialSensorId)

  const filteredSensors = useMemo(() => {
    const query = search.trim().toLowerCase()
    const group = countries.flatMap((c) => [c, ...c.malls]).find((g) => g.key === place)
    const inPlace = group && new Set(group.stores.map((s) => s.id))
    return sensors.filter((sensor) => {
      const matchesText = !query ||
        String(sensor.name || '').toLowerCase().includes(query) ||
        String(sensor.id).includes(query) ||
        [sensor.store?.name, sensor.store?.location].some((v) => v?.toLowerCase().includes(query))
      const matchesStatus = statusFilter === 'all' ||
        (statusFilter === 'delayed' ? sensor.delayed : statusFilter === 'stopped' ? sensorOperation(sensor, sensor.store).key !== 'active' : String(sensor.status || '').toLowerCase() === statusFilter)
      return matchesText && matchesStatus && (!inPlace || inPlace.has(sensor.store_id))
    })
  }, [sensors, countries, place, search, statusFilter])

  const selectedSensor = sensors.find((sensor) => String(sensor.id) === String(selectedId))
  const {
    details,
    loading: detailsLoading,
    error: detailsError,
    refresh: refreshDetails,
  } = useSensorDetails(selectedSensor?.id, token)

  if (selectedSensor) {
    return (
      <SensorDetails
        sensor={selectedSensor}
        details={details}
        loading={detailsLoading}
        error={detailsError}
        onBack={() => setSelectedId(null)}
        onRefresh={refreshDetails}
        showLicense={canManage}
      />
    )
  }

  const onlineCount = sensors.filter(
    (sensor) => String(sensor.status || '').toLowerCase() === 'online',
  ).length

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-slate-500">{t('sensors.deviceManagement')}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">{t('sensors.title')}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {t('sensors.subtitle')}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-2.5">
            <p className="text-xs text-slate-500">{t('sensors.registered')}</p>
            <p className="mt-0.5 text-lg font-semibold text-slate-900">
              {arNum(sensors.length)}
              <span className="ms-2 text-xs font-medium text-emerald-700">{arNum(onlineCount)} {t('sensors.online')}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={refreshSensors}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-wait disabled:opacity-60"
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            {loading ? t('sensors.refreshing') : t('sensors.refresh')}
          </button>
          {canManage && <button type="button" className={btn} onClick={actions.add}><Plus size={16} aria-hidden="true" /> {t('manage.addSensor')}</button>}
        </div>
      </header>

      <div className="flex flex-wrap gap-3">
        <label className="relative min-w-[220px] flex-1">
          <Search size={17} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <span className="sr-only">{t('common.search')}</span>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('sensors.searchPlaceholder')}
            className="w-full rounded-lg border border-slate-200 bg-white py-2.5 ps-9 pe-3 text-sm outline-none transition placeholder:text-slate-400 focus:border-slate-400 focus:ring-2 focus:ring-slate-100"
          />
        </label>
        <label>
          <span className="sr-only">{t('common.filters')}</span>
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
            className="h-full min-h-10 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100"
          >
            <option value="all">{t('sensors.allStatuses')}</option>
            <option value="online">{t('sensors.online')}</option>
            <option value="offline">{t('sensors.offline')}</option>
            <option value="delayed">{t('sensors.countsDelayed')}</option>
            {canManage && <option value="stopped">{t('manage.notCounting')}</option>}
          </select>
        </label>
        <label>
          <span className="sr-only">{t('org.location')}</span>
          <select
            value={place}
            onChange={(event) => setPlace(event.target.value)}
            className="h-full min-h-10 max-w-60 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100"
          >
            <option value="">{t('sensors.allLocations')}</option>
            {countries.map((c) => (
              <optgroup key={c.key} label={c.name}>
                <option value={c.key}>{t('sensors.allOf', { name: c.name })}</option>
                {c.malls.map((m) => <option key={m.key} value={m.key}>{m.name || t('directory.noLocation')}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
      </div>

      <Alert>{actions.error}</Alert>
      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <span className="inline-flex items-center gap-2"><AlertCircle size={17} /> {error}</span>
          <button type="button" onClick={refreshSensors} className="font-semibold underline underline-offset-2">
            {t('common.retry')}
          </button>
        </div>
      )}

      {loading && sensors.length === 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          {t('sensors.loadingSensors')}
        </div>
      )}

      {!loading && !error && sensors.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
          <span className="mx-auto inline-flex rounded-xl bg-slate-100 p-3 text-slate-500"><Camera size={22} /></span>
          <h2 className="mt-4 font-semibold text-slate-900">{t('sensors.noSensorsRegistered')}</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
            {t('sensors.noSensorsDesc')}
          </p>
        </div>
      )}

      {sensors.length > 0 && filteredSensors.length === 0 && (
        <p className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-500">
          {t('sensors.noSensorsMatch')}
        </p>
      )}

      {filteredSensors.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {filteredSensors.map((sensor) => (
            <SensorCard
              key={sensor.id}
              sensor={sensor}
              onSelect={() => setSelectedId(sensor.id)}
            >
              {canManage && <SensorOperation sensor={sensor} actions={actions} />}
              {canManage && <SensorLicense sensor={sensor} token={token} onRequested={refreshSensors} />}
            </SensorCard>
          ))}
        </div>
      )}
      {canManage && <>{actions.dialogs}<Toaster /></>}
    </div>
  )
}
