import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiFetch } from '../api'
import useStores from '../hooks/useStores'
import useSensors from '../hooks/useSensors'

const LICENSE_STYLE = {
  active: { text: 'text-emerald-700', bar: 'bg-emerald-600' },
  expiring_soon: { text: 'text-amber-700', bar: 'bg-amber-500' },
  expired: { text: 'text-red-900', bar: 'bg-red-900' },
}
const PAGE_SIZE = 50

function Field({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="mt-1 text-sm text-ink">{children || '—'}</dd>
    </div>
  )
}

function LicenseBar({ license }) {
  const { t } = useTranslation()
  if (license.status === 'none') return <p className="text-sm text-muted">{t('profile.noLicense')}</p>
  const style = LICENSE_STYLE[license.status]
  return (
    <div>
      <div className="mb-2 flex items-end justify-between gap-3">
        <p className="text-xs text-muted">
          <bdi dir="ltr">{license.start_date} → {license.end_date}</bdi>
        </p>
        <p className={`text-sm font-semibold ${style.text}`}>{t(`profile.license.${license.status}`)}</p>
      </div>
      <div
        className="h-3 w-full overflow-hidden rounded-full bg-sand"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={license.percent}
        aria-label={t('profile.licenseDuration')}
      >
        <div className={`h-full rounded-full ${style.bar}`} style={{ width: `${license.percent}%` }} />
      </div>
      <p className="mt-1 text-xs tabular-nums text-muted">{t('profile.elapsed', { percent: license.percent })}</p>
    </div>
  )
}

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

function ActivityLogs({ token }) {
  const { t, i18n } = useTranslation()
  const { stores } = useStores(token)
  const { sensors } = useSensors(token)
  const [offset, setOffset] = useState(0)
  const [state, setState] = useState({ data: null, error: '' })

  useEffect(() => {
    const controller = new AbortController()
    apiFetch(`/account/activity-logs?limit=${PAGE_SIZE}&offset=${offset}`, token, { signal: controller.signal })
      .then((data) => setState({ data, error: '' }))
      .catch((err) => err.name !== 'AbortError' && setState({ data: null, error: err.message }))
    return () => controller.abort()
  }, [token, offset])

  const nameOf = (list) => (id) => list.find((x) => x.id === id)?.name ?? `#${id}`
  const { data, error } = state
  const fmt = new Intl.DateTimeFormat(i18n.language === 'ar' ? 'ar' : 'en-GB', { dateStyle: 'medium', timeStyle: 'medium' })

  return (
    <section className="card">
      <h3 className="text-base font-semibold text-ink">{t('profile.activityLogs')}</h3>
      <p className="mt-1 text-sm text-muted">{t('profile.activityLogsHint')}</p>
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

export default function Profile({ token }) {
  const { t } = useTranslation()
  const [state, setState] = useState({ profile: null, error: '' })

  useEffect(() => {
    const controller = new AbortController()
    apiFetch('/account/profile', token, { signal: controller.signal })
      .then((profile) => setState({ profile, error: '' }))
      .catch((err) => err.name !== 'AbortError' && setState({ profile: null, error: err.message }))
    return () => controller.abort()
  }, [token])

  const { profile: p, error } = state
  if (error) return <p className="text-sm text-terracotta-dark">{error}</p>
  if (!p) return <p className="text-sm text-muted">{t('common.loading')}</p>

  return (
    <div className="space-y-6">
      <section className="card">
        <div className="flex items-center gap-4">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-sand text-xl font-semibold text-navy" aria-hidden="true">
            {p.name?.[0]?.toUpperCase()}
          </span>
          <div className="min-w-0">
            <h3 className="truncate text-lg font-semibold text-ink">{p.name}</h3>
            <p className="text-sm text-muted">{p.designation || t(`profile.roles.${p.role}`, p.role)}</p>
          </div>
        </div>

        <dl className="mt-6 grid gap-5 sm:grid-cols-2">
          <Field label={t('profile.name')}>{p.name}</Field>
          <Field label={t('profile.designation')}>{p.designation}</Field>
          <Field label={t('profile.email')}><bdi dir="ltr">{p.email}</bdi></Field>
          <Field label={t('profile.organization')}>{p.organization}</Field>
          <Field label={t('profile.orgAdmin')}>{p.organization_admins.join(', ')}</Field>
          <Field label={t('profile.access')}>
            <span className="font-medium">{t(`profile.roles.${p.role}`, p.role)}</span>
            {' · '}
            {p.access.all_stores ? t('profile.allStoresAccess') : p.access.stores.join(', ') || t('profile.noStores')}
            {p.access.can_view_activity_logs && <span className="block text-xs text-muted">{t('profile.canViewLogs')}</span>}
          </Field>
        </dl>

        <div className="mt-6 border-t border-line pt-5">
          <p className="mb-3 text-xs font-medium text-muted">{t('profile.licenseDuration')}</p>
          <LicenseBar license={p.license} />
        </div>
      </section>

      {p.access.can_view_activity_logs && <ActivityLogs token={token} />}
    </div>
  )
}
