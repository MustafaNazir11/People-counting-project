// Run with: npm test
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  avgDailyPerStore, countsDelayed, footfallPlan, footfallRequests, genderFigures, genderRows, groupLocations, hierarchyTree, latestReading,
  managementEvents, mergeFootfall, nodeState, periodFigures, reportingCoverage, resolveOverviewPeriod, resolveScope, selectedRows,
  sensorState, storeDistribution, toggleNode,
} from './orgOverview.js'

const period = (preset, today, extra) => resolveOverviewPeriod({ preset, ...extra }, today)
const hours = (map) => Array.from({ length: 24 }, (_, hour) => ({ hour, entries: map[hour] ?? 0 }))
const line = (sensor_id, line_uuid, metrics, latest_reading_at = null) => ({ sensor_id, line_uuid, metrics, latest_reading_at })

test('single days compare with the same weekday, ranges with the preceding range', () => {
  assert.deepEqual(period('today', '2026-12-31'), { start: '2026-12-31', end: '2026-12-31', prevStart: '2026-12-24', prevEnd: '2026-12-24', partialDay: '2026-12-24' })
  assert.deepEqual(period('yesterday', '2026-12-31'), { start: '2026-12-30', end: '2026-12-30', prevStart: '2026-12-23', prevEnd: '2026-12-23', partialDay: null })
  assert.deepEqual(period('last7days', '2026-12-31'), { start: '2026-12-25', end: '2026-12-31', prevStart: '2026-12-18', prevEnd: '2026-12-24', partialDay: '2026-12-24' })
  assert.equal(period('custom', '2026-12-31', { from: '2026-12-01', to: '2026-12-10' }).prevStart, '2026-11-21')
})

test('month presets follow calendar months, including short months and year ends', () => {
  assert.deepEqual(period('thisMonth', '2027-01-05'), { start: '2027-01-01', end: '2027-01-05', prevStart: '2026-12-01', prevEnd: '2026-12-05', partialDay: '2026-12-05' })
  assert.deepEqual(period('thisMonth', '2026-03-31'), { start: '2026-03-01', end: '2026-03-31', prevStart: '2026-02-01', prevEnd: '2026-02-28', partialDay: null })
  assert.deepEqual(period('previousMonth', '2026-01-15'), { start: '2025-12-01', end: '2025-12-31', prevStart: '2025-11-01', prevEnd: '2025-11-30', partialDay: null })
})

test('requests stay inside the report API limits', () => {
  const long = period('custom', '2026-12-31', { from: '2026-01-01', to: '2026-12-31' })
  assert.ok(footfallPlan([period('today', '2026-12-31'), long]).ranges.length > 1)
  const plan = footfallPlan([period('today', '2026-12-31'), period('thisMonth', '2026-12-31')])
  assert.deepEqual(plan, { ranges: [['2026-11-01', '2026-12-31']], hours: ['2026-12-24', '2026-12-31'], totals: [['2026-12-31', '2026-12-31'], ['2026-12-01', '2026-12-31']] })
  const lines = Array.from({ length: 45 }, (_, i) => ({ sensor_id: i, line_uuid: 'a', line_name: 'x' }))
  const requests = footfallRequests(lines, plan)
  assert.equal(requests.length, 3 * 5) // per batch: 1 range, 2 hourly days, 2 period totals
  assert.ok(requests.every((r) => r.line_keys.length <= 20))
})

const NOW = '2026-12-31T12:30:00'
const footfall = mergeFootfall([
  { start_date: '2026-12-18', lines: [
    line(1, 'a', { daily: [{ date: '2026-12-24', entries: 100, readings: 1 }, { date: '2026-12-31', entries: 30, readings: 1 }] }, '2026-12-31T12:29:00'),
    line(1, 'b', { daily: [{ date: '2026-12-31', entries: 12, readings: 1 }] }, '2026-12-31T12:20:00'),
    line(2, 'a', { daily: [{ date: '2026-12-24', entries: 10, readings: 1 }] }, '2026-12-31T09:00:00'),
  ] },
  // The same line and day again, from an overlapping range: must not double.
  { start_date: '2026-12-31', lines: [line(1, 'a', { daily: [{ date: '2026-12-31', entries: 30, readings: 1 }] })] },
  { start_date: '2026-12-24', lines: [line(1, 'a', { hourly: hours({ 10: 40, 12: 20, 18: 40 }) })] },
  { start_date: '2026-12-31', lines: [line(1, 'a', { hourly: hours({ 11: 30 }) }), line(1, 'b', { hourly: hours({ 11: 12 }) })] },
])

