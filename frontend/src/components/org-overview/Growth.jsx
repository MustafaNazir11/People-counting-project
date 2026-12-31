import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react'
import { arNum } from '../../utils/arNum'

// Signed percentage; a dash when there is nothing to compare with.
export default function Growth({ value }) {
  if (value == null) return <span className="text-muted">—</span>
  const Icon = value > 0 ? ArrowUpRight : value < 0 ? ArrowDownRight : Minus
  return (
    <span className={`inline-flex items-center gap-0.5 whitespace-nowrap font-medium tabular-nums ${value > 0 ? 'text-emerald-700' : value < 0 ? 'text-rose-700' : 'text-muted'}`}>
      <Icon size={14} aria-hidden="true" />
      <bdi dir="ltr">{value > 0 ? '+' : value < 0 ? '−' : ''}{arNum(Math.abs(value))}%</bdi>
    </span>
  )
}
