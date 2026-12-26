import type { Manifold, ManifoldToplevel, Vec3 } from 'manifold-3d'

// All lengths are millimetres. An assembled frame is centred on the photo opening:
// x runs across, y runs up, and +z faces the viewer.

/** `block` is a deep base in place of the bottom bar. The others slide into a slim bottom bar. */
export type Stand = 'block' | 'feet' | 'lean' | 'pedestal'

export interface Settings {
  photoWidth: number
  photoHeight: number
  /** Face width of the sides, top and bottom. */
  railWidth: number
  /** Front-to-back depth of the frame, or null for one with full-strength walls. */
  depth: number | null
  stand: Stand
  /** Front-to-back depth of the stand, or null to size it from the frame's height. */
  baseDepth: number | null
  /** Thickness of the clear sheet in front of the photo. 0 for none. */
  glazing: number
  /** How much of each photo edge the frame covers. */
  overlap: number
  /** Gap on each side of a tab in its slot. */
  clearance: number
}

export const LIMITS = {
  photo: [20, 1000],
  railWidth: [8, 40],
  depth: [5, 20],
  baseDepth: [10, 150],
  glazing: [0, 5],
  overlap: [2, 4],
  clearance: [0.05, 0.4],
} as const

/** Clearances cut into the fit test block, in the order of its notches. */
export const FIT_TEST_CLEARANCES = [0.05, 0.1, 0.15, 0.2, 0.25]

const PHOTO_THICKNESS = 0.3
const CHANNEL_SLACK = 0.4
const POCKET_SLACK = 1 // Extra pocket width and height, so the photo slides in.
// Material in front of and behind the photo channel, and the back panel. They thin together
// as the frame gets shallower. The tabs sit behind the front lip.
const LIP = { min: 1.2, full: 2.4 }
const BACK = { min: 1, full: 1.6 }
const AUTO_DEPTH = 10
const BEVEL = 1
const TAB_BEVEL = 0.5
const TAB_WALL = 1.6 // Material between a tab and the photo channel.
const MIN_TAB = 3.9 // Width of a tab. Narrower ones have too little slant to hold the top on.
const TAB_SLANT = Math.PI / 6 // Of the slanted wall, away from vertical.
const TAB_GAP = 0.4 // Air at the bottom of a slot, so the shoulders meet first.
const LEAN = 12 // Degrees that the `lean` stand tips the frame back.
const KEY_HEIGHT = 4 // Of the dovetail on a stand, including the air above it.
const FOOT_WIDTH = 12
const NECK_WIDTH = 20
const DISC_HEIGHT = 5
const STAND_HEIGHT = { block: 0, feet: 8, lean: 4, pedestal: 16 } // Under the back edge of the bottom bar.
const OVERHANG = 3 // Of the top and base beyond each side. It holds the outer wall of the slots.

