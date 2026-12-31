import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import useExpandedRows from '../../hooks/useExpandedRows'
import { arNum } from '../../utils/arNum'
import { ENTRY_COLOR } from '../analytics/analyticsHelpers'
import { Card, selectCls } from '../platform-admin/ui'
import DataTable, { HierarchyName } from './DataTable'
import Growth from './Growth'
import { orDash } from './format'

const pct = (v) => (v == null ? '—' : `${arNum(v)}%`)

// rows: [{ key, code, name, stores, current, growth, avg, share }] for the countries in scope.
export default function CountryPerformance({ rows, selected, loading, available, onSelect }) {
  const { t } = useTranslation()
  const [sortBy, setSortBy] = useState('current')
  const bars = [...rows].sort((a, b) => (b[sortBy] ?? -Infinity) - (a[sortBy] ?? -Infinity))
  const max = Math.max(1, ...rows.map((r) => r.current ?? 0))

  return (
    <Card
      title={t('org.countryPerformance')}
      description={t('org.countryPerformanceDesc')}
      className="flex h-full flex-col"
      actions={rows.length > 1 && (
        <select className={selectCls} aria-label={t('org.sortBy')} value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
          <option value="current">{t('org.sortVisitors')}</option>
          <option value="growth">{t('org.sortGrowth')}</option>
        </select>
      )}
    >
      <ul className="space-y-1 px-3 py-3" aria-label={t('org.countryPerformance')}>
        {loading && rows.length === 0 && <li className="h-24 rounded-lg bg-subtle motion-safe:animate-pulse" />}
        {bars.map((r) => (
          <li key={r.key}>
            <button type="button" onClick={() => onSelect(r.code)} aria-pressed={selected.has(r.code)}
              className={`grid w-full grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[minmax(6rem,9rem)_1fr_auto] rounded-md px-2 py-1.5 text-start text-sm transition-colors hover:bg-subtle focus-visible:outline-2 focus-visible:outline-blue ${selected.has(r.code) ? 'bg-subtle' : ''}`}>
              <bdi className="truncate font-medium text-ink">{r.name}</bdi>
              <span className="order-last col-span-2 h-2.5 overflow-hidden rounded-full bg-sand sm:order-none sm:col-span-1" aria-hidden="true">
                <span className="block h-full rounded-full" style={{ width: `${((r.current ?? 0) / max) * 100}%`, background: ENTRY_COLOR }} />
              </span>
              <span className="flex items-center gap-2 whitespace-nowrap tabular-nums">
                <span className="font-medium text-ink">{orDash(r.current)}</span>
                <span className="w-16 text-end text-xs"><Growth value={r.growth} /></span>
              </span>
            </button>
          </li>
        ))}
        {!loading && rows.length === 0 && <li className="px-2 py-8 text-center text-sm text-muted">{available ? t('org.noStores') : t('org.footfallUnavailable')}</li>}
      </ul>
    </Card>
  )
}

// The same countries as a sortable table, full width so every column fits; each expands to its locations.
// rows also carry children: the country's locations in the same shape. isFocused(code): the dashboard shows only that country.
export function CountryTable({ rows, loading, isFocused, onSelect, onSelectLocation }) {
  const { t } = useTranslation()
  const [tree, setRow] = useExpandedRows()
  const columns = [
    { key: 'name', label: t('org.country'), value: (r) => r.name || null, render: (r) => <HierarchyName row={r} /> },
    { key: 'current', label: t('org.visitors'), end: true, value: (r) => r.current, render: (r) => <span className="font-medium text-ink">{orDash(r.current)}</span> },
    { key: 'growth', label: t('org.change'), end: true, value: (r) => r.growth, render: (r) => <Growth value={r.growth} /> },
    { key: 'stores', label: t('common.stores'), end: true, hide: 'hidden sm:table-cell', value: (r) => r.stores, render: (r) => arNum(r.stores) },
    { key: 'avg', label: t('org.avgDailyStore'), end: true, hide: 'hidden md:table-cell', value: (r) => r.avg, render: (r) => orDash(r.avg) },
    { key: 'share', label: t('org.share'), end: true, hide: 'hidden md:table-cell', value: (r) => r.share, render: (r) => pct(r.share) },
  ]

  return (
    <Card title={t('org.countryTable')} description={t('org.countryTableDesc')}>
      <DataTable
        columns={columns} rows={rows} loading={loading} sort={{ key: 'current', desc: true }} empty={t('org.noStores')}
        tree={tree}
        onSelect={(r) => {
          if (r.depth) return onSelectLocation(r.key)
          // Selecting a country focuses and expands it; selecting it again undoes both.
          setRow(r.key, !isFocused(r.code) && r.children.length > 0)
          onSelect(r.code)
        }}
      />
      <p className="border-t border-line px-5 py-2.5 text-xs text-muted">{t('org.countryNote')}</p>
    </Card>
  )
}
