import { arNum } from '../../utils/arNum'

// ─── Design-system colors ────────────────────────────────────────────────────
export const ENTRY_COLOR = '#2BA8A2'
export const EXIT_COLOR = '#EF6C4A'
export const MALE_COLOR = '#2BA8A2'
export const FEMALE_COLOR = '#EF6C4A'
export const CHILD_COLOR = '#FFD23F'
export const GENDER_PIE_COLORS = ['#2BA8A2', '#EF6C4A']
// Neutral bars/slices; the largest one is drawn in ENTRY_COLOR instead
export const NEUTRAL_FILL = '#BFE3E0'

// Shared chart axis styling
export const axisTick = { fill: '#6B8A87', fontSize: 11 }
export const kFormat = (v) => v >= 1000 ? `${arNum((v / 1000).toFixed(1))}k` : arNum(v)

// Age bucket order must match the backend INTEGER[] slot order:
// [0] age_4_12, [1] age_13_18, [2] age_19_27, [3] age_28_35,
// [4] age_36_45, [5] age_46_55, [6] age_gt_55, [7] age_unknown
export const AGE_BUCKET_KEYS = [
  'age_4_12', 'age_13_18', 'age_19_27', 'age_28_35',
  'age_36_45', 'age_46_55', 'age_gt_55', 'age_unknown',
]

export const tooltipStyle = {
  borderRadius: 12,
  border: '1px solid #D6EEEC',
  background: '#FFF8E7',
  boxShadow: '0 4px 12px rgba(31,59,58,0.08)',
  fontSize: 13,
  color: '#1F3B3A',
  fontFamily: 'var(--font-sans)',
}

export const PRESETS = [
  {
    label: 'Today',
    labelKey: 'analytics.presets.today',
    range: () => { const d = inputDate(new Date()); return { startDate: d, endDate: d } },
  },
  {
    label: 'Yesterday',
    labelKey: 'analytics.presets.yesterday',
    range: () => {
      const y = new Date(); y.setDate(y.getDate() - 1)
      const d = inputDate(y); return { startDate: d, endDate: d }
    },
  },
  {
    label: 'Last 7 days',
    labelKey: 'analytics.presets.last7days',
    range: () => {
      const end = new Date(); const start = new Date(end)
      start.setDate(start.getDate() - 6)
      return { startDate: inputDate(start), endDate: inputDate(end) }
    },
  },
  {
    label: 'Last 30 days',
    labelKey: 'analytics.presets.last30days',
    range: () => {
      const end = new Date(); const start = new Date(end)
      start.setDate(start.getDate() - 29)
      return { startDate: inputDate(start), endDate: inputDate(end) }
    },
  },
  {
    label: 'This month',
    labelKey: 'analytics.presets.thisMonth',
    range: () => {
      const end = new Date()
      return {
        startDate: inputDate(new Date(end.getFullYear(), end.getMonth(), 1)),
        endDate: inputDate(end),
      }
    },
  },
  { label: 'Custom', labelKey: 'analytics.presets.custom', range: null },
]

// ─── Date helpers ─────────────────────────────────────────────────────────────
export function inputDate(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function defaultRange() {
  const end = new Date()
  const start = new Date(end)
  start.setDate(start.getDate() - 13)
  return { startDate: inputDate(start), endDate: inputDate(end) }
}

export function dateLabel(value) {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })
}

export function timestampOf(row) {
  return row.recorded_at || row.received_at || row.timestamp || null
}

export function dateKeyOf(row) {
  const ts = timestampOf(row)
  return ts ? ts.slice(0, 10) : null
}

export function getPreviousRange({ startDate, endDate }) {
  const start = new Date(`${startDate}T00:00:00`)
  const end = new Date(`${endDate}T00:00:00`)
  const length = Math.round((end - start) / 86400000) + 1
  const previousEnd = new Date(start)
  previousEnd.setDate(previousEnd.getDate() - 1)
  const previousStart = new Date(previousEnd)
  previousStart.setDate(previousStart.getDate() - length + 1)
  return { startDate: inputDate(previousStart), endDate: inputDate(previousEnd) }
}

export function lineKey(row) {
  return `${row.sensor_id}:${row.line_id}:${row.line_name || ''}`
}

export function formatUpdatedAt(value) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString()
}
