import { useState } from 'react'
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart2,
  Mars,
  PieChart as PieChartIcon,
  Venus,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import {
  AGE_BUCKET_KEYS,
  FEMALE_COLOR,
  GENDER_PIE_COLORS,
  MALE_COLOR,
  NEUTRAL_FILL,
  PEAK_COLOR,
  X_AXIS_H,
  axisTick,
  kFormat,
  tooltipStyle,
  xAxisLabel,
  yAxisLabel,
} from './analyticsHelpers'
import SectionHeading from './SectionHeading'
import { Donut } from './TrafficDistribution'

// ─── Pictogram silhouettes ────────────────────────────────────────────────────
export function MaleSilhouette() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -10 110 115" className="h-full w-full" aria-hidden="true">
      <path fill={MALE_COLOR} d="m59 24c5.5234 0 10 4.4766 10 10v20.75c0 1.793-1.457 3.25-3.25 3.25s-3.25-1.457-3.25-3.25v-20.75h-2.5v56.75c0 2.3477-1.9023 4.25-4.25 4.25s-4.25-1.9023-4.25-4.25v-32.75h-3v32.75c0 2.3477-1.9023 4.25-4.25 4.25s-4.25-1.9023-4.25-4.25v-56.75h-2.5v20.75c0 1.793-1.457 3.25-3.25 3.25s-3.25-1.457-3.25-3.25v-20.75c0-5.5234 4.4766-10 10-10z" />
      <path fill={MALE_COLOR} d="m50 5c4.6953 0 8.5 3.8047 8.5 8.5s-3.8047 8.5-8.5 8.5-8.5-3.8047-8.5-8.5 3.8047-8.5 8.5-8.5z" />
    </svg>
  )
}

export function FemaleSilhouette() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="-5 -10 110 115" className="h-full w-full" aria-hidden="true">
      <path fill={FEMALE_COLOR} d="m50 10c-2.0508 0-4.0195 0.82031-5.4688 2.2695s-2.2695 3.4219-2.2695 5.4688c0 2.0508 0.82031 4.0195 2.2695 5.4688s3.4219 2.2695 5.4688 2.2695c2.0508 0 4.0195-0.82031 5.4688-2.2695s2.2695-3.4219 2.2695-5.4688c0-2.0508-0.82031-4.0195-2.2695-5.4688s-3.4219-2.2695-5.4688-2.2695zm-6.8516 19.352s-0.12109 0.03125-0.17188 0.039063h-0.070312c-0.80859 0-1.5195 0.37109-2 0.94922-0.19922 0.21094-0.37891 0.44141-0.51953 0.71094l-12.59 23.41c-0.82812 1.5391-0.26172 3.4492 1.2812 4.2812 1.5391 0.82812 3.4609 0.26172 4.2891-1.2891l10.238-19.031-0.87109 1.6289c0.10938-0.21094 0.32031-0.33984 0.53906-0.35938 0.12891-0.011718 0.26953 0.011719 0.39844 0.078125 0.33984 0.17969 0.46875 0.60156 0.28125 0.94141-2.8516 5.4102-7.6484 14.09-10.859 19.852-1.8086 3.2617-0.26953 5.8984 3.4688 5.8984h4.8984v20.328c0 1.7812 1.4414 3.2188 3.2188 3.2188 1.7812 0 3.2188-1.4297 3.2188-3.2188v-20.328h4.1797v20.328c0 1.7812 1.4297 3.2188 3.2188 3.2188s3.2188-1.4297 3.2188-3.2188v-20.328h4.9297c3.7305 0 5.2891-2.6406 3.4805-5.9102-3.1992-5.7812-7.9883-14.469-10.891-19.852-0.17969-0.33984-0.058594-0.76172 0.28125-0.94141 0.078125-0.050781 0.17188-0.070312 0.26172-0.078124 0.26172-0.019532 0.51953 0.10156 0.66016 0.33984l9.3789 17.43c0.82812 1.5391 2.7383 2.1211 4.2812 1.2891 1.5391-0.82812 2.1211-2.7383 1.2891-4.2812l-12.59-23.41c-0.12109-0.21875-0.26953-0.41016-0.42969-0.60156-0.46875-0.64062-1.2188-1.0586-2.0781-1.0586h-13.691c-0.078126 0-0.23047 0.070312-0.23047-0.011719 0-0.019531 0-0.019531-0.019531-0.019531z" />
    </svg>
  )
}

