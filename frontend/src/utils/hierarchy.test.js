// Run with: npm test
import assert from 'node:assert/strict'
import test from 'node:test'
import { countryName, countryOptions, filterUsers, groupByCountry, userCountsByStore } from './hierarchy.js'

const stores = [
  { id: 1, name: 'Marina', country_code: 'KW', is_active: true },
  { id: 2, name: 'Avenues', country_code: 'KW', is_active: true },
  { id: 3, name: 'Phoenix', country_code: 'IN', is_active: false },
]
const storesById = new Map(stores.map((s) => [s.id, s]))
const users = [
  { id: 10, name: 'Admin', email: 'a@x.com', designation: null, role: 'org_admin', is_active: true, store_ids: [] },
  { id: 11, name: 'Sara', email: 's@x.com', designation: 'Floor manager', role: 'store_user', is_active: true, store_ids: [1] },
  { id: 12, name: 'Ravi', email: 'r@x.com', designation: null, role: 'store_user', is_active: false, store_ids: [2, 3] },
]
const names = (list) => list.map((u) => u.name)

test('country names follow the locale and options exclude non-countries', () => {
  assert.equal(countryName('KW'), 'Kuwait')
  assert.notEqual(countryName('KW', 'ar'), 'Kuwait')
  const codes = countryOptions().map((o) => o.code)
  assert.ok(codes.includes('KW') && codes.includes('IN'))
  assert.ok(!codes.includes('EU') && !codes.includes('ZZ'))
})

test('stores are grouped by country, both sorted by name', () => {
  const groups = groupByCountry(stores)
  assert.deepEqual(groups.map((g) => g.code), ['IN', 'KW'])
  assert.deepEqual(groups[1].stores.map((s) => s.name), ['Avenues', 'Marina'])
})

test('users filter by store, country, status, multi-store and search', () => {
  assert.deepEqual(names(filterUsers(users, {}, storesById)), ['Admin', 'Sara', 'Ravi'])
  assert.deepEqual(names(filterUsers(users, { storeId: 1 }, storesById)), ['Sara'])
  assert.deepEqual(names(filterUsers(users, { country: 'KW' }, storesById)), ['Sara', 'Ravi'])
  assert.deepEqual(names(filterUsers(users, { country: 'IN' }, storesById)), ['Ravi'])
  // One location's stores: a user assigned to two of them is listed once.
  assert.deepEqual(names(filterUsers(users, { storeIds: new Set([2, 3]) }, storesById)), ['Ravi'])
  assert.deepEqual(names(filterUsers(users, { status: 'inactive' }, storesById)), ['Ravi'])
  assert.deepEqual(names(filterUsers(users, { multiOnly: true }, storesById)), ['Ravi'])
  assert.deepEqual(names(filterUsers(users, { query: 'floor' }, storesById)), ['Sara'])
  assert.deepEqual(names(filterUsers(users, { query: 'S@X' }, storesById)), ['Sara'])
})

test('user counts per store include multi-store users once per store', () => {
  assert.deepEqual([...userCountsByStore(users)], [[1, 1], [2, 1], [3, 1]])
})
