// Run with: npm test
import assert from 'node:assert/strict'
import test from 'node:test'
import { combineGender, peakHours } from './compare.js'

test('peakHours keeps every tied maximum', () => {
  const v = Array(24).fill(0)
  Object.assign(v, { 10: 120, 11: 149, 12: 149, 13: 90 })
  assert.deepEqual(peakHours(v), [11, 12])
  v[13] = 150  // a new reading moves the peak
  assert.deepEqual(peakHours(v), [13])
})

test('peakHours: all zero or no data is no peak', () => {
  assert.deepEqual(peakHours(Array(24).fill(0)), [])
  assert.deepEqual(peakHours(Array(24).fill(null)), [])
})

test('combineGender sums counts, skips no-data and duplicate scopes', () => {
  const g = combineGender([
    { key: 'a', has: true, male: 30, female: 70 },
    { key: 'b', has: true, male: 10, female: 90 },
    { key: 'a', has: true, male: 30, female: 70 },  // same store picked twice
    { key: 'c', has: false, male: null, female: null },
  ])
  assert.equal(g.male, 40)
  assert.equal(g.female, 160)
  assert.equal(g.malePct, 20)   // 40/200, not the mean of 30% and 10%
  assert.equal(g.femalePct, 80)
  assert.equal(combineGender([{ key: 'x', has: false }]).has, false)
})

test('rolling presets end today and include it', async () => {
  const { addDays, kuwaitToday, resolvePeriod } = await import('./periods.js')
  const today = kuwaitToday()
  assert.deepEqual(resolvePeriod('today', {}), [today, today])
  assert.deepEqual(resolvePeriod('last7days', {}), [addDays(today, -6), today])
  assert.deepEqual(resolvePeriod('last30days', {}), [addDays(today, -29), today])
})