// ─── Shared view toggle ───────────────────────────────────────────────────────
export function ViewToggle({ value, onChange, options }) {
  return (
    <div className="flex gap-1 rounded-lg border border-line bg-sand p-1">
      {options.map(({ key, icon: Icon, label }) => (
        <button
          key={key}
          type="button"
          onClick={() => onChange(key)}
          aria-pressed={value === key}
          className={`flex h-7 items-center gap-1.5 rounded px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-blue ${
            value === key
              ? 'bg-white text-ink shadow-[0_1px_2px_rgba(23,38,60,0.08)]'
              : 'text-muted hover:text-body'
          }`}
        >
          <Icon size={14} strokeWidth={1.5} aria-hidden="true" />
          {label}
        </button>
      ))}
    </div>
  )
}

function EmptyRing({ height }) {
  const { t } = useTranslation()
  return (
    <div className="flex items-center justify-center" style={{ height }}>
      <div className="relative flex items-center justify-center">
        <svg width="120" height="120" viewBox="0 0 120 120" aria-hidden="true">
          <circle cx="60" cy="60" r="46" fill="none" stroke="#E7E2D8" strokeWidth="16" />
        </svg>
        <p className="absolute text-xs text-faint">{t('common.noData')}</p>
      </div>
    </div>
  )
}

// ─── Gender Distribution ──────────────────────────────────────────────────────
function GenderTile({ icon: Icon, label, count, percent, color, loading, Silhouette }) {
  return (
    <div className="flex flex-col gap-4 rounded-lg border border-line bg-subtle p-5">
      <div className="flex items-center gap-2 text-sm font-medium text-body">
        <Icon size={16} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
        {label}
      </div>
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="text-3xl font-medium tabular-nums tracking-[-0.8px] text-ink">
            {loading ? '—' : arNum(count)}
          </p>
          <p className="mt-1 text-sm tabular-nums text-muted">
            {loading ? '—' : `${arNum(percent.toFixed(1))}%`}
          </p>
        </div>
        <div className="h-28 w-14 shrink-0"><Silhouette /></div>
      </div>
      <div className="h-3 w-full overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full" style={{ width: `${Math.min(100, percent)}%`, backgroundColor: color }} />
      </div>
    </div>
  )
}

