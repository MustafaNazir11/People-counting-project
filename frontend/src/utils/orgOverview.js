// Figures for the organization admin Overview, derived from /reports/preview (per-line daily and hourly
// totals), /sensors/ and /account/directory. Days and times are the server's reporting timezone.
import { groupByCountry } from './hierarchy.js'
import { addDays, daysInRange, monthBounds } from './periods.js'

// nodes: selected hierarchy keys (see hierarchyTree); empty = the whole organization.
export const DEFAULT_FILTERS = { range: { preset: 'last7days' }, nodes: [] }
export const MAX_RANGE_DAYS = 366 // the report API's limit
const MAX_LINES = 20              // the report API's limit per request
const DELAYED_AFTER_MIN = 15
// "Requires attention": at least this far below the previous period...
export const DROP_PCT = -20
// ...with enough visitors then for a percentage to mean anything.
export const MIN_BASELINE = 50

// ─── Periods ─────────────────────────────────────────────────────────────────

const previousMonth = (monthStart) => {
  const [y, m] = addDays(monthStart, -1).split('-').map(Number)
  return monthBounds(y, m)
}

// { start, end, prevStart, prevEnd, partialDay } for a preset. A running period is compared with the same
// elapsed part of the previous one; partialDay is the previous day that must stop at the current time.
export function resolveOverviewPeriod({ preset, from, to }, today) {
  const month = `${today.slice(0, 8)}01`
  if (preset === 'thisMonth') {
    const [prevStart, prevMonthEnd] = previousMonth(month)
    const aligned = addDays(prevStart, daysInRange(month, today) - 1)
    // 31 March has no counterpart in February: compare with all of February.
    const hasDay = aligned <= prevMonthEnd
    return { start: month, end: today, prevStart, prevEnd: hasDay ? aligned : prevMonthEnd, partialDay: hasDay ? aligned : null }
  }
  if (preset === 'previousMonth') {
    const [start, end] = previousMonth(month)
    const [prevStart, prevEnd] = previousMonth(start)
    return { start, end, prevStart, prevEnd, partialDay: null }
  }
  const [start, end] = {
    today: [today, today],
    yesterday: [addDays(today, -1), addDays(today, -1)],
    last7days: [addDays(today, -6), today],
    last30days: [addDays(today, -29), today],
    custom: [from, to],
  }[preset]
  const span = daysInRange(start, end)
  const shift = span === 1 ? 7 : span // a single day compares with the same weekday last week
  const prevEnd = addDays(end, -shift)
  return { start, end, prevStart: addDays(start, -shift), prevEnd, partialDay: end === today ? prevEnd : null }
}

// The report requests needed: day ranges for daily totals, and single days for hourly totals.
export function footfallPlan(periods) {
  const starts = periods.map((p) => p.prevStart).sort()
  const ends = periods.map((p) => p.end).sort()
  const [first, last] = [starts[0], ends[ends.length - 1]]
  const ranges = daysInRange(first, last) <= MAX_RANGE_DAYS
    ? [[first, last]]
    : periods.flatMap((p) => [[p.start, p.end], [p.prevStart, p.prevEnd]])
  const hours = periods.flatMap((p) => [p.partialDay, ...(p.start === p.end ? [p.start, p.prevStart] : [])])
  // Period totals carry the male count, which the API gives per period, not per day.
  const totals = periods.map((p) => [p.start, p.end])
  return { ranges, hours: [...new Set(hours.filter(Boolean))].sort(), totals }
}

// ─── Footfall: Map sensorId -> { daily: Map day -> entries, hourly: Map day -> [24], reported: Set of days, latest } ─

export function footfallRequests(lines, { ranges, hours, totals = [] }) {
  const requests = []
  for (let i = 0; i < lines.length; i += MAX_LINES) {
    const line_keys = lines.slice(i, i + MAX_LINES).map(({ sensor_id, line_uuid }) => ({ sensor_id, line_uuid }))
    for (const [start_date, end_date] of ranges) requests.push({ start_date, end_date, line_keys, metrics: ['daily_footfall'] })
    for (const day of hours) requests.push({ start_date: day, end_date: day, line_keys, metrics: ['hourly_footfall'] })
    for (const [start_date, end_date] of totals) requests.push({ start_date, end_date, line_keys, metrics: ['entries', 'male'] })
  }
  return requests
}

