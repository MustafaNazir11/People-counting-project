import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiFetch } from '../api'
import useStores from '../hooks/useStores'
import useSensors from '../hooks/useSensors'
import ActivityLogs from '../components/ActivityLogs'

function Field({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="mt-1 text-sm text-ink">{children || '—'}</dd>
    </div>
  )
}

// The organization's log, with its own names for stores, sensors and users.
function OrgActivityLogs({ token, email }) {
  const { t } = useTranslation()
  const { stores } = useStores(token)
  const { sensors } = useSensors(token)
  const [users, setUsers] = useState([])

  useEffect(() => {
    const controller = new AbortController()
    // Without the directory only the user filter is missing; the log itself still loads.
    apiFetch('/account/directory', token, { signal: controller.signal })
      .then((data) => setUsers(data.users.map((u) => ({ id: u.id, name: u.email === email ? t('profile.myActivity') : u.name, own: u.email === email })).sort((a, b) => b.own - a.own)))
      .catch(() => {})
    return () => controller.abort()
  }, [token, email, t])

  return <ActivityLogs token={token} path="/account/activity-logs" title={t('profile.activityLogs')} hint={t('profile.activityLogsHint')} stores={stores} sensors={sensors} users={users} />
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

        {(p.service_provider.name || p.service_provider.email) && (
          <dl className="mt-6 border-t border-line pt-5">
            <Field label={t('profile.serviceProvider')}>
              {p.service_provider.name}
              {p.service_provider.email && <a className="block text-blue hover:underline" href={`mailto:${p.service_provider.email}`}><bdi dir="ltr">{p.service_provider.email}</bdi></a>}
            </Field>
          </dl>
        )}
      </section>

      {p.access.can_view_activity_logs && <OrgActivityLogs token={token} email={p.email} />}
    </div>
  )
}
