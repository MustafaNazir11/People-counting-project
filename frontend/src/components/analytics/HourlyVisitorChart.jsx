import { useEffect, useMemo, useState } from 'react'
import { Clock, LogIn, LogOut, MapPin, Route, Sigma, Store } from 'lucide-react'
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useTranslation } from 'react-i18next'
import { apiPost } from '../../api'
import { arNum } from '../../utils/arNum'
import { DAY_COLORS, ENTRY_COLOR, EXIT_COLOR, MALE_COLOR, PEAK_COLOR, X_AXIS_H, axisTick, kFormat, tooltipStyle, xAxisLabel, yAxisLabel } from './analyticsHelpers'
import { ViewToggle } from './DemographicsCharts'
import SectionHeading from './SectionHeading'

const COLORS = [ENTRY_COLOR, PEAK_COLOR, EXIT_COLOR, MALE_COLOR, ...DAY_COLORS]
const MAX_ZONES = 20  // backend report_analytics.MAX_ZONES

// Hourly entries/exits per store, counting line or zone, from the report service
// (sensor_line_readings bucketed by Asia/Kuwait hour, correction rows excluded).
// scopeKey: the page's report filters (dates, stores, sensors, line_keys) as JSON; metrics are replaced here.
export default function HourlyVisitorChart({ token, scopeKey, zones, refreshKey }) {
  const { t } = useTranslation()
  const [mode, setMode]       = useState('sum')
  const [metric, setMetric]   = useState('entries')
  const [compare, setCompare] = useState('lines')
  const [result, setResult]   = useState({ key: null })

  // shortcut: compares at most MAX_ZONES zones in scope; add a zone filter if stores get more.
  const zoneKeys = compare === 'zones' ? zones.slice(0, MAX_ZONES).map((z) => ({ sensor_id: z.sensor_id, region_uuid: z.region_uuid })) : []
  const key = JSON.stringify({ ...JSON.parse(scopeKey), zone_keys: zoneKeys, metrics: ['hourly_footfall'] })

  useEffect(() => {
    const controller = new AbortController()
    apiPost('/reports/preview', token, JSON.parse(key), { signal: controller.signal })
      .then((report) => setResult({ key, report }))
      .catch((err) => { if (err.name !== 'AbortError') setResult({ key, error: err.message || 'Could not load hourly data.' }) })
    return () => controller.abort()
  }, [token, key, refreshKey])

  const ready = result.key === key
  const { series, rows } = useMemo(() => {
    const report = ready && result.report
    if (!report) return { series: [], rows: [] }
    let raw  // [{ name, hourly: number[24] }]
    if (compare === 'zones') {
      raw = report.zones.map((z) => ({ name: z.region_name, hourly: z.metrics.hourly.map((h) => h.visits) }))
    } else {
      const multiSensor = new Set(report.lines.map((l) => l.sensor_id)).size > 1
      const byKey = new Map()
      for (const l of report.lines) {
        const k = compare === 'stores' ? l.store_id : `${l.sensor_id}:${l.line_uuid}`
        const name = compare === 'stores' ? l.store_name : multiSensor ? `${l.sensor_name} · ${l.line_name}` : l.line_name
        const cur = byKey.get(k) ?? { name, hourly: new Array(24).fill(0) }
        l.metrics.hourly.forEach((h) => { cur.hourly[h.hour] += h[metric] })
        byKey.set(k, cur)
      }
      raw = [...byKey.values()]
    }
    const days = report.hour_days
    const value = (n, h) => mode === 'sum' ? n : days[h] ? Math.round((n / days[h]) * 10) / 10 : null
    // Trim to the hours with any traffic (e.g. opening hours); empty hours inside stay as zero points.
    const active = [...Array(24).keys()].filter((h) => raw.some((s) => s.hourly[h] > 0))
    const hours = active.length ? [...Array(active.at(-1) - active[0] + 1).keys()].map((i) => i + active[0]) : []
    return {
      series: raw.map((s, i) => ({ key: `s${i}`, name: s.name, color: COLORS[i % COLORS.length] })),
      rows: hours.map((h) => ({
        label: report.lines[0]?.metrics.hourly[h].label ?? report.zones[0]?.metrics.hourly[h].label,
        ...Object.fromEntries(raw.map((s, i) => [`s${i}`, value(s.hourly[h], h)])),
      })),
    }
  }, [ready, result, compare, metric, mode])

  // Y-axis top: the next whole number above the highest point, at least 5 (4.1 → 5, 5.5 → 6, 8.2 → 9).
  const peak = Math.max(0, ...rows.flatMap((r) => series.map((s) => r[s.key] ?? 0)))
  const yTop = Math.max(5, Math.ceil(peak))
  // One tick per unit while that stays readable; larger scales use Recharts' own nice ticks.
  const yTicks = yTop <= 10 ? [...Array(yTop + 1).keys()] : undefined

  const unit = compare === 'zones' ? t('analytics.hourlyUnitZone') : t(`analytics.hourlyUnit_${metric}`)
  const note = compare === 'zones' ? t('analytics.hourlyNoteZones') : compare === 'stores' ? t('analytics.hourlyNoteStores') : ''

  return (
    <section className="card">
      <SectionHeading
        title={t('analytics.hourlyTitle')}
        description={`${unit} · ${mode === 'sum' ? t('analytics.hourlySumDesc') : t('analytics.hourlyAvgDesc')}`}
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <ViewToggle value={mode} onChange={setMode} options={[
          { key: 'avg', icon: Clock, label: t('analytics.hourlyAvg') },
          { key: 'sum', icon: Sigma, label: t('analytics.hourlySum') },
        ]} />
        {compare !== 'zones' && (
          <ViewToggle value={metric} onChange={setMetric} options={[
            { key: 'entries', icon: LogIn,  label: t('analytics.entries') },
            { key: 'exits',   icon: LogOut, label: t('analytics.exits') },
          ]} />
        )}
        <ViewToggle value={compare} onChange={setCompare} options={[
          { key: 'stores', icon: Store,  label: t('analytics.hourlyStores') },
          { key: 'lines',  icon: Route,  label: t('analytics.hourlyLines') },
          { key: 'zones',  icon: MapPin, label: t('analytics.hourlyZones') },
        ]} />
      </div>
      {ready && !result.error && rows.length > 0 ? (
        <div className="h-[420px] w-full" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 16, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#F1ECE2" vertical={false} />
              <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} interval="preserveStartEnd" minTickGap={24} height={X_AXIS_H} label={xAxisLabel(t('axis.hourKuwait'))} />
              <YAxis tickLine={false} axisLine={false} tick={axisTick} tickFormatter={kFormat} width={60} allowDecimals={mode === 'avg'} domain={[0, yTop]} ticks={yTicks}
                label={yAxisLabel(mode === 'avg' ? t('axis.avgPerHour', { unit }) : unit)} />
              <Tooltip contentStyle={tooltipStyle} cursor={{ stroke: '#E7E2D8' }} labelStyle={{ color: '#4E5A6B', fontWeight: 500, marginBottom: 4 }}
                formatter={(v, name) => [v == null ? '–' : arNum(v), name]} />
              <Legend verticalAlign="bottom" iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: '#788394', paddingTop: 12 }} />
              {series.map((s) => (
                <Line key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2}
                  dot={{ r: 3.5, strokeWidth: 0, fill: s.color }} activeDot={{ r: 6, strokeWidth: 0 }} connectNulls={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="flex h-[420px] items-center justify-center rounded-lg border border-dashed border-line px-4 text-center text-sm text-muted">
          {!ready ? t('analytics.loadingReadings') : result.error || t('analytics.hourlyEmpty')}
        </div>
      )}
      {note && <p className="mt-3 text-xs text-muted">{note}</p>}
    </section>
  )
}