test('today is compared with last week only up to the current time', () => {
  // 40 before noon + half of the 12:00 hour; the 18:00 hour has not happened yet.
  assert.deepEqual(periodFigures([1], period('today', '2026-12-31'), footfall, NOW), { current: 42, previous: 50, growth: -16 })
  assert.equal(periodFigures([3], period('today', '2026-12-31'), footfall, NOW).growth, null)
})

test('no percentage when most of the previous period was not recorded', () => {
  const week = period('last7days', '2026-12-31')
  const { previous, growth } = periodFigures([1], week, footfall, NOW) // one recorded day out of seven
  assert.deepEqual([previous, growth], [50, null])
})

test('sensor state separates offline, delayed and unknown', () => {
  const state = (id, status) => sensorState({ id, status }, footfall, NOW)
  assert.deepEqual([state(1, 'online'), state(2, 'online'), state(2, 'offline'), state(9, 'online'), state(1, null)],
    ['online', 'delayed', 'offline', 'delayed', 'unknown'])
  assert.equal(sensorState({ id: 2, status: 'online' }, null, NOW), 'online')
  assert.equal(latestReading([1, 2], footfall), '2026-12-31T12:29:00')
})

test('locations ignore case and spacing', () => {
  const stores = [
    { id: 1, name: 'A', location: 'The Avenues', country_code: 'KW' },
    { id: 2, name: 'B', location: ' the  avenues ', country_code: 'KW' },
    { id: 3, name: 'C', location: null, country_code: 'KW' },
    { id: 4, name: 'D', location: 'The Avenues', country_code: 'BH' },
  ]
  const kuwait = groupLocations(stores).find((c) => c.code === 'KW')
  assert.deepEqual(kuwait.malls.map((m) => [m.name, m.stores.length]), [['The Avenues', 2], ['', 1]])
})

// KW > Avenues > stores 1 (sensors 11, 12) and 2 (no sensors); BH > Seef > store 3 (sensor 31).
const tree = hierarchyTree(groupLocations([
  { id: 1, name: 'A', location: 'Avenues', country_code: 'KW' },
  { id: 2, name: 'B', location: 'Avenues', country_code: 'KW' },
  { id: 3, name: 'C', location: 'Seef', country_code: 'BH' },
]), [{ id: 11, store_id: 1, name: 'Door 1' }, { id: 12, store_id: 1, name: 'Door 2' }, { id: 31, store_id: 3, name: 'Main' }])
const scopeOf = (list) => { const r = resolveScope(tree, list); return [[...r.storeIds].sort(), [...r.sensorIds].sort()] }

test('hierarchy lists only real children, keyed by id', () => {
  assert.deepEqual(tree.roots.sort(), ['c:BH', 'c:KW'])
  assert.deepEqual(tree.nodes.get('l:KW|avenues').children, ['s:1', 's:2'])
  assert.deepEqual(tree.nodes.get('s:1').children, ['x:11', 'x:12'])
  assert.deepEqual(tree.nodes.get('s:2').children, [])
})

