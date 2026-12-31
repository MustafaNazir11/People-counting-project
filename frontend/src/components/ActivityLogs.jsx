import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiFetch } from '../api'
import { selectCls } from './platform-admin/ui'

const PAGE_SIZE = 50
const AUDIT_KEYS = new Set(['actor', 'actor_id', 'actor_role', 'resource_type', 'resource_id'])

function describe(log, t, storeName, sensorName) {
  const d = log.details || {}
  const range = (x) => (x.start_date ? `${x.start_date} → ${x.end_date}` : '')
  const scope = (x) => [
    x.store_ids?.length ? x.store_ids.map(storeName).join(', ') : t('common.allStores'),
    x.sensor_ids?.length ? x.sensor_ids.map(sensorName).join(', ') : null,
    x.line_keys?.length ? t('profile.lines', { n: x.line_keys.length }) : null,
    x.zone_keys?.length ? t('profile.zones', { n: x.zone_keys.length }) : null,
  ].filter(Boolean).join(' · ')
  if (log.action === 'login') return ''
  if (log.action === 'login_failed') return t(`profile.loginFailure.${d.reason}`, d.reason || '')
  if (d.resource_type) {
    // shortcut: field names are shown raw; translate them if org admins find the admin entries hard to read.
    const show = (v) => (v && typeof v === 'object' ? JSON.stringify(v) : String(v))
    const meta = Object.entries(d).filter(([k]) => !AUDIT_KEYS.has(k)).map(([k, v]) => `${k}: ${show(v)}`)
    return [`${d.resource_type} #${d.resource_id}`, ...meta].join(' · ')
  }
  if (log.action === 'comparison_run') {
    return Object.entries(d.sides || {})
      .map(([side, s]) => `${side.toUpperCase()}: ${s.label || scope(s)} (${range(s)})`)
      .join(' | ')
  }
  return [
    d.report_name,
    range(d),
    scope(d),
    d.metrics?.length ? t('profile.metrics', { list: d.metrics.join(', ') }) : null,
    d.format?.toUpperCase(),
    d.recipients?.length ? t('profile.sentTo', { list: d.recipients.join(', ') }) : null,
  ].filter(Boolean).join(' · ')
}

// path: the log endpoint, optionally with a query. users: [{ id, name }] adds a user filter.
export default function ActivityLogs({ token, path, title, hint, stores = [], sensors = [], users = [] }) {
  const { t, i18n } = useTranslation()
  const [offset, setOffset] = useState(0)
  const [filter, setFilter] = useState({ user_id: '', action: '' })
  const [state, setState] = useState({ data: null, error: '' })

  useEffect(() => {
    const controller = new AbortController()
    const params = new URLSearchParams({ limit: PAGE_SIZE, offset })
    for (const [k, v] of Object.entries(filter)) if (v) params.set(k, v)
    apiFetch(`${path}${path.includes('?') ? '&' : '?'}${params}`, token, { signal: controller.signal })
      .then((data) => setState({ data, error: '' }))
      .catch((err) => err.name !== 'AbortError' && setState({ data: null, error: err.message }))
    return () => controller.abort()
  }, [token, path, offset, filter])

  const choose = (key) => (e) => { setFilter({ ...filter, [key]: e.target.value }); setOffset(0) }
  const nameOf = (list) => (id) => list.find((x) => x.id === id)?.name ?? `#${id}`
  const { data, error } = state
  const fmt = new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar' : 'en-GB', { dateStyle: 'medium', timeStyle: 'medium' })

  return (
    <section className="card">
      <h3 className="text-base font-semibold text-ink">{title}</h3>
      <p className="mt-1 text-sm text-muted">{hint}</p>
      <div className="mt-4 flex flex-wrap gap-2">
        {users.length > 0 && (
          <select className={selectCls} aria-label={t('profile.user')} value={filter.user_id} onChange={choose('user_id')}>
            <option value="">{t('profile.everyone')}</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        )}
        <select className={selectCls} aria-label={t('profile.action')} value={filter.action} onChange={choose('action')}>
          <option value="">{t('profile.allActions')}</option>
          {Object.entries(t('profile.actions', { returnObjects: true })).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </div>
      {error && <p className="mt-4 text-sm text-terracotta-dark">{error}</p>}
      {data && data.logs.length === 0 && <p className="mt-4 text-sm text-muted">{t('profile.noLogs')}</p>}
      {data?.logs.length > 0 && (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-start text-xs text-muted">
              <tr>
                <th className="px-3 py-2 text-start font-medium">{t('profile.time')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('profile.user')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('profile.action')}</th>
                <th className="px-3 py-2 text-start font-medium">{t('profile.details')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data.logs.map((log) => (
                <tr key={log.id} className="align-top">
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-body">{fmt.format(new Date(log.created_at))}</td>
                  <td className="px-3 py-2">
                    <p className="font-medium text-ink">{log.user_name || (log.details?.actor === 'platform_admin' ? t('profile.platformAdmin') : t('profile.deletedUser'))}</p>
                    <p className="text-xs text-muted">{log.user_email}</p>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 text-body">{t(`profile.actions.${log.action}`, log.action)}</td>
                  <td className="px-3 py-2 text-xs text-body">
                    <bdi>{describe(log, t, nameOf(stores), nameOf(sensors)) || '—'}</bdi>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.total > PAGE_SIZE && (
        <div className="mt-4 flex items-center justify-between text-sm">
          <button className="rounded-full border border-line px-4 py-1.5 disabled:opacity-40" disabled={offset === 0} onClick={() => setOffset(offset - PAGE_SIZE)}>
            {t('profile.newer')}
          </button>
          <span className="tabular-nums text-muted">{offset + 1}–{Math.min(offset + PAGE_SIZE, data.total)} / {data.total}</span>
          <button className="rounded-full border border-line px-4 py-1.5 disabled:opacity-40" disabled={offset + PAGE_SIZE >= data.total} onClick={() => setOffset(offset + PAGE_SIZE)}>
            {t('profile.older')}
          </button>
        </div>
      )}
    </section>
  )
}
