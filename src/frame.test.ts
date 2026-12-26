import Module, { type Manifold, type Vec3 } from 'manifold-3d'
import { describe, expect, it } from 'vitest'
import { bedFit, createFrameBuilder, dimensions, layoutPlate, type Part, type Settings } from './frame'

const wasm = await Module()
wasm.setup()
const { buildFrame, buildFitTest } = createFrameBuilder(wasm)

const strip: Settings = {
  photoWidth: 50.8,
  photoHeight: 152.4,
  railWidth: 14,
  depth: null,
  stand: 'block',
  baseDepth: null,
  glazing: 1,
  overlap: 3,
  clearance: 0.15,
}

const cases = ([
  ['photo strip', strip],
  ['landscape, no clear front', { ...strip, photoWidth: 152.4, photoHeight: 101.6, glazing: 0 }],
  ['thinnest frame', { ...strip, railWidth: 8, depth: 5, overlap: 2 }],
  ['thinnest frame, no clear front', { ...strip, railWidth: 8, depth: 5, overlap: 2, glazing: 0 }],
  ['thinnest rail, widest overlap', { ...strip, railWidth: 8, overlap: 4, clearance: 0.4, baseDepth: 10 }],
  ['tiny photo, thick front, tight fit', { ...strip, photoWidth: 20, photoHeight: 20, glazing: 5, railWidth: 40, clearance: 0.05 }],
] as [string, Settings][]).flatMap(([name, s]) =>
  (['block', 'feet', 'lean', 'pedestal'] as const).map((stand): [string, Settings] => [`${stand}: ${name}`, { ...s, stand }]),
)

const assemble = (part: Part) => part.copies.map((c) => part.solid.rotate(c.rotation).translate(c.offset))
const find = (parts: Part[], id: string) => parts.find((p) => p.id === id)!
const box = (size: Vec3, centre: Vec3) => wasm.Manifold.cube(size, true).translate(centre)

/** Area of downward faces shallower than 45 degrees that do not rest on the bed. */
function unsupportedArea(solid: Manifold) {
  const { numProp, vertProperties: v, triVerts } = solid.getMesh()
  let area = 0
  for (let t = 0; t < triVerts.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [...v.subarray(triVerts[t + k] * numProp, triVerts[t + k] * numProp + 3)])
    const u = b.map((x, i) => x - a[i])
    const w = c.map((x, i) => x - a[i])
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    const length = Math.hypot(...n)
    if (n[2] / length < -0.72 && Math.max(a[2], b[2], c[2]) > 0.01) area += length / 2
  }
  return area
}