test('selection cascades down, narrows, and never double counts', () => {
  assert.deepEqual(scopeOf([]), [[1, 2, 3], [11, 12, 31]])
  assert.deepEqual(scopeOf(['c:KW']), [[1, 2], [11, 12]])
  // Selecting a child of a selected parent changes nothing; the stored list keeps only the parent.
  assert.deepEqual(toggleNode(tree, ['s:1'], 'c:KW'), ['c:KW'])
  // Unchecking a sensor inside a selected country keeps the rest of the country.
  const narrowed = toggleNode(tree, ['c:KW'], 'x:12')
  assert.deepEqual(narrowed.sort(), ['s:2', 'x:11'])
  assert.deepEqual(scopeOf(narrowed), [[1, 2], [11]])
  assert.equal(nodeState(tree.nodes, new Set(narrowed), 's:1'), 'partial')
  // Every child selected collapses into the parent; every country stays ticked and means the whole organization.
  assert.deepEqual(toggleNode(tree, narrowed, 'x:12'), ['c:KW'])
  assert.deepEqual(toggleNode(tree, ['c:KW'], 'c:BH'), ['c:KW', 'c:BH'])
  assert.equal(resolveScope(tree, ['c:KW', 'c:BH']).all, true)
  assert.equal(resolveScope(tree, ['c:KW']).all, false)
  // An organization with a single country can still tick it.
  const single = hierarchyTree(groupLocations([{ id: 1, name: 'A', country_code: 'KW' }], 'en'), [])
  assert.deepEqual(toggleNode(single, [], 'c:KW'), ['c:KW'])
  assert.deepEqual(toggleNode(single, ['c:KW'], 'c:KW'), [])
  assert.deepEqual(scopeOf(['c:KW', 'x:31', 'gone']), [[1, 2, 3], [11, 12, 31]])
})

test('average daily footfall per store counts only store-days with data', () => {
  const data = mergeFootfall([{ start_date: '2026-12-25', end_date: '2026-12-31', lines: [
    line(1, 'a', { daily: [{ date: '2026-12-30', entries: 100, readings: 5 }, { date: '2026-12-31', entries: 50, readings: 5 }] }),
    line(2, 'a', { daily: [{ date: '2026-12-31', entries: 30, readings: 5 }] }),
    line(3, 'a', { daily: [] }),
  ] }])
  const week = period('last7days', '2026-12-31')
  // (100 + 50 + 30) over 3 store-days; store 3 never reported and is left out.
  assert.equal(avgDailyPerStore([[1, [1]], [2, [2]], [3, [3]]], week, data), 60)
  assert.equal(avgDailyPerStore([[3, [3]]], week, data), null)
  // Coverage: sensor 1 from 30th (2/2), sensor 2 from 31st (1/1), sensor 3 never (0/7).
  assert.deepEqual(reportingCoverage([1, 2, 3], week, data, '2026-12-31'), { pct: 30, gaps: [3] })
})

test('store distribution leaves stores without history out of up and down', () => {
  assert.deepEqual(storeDistribution([{ growth: 5 }, { growth: -1 }, { growth: null }, { growth: 0 }, { growth: 2 }]),
    { up: 2, down: 1, flat: 1, insufficient: 1 })
})

test('gender shares add to 100', () => {
  const data = mergeFootfall([{ start_date: '2026-12-01', end_date: '2026-12-31', lines: [
    line(1, 'a', { entries: 300, male: 100 }), line(1, 'b', { entries: 100, male: 68 }), line(2, 'a', { entries: 0, male: 0 }),
  ] }])
  const month = { start: '2026-12-01', end: '2026-12-31' }
  assert.deepEqual(genderFigures([1, 2], month, data),
    { entries: 400, male: 168, female: 232, malePct: 42, femalePct: 58 })
  assert.equal(genderFigures([2], month, data).malePct, null)
})