export function mergeFootfall(reports) {
  // Ranges can overlap, so collect per line (last write wins) before adding lines together.
  const byLine = new Map()
  for (const report of reports) {
    for (const line of report.lines) {
      const key = `${line.sensor_id}|${line.line_uuid}`
      if (!byLine.has(key)) byLine.set(key, { sensorId: line.sensor_id, daily: new Map(), hourly: new Map(), totals: new Map(), reported: new Set(), latest: null })
      const entry = byLine.get(key)
      if (line.metrics.male != null) entry.totals.set(`${report.start_date}|${report.end_date}`, { entries: line.metrics.entries, male: line.metrics.male })
      for (const d of line.metrics.daily ?? []) {
        entry.daily.set(d.date, d.entries)
        if (d.readings) entry.reported.add(d.date)
      }
      if (line.metrics.hourly) entry.hourly.set(report.start_date, line.metrics.hourly.map((h) => h.entries))
      if (line.latest_reading_at > (entry.latest ?? '')) entry.latest = line.latest_reading_at
    }
  }
  const footfall = new Map()
  for (const { sensorId, daily, hourly, totals, reported, latest } of byLine.values()) {
    if (!footfall.has(sensorId)) footfall.set(sensorId, { daily: new Map(), hourly: new Map(), totals: new Map(), reported: new Set(), latest: null })
    const sensor = footfall.get(sensorId)
    for (const [day, n] of daily) sensor.daily.set(day, (sensor.daily.get(day) ?? 0) + n)
    for (const [day, hours] of hourly) sensor.hourly.set(day, hours.map((n, h) => n + (sensor.hourly.get(day)?.[h] ?? 0)))
    for (const [range, t] of totals) {
      const prev = sensor.totals.get(range) ?? { entries: 0, male: 0 }
      sensor.totals.set(range, { entries: prev.entries + t.entries, male: prev.male + t.male })
    }
    for (const day of reported) sensor.reported.add(day)
    if (latest > (sensor.latest ?? '')) sensor.latest = latest
  }
  return footfall
}

const EMPTY = { daily: new Map(), hourly: new Map(), totals: new Map(), reported: new Set(), latest: null }
const sum = (list) => list.reduce((a, b) => a + b, 0)
const daysOf = (start, end) => Array.from({ length: Math.max(0, daysInRange(start, end)) }, (_, i) => addDays(start, i))

export const growth = (cur, prev) => (prev ? Math.round(((cur - prev) / prev) * 1000) / 10 : null)

// Entries of the given sensors in the period and in the comparable part of the previous one.
export function periodFigures(sensorIds, period, footfall, now) {
  const days = daysOf(period.start, period.end)
  const prevDays = daysOf(period.prevStart, period.prevEnd)
  const [hour, minute] = [Number(now.slice(11, 13)), Number(now.slice(14, 16))]
  let current = 0
  let previous = 0
  for (const id of sensorIds) {
    const { daily, hourly } = footfall.get(id) ?? EMPTY
    current += sum(days.map((d) => daily.get(d) ?? 0))
    previous += sum(prevDays.map((d) => {
      if (d !== period.partialDay) return daily.get(d) ?? 0
      const hours = hourly.get(d) ?? []
      // Hourly totals are the finest available, so the running hour is counted by its elapsed share.
      return sum(hours.slice(0, hour)) + (hours[hour] ?? 0) * (minute / 60)
    }))
  }
  previous = Math.round(previous)
  // Sensors installed partway through the previous period would show huge false growth, so at least
  // half of its days must have readings for a percentage to be shown.
  const covered = prevDays.filter((d) => sensorIds.some((id) => footfall.get(id)?.reported.has(d))).length
  return { current, previous, growth: covered * 2 >= prevDays.length ? growth(current, previous) : null }
}

