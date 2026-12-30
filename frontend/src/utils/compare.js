// Comparison maths over two /reports/preview responses. No analytics here: every number comes from the report engine.

// B relative to A: diff = B − A, pct = ((B − A) / A) × 100 (null when A is 0 or either side is missing).
export function difference(a, b) {
  if (a == null || b == null) return { diff: null, pct: null }
  return { diff: b - a, pct: a ? Math.round(((b - a) / a) * 1000) / 10 : null }
}

// Scope total: the combined line-crossings figure, or the single line's metrics.
export const scopeMetrics = (report) => report.combined?.metrics ?? report.lines[0]?.metrics ?? null

// Days that have happened (to-date periods stop at today) and how many recorded any reading.
// Ingestion stores only intervals with footfall, so a day without readings is "no data", never a counted zero.
export function availability(report, m) {
  const days = (m?.daily ?? []).filter((d) => !report.period_status || d.date <= report.today_local)
  const withData = days.filter((d) => d.readings > 0).length
  return { days: days.length, withData, missing: days.length - withData }
}

export const perDay = (value, daysWithData) => (daysWithData ? Math.round(value / daysWithData) : null)

// Day i of each side, null for a day without readings or one still in the future.
export function dayValue(report, m, i) {
  const d = m?.daily?.[i]
  if (!d || (report.period_status && d.date > report.today_local)) return null
  return d.readings ? d.entries : 0  // a day without readings plots as 0, not a gap
}

// A counting line is (sensor_id, line_uuid): two sensors may share a uuid, so pickers key on both.
export const lineKeyOf = (l) => `${l.sensor_id}:${l.line_uuid}`
export const toLineKeys = (lines, selected) =>
  lines.filter((l) => selected.has(lineKeyOf(l))).map((l) => ({ sensor_id: l.sensor_id, line_uuid: l.line_uuid }))

// "sensor_id:line_uuid" -> line key for the API; sensor_id is an integer, so the first ':' splits it.
export function parseLineKey(key) {
  const i = key.indexOf(':')
  return { sensor_id: Number(key.slice(0, i)), line_uuid: key.slice(i + 1) }
}

// Every hour sharing the highest count (ties are all peaks); [] when no hour had anyone in.
export function peakHours(values) {
  const max = Math.max(0, ...values.map((v) => v ?? 0))
  return max > 0 ? values.flatMap((v, h) => (v === max ? [h] : [])) : []
}

// Male/female summed over distinct scopes (a scope picked on two sides counts once); % from the totals, not averaged.
export function combineGender(sides) {
  const seen = new Set()
  let male = 0, female = 0
  for (const s of sides) {
    if (seen.has(s.key)) continue
    seen.add(s.key)
    if (s.has) { male += s.male ?? 0; female += s.female ?? 0 }
  }
  const total = male + female
  const malePct = total ? Math.round((male * 1000) / total) / 10 : null
  return { has: total > 0, male, female, malePct, femalePct: total ? Math.round((100 - malePct) * 10) / 10 : null, keys: [...seen] }
}
