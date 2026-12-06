import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { NEUTRAL_FILL, PEAK_COLOR, X_AXIS_H, tooltipStyle, xAxisLabel, yAxisLabel } from './analyticsHelpers'
import SectionHeading from './SectionHeading'

export function formatDuration(seconds) {
  if (seconds == null) return '—'
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return m ? `${arNum(m)}m ${arNum(s)}s` : `${arNum(s)}s`
}

export default function RegionAnalytics({ regions, loading }) {
  const { t } = useTranslation()
  const data = [...regions].sort((a, b) => b.visitors - a.visitors)
  const th = 'h-8 px-3 text-end text-xs font-medium text-muted'
  const td = 'px-3 py-3 text-end tabular-nums text-ink'

  return (
    <section className="card">
      <SectionHeading title={t('analytics.regionAnalytics')} />

      {loading ? (
        <div className="flex h-[240px] items-center justify-center text-sm text-muted">{t('common.loading')}</div>
      ) : data.length === 0 ? (
        <div className="flex h-[240px] items-center justify-center text-sm text-muted">{t('analytics.noRegionData')}</div>
      ) : (
        <>
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 20, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid stroke="#F1ECE2" vertical={false} />
                <XAxis dataKey="region_name" tickLine={false} axisLine={false} tick={{ fill: '#788394', fontSize: 11 }} height={X_AXIS_H} label={xAxisLabel(t('axis.zone'))} />
                <YAxis tickLine={false} axisLine={false} tick={{ fill: '#788394', fontSize: 11 }} tickFormatter={arNum} allowDecimals={false} width={60} label={yAxisLabel(t('analytics.regionVisitors'))} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  cursor={{ fill: '#FAF8F3' }}
                  formatter={(v, _n, item) => [`${arNum(v)} · ${t('analytics.peakOccupancy')} ${arNum(item.payload.peak_occupancy)} · ${t('analytics.avgDwell')} ${formatDuration(item.payload.avg_dwell_s)}`, t('analytics.regionVisitors')]}
                />
                <Bar dataKey="visitors" radius={[4, 4, 0, 0]} maxBarSize={48}>
                  {/* sorted by visitors, so the busiest region leads */}
                  {data.map((r, i) => <Cell key={`${r.sensor_id}:${r.region_uuid}`} fill={i === 0 ? PEAK_COLOR : NEUTRAL_FILL} />)}
                  <LabelList position="top" formatter={(v) => (v ? arNum(v) : '')} fill="#253247" fontSize={12} fontWeight={600} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="border-b border-line">
                <tr>
                  <th className={`${th} !text-start`}>{t('analytics.region')}</th>
                  <th className={th}>{t('analytics.regionVisitors')}</th>
                  <th className={th}>{t('analytics.peakOccupancy')}</th>
                  <th className={th}>{t('analytics.avgDwell')}</th>
                  <th className={th}>{t('analytics.minDwell')}</th>
                  <th className={th}>{t('analytics.maxDwell')}</th>
                </tr>
              </thead>
              <tbody>
                {data.map((r) => (
                  <tr key={`${r.sensor_id}:${r.region_uuid}`} className="border-b border-sand last:border-0">
                    <td className="px-3 py-3">
                      <div className="font-medium text-ink">{r.region_name}</div>
                      <div className="text-xs text-muted">{r.store_name}</div>
                    </td>
                    <td className={td}>{arNum(r.visitors)}</td>
                    <td className={td}>{arNum(r.peak_occupancy)}</td>
                    <td className={td}>{formatDuration(r.avg_dwell_s)}</td>
                    <td className={td}>{formatDuration(r.min_dwell_s)}</td>
                    <td className={td}>{formatDuration(r.max_dwell_s)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="mt-4 space-y-1 text-xs text-muted">
            <li>{t('analytics.zoneVisitsDef')}</li>
            <li>{t('analytics.peakOccupancyDef')}</li>
          </ul>
        </>
      )}
    </section>
  )
}