export function latestReading(sensorIds, footfall) {
  return sensorIds.reduce((max, id) => {
    const latest = footfall.get(id)?.latest
    return latest && latest > (max ?? '') ? latest : max
  }, null)
}

// ─── Executive metrics ───────────────────────────────────────────────────────

// Average daily footfall per store: entries / store-days with data. A store-day counts when any of the
// store's sensors in scope sent a reading that day, so stores opened, closed or broken mid-period are not
// averaged over days they could not count. storeSensors: [[storeId, sensorIds]]. null = no store reported.
export function avgDailyPerStore(storeSensors, period, footfall) {
  const days = daysOf(period.start, period.end)
  let entries = 0
  let storeDays = 0
  for (const [, ids] of storeSensors) {
    for (const d of days) {
      if (!ids.some((id) => footfall.get(id)?.reported.has(d))) continue
      storeDays++
      entries += sum(ids.map((id) => footfall.get(id)?.daily.get(d) ?? 0))
    }
  }
  return storeDays ? Math.round(entries / storeDays) : null
}

// Stores by their own change versus the previous period; growth null = not enough history to compare.
export function storeDistribution(rows) {
  const out = { up: 0, down: 0, flat: 0, insufficient: 0 }
  for (const r of rows) out[r.growth == null ? 'insufficient' : r.growth > 0 ? 'up' : r.growth < 0 ? 'down' : 'flat']++
  return out
}

// Share of expected sensor-days in the period that have at least one reading. A sensor is expected from
// the first day it reported in the loaded window (a new install is not missing before it existed); one
// that never reported is expected every day. The API counts readings per day, not per reporting interval,
// so this is day-level completeness. gaps: sensors missing at least one expected day.
export function reportingCoverage(sensorIds, period, footfall, today) {
  const days = daysOf(period.start, period.end < today ? period.end : today)
  let expected = 0
  let received = 0
  const gaps = []
  for (const id of sensorIds) {
    const reported = footfall.get(id)?.reported ?? new Set()
    const first = [...reported].sort()[0]
    const own = first && first > days[0] ? days.filter((d) => d >= first) : days
    const got = own.filter((d) => reported.has(d)).length
    expected += own.length
    received += got
    if (got < own.length) gaps.push(id)
  }
  return expected ? { pct: Math.round((received / expected) * 1000) / 10, gaps } : null
}

// Male and female-or-unclassified entries of the period. The sensor counts everyone it cannot classify
// in the female category, so it is not a count of confirmed women.
export function genderFigures(sensorIds, period, footfall) {
  const range = `${period.start}|${period.end}`
  let entries = 0
  let male = 0
  for (const id of sensorIds) {
    const t = footfall.get(id)?.totals.get(range)
    if (t) { entries += t.entries; male += t.male }
  }
  if (!entries) return { entries: 0, male: 0, female: 0, malePct: null, femalePct: null }
  const malePct = Math.round((male / entries) * 1000) / 10
  const femalePct = Math.round(1000 - malePct * 10) / 10 // from the same rounding, so the two add up to 100
  return { entries, male, female: entries - male, malePct, femalePct }
}

// ─── Sensors ─────────────────────────────────────────────────────────────────

export const minutesBetween = (from, to) => (Date.parse(`${to.slice(0, 19)}Z`) - Date.parse(`${from.slice(0, 19)}Z`)) / 60000

// online | delayed | offline | unknown. "delayed": the device is connected but its counts are not arriving.
// Without footfall data only the server's own status is used.
export function sensorState(sensor, footfall, now) {
  const status = String(sensor.status ?? '').toLowerCase()
  if (status === 'offline') return 'offline'
  if (status !== 'online') return 'unknown'
  if (!footfall) return 'online'
  const latest = footfall.get(sensor.id)?.latest
  return latest && minutesBetween(latest, now) <= DELAYED_AFTER_MIN ? 'online' : 'delayed'
}

