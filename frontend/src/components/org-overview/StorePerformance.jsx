import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { DROP_PCT, MIN_BASELINE } from '../../utils/orgOverview'
import { Card, SearchInput, TabPanel, Tabs, btnSecondary } from '../platform-admin/ui'
import DataTable from './DataTable'
import Growth from './Growth'
import SensorBadge from './SensorBadge'
import { orDash } from './format'

// rows: { key, id, name, country, location, current, previous, growth, online, sensors }
export default function StorePerformance({ rows, loading, available, onSelect, onViewAll }) {
  const { t } = useTranslation()
  const [tab, setTab] = useState('top')
  const [query, setQuery] = useState('')
  // Judged only against the store's own history, never on low footfall alone.
  const attention = rows.filter((r) => r.growth != null && r.growth <= DROP_PCT && r.previous >= MIN_BASELINE)
  const q = query.trim().toLowerCase()
  const shown = (tab === 'top' ? rows : attention).filter((r) => [r.name, r.country, r.location].some((v) => v?.toLowerCase().includes(q)))

  const columns = [
    { key: 'name', label: t('common.store'), value: (r) => r.name, render: (r) => (
      <><bdi>{r.name}</bdi><span className="block text-xs font-normal text-muted lg:hidden"><bdi>{r.location || r.country}</bdi></span></>
    ) },
    { key: 'country', label: t('org.country'), hide: 'hidden md:table-cell', value: (r) => r.country, render: (r) => r.country },
    { key: 'location', label: t('org.location'), hide: 'hidden lg:table-cell', value: (r) => r.location || null, render: (r) => (r.location ? <bdi>{r.location}</bdi> : <span className="text-muted">{t('directory.noLocation')}</span>) },
    { key: 'current', label: t('org.visitorsPeriod'), end: true, value: (r) => r.current, render: (r) => <span className="font-medium text-ink">{orDash(r.current)}</span> },
    { key: 'previous', label: t('org.previousPeriod'), end: true, hide: 'hidden lg:table-cell', value: (r) => r.previous, render: (r) => orDash(r.previous) },
    { key: 'growth', label: t('org.change'), end: true, value: (r) => r.growth, render: (r) => <Growth value={r.growth} /> },
    { key: 'sensors', label: t('org.sensorHealth'), end: true, hide: 'hidden sm:table-cell', value: (r) => (r.sensors ? r.online / r.sensors : null), render: (r) => <SensorBadge online={r.online} sensors={r.sensors} /> },
  ]

  return (
    <Card
      title={t('org.storePerformance')}
      description={t('org.storePerformanceDesc')}
      actions={<>
        <SearchInput value={query} onChange={setQuery} placeholder={t('org.searchStores')} />
        <button type="button" className={btnSecondary} onClick={onViewAll}>{t('org.viewAllStores')} <ArrowRight size={15} className="rtl:rotate-180" aria-hidden="true" /></button>
      </>}
    >
      <div className="px-5 pt-3">
        <Tabs label={t('org.storePerformance')} value={tab} onChange={setTab} tabs={[
          { id: 'top', label: t('org.topStores') },
          { id: 'attention', label: t('org.storesAttention'), count: available ? arNum(attention.length) : undefined },
        ]} />
      </div>
      <TabPanel id={tab}>
        <DataTable
          key={tab} columns={columns} rows={shown} loading={loading} limit={8}
          sort={tab === 'top' ? { key: 'current', desc: true } : { key: 'growth', desc: false }}
          empty={q ? t('org.noMatches') : !available ? t('org.footfallUnavailable') : tab === 'attention' ? t('org.noAttention', { pct: arNum(-DROP_PCT) }) : t('org.noStores')}
          onSelect={(r) => onSelect(r.id)}
        />
        {tab === 'attention' && attention.length > 0 && <p className="border-t border-line px-5 py-2.5 text-xs text-muted">{t('org.attentionRule', { pct: arNum(-DROP_PCT), min: arNum(MIN_BASELINE) })}</p>}
      </TabPanel>
    </Card>
  )
}