describe.each(cases)('%s', (_name, s) => {
  const parts = buildFrame(s)
  const below = s.stand === 'block' ? 'base' : 'bottom'

  it('makes one printable solid per part, resting on the bed', () => {
    for (const { solid } of [...parts, ...buildFitTest(s)]) {
      expect(solid.status()).toBe('NoError')
      expect(solid.decompose()).toHaveLength(1)
      expect(solid.boundingBox().min[2]).toBeCloseTo(0, 4)
    }
  })

  it('needs no supports', () => {
    for (const { solid } of [...parts, ...buildFitTest(s)]) expect(unsupportedArea(solid)).toBeLessThan(0.01)
  })

  it('assembles without any two parts colliding', () => {
    const placed = parts.flatMap(assemble)
    for (let i = 0; i < placed.length; i++)
      for (let j = i + 1; j < placed.length; j++) expect(placed[i].intersect(placed[j]).volume()).toBeLessThan(0.01)
  })

  it('shows the photo minus the overlap, and holds it on all four edges', () => {
    const frame = wasm.Manifold.union(parts.filter((p) => p.id !== 'back').flatMap(assemble))
    const open = [s.photoWidth - s.overlap * 2, s.photoHeight - s.overlap * 2]
    expect(frame.intersect(box([open[0] - 0.02, open[1] - 0.02, 500], [0, 0, 0])).volume()).toBeLessThan(0.01)
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const probe = box([0.5, 0.5, 500], [x * (open[0] / 2 + 0.5), y * (open[1] / 2 + 0.5), 0])
      // The bars that slide on hold the photo from the front only.
      expect(frame.intersect(probe).decompose()).toHaveLength(y > 0 || (y < 0 && s.stand !== 'block') ? 1 : 2)
    }
    // Room in front of the back panel for the clear sheet and a 0.3 mm print.
    const [back] = assemble(find(parts, 'back'))
    const z = back.boundingBox().max[2]
    const stack = box([s.photoWidth, s.photoHeight, s.glazing + 0.3], [0, 0, z + (s.glazing + 0.3) / 2])
    expect(frame.intersect(stack).volume()).toBeLessThan(0.01)
  })

  it('takes the top from the front, over the sides and photo, then will not lift off', () => {
    const [top] = assemble(find(parts, 'top'))
    const rest = wasm.Manifold.union(parts.filter((p) => p.id !== 'top').flatMap(assemble))
    const overlap = (y: number, z: number) => top.translate([0, y, z]).intersect(rest).volume()
    for (let z = 0; z <= 20; z += 0.5) expect(overlap(0, z)).toBeLessThan(0.01)
    expect(overlap(0, -s.clearance - 0.1)).toBeGreaterThan(0.1) // The front of each slot is a stop.
    expect(overlap(2, 0)).toBeGreaterThan(1)
  })

  it('has a flush front', () => {
    for (const id of ['top', 'left', 'right', below])
      expect(assemble(find(parts, id))[0].boundingBox().max[2]).toBeCloseTo(dimensions(s).depth / 2, 4)
  })

  it('stands flat on the ground, and is balanced at its automatic depth', () => {
    const d = dimensions({ ...s, baseDepth: null })
    const standing = buildFrame({ ...s, baseDepth: null }).flatMap(assemble).map((p) => p.rotate([-d.lean, 0, 0]).translate([0, d.lift, 0]))
    const all = wasm.Manifold.union(standing)
    const { min, max } = all.boundingBox()
    ;[-d.width / 2, 0, d.front - d.fullDepth].forEach((v, i) => expect(min[i]).toBeCloseTo(v, 3))
    ;[d.width / 2, d.height, d.front].forEach((v, i) => expect(max[i]).toBeCloseTo(v, 3))

    const ground = all.trimByPlane([0, -1, 0], -0.05).boundingBox()
    let [mass, y, z] = [0, 0, 0]
    for (const part of standing) {
      const { numProp, vertProperties: v, triVerts } = part.getMesh()
      for (let t = 0; t < triVerts.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => v.subarray(triVerts[t + k] * numProp, triVerts[t + k] * numProp + 3))
        const volume = (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
        mass += volume
        y += (volume * (a[1] + b[1] + c[1])) / 4
        z += (volume * (a[2] + b[2] + c[2])) / 4
      }
    }
    const tip = (distance: number) => (Math.atan(distance / (y / mass)) * 180) / Math.PI
    expect(tip(ground.max[2] - z / mass)).toBeGreaterThan(8)
    expect(tip(z / mass - ground.min[2])).toBeGreaterThan(8)
  })

  it.runIf(s.stand === 'lean')('is braced against tipping back, and stands even on its shortest feet', () => {
    const shortest = { ...s, baseDepth: 10 }
    const d = dimensions(shortest)
    const placed = buildFrame(shortest)
    const feet = assemble(find(placed, 'stand'))
    const pivot = d.openHeight / 2 // Where the sides meet the bottom.
    for (const side of ['left', 'right'].flatMap((id) => assemble(find(placed, id)))) {
      const tipped = side.translate([0, pivot, d.depth / 2]).rotate([-1, 0, 0]).translate([0, -pivot, -d.depth / 2])
      expect(feet.reduce((sum, foot) => sum + tipped.intersect(foot).volume(), 0)).toBeGreaterThan(0.1)
    }
    // The frame's centre is above z = 0, and the tail must reach well behind it.
    const tail = Math.min(...feet.map((p) => p.rotate([-d.lean, 0, 0]).boundingBox().min[2]))
    expect((Math.atan(-tail / d.lift) * 180) / Math.PI).toBeGreaterThan(12)
  })

  it.skipIf(s.stand === 'block')('takes the stand from behind, then holds it', () => {
    const stands = assemble(find(parts, 'stand'))
    const [bottom] = assemble(find(parts, 'bottom'))
    const overlap = (x: number, y: number, z: number) =>
      stands.reduce((sum, p) => sum + p.translate([x, y, z]).intersect(bottom).volume(), 0)
    for (let z = 0; z <= 20; z += 0.5) expect(overlap(0, 0, -z)).toBeLessThan(0.01)
    expect(overlap(0, 0, s.clearance + 0.1)).toBeGreaterThan(0.1)
    expect(overlap(0, -2, 0)).toBeGreaterThan(1)
    const across = s.clearance / Math.cos(Math.PI / 6) // The gap is measured square to the slanted wall.
    expect(overlap(across - 0.02, 0, 0)).toBeLessThan(0.01)
    expect(overlap(across + 0.05, 0, 0)).toBeGreaterThan(0.2)
  })

  it('leaves exactly the chosen clearance around each joint', () => {
    const sides = ['left', 'right'].flatMap((id) => assemble(find(parts, id)))
    for (const id of ['top', below]) {
      const [bar] = assemble(find(parts, id))
      const nudge = (x: number) => sides.reduce((sum, p) => sum + p.translate([x, 0, 0]).intersect(bar).volume(), 0)
      for (const sign of [-1, 1]) {
        expect(nudge(sign * (s.clearance - 0.02))).toBeLessThan(0.01)
        expect(nudge(sign * (s.clearance + 0.05))).toBeGreaterThan(0.2)
      }
    }
  })
})

it('keeps plate copies apart', () => {
  const placed = layoutPlate(buildFrame(strip), 220).map((p) => p.part.solid.translate([p.x, p.y, 0]))
  expect(placed).toHaveLength(5)
  for (let i = 0; i < placed.length; i++) {
    const { min, max } = placed[i].boundingBox()
    expect(Math.max(...max.slice(0, 2), -min[0], -min[1])).toBeLessThanOrEqual(110)
    for (let j = i + 1; j < placed.length; j++) expect(placed[i].intersect(placed[j]).volume()).toBe(0)
  }
})

it('knows when a part only fits diagonally, or not at all', () => {
  expect(bedFit([10, 180, 14], 180)).toBe('straight')
  expect(bedFit([10, 240, 14], 180)).toBe('diagonal')
  expect(bedFit([10, 250, 14], 180)).toBe('none')
})