// Connected, but no visitor count for a while: connectivity and data freshness are separate facts.
// sensor: a /sensors/ row, whose timestamps are ISO instants.
export const countsDelayed = (sensor, nowMs) => String(sensor.status ?? '').toLowerCase() === 'online'
  && (!sensor.last_reading_at || nowMs - Date.parse(sensor.last_reading_at) > DELAYED_AFTER_MIN * 60000)

// ─── Hierarchy: Country > Location > Store > Sensor ──────────────────────────

// '' = no location set. Case and spacing differences do not split a location.
const mallKey = (store) => (store.location ?? '').trim().replace(/\s+/g, ' ').toLowerCase()

// [{ key, code, name, stores, malls: [{ key, name, stores }] }]
export function groupLocations(stores, locale) {
  return groupByCountry(stores, locale).map((c) => {
    const malls = new Map()
    for (const s of c.stores) {
      const mall = mallKey(s)
      if (!malls.has(mall)) malls.set(mall, { key: `${c.code}|${mall}`, name: (s.location ?? '').trim(), stores: [] })
      malls.get(mall).stores.push(s)
    }
    return { key: c.code, code: c.code, name: c.name, stores: c.stores, malls: [...malls.values()] }
  })
}

// Selection tree. Keys use backend ids: c:<country code>, l:<country>|<location>, s:<store id>, x:<sensor id>.
// { roots, nodes: Map key -> { key, type, id, name, parent, children, sensor? } }
export function hierarchyTree(countries, sensors) {
  const nodes = new Map()
  const add = (node, parent) => {
    nodes.set(node.key, { ...node, parent: parent?.key ?? null, children: [] })
    if (parent) parent.children.push(node.key)
    return nodes.get(node.key)
  }
  const byStore = new Map()
  for (const s of sensors) byStore.set(s.store_id, [...(byStore.get(s.store_id) ?? []), s])
  const roots = countries.map((c) => {
    const country = add({ key: `c:${c.code}`, type: 'country', id: c.code, name: c.name })
    for (const m of c.malls) {
      const location = add({ key: `l:${m.key}`, type: 'location', id: m.key, name: m.name }, country)
      for (const st of m.stores) {
        const store = add({ key: `s:${st.id}`, type: 'store', id: st.id, name: st.name }, location)
        for (const x of byStore.get(st.id) ?? []) add({ key: `x:${x.id}`, type: 'sensor', id: x.id, name: x.name || `#${x.id}`, sensor: x }, store)
      }
    }
    return country.key
  })
  return { roots, nodes }
}

const ancestors = (nodes, key) => {
  const out = []
  for (let p = nodes.get(key)?.parent; p; p = nodes.get(p).parent) out.push(p)
  return out
}
const descendants = (nodes, key) => nodes.get(key).children.flatMap((c) => [c, ...descendants(nodes, c)])

// checked | partial | unchecked. A node is checked when it or an ancestor is selected.
export function nodeState(nodes, selected, key) {
  if (selected.has(key) || ancestors(nodes, key).some((a) => selected.has(a))) return 'checked'
  return descendants(nodes, key).some((d) => selected.has(d)) ? 'partial' : 'unchecked'
}

// Tri-state toggle. The result never holds a node together with an ancestor or descendant, so nothing is
// counted twice; a fully selected parent replaces its children. Countries stay listed even when all are selected,
// or the only country of an organization could never be ticked.
export function toggleNode({ nodes }, list, key) {
  const selected = new Set(list)
  const path = [key, ...ancestors(nodes, key)]
  const owner = path.find((k) => selected.has(k))
  if (owner) {
    selected.delete(owner)
    // Unchecking inside a selected branch keeps the rest of that branch.
    for (let i = path.indexOf(owner); i > 0; i--) {
      for (const sibling of nodes.get(path[i]).children) if (sibling !== path[i - 1]) selected.add(sibling)
    }
  } else {
    for (const d of descendants(nodes, key)) selected.delete(d)
    selected.add(key)
    for (let p = nodes.get(key).parent; p; p = nodes.get(p).parent) {
      const kids = nodes.get(p).children
      if (!kids.every((c) => selected.has(c))) break
      kids.forEach((c) => selected.delete(c))
      selected.add(p)
    }
  }
  return [...selected]
}