test('gender rows add up from store to location to country, once per sensor', () => {
  const stores = [
    { id: 1, name: 'A', country_code: 'KW', location: 'Avenues' }, { id: 2, name: 'B', country_code: 'KW', location: 'avenues ' },
    { id: 3, name: 'C', country_code: 'KW', location: 'Marina' }, { id: 4, name: 'D', country_code: 'BH', location: null },
  ]
  const own = [[11, 1], [12, 1], [21, 2], [31, 3], [41, 4]].map(([id, store_id]) => ({ id, store_id }))
  const month = { start: '2026-12-01', end: '2026-12-31' }
  const data = mergeFootfall([
    { start_date: month.start, end_date: month.end, lines: [
      line(11, 'a', { entries: 100, male: 33 }), line(12, 'a', { entries: 50, male: 50 }), line(21, 'a', { entries: 7, male: 0 }), line(41, 'a', { entries: 9, male: null }),
    ] },
    { start_date: month.start, end_date: month.end, lines: [line(41, 'a', { daily: [{ date: '2026-12-05', entries: 9, readings: 1 }] })] },
  ])
  const hierarchy = hierarchyTree(groupLocations(stores, 'en'), own)
  const rowsOf = (list) => genderRows(hierarchy, resolveScope(hierarchy, list), month, data)
  const rows = rowsOf([])
  const check = (row) => {
    if (row.gender.malePct != null) assert.equal(Math.round((row.gender.malePct + row.gender.femalePct) * 10), 1000)
    if (!row.children.length) return
    for (const f of ['entries', 'male', 'female']) assert.equal(row.children.reduce((n, c) => n + c.gender[f], 0), row.gender[f], `${row.key} ${f}`)
    row.children.forEach(check)
  }
  rows.forEach(check)
  const [bahrain, kuwait] = rows
  assert.deepEqual([kuwait.key, kuwait.gender.entries, kuwait.gender.male], ['c:KW', 157, 83])
  assert.deepEqual(kuwait.children.map((c) => [c.key, c.children.map((s) => s.key)]), [['l:KW|avenues', ['s:1', 's:2']], ['l:KW|marina', ['s:3']]])
  // Counted visitors without a gender split are missing data; no visitors at all is not.
  assert.deepEqual([bahrain.missing, bahrain.gender.malePct, bahrain.children.map((s) => s.key)], [true, null, ['s:4']])
  assert.equal(kuwait.children[1].missing, false)

  assert.equal(rowsOf(['s:2'])[0].gender.entries, 7) // scope narrows every level
  const pies = (list) => selectedRows(rowsOf(list), hierarchy, list).map((r) => r.key)
  assert.deepEqual([pies([]), pies(['l:KW|avenues']), pies(['s:1', 's:2']), pies(['x:11']), pies(['l:BH|'])],
    [['c:BH', 'c:KW'], ['l:KW|avenues'], ['s:1', 's:2'], ['s:1'], ['c:BH']])
  assert.equal(genderRows(hierarchy, resolveScope(hierarchy, []), month, null)[0].gender, null)
})

test('events keep management changes only and resolve their store and country', () => {
  const stores = new Map([[1, { id: 1, name: 'Zara', country_code: 'KW' }]])
  const sensors = new Map([[5, { id: 5, name: 'Door', store_id: 1 }]])
  const events = managementEvents([
    { id: 1, action: 'login', details: { actor: 'user' } },
    { id: 2, action: 'sensor_status', details: { resource_type: 'sensor', resource_id: 5, name: 'Door', is_enabled: { from: true, to: false } } },
    { id: 3, action: 'store_update', details: { resource_type: 'store', resource_id: 1, changes: {} } },
    { id: 4, action: 'sensor_update', details: { resource_type: 'sensor', resource_id: 99, changes: {} } },
  ], stores, sensors)
  assert.deepEqual(events.map((e) => [e.id, e.name, e.store, e.country, e.warning]),
    [[2, 'Door', 'Zara', 'KW', true], [3, 'Zara', null, 'KW', false], [4, '#99', null, null, false]])
  assert.deepEqual(events.map((e) => e.storeId), [1, 1, null])
})

test('counts are delayed only for a connected sensor without a recent count', () => {
  const now = Date.parse('2026-12-31T09:00:00Z')
  const sensor = (status, last_reading_at) => countsDelayed({ status, last_reading_at }, now)
  assert.equal(sensor('online', '2026-12-31T11:50:00+03:00'), false)
  assert.equal(sensor('online', '2026-12-31T08:40:00Z'), true)
  assert.equal(sensor('online', null), true)
  assert.equal(sensor('offline', null), false) // offline is its own state
})
