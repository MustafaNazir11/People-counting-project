import assert from 'node:assert/strict'
import test from 'node:test'
import { sensorOperation } from './sensorOperation.js'

test('a sensor that cannot count always has a reason', () => {
  const key = (activation, license_status, is_active = true) => sensorOperation({ activation, license_status }, { is_active }).key
  assert.equal(key('active', 'active'), 'active')
  assert.equal(key('active', 'none'), 'active') // running since before licenses existed
  assert.equal(key('blocked', 'expired'), 'expired')
  assert.equal(key('blocked', 'scheduled'), 'scheduled')
  assert.equal(key('pending_license', 'none'), 'unlicensed')
  assert.equal(key('pending_license', 'expired'), 'expired')
  assert.equal(key('ready', 'active'), 'ready')
  assert.equal(key('active', 'active', false), 'storeInactive')
})
