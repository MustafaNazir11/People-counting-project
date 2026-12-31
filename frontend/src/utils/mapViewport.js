// Fits the organization map to the countries it is given. Boxes are [x0, y0, x1, y1] in map units.

const union = (boxes) => [0, 1, 2, 3].map((i) => Math[i < 2 ? 'min' : 'max'](...boxes.map((b) => b[i])))
export const boxSize = ([x0, y0, x1, y1]) => Math.max(x1 - x0, y1 - y0)
const gap = (a, b) => Math.max(a[0] - b[2], b[0] - a[2], a[1] - b[3], b[1] - a[3])

// Bounds of a country's main landmass and the parts around it. Parts further away than the landmass is wide (French
// Guiana, land across the date line) are left out, or they would zoom the map out to an ocean. Paths use absolute M/L/Z only.
export function countryBox(path) {
  const rings = path.split('Z').filter(Boolean).map((ring) => {
    const n = ring.match(/-?[\d.]+/g).map(Number)
    const [x, y] = [n.filter((_, i) => i % 2 === 0), n.filter((_, i) => i % 2)]
    return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]
  })
  const area = ([x0, y0, x1, y1]) => (x1 - x0) * (y1 - y0)
  const main = rings.reduce((a, b) => (area(b) > area(a) ? b : a))
  return union(rings.filter((r) => gap(main, r) <= boxSize(main)))
}

// Box holding every given box with room around it, never past the edge of the world; the world when there are none.
export function fitBoxes(boxes, world) {
  if (!boxes.length) return world
  const [x0, y0, x1, y1] = union(boxes)
  const pad = Math.max(boxSize([x0, y0, x1, y1]) * 0.12, 2) // the floor keeps some surroundings for city states
  return [Math.max(x0 - pad, world[0]), Math.max(y0 - pad, world[1]), Math.min(x1 + pad, world[2]), Math.min(y1 + pad, world[3])]
}