export function dimensions(s: Settings) {
  const contents = s.glazing + PHOTO_THICKNESS + CHANNEL_SLACK
  const [thinnest, full] = (['min', 'full'] as const).map((k) => contents + BACK[k] + LIP[k] * 2)
  const depth = Math.max(thinnest, s.depth ?? Math.max(AUTO_DEPTH, full))
  const strength = Math.min(1, (depth - thinnest) / (full - thinnest))
  const lip = LIP.min + (LIP.full - LIP.min) * strength
  const backThickness = BACK.min + (BACK.full - BACK.min) * strength
  const edge = Math.min(BEVEL, lip / 2) // Leaves a printable edge on a thin lip.
  const groove = s.overlap + POCKET_SLACK / 2
  const railWidth = Math.max(groove + TAB_WALL + MIN_TAB, s.railWidth)
  const openWidth = s.photoWidth - s.overlap * 2
  const openHeight = s.photoHeight - s.overlap * 2
  const frameHeight = openHeight + railWidth * 2
  // A pedestal is round, so its depth also has to stop the frame tipping sideways.
  const lean = s.stand === 'lean' ? LEAN : 0
  const [sin, cos] = [Math.sin((lean * Math.PI) / 180), Math.cos((lean * Math.PI) / 180)]
  // Extents once standing, where the ground is y = 0 and the frame's centre is above z = 0.
  const reach = (frameHeight / 2) * sin + (depth / 2) * cos // Of the frame, in front and behind.
  const minBase = {
    block: depth,
    feet: depth,
    lean: reach + frameHeight / 8, // The tail reaches behind the centre of gravity, so it takes about 14° to tip.
    pedestal: Math.hypot(NECK_WIDTH, depth) + 2,
  }[s.stand]
  const autoBase = s.stand === 'lean' ? reach + frameHeight / 6 : Math.max(depth + 14, frameHeight / (s.stand === 'pedestal' ? 3 : 4))
  const baseDepth = Math.max(minBase, s.baseDepth ?? Math.min(LIMITS.baseDepth[1], Math.round(autoBase)))
  const rise = (frameHeight / 2) * cos + (depth / 2) * sin // Of the frame, above and below its centre.
  const trimmed = edge * sin // Trimmed off both by the bevels along the top.
  const lift = STAND_HEIGHT[s.stand] + rise
  const centred = s.stand === 'feet' || s.stand === 'pedestal'
  const standFront = centred ? baseDepth / 2 : reach
  const front = Math.max(standFront, reach)
  const tabWidth = railWidth - groove - TAB_WALL
  const flare = Math.min(4, tabWidth * 0.45)
  return {
    channel: contents + backThickness,
    depth,
    lip,
    backThickness,
    bevel: edge,
    railWidth,
    groove,
    openWidth,
    openHeight,
    /** Of the top and bottom, which are the widest parts of the frame. */
    barWidth: openWidth + (railWidth + OVERHANG) * 2,
    frameHeight,
    baseDepth,
    /** Degrees the frame tips back about x, and how far its centre then sits above the ground. */
    lean,
    lift,
    standFront,
    /** Overall size when standing, and the z of its foremost point. */
    width: Math.max(openWidth + (railWidth + OVERHANG) * 2, s.stand === 'pedestal' ? baseDepth : 0),
    height: lift + rise - trimmed,
    fullDepth: front - Math.min(standFront - baseDepth, trimmed - reach),
    front,
    /** Tabs start at the side's outer face, which lies on the print bed, so they need no support. */
    tabWidth,
    /** How much narrower a top tab is where it meets the side than at its tip. */
    flare,
    topSlotDepth: flare / Math.tan(TAB_SLANT),
    baseSlotDepth: Math.min(10, railWidth - 3),
  }
}
type Dimensions = ReturnType<typeof dimensions>

export interface Placement {
  /** Rotation in degrees about x, y, then z, applied before the offset. */
  rotation: Vec3
  offset: Vec3
}

export interface Part {
  id: string
  name: string
  /** The part as it should sit on the print bed: resting on z = 0, centred in x and y. */
  solid: Manifold
  size: Vec3
  /** Where each copy goes in the assembled frame, and which way it moves when taken apart. */
  copies: (Placement & { apart: Vec3 })[]
}

