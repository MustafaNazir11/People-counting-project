import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { Badge, Card } from '../platform-admin/ui'
import DataTable from './DataTable'
import { formatLocalTime } from './format'

const TONE = { online: 'success', delayed: 'warning', offline: 'danger', unknown: 'neutral' }
const SEVERITY = { offline: 3, delayed: 2, unknown: 1, online: 0 }

// rows: { key, id, name, store, storeId, country, state, latest }. latest is null when nothing arrived in the loaded window.
export default function SystemHealth({ rows, loading, available, synced, onSelect }) {
  const { t } = useTranslation()
  const count = (state) => rows.filter((r) => r.state === state).length
  const affected = new Set(rows.filter((r) => r.state !== 'online').map((r) => r.storeId)).size
  const stats = [
    ['totalSensors', rows.length, 'text-ink'],
    ['onlineSensors', count('online'), 'text-emerald-700'],
    ['delayedSensors', count('delayed'), count('delayed') ? 'text-amber-700' : 'text-ink'],
    ['offlineSensors', count('offline'), count('offline') ? 'text-red-700' : 'text-ink'],
    ['affectedStores', affected, affected ? 'text-red-700' : 'text-ink'],
  ]
  const issue = (r) => (r.state === 'online' ? '—'
    : r.state === 'unknown' ? t('org.issueUnknown')
      : !r.latest ? t(available ? 'org.issueNoData' : 'org.issueOffline')
        : t(r.state === 'delayed' ? 'org.issueDelayed' : 'org.issueOffline'))

  const columns = [
    { key: 'name', label: t('common.sensor'), value: (r) => r.name, render: (r) => <><bdi>{r.name}</bdi><span className="block text-xs font-normal text-muted sm:hidden"><bdi>{r.store}</bdi></span></> },
    { key: 'store', label: t('common.store'), hide: 'hidden sm:table-cell', value: (r) => r.store, render: (r) => <bdi>{r.store}</bdi> },
    { key: 'country', label: t('org.country'), hide: 'hidden lg:table-cell', value: (r) => r.country, render: (r) => r.country },
    { key: 'state', label: t('org.status'), value: (r) => SEVERITY[r.state], render: (r) => <Badge tone={TONE[r.state]}>{t(`org.state.${r.state}`)}</Badge> },
    { key: 'latest', label: t('org.lastData'), value: (r) => r.latest, render: (r) => (r.latest ? <span className="whitespace-nowrap">{formatLocalTime(r.latest)}</span> : '—') },
    { key: 'issue', label: t('org.issue'), hide: 'hidden md:table-cell', render: (r) => <span className="text-xs text-body">{issue(r)}</span> },
  ]

  return (
    <Card
      title={t('org.systemHealth')}
      description={t('org.systemHealthDesc')}
      actions={available && <Badge tone={synced ? 'success' : 'warning'}>{t(synced ? 'org.syncOk' : 'org.syncDelayed')}</Badge>}
    >
      <dl className="grid grid-cols-2 gap-px border-b border-line bg-line sm:grid-cols-5">
        {stats.map(([key, value, color]) => (
          <div key={key} className="bg-surface px-4 py-3 last:col-span-2 sm:last:col-span-1">
            <dt className="text-xs text-muted">{t(`org.${key}`)}</dt>
            <dd className={`mt-1 text-xl font-semibold tabular-nums ${color}`}>{loading ? '—' : arNum(value)}</dd>
          </div>
        ))}
      </dl>
      <DataTable columns={columns} rows={rows} loading={loading} limit={8} sort={{ key: 'state', desc: true }} empty={t('org.noSensors')} onSelect={(r) => onSelect(r.id)} />
    </Card>
  )
}