export function GenderDistribution({ totals, loading }) {
  const { t } = useTranslation()
  const [chartView, setChartView] = useState('bar')

  const maleCount   = totals.maleIn
  const femaleCount = totals.femaleIn
  const total       = maleCount + femaleCount
  const hasData     = total > 0

  const malePercent   = hasData ? (maleCount   / total) * 100 : 0
  const femalePercent = hasData ? (femaleCount / total) * 100 : 0

  const barData = [
    { label: t('analytics.male'),   value: maleCount,   color: MALE_COLOR },
    { label: t('analytics.female'), value: femaleCount, color: FEMALE_COLOR },
  ]
  const pieData = [
    { key: 'male',   entries: maleCount,   percentage: malePercent },
    { key: 'female', entries: femaleCount, percentage: femalePercent },
  ]

  return (
    <section className="card">
      <SectionHeading
        title={t('analytics.genderDistribution')}
        description={t('analytics.genderDistributionDesc')}
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <GenderTile icon={Mars}  label={t('analytics.male')}   count={maleCount}   percent={malePercent}   color={MALE_COLOR}   loading={loading} Silhouette={MaleSilhouette} />
        <GenderTile icon={Venus} label={t('analytics.female')} count={femaleCount} percent={femalePercent} color={FEMALE_COLOR} loading={loading} Silhouette={FemaleSilhouette} />

        <div className="rounded-lg border border-line bg-white p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-body">{t('analytics.genderAnalytics')}</p>
            <ViewToggle
              value={chartView}
              onChange={setChartView}
              options={[
                { key: 'bar', icon: BarChart2,    label: t('analytics.graph') },
                { key: 'pie', icon: PieChartIcon, label: t('analytics.pieChart') },
              ]}
            />
          </div>

          {loading ? (
            <div className="flex h-[180px] items-center justify-center text-sm text-muted">{t('common.loading')}</div>
          ) : chartView === 'bar' ? (
            <div className="h-[180px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={barData} margin={{ top: 20, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid stroke="#F1ECE2" vertical={false} />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} height={X_AXIS_H} label={xAxisLabel(t('axis.gender'))} />
                  <YAxis tickLine={false} axisLine={false} tick={axisTick} tickFormatter={kFormat} allowDecimals={false} width={60} domain={hasData ? [0, 'auto'] : [0, 10]} label={yAxisLabel(t('analytics.entries'))} />
                  <Tooltip contentStyle={tooltipStyle} cursor={{ fill: '#FAF8F3' }} formatter={(v) => [arNum(v)]} />
                  <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={80}>
                    {barData.map((entry, i) => <Cell key={i} fill={hasData ? entry.color : '#E7E2D8'} />)}
                    <LabelList dataKey="value" position="top" formatter={arNum} fill="#253247" fontSize={12} fontWeight={600} />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : hasData ? (
            <div className="flex min-h-[180px] items-center">
              <Donut items={pieData} colors={GENDER_PIE_COLORS} total={total} names={(key) => t(`analytics.${key}`)}
                pct={(p) => `${arNum(p.toFixed(1))}%`} centerLabel={t('analytics.entries')} />
            </div>
          ) : (
            <EmptyRing height={180} />
          )}

          {!loading && (
            <p className="mt-2 text-xs text-muted">
              {hasData ? t('analytics.basedOnEntries', { count: arNum(total) }) : t('analytics.noEntriesRange')}
            </p>
          )}
        </div>
      </div>
      <p className="mt-4 text-xs text-muted">{t('analytics.genderPercentNote')}</p>
    </section>
  )
}

// ─── Age Distribution ─────────────────────────────────────────────────────────
export function AgeDistribution({ ageDist, loading, title, description, countLabel, note }) {
  const { t } = useTranslation()
  countLabel ??= t('analytics.entries')
  const [chartView, setChartView] = useState('bar')

  const values = AGE_BUCKET_KEYS.map((_, i) => ageDist[i] ?? 0)
  const max = Math.max(...values)
  const buckets = AGE_BUCKET_KEYS.map((key, i) => ({
    key,
    label: t(`analytics.ageBuckets.${key}`),
    value: values[i],
    // One accent per chart: the largest age group leads, the rest stay neutral
    color: max > 0 && values[i] === max ? PEAK_COLOR : NEUTRAL_FILL,
  }))

  const total = values.reduce((sum, v) => sum + v, 0)
  const hasData = total > 0
  const pieData = buckets.filter((b) => b.value > 0)
  const pct = (v) => `${arNum(((v / total) * 100).toFixed(0))}%`

  return (
    <section className="card">
      <SectionHeading
        title={title ?? t('analytics.ageDistribution')}
        description={description ?? t('analytics.ageDistributionDesc')}
        action={
          <ViewToggle
            value={chartView}
            onChange={setChartView}
            options={[
              { key: 'bar', icon: BarChart2,    label: t('analytics.graph') },
              { key: 'pie', icon: PieChartIcon, label: t('analytics.pieChart') },
            ]}
          />
        }
      />

      {loading ? (
        <div className="flex h-[280px] items-center justify-center text-sm text-muted">{t('common.loading')}</div>
      ) : !hasData ? (
        <div>
          <EmptyRing height={240} />
          <p className="text-center text-sm text-muted">{t('analytics.noAgeDataRange')}</p>
        </div>
      ) : chartView === 'pie' ? (
        <div className="grid items-center gap-6 lg:grid-cols-[1fr_280px]">
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={pieData} cx="50%" cy="50%" innerRadius={72} outerRadius={108} paddingAngle={1} stroke="#fff" strokeWidth={2} dataKey="value">
                  {pieData.map((entry) => <Cell key={entry.key} fill={entry.color} />)}
                </Pie>
                <Tooltip contentStyle={tooltipStyle} formatter={(v, name) => [`${arNum(v)} (${pct(v)})`, name]} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div>
            <div className="mb-2 flex items-center gap-3 border-b border-line pb-2 text-xs font-medium text-muted">
              <span className="w-2 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1">{t('analytics.ageGroup')}</span>
              <span className="w-12 text-end">{countLabel}</span>
              <span className="w-10 text-end">%</span>
            </div>
            <div className="flex flex-col gap-2">
              {buckets.map((b) => (
                <div key={b.key} className="flex h-6 items-center gap-3 text-sm">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: b.color }} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate text-body">{b.label}</span>
                  <span className="w-12 text-end tabular-nums text-ink">{arNum(b.value)}</span>
                  <span className="w-10 text-end tabular-nums text-xs text-muted">{pct(b.value)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="h-[280px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={buckets} margin={{ top: 20, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#F1ECE2" vertical={false} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ ...axisTick, fontSize: 10 }} angle={-20} textAnchor="end" height={68} label={xAxisLabel(t('axis.ageGroup'))} />
              <YAxis tickLine={false} axisLine={false} tick={axisTick} tickFormatter={kFormat} allowDecimals={false} width={60} label={yAxisLabel(countLabel)} />
              <Tooltip contentStyle={tooltipStyle} cursor={{ fill: '#FAF8F3' }} formatter={(v) => [`${arNum(v)} (${pct(v)})`, countLabel]} />
              <Bar dataKey="value" radius={[4, 4, 0, 0]} maxBarSize={44}>
                {buckets.map((entry) => <Cell key={entry.key} fill={entry.color} />)}
                <LabelList dataKey="value" position="top" formatter={arNum} fill="#253247" fontSize={12} fontWeight={600} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {hasData && !loading && (
        <p className="mt-4 text-xs text-muted">{note ? note(arNum(total)) : t('analytics.ageDistNote', { count: arNum(total) })}</p>
      )}
    </section>
  )
}

// ─── Children Analytics ───────────────────────────────────────────────────────
export function ChildrenAnalytics({ loading, totals }) {
  const { t } = useTranslation()
  const hasData = (totals?.childrenIn ?? 0) > 0 || (totals?.childrenOut ?? 0) > 0

  return (
    <section className="card">
      <SectionHeading
        title={t('analytics.childrenAnalytics')}
        description={t('analytics.childrenAnalyticsDesc')}
      />
      <div className="grid grid-cols-2 gap-4">
        {[
          { label: t('analytics.childrenEntries'), icon: ArrowDownRight, value: totals?.childrenIn  ?? 0 },
          { label: t('analytics.childrenExits'),   icon: ArrowUpRight,   value: totals?.childrenOut ?? 0 },
        ].map(({ label, icon: Icon, value }) => (
          <div key={label} className="rounded-lg border border-line bg-subtle p-5">
            <div className="flex items-center gap-2 text-sm font-medium text-body">
              <Icon size={16} strokeWidth={1.5} className="text-muted rtl:-scale-x-100" aria-hidden="true" />
              {label}
            </div>
            <p className="mt-3 text-3xl font-medium tabular-nums tracking-[-0.8px] text-ink">
              {loading ? '—' : arNum(value)}
            </p>
          </div>
        ))}
      </div>
      {!loading && !hasData && (
        <p className="mt-4 text-sm text-muted">{t('analytics.noChildrenRange')}</p>
      )}
    </section>
  )
}

// ─── Store Comparison Chart ───────────────────────────────────────────────────
export function StoreComparisonChart({ data, loading }) {
  const { t } = useTranslation()

  const emptyState = (message) => (
    <section className="card">
      <SectionHeading title={t('analytics.storeComparison')} description={t('analytics.storeComparisonDesc')} />
      <div className="flex h-[240px] items-center justify-center rounded-lg border border-dashed border-line text-sm text-muted">
        {message}
      </div>
    </section>
  )

  if (loading) return emptyState(t('analytics.loadingStoreComparison'))
  if (!data.length) return emptyState(t('analytics.noStoreTraffic'))

  return (
    <section className="card">
      <SectionHeading title={t('analytics.storeComparison')} description={t('analytics.storeComparisonDesc')} />
      <div className="h-[240px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid stroke="#F1ECE2" vertical={false} />
            <XAxis dataKey="name" tickLine={false} axisLine={false} tick={axisTick} height={X_AXIS_H} label={xAxisLabel(t('axis.store'))} />
            <YAxis tickLine={false} axisLine={false} tick={axisTick} tickFormatter={kFormat} width={60} allowDecimals={false} label={yAxisLabel(t('axis.lineCrossings'))} />
            <Tooltip contentStyle={tooltipStyle} cursor={{ fill: '#FAF8F3' }} labelStyle={{ color: '#4E5A6B', fontWeight: 500 }} formatter={(v) => [arNum(v), t('analytics.totalPeopleEntered')]} />
            <Bar dataKey="total" radius={[4, 4, 0, 0]} maxBarSize={56}>
              {/* data is sorted by total, so the busiest store leads */}
              {data.map((d, i) => <Cell key={d.name} fill={i === 0 && d.total > 0 ? PEAK_COLOR : NEUTRAL_FILL} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}
