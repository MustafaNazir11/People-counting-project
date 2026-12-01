import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { arNum } from '../utils/arNum'

// White KPI card; `accent` tints only the icon chip, `highlight` adds the one champagne hairline.
export default function StatCard({ label, value, trend, note, icon: Icon, accent = '#526B91', highlight = false }) {
  const TrendIcon = trend >= 0 ? ArrowUpRight : ArrowDownRight
  return (
    <article
      className={`card flex flex-col ${highlight ? '!border-gold-line' : ''}`}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-body">{label}</p>
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full" style={{ background: `${accent}26`, color: accent }}>
          <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
        </span>
      </div>
      <p className="mt-4 text-4xl font-semibold leading-none tracking-[-1px] tabular-nums text-navy">{value}</p>
      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted">
        {trend !== undefined && (
          <span className={`inline-flex items-center gap-0.5 font-medium tabular-nums ${trend >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            <TrendIcon size={14} aria-hidden="true" />
            <bdi dir="ltr">{arNum(Math.abs(trend))}%</bdi>
          </span>
        )}
        {note}
      </p>
    </article>
  )
}
