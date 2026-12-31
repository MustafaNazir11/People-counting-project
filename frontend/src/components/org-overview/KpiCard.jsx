import { Info } from 'lucide-react'

// Headline figure that links to its detail. value null = still loading; info explains how it is calculated.
export default function KpiCard({ icon: Icon, label, value, unavailable, children, info, tone = 'text-navy bg-sand', onClick }) {
  return (
    <button type="button" onClick={onClick} className="flex h-full min-w-0 flex-col rounded-xl border border-line bg-surface p-4 text-start shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors hover:border-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue">
      <span className="flex w-full items-start justify-between gap-2">
        <span className="text-sm font-medium text-body">
          {label}
          {info && <span title={info} className="ms-1 inline-block align-[-2px] text-faint"><Info size={13} aria-hidden="true" /><span className="sr-only">. {info}</span></span>}
        </span>
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${tone}`} aria-hidden="true"><Icon size={16} strokeWidth={1.75} /></span>
      </span>
      {value == null && !unavailable ? (
        <>
          <span className="mt-3 h-7 w-24 rounded bg-sand motion-safe:animate-pulse" />
          <span className="mt-3 h-3 w-32 max-w-full rounded bg-sand motion-safe:animate-pulse" />
        </>
      ) : (
        <>
          <span className="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-ink">{unavailable ? '—' : value}</span>
          <span className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted">{unavailable || children}</span>
        </>
      )}
    </button>
  )
}