export function createFrameBuilder({ Manifold }: Pick<ManifoldToplevel, 'Manifold'>) {
  // Solids live in WASM memory, which is never garbage-collected. Record every solid
  // made during a build so that all but the finished parts can be freed after it.
  const made = new Set<Manifold>()
  const track = (solid: Manifold) => {
    made.add(solid)
    return solid
  }
  // Solids inherit from an internal prototype, not from Manifold.prototype.
  const sample = Manifold.cube()
  const prototype: Manifold = Object.getPrototypeOf(sample)
  sample.delete()
  for (const method of ['add', 'subtract', 'translate', 'rotate', 'mirror', 'trimByPlane'] as const) {
    const original = prototype[method] as (...args: unknown[]) => Manifold
    Object.assign(prototype, {
      [method](this: Manifold, ...args: unknown[]) {
        return track(original.apply(this, args))
      },
    })
  }
  const freeing =
    (build: (s: Settings) => Part[]) =>
    (s: Settings): Part[] => {
      made.clear()
      const parts = build(s)
      for (const { solid } of parts) made.delete(solid)
      for (const solid of made) solid.delete()
      made.clear()
      return parts
    }

  const box = (min: Vec3, max: Vec3) =>
    track(Manifold.cube([max[0] - min[0], max[1] - min[1], max[2] - min[2]])).translate(min)

  /** Cuts a 45° bevel along the edge where two outward-facing sides meet. */
  function bevel(solid: Manifold, a: Vec3, b: Vec3, size: number) {
    const { min, max } = solid.boundingBox()
    const reach = (n: Vec3) => n.reduce((sum, v, i) => sum + (v > 0 ? v * max[i] : v * min[i]), 0)
    const normal = a.map((v, i) => -(v + b[i])) as Vec3
    return solid.trimByPlane(normal, -(reach(a) + reach(b) - size) / Math.SQRT2)
  }

  /** The straight tab that pushes down into the base, from y = 0 to its bevelled tip. Centred in x and z. */
  function baseTab(d: Dimensions) {
    const [x, y, z] = [d.tabWidth / 2, d.baseSlotDepth - TAB_GAP, d.depth / 2 - d.lip]
    let solid = box([-x, 0, -z], [x, y, z])
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) solid = bevel(solid, [sx, 0, 0], [0, 0, sz], TAB_BEVEL)
    for (const sx of [-1, 1]) solid = bevel(solid, [sx, 0, 0], [0, 1, 0], TAB_BEVEL)
    for (const sz of [-1, 1]) solid = bevel(solid, [0, 0, sz], [0, 1, 0], TAB_BEVEL)
    return solid
  }

  /**
   * A half dovetail running front to back. Its outer wall is upright at x = 0, and its
   * inner wall slants away from it from y = 0 to `top`, so it can slide but not lift out.
   * `grow` moves both walls outwards. `sections` gives the z and grow of each cross-section.
   */
  function dovetail(d: Dimensions, bottom: number, sections: { z: number; grow: number; top: number }[]) {
    const inner = (y: number, grow: number) => d.tabWidth - d.flare + y * Math.tan(TAB_SLANT) + grow / Math.cos(TAB_SLANT)
    return track(
      Manifold.hull(
        sections.flatMap(({ z, grow, top }): Vec3[] => [
          [-grow, bottom, z],
          [inner(bottom, grow), bottom, z],
          [inner(top, grow), top, z],
          [-grow, top, z],
        ]),
      ),
    )
  }

  /** The tab on top of a side. Its front end is bevelled to lead it into the slot. */
  function topTab(d: Dimensions) {
    const front = d.depth / 2 - d.lip
    const top = d.topSlotDepth - TAB_GAP
    return dovetail(d, 0, [
      { z: -d.depth / 2, grow: 0, top },
      { z: front - TAB_BEVEL, grow: 0, top },
      { z: front, grow: -TAB_BEVEL, top: top - TAB_BEVEL },
    ])
  }

  /** The cavity a top tab slides into. It stops short of the front and is open at the back. */
  const topSlot = (d: Dimensions, clearance: number) =>
    dovetail(d, -1, [
      { z: -d.depth / 2 - 1, grow: clearance, top: d.topSlotDepth },
      { z: d.depth / 2 - d.lip + clearance, grow: clearance, top: d.topSlotDepth },
    ])

  /** Where stands slide into the bottom bar: across the bar, and the width of the dovetail. */
  const keys = (s: Settings, d: Dimensions) => {
    const x = (d.openWidth + d.railWidth) / 2
    if (s.stand === 'pedestal') return [{ x: 0, width: NECK_WIDTH }]
    return [-x, x].map((x) => ({ x, width: FOOT_WIDTH }))
  }

  /**
   * A dovetail along the underside of the bottom bar, wider at the top so that it cannot drop out.
   * Like the slots in the top, its cavity is open at the back and stops short of the front.
   */
  function key(d: Dimensions, width: number, bottom: number, sections: { z: number; grow: number; top: number }[]) {
    const half = (y: number, grow: number) =>
      width / 2 - (KEY_HEIGHT - y) * Math.tan(TAB_SLANT) + grow / Math.cos(TAB_SLANT)
    return track(
      Manifold.hull(
        sections.flatMap(({ z, grow, top }) =>
          [bottom, top].flatMap((y) => [-1, 1].map((sign): Vec3 => [sign * half(y, grow), y - d.frameHeight / 2, z])),
        ),
      ),
    )
  }

  const keySlot = (s: Settings, d: Dimensions, width: number) =>
    key(d, width, -1, [
      { z: -d.depth / 2 - 1, grow: s.clearance, top: KEY_HEIGHT },
      { z: d.depth / 2 - d.lip + s.clearance, grow: s.clearance, top: KEY_HEIGHT },
    ])

  /** The key on a stand. It starts inside the stand, so that the two are one solid. */
  function keyTab(d: Dimensions, width: number) {
    const front = d.depth / 2 - d.lip
    const top = KEY_HEIGHT - TAB_GAP
    return key(d, width, -1, [
      { z: -d.depth / 2, grow: 0, top },
      { z: front - TAB_BEVEL, grow: 0, top },
      { z: front, grow: -TAB_BEVEL, top: top - TAB_BEVEL },
    ])
  }

  /** Moves a solid built on the ground to where it sits against the upright frame. */
  const toFrame = (d: Dimensions, solid: Manifold) => solid.translate([0, -d.lift, 0]).rotate([d.lean, 0, 0])

  /** A runner under the frame, from convex side profiles given as [z, y] points on the ground. */
  function foot(d: Dimensions, profiles: { points: [number, number][]; width?: number }[]) {
    const [first, ...rest] = profiles.map(({ points, width = FOOT_WIDTH }) =>
      track(Manifold.hull(points.flatMap(([z, y]) => [-1, 1].map((x): Vec3 => [(x * width) / 2, y, z])))),
    )
    return toFrame(d, rest.reduce((solid, other) => solid.add(other), first)).add(keyTab(d, FOOT_WIDTH))
  }

  function straightFoot(d: Dimensions) {
    const [end, bar, height] = [d.baseDepth / 2, d.depth / 2, STAND_HEIGHT.feet]
    return foot(d, [{ points: [-1, 1].flatMap((z): [number, number][] => [[z * end, 0], [z * end, height / 2], [z * bar, height]]) }])
  }

  /**
   * Flush with the front of the frame, with a low tail behind it. A brace rises against the back
   * of the bottom bar and the side above it, so that loose joints can't let the frame tip back.
   */
  function leaningFoot(d: Dimensions) {
    const slope = (d.lean * Math.PI) / 180
    const [height, front, back] = [STAND_HEIGHT.lean, d.standFront, d.standFront - d.baseDepth]
    const barBack = front - d.depth * Math.cos(slope)
    const brace = Math.max(d.railWidth + 10, d.frameHeight / 4)
    const [braceZ, braceY] = [barBack - brace * Math.sin(slope), height + brace * Math.cos(slope)]
    const braceEnd = Math.max(back, braceZ - 10)
    return foot(d, [
      { points: [[front, 0], [front, height + d.depth * Math.sin(slope)], [barBack, height], [barBack, 0]] },
      { points: [[barBack + 1, 0], [barBack + 1, height], [back, height - 1], [back, 0]] },
      {
        points: [[barBack, 0], [barBack, height], [braceZ, braceY], [Math.max(back, braceZ - 3), braceY], [braceEnd, height - 1], [braceEnd, 0]],
        width: Math.min(FOOT_WIDTH, d.railWidth), // Hidden behind the side.
      },
    ])
  }

  function pedestal(d: Dimensions) {
    const radius = d.baseDepth / 2
    const disc = track(Manifold.cylinder(DISC_HEIGHT - BEVEL, radius, radius, 128))
      .add(track(Manifold.cylinder(BEVEL, radius, radius - BEVEL, 128)).translate([0, 0, DISC_HEIGHT - BEVEL]))
      .rotate([-90, 0, 0])
    const neck = box([-NECK_WIDTH / 2, 1, -d.depth / 2], [NECK_WIDTH / 2, STAND_HEIGHT.pedestal, d.depth / 2])
    return toFrame(d, disc.add(neck)).add(keyTab(d, NECK_WIDTH))
  }

  /** The left side. The right side is its mirror image. */
  function side(s: Settings, d: Dimensions) {
    const inner = -d.openWidth / 2
    const outer = inner - d.railWidth
    const end = d.openHeight / 2
    const front = d.depth / 2
    let solid = box([outer, -end, -front], [inner, end, front])
    for (const x of [-1, 1]) for (const z of [-1, 1]) solid = bevel(solid, [x, 0, 0], [0, 0, z], d.bevel)
    const tab = topTab(d).translate([outer, end, 0])
    return solid
      .subtract(box([inner - d.groove, -end - 1, front - d.lip - d.channel], [inner + 1, end + 1, front - d.lip]))
      .add(tab)
      .add(
        s.stand === 'block'
          ? baseTab(d).mirror([0, 1, 0]).translate([outer + d.tabWidth / 2, -end, 0])
          : tab.mirror([0, 1, 0]),
      )
  }

  /** The uncut block for the top. The base is cut from the same block, then flipped below the sides. */
  function bar(d: Dimensions, depth: number) {
    const start = d.openHeight / 2
    const front = d.depth / 2 // Flush with the sides, so any extra depth goes behind them.
    return box([-d.barWidth / 2, start, front - depth], [d.barWidth / 2, start + d.railWidth, front])
  }

  function top(s: Settings, d: Dimensions) {
    const start = d.openHeight / 2
    let solid = bar(d, d.depth)
    for (const z of [-1, 1]) solid = bevel(solid, [0, 1, 0], [0, 0, z], d.bevel)
    for (const x of [-1, 1]) solid = bevel(solid, [0, 1, 0], [x, 0, 0], d.bevel)
    // Open at the back like the slots, so the top can slide on over the photo.
    const pocket = d.openWidth / 2 + d.groove
    solid = solid.subtract(box([-pocket, start - 1, -d.depth], [pocket, start + d.groove, d.depth / 2 - d.lip]))
    const slot = topSlot(d, s.clearance).translate([-d.openWidth / 2 - d.railWidth, start, 0])
    return solid.subtract(slot).subtract(slot.mirror([1, 0, 0]))
  }

  /** The top turned upside down, with slots underneath for a stand. */
  const bottom = (s: Settings, d: Dimensions) =>
    keys(s, d).reduce((solid, { x, width }) => solid.subtract(keySlot(s, d, width).translate([x, 0, 0])), top(s, d).mirror([0, 1, 0]))

  function base(s: Settings, d: Dimensions) {
    const start = d.openHeight / 2
    const front = d.depth / 2
    let solid = bar(d, d.baseDepth)
    // Bevelled around the face the frame stands on, except where the front meets the sides.
    if (d.baseDepth >= d.depth + d.bevel) solid = bevel(solid, [0, -1, 0], [0, 0, -1], d.bevel)
    for (const x of [-1, 1]) solid = bevel(solid, [0, -1, 0], [x, 0, 0], d.bevel)
    const pocket = d.openWidth / 2 + d.groove
    solid = solid.subtract(box([-pocket, start - 1, front - d.lip - d.channel], [pocket, start + d.groove, front - d.lip]))
    const [x, z] = [d.tabWidth / 2 + s.clearance, front - d.lip + s.clearance]
    const slot = box([-x, -1, -z], [x, d.baseSlotDepth, z]).translate([-d.openWidth / 2 - d.railWidth + d.tabWidth / 2, start, 0])
    return solid.subtract(slot).subtract(slot.mirror([1, 0, 0])).mirror([0, 1, 0])
  }

  /** Lays an assembled solid on the bed. `turn` is a rotation about a single axis. */
  function part(
    id: string,
    name: string,
    assembled: Manifold,
    turn: Vec3,
    copies: { spin?: Vec3; move?: Vec3; apart: Vec3 }[],
  ): Part {
    const turned = assembled.rotate(turn)
    const { min, max } = turned.boundingBox()
    const shift: Vec3 = [-(min[0] + max[0]) / 2, -(min[1] + max[1]) / 2, -min[2]]
    const solid = turned.translate(shift)
    // Undo the bed placement, then add each copy's own spin and move. The offset is
    // recovered from a point so that it holds for any combination of rotations.
    const back: Vec3 = [-turn[0], -turn[1], -turn[2]]
    return {
      id,
      name,
      solid,
      size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
      copies: copies.map(({ spin = [0, 0, 0], move = [0, 0, 0], apart }) => {
        const origin = track(Manifold.cube([1, 1, 1], true))
          .translate([-shift[0], -shift[1], -shift[2]])
          .rotate(back)
          .rotate(spin)
          .translate(move)
          .boundingBox()
        return {
          rotation: [back[0] + spin[0], back[1] + spin[1], back[2] + spin[2]],
          offset: origin.min.map((v, i) => (v + origin.max[i]) / 2) as Vec3,
          apart,
        }
      }),
    }
  }

  /** Everything below the sides. */
  function standParts(s: Settings, d: Dimensions, gap: number): Part[] {
    if (s.stand === 'block') return [part('base', 'Base', base(s, d), [90, 0, 0], [{ apart: [0, -gap, 0] }])]
    const solid = { feet: straightFoot, lean: leaningFoot, pedestal }[s.stand](d)
    return [
      // Printed on its front, so that every slot opens upwards.
      part('bottom', 'Bottom', bottom(s, d), [180, 0, 0], [{ apart: [0, -gap, 0] }]),
      part(
        'stand',
        s.stand === 'pedestal' ? 'Pedestal' : 'Foot',
        solid,
        [90 - d.lean, 0, 0],
        keys(s, d).map(({ x }) => ({ move: [x, 0, 0], apart: [0, -gap * 1.7, s.stand === 'lean' ? -gap : 0] })),
      ),
    ]
  }

  function buildFrame(s: Settings): Part[] {
    const d = dimensions(s)
    const gap = 28
    const backFront = d.depth / 2 - d.lip - s.glazing - PHOTO_THICKNESS - CHANNEL_SLACK / 2
    return [
      part('top', 'Top', top(s, d), [-90, 0, 0], [{ apart: [0, gap, gap] }]),
      part('left', 'Left side', side(s, d), [0, -90, 0], [{ apart: [-gap, 0, 0] }]),
      part('right', 'Right side', side(s, d).mirror([1, 0, 0]), [0, 90, 0], [{ apart: [gap, 0, 0] }]),
      ...standParts(s, d, gap),
      part(
        'back',
        'Back panel',
        box(
          [-s.photoWidth / 2, -s.photoHeight / 2, backFront - d.backThickness],
          [s.photoWidth / 2, s.photoHeight / 2, backFront],
        ),
        [0, 0, 0],
        [{ apart: [0, 0, -gap] }],
      ),
    ]
  }

  /** A block with one slot per clearance, and the end of a side to try in each. */
  function buildFitTest(s: Settings): Part[] {
    const d = dimensions(s)
    const pitch = d.tabWidth + 5
    const length = pitch * FIT_TEST_CLEARANCES.length + 3
    const height = d.topSlotDepth + 3
    const face = d.depth / 2
    let block = box([-length / 2, 0, -face], [length / 2, height, face])
    FIT_TEST_CLEARANCES.forEach((clearance, i) => {
      const x = (i - (FIT_TEST_CLEARANCES.length - 1) / 2) * pitch
      block = block.subtract(topSlot(d, clearance).translate([x - d.tabWidth / 2, 0, 0]))
      for (let n = 0; n <= i; n++) {
        const notch = x + (n - i / 2) * 1.8
        block = block.subtract(box([notch - 0.45, -1, face - 0.6], [notch + 0.45, height + 1, face + 1]))
      }
    })
    const once = [{ apart: [0, 0, 0] as Vec3 }]
    const reach = Math.min(15, d.openHeight / 2)
    return [
      part('fit-block', 'Fit test block', block, [-90, 0, 0], once),
      part('fit-tab', 'Fit test tab', side(s, d).trimByPlane([0, 1, 0], d.openHeight / 2 - reach), [0, -90, 0], once),
    ]
  }

  /** Callers own the returned solids and must delete them. */
  return { buildFrame: freeing(buildFrame), buildFitTest: freeing(buildFitTest) }
}

/** How a part's footprint sits on a square bed. */
export function bedFit([x, y]: Vec3, bed: number): 'straight' | 'diagonal' | 'none' {
  if (Math.max(x, y) <= bed) return 'straight'
  return (x + y) / Math.SQRT2 <= bed ? 'diagonal' : 'none'
}

/** Arranges every copy of every part in rows. Returns bed positions, centred on the origin. */
export function layoutPlate(parts: Part[], bed: number): { part: Part; x: number; y: number }[] {
  const gap = 6
  const placed: { part: Part; x: number; y: number }[] = []
  let x = 0
  let y = 0
  let row = 0
  let right = 0
  const copies = parts.flatMap((part) => part.copies.map(() => part)).sort((a, b) => b.size[1] - a.size[1])
  for (const part of copies) {
    const [w, h] = part.size
    if (x > 0 && x + w > bed) {
      x = 0
      y += row + gap
      row = 0
    }
    placed.push({ part, x: x + w / 2, y: y + h / 2 })
    x += w + gap
    right = Math.max(right, x - gap)
    row = Math.max(row, h)
  }
  return placed.map((p) => ({ ...p, x: p.x - right / 2, y: p.y - (y + row) / 2 }))
}
