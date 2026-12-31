// Run with: npm test
import assert from 'node:assert/strict'
import test from 'node:test'
import { COUNTRY_PATHS, WORLD } from '../components/org-overview/worldMap.js'
import { countryBox, fitBoxes } from './mapViewport.js'

const fit = (...codes) => fitBoxes(codes.map((c) => countryBox(COUNTRY_PATHS[c])), WORLD)
const width = ([x0, , x1]) => x1 - x0
const inside = ([x0, y0, x1, y1], [a, b, c, d]) => x0 >= a && y0 >= b && x1 <= c && y1 <= d

test('the view follows the operating countries', () => {
  assert.ok(width(fit('KW')) < 12)
  assert.ok(width(fit('KW', 'AE', 'SA')) < 100)
  assert.ok(width(fit('IN', 'KW')) > width(fit('KW', 'AE', 'SA')))
  assert.ok(width(fit('US', 'AU')) > 800)
  assert.deepEqual(fit(), WORLD)
})

test('every operating country stays in view, with room around it', () => {
  for (const codes of [['KW'], ['KW', 'AE', 'SA'], ['IN', 'KW'], ['CA', 'NZ', 'KW']]) {
    const view = fit(...codes)
    assert.ok(inside(view, WORLD))
    for (const c of codes) assert.ok(inside(countryBox(COUNTRY_PATHS[c]), view), c)
  }
})

test('every shape has bounds, and remote territories do not widen the view', () => {
  for (const [code, d] of Object.entries(COUNTRY_PATHS)) assert.ok(countryBox(d).every(Number.isFinite), code)
  assert.ok(width(fit('FR')) < 60) // French Guiana
  assert.ok(width(fit('FJ')) < 30) // date line
  assert.ok(width(countryBox(COUNTRY_PATHS.US)) > 200) // Alaska stays
})
