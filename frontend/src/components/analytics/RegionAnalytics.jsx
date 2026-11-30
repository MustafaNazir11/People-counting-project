import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { ENTRY_COLOR, tooltipStyle } from './analyticsHelpers'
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
  const th = 'px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-[#8f8f8f]'
  const td = 'px-3 py-2.5 text-right tabular-nums text-[#171717]'

  return (
    <section className="rounded-2xl border border-[#ebebeb] bg-white p-5 shadow-[0px_1px_1px_rgba(0,0,0,0.04)] sm:p-6">
      <SectionHeading title={t('analytics.regionAnalytics')} description={t('analytics.regionAnalyticsDesc')} />

      {loading ? (
        <div className="flex h-[200px] items-center justify-center text-sm text-[#8f8f8f]">{t('common.loading')}</div>
      ) : data.length === 0 ? (
        <div className="flex h-[200px] items-center justify-center text-sm text-[#8f8f8f]">{t('analytics.noRegionData')}</div>
      ) : (
        <>
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 8, right: 12, left: 4, bottom: 8 }}>
                <CartesianGrid stroke="#f2f2f2" vertical={false} />
                <XAxis dataKey="region_name" tickLine={false} axisLine={false} tick={{ fill: '#8f8f8f', fontSize: 11 }} />
                <YAxis tickLine={false} axisLine={false} tick={{ fill: '#8f8f8f', fontSize: 10 }} tickFormatter={arNum} allowDecimals={false} width={48} />
                <Tooltip
                  contentStyle={tooltipStyle}
                  formatter={(v, _n, item) => [`${arNum(v)} · ${t('analytics.avgDwell')} ${formatDuration(item.payload.avg_dwell_s)}`, t('analytics.regionVisitors')]}
                />
                <Bar dataKey="visitors" fill={ENTRY_COLOR} radius={[6, 6, 0, 0]} maxBarSize={48} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="border-b border-[#ebebeb]">
                <tr>
                  <th className={`${th} text-left`}>{t('analytics.region')}</th>
                  <th className={th}>{t('analytics.regionVisitors')}</th>
                  <th className={th}>{t('analytics.peakOccupancy')}</th>
                  <th className={th}>{t('analytics.avgDwell')}</th>
                  <th className={th}>{t('analytics.minDwell')}</th>
                  <th className={th}>{t('analytics.maxDwell')}</th>
                </tr>
              </thead>
              <tbody>
                {data.map((r) => (
                  <tr key={`${r.sensor_id}:${r.region_uuid}`} className="border-b border-[#f2f2f2] last:border-0">
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-[#171717]">{r.region_name}</div>
                      <div className="text-xs text-[#8f8f8f]">{r.store_name}</div>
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
        </>
      )}
    </section>
  )
}