// The stores and sensors a selection covers. A store counts when it or an ancestor is selected, or when
// one of its sensors is. Keys no longer in the tree (a deleted store, say) are ignored.
export function resolveScope({ nodes, roots }, list) {
  const selected = new Set(list.filter((k) => nodes.has(k)))
  const all = selected.size === 0 || roots.every((r) => selected.has(r)) // nothing or everything: the whole organization
  const storeIds = new Set()
  const sensorIds = new Set()
  for (const node of nodes.values()) {
    if ((node.type !== 'store' && node.type !== 'sensor') || !(all || nodeState(nodes, selected, node.key) === 'checked')) continue
    if (node.type === 'store') storeIds.add(node.id)
    else { sensorIds.add(node.id); storeIds.add(node.sensor.store_id) }
  }
  return { all, storeIds, sensorIds }
}

// Gender figures of the countries in scope, each with its locations and their stores as children. Keys are hierarchyTree()'s.
// Every row counts its own sensors once, so children add up to their parent. missing: visitors were counted, but not by gender.
export function genderRows({ roots, nodes }, scope, period, footfall) {
  const days = daysOf(period.start, period.end)
  const build = (key) => {
    const node = nodes.get(key)
    const isStore = node.type === 'store'
    if (isStore && !scope.storeIds.has(node.id)) return []
    let children = isStore ? [] : node.children.flatMap(build)
    if (!isStore && !children.length) return []
    const sensorIds = isStore ? node.children.map((k) => nodes.get(k).id).filter((id) => scope.sensorIds.has(id)) : children.flatMap((c) => c.sensorIds)
    // Stores without any location sit directly under their country.
    if (node.type === 'country' && children.every((c) => !c.name)) children = children.flatMap((c) => c.children)
    const gender = footfall && genderFigures(sensorIds, period, footfall)
    return [{
      key, name: node.name, code: node.type === 'country' ? node.id : undefined, sensorIds, children, gender,
      missing: !!gender && !gender.entries && sensorIds.some((id) => days.some((d) => footfall.get(id)?.daily.get(d))),
    }]
  }
  return roots.flatMap(build)
}

// The rows of the selected nodes, or every country when nothing is selected. A node without a row (a sensor) gives its parent's.
export function selectedRows(rows, { nodes }, list) {
  const byKey = new Map()
  const index = (row) => { byKey.set(row.key, row); row.children.forEach(index) }
  rows.forEach(index)
  const found = new Set()
  for (let key of list) {
    while (key && !byKey.has(key)) key = nodes.get(key)?.parent
    if (key) found.add(byKey.get(key))
  }
  return found.size ? [...found] : rows
}


// ─── Audit events ────────────────────────────────────────────────────────────

const EVENT_TYPES = ['store', 'sensor', 'user', 'organization']

// Management changes from the activity log (sign-ins and report downloads are left to the full log).
export function managementEvents(logs, storesById, sensorsById) {
  return logs
    .filter((log) => EVENT_TYPES.includes(log.details?.resource_type))
    .map(({ id, action, created_at, details: d }) => {
      const sensor = d.resource_type === 'sensor' ? sensorsById.get(d.resource_id) : null
      const store = storesById.get(d.resource_type === 'store' ? d.resource_id : (d.store_id ?? sensor?.store_id))
      const own = d.resource_type === 'store' ? store : sensor
      const flag = d.is_active ?? d.is_enabled
      return {
        id, action, at: created_at, type: d.resource_type,
        name: d.name ?? own?.name ?? (d.resource_type === 'organization' ? null : `#${d.resource_id}`),
        storeId: store?.id ?? null,
        store: d.resource_type === 'store' ? null : store?.name ?? null,
        country: store?.country_code ?? d.country_code ?? null,
        warning: action.endsWith('_delete') || flag?.to === false,
      }
    })
}
