import { useState } from 'react'
import { Info } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Cell, Pie, PieChart, Tooltip } from 'recharts'
import useExpandedRows from '../../hooks/useExpandedRows'
import { arNum } from '../../utils/arNum'
import { FEMALE_COLOR, MALE_COLOR, tooltipStyle } from '../analytics/analyticsHelpers'
import { Card } from '../platform-admin/ui'
import DataTable, { HierarchyName } from './DataTable'

const MAX_PIES = 6
const MIN_LABEL_PCT = 12 // smaller slices have no room for their percentage
const pct = (v) => `${arNum(v)}%`

function sliceLabel({ cx, cy, midAngle, outerRadius, value, payload }) {
  if (payload.pct < MIN_LABEL_PCT) return null
  const [angle, r] = [(-midAngle * Math.PI) / 180, value === payload.total ? 0 : outerRadius * 0.58]
  return (
    <text x={cx + r * Math.cos(angle)} y={cy + r * Math.sin(angle)} textAnchor="middle" dominantBaseline="central" fill="#FFFFFF" fontSize={13} fontWeight={600} pointerEvents="none">
      {pct(payload.pct)}
    </text>
  )
}

function GenderPie({ row, size, onSelect }) {
  const { t } = useTranslation()
  const { gender: g, missing } = row
  const slices = g.malePct == null ? [] : [
    { key: 'male', count: g.male, pct: g.malePct, total: g.entries, color: MALE_COLOR },
    { key: 'female', count: g.female, pct: g.femalePct, total: g.entries, color: FEMALE_COLOR },
  ]
  const text = (s) => `${arNum(s.count)} (${pct(s.pct)})`
  return (
    <li className="flex cursor-pointer flex-col items-center gap-2 rounded-lg p-2 transition-colors hover:bg-subtle" onClick={() => onSelect(row)}>
      {slices.length ? (
        // Angles do not mirror in RTL.
        <div dir="ltr" role="img" aria-label={slices.map((s) => `${t(`analytics.${s.key}`)}: ${text(s)}`).join(', ')}>
          <PieChart width={size} height={size} accessibilityLayer={false}>
            <Pie data={slices} dataKey="count" nameKey="key" outerRadius="98%" startAngle={90} endAngle={-270} stroke="#FFFFFF" strokeWidth={g.male && g.female ? 2 : 0} label={sliceLabel} labelLine={false} isAnimationActive={false}>
              {slices.map((s) => <Cell key={s.key} fill={s.color} />)}
            </Pie>
            <Tooltip contentStyle={tooltipStyle} allowEscapeViewBox={{ x: false, y: true }} wrapperStyle={{ zIndex: 10, whiteSpace: 'nowrap' }} isAnimationActive={false} formatter={(_, key, item) => [text(item.payload), t(`analytics.${key}`)]} />
          </PieChart>
        </div>
      ) : (
        <div className="grid place-items-center rounded-full border border-dashed border-line-strong p-4 text-center text-xs text-muted" style={{ width: size, height: size }}>
          {t(missing ? 'org.genderMissing' : 'org.noVisitors')}
        </div>
      )}
      <button type="button" className="max-w-full truncate rounded text-sm font-medium text-ink hover:underline focus-visible:outline-2 focus-visible:outline-blue" style={{ width: size }} onClick={(e) => { e.stopPropagation(); onSelect(row) }}>
        <bdi>{row.name || t('directory.noLocation')}</bdi>
      </button>
    </li>
  )
}

// rows: genderRows() for the countries in scope. pies: the rows to chart. isFocused(key): the dashboard shows only that node.
export default function GenderAnalytics({ rows, pies, loading, available, isFocused, onSelect }) {
  const { t } = useTranslation()
  const [tree, setRow] = useExpandedRows()
  const [showAll, setShowAll] = useState(false)
  // Selecting a row focuses and expands it; selecting it again undoes both.
  const select = (r) => { setRow(r.key, !isFocused(r.key) && r.children.length > 0); onSelect(r.key) }
  const ranked = [...pies].sort((a, b) => (b.gender?.entries ?? 0) - (a.gender?.entries ?? 0))

  const known = (r, field) => (r.gender && !r.missing ? r.gender[field] : null)
  const category = (key) => ({
    key, label: t(`analytics.${key}`), end: true, value: (r) => known(r, key),
    render: (r) => (known(r, key) == null ? '—' : (
      <>{arNum(r.gender[key])}{' '}{r.gender.malePct != null && <span className="block text-xs text-muted sm:ms-2 sm:inline-block sm:w-12">{pct(r.gender[`${key}Pct`])}</span>}</>
    )),
  })
  const columns = [
    { key: 'name', label: t('org.country'), value: (r) => r.name || null, render: (r) => <HierarchyName row={r} /> },
    category('male'),
    category('female'),
    { key: 'entries', label: t('org.visitors'), end: true, hide: 'hidden sm:table-cell', value: (r) => known(r, 'entries'), render: (r) => <span className="font-medium text-ink">{known(r, 'entries') == null ? '—' : arNum(r.gender.entries)}</span> },
  ]
  const title = (
    <span className="relative inline-flex items-center gap-1.5">
      {t('org.genderTitle')}
      <button type="button" aria-label={t('org.genderInfo')} aria-describedby="gender-note" className="peer grid h-6 w-6 place-items-center rounded text-faint hover:text-ink focus-visible:outline-2 focus-visible:outline-blue"><Info size={14} aria-hidden="true" /></button>
      <span id="gender-note" role="tooltip" className="absolute start-0 top-full z-20 mt-1 hidden w-72 max-w-[75vw] rounded-lg border border-line bg-surface p-3 text-xs font-normal text-body shadow-lg peer-hover:block peer-focus:block">{t('org.genderNote')}</span>
    </span>
  )

  return (
    <Card title={title} actions={[['male', MALE_COLOR], ['female', FEMALE_COLOR]].map(([key, color]) => (
      <span key={key} className="inline-flex items-center gap-1.5 text-xs text-muted"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} aria-hidden="true" />{t(`analytics.${key}`)}</span>
    ))}>
      <div className="grid lg:grid-cols-[2fr_3fr]">
        <div className="flex flex-col items-center justify-center gap-2 px-3 py-4">
          {loading ? <div className="h-40 w-40 rounded-full bg-subtle motion-safe:animate-pulse" />
            : !available ? <p className="py-6 text-sm text-muted">{t('org.footfallUnavailable')}</p>
              : (
                <ul className="flex flex-wrap justify-center gap-2" aria-label={t('org.genderTitle')}>
                  {(showAll ? ranked : ranked.slice(0, MAX_PIES)).map((r) => <GenderPie key={r.key} row={r} size={ranked.length === 1 ? 208 : 136} onSelect={select} />)}
                </ul>
              )}
          {!loading && available && ranked.length > MAX_PIES && (
            <button type="button" className="rounded px-3 py-1.5 text-sm font-medium text-body hover:bg-subtle" onClick={() => setShowAll(!showAll)}>
              {showAll ? t('org.showLess') : t('org.showAll', { total: arNum(ranked.length) })}
            </button>
          )}
        </div>
        <div className="min-w-0 border-t border-line lg:border-s lg:border-t-0">
          <DataTable columns={columns} rows={rows} loading={loading} sort={{ key: 'entries', desc: true }} empty={t('org.noStores')} tree={tree} onSelect={select} />
        </div>
      </div>
    </Card>
  )
}
