import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { dimensions, layoutPlate, type Part, type Settings } from './frame'

export type View = 'shelf' | 'apart' | 'plate'

const SWITCHER_HEIGHT = 56 // Pixels kept clear for the view switcher at the bottom.

const DIRECTIONS: Record<View, THREE.Vector3> = {
  shelf: new THREE.Vector3(0.55, 0.45, 1),
  apart: new THREE.Vector3(0.75, 0.5, 1),
  plate: new THREE.Vector3(0.25, 1, 0.8),
}

function geometryOf(part: Part) {
  const { numProp, vertProperties, triVerts } = part.solid.getMesh()
  const positions = new Float32Array(triVerts.length * 3)
  triVerts.forEach((v, i) => positions.set(vertProperties.subarray(v * numProp, v * numProp + 3), i * 3))
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.computeVertexNormals()
  return geometry
}

/** Stand-in artwork: a four-pose booth strip for long photos, otherwise a plain landscape. */
function placeholder(width: number, height: number) {
  const canvas = document.createElement('canvas')
  const scale = 1000 / Math.max(width, height)
  canvas.width = Math.round(width * scale)
  canvas.height = Math.round(height * scale)
  const ctx = canvas.getContext('2d')!
  const ratio = Math.max(width, height) / Math.min(width, height)
  if (ratio < 2.2) {
    const { width: w, height: h } = canvas
    ctx.fillStyle = '#e8c79a'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#fbf1dc'
    ctx.beginPath()
    ctx.arc(w * 0.68, h * 0.34, Math.min(w, h) * 0.11, 0, 7)
    ctx.fill()
    for (const [colour, y, bend] of [['#7f9ba1', 0.52, -0.16], ['#4b6d72', 0.68, 0.14], ['#294549', 0.84, -0.1]] as const) {
      ctx.fillStyle = colour
      ctx.beginPath()
      ctx.moveTo(0, h * y)
      ctx.bezierCurveTo(w * 0.3, h * (y + bend), w * 0.65, h * (y - bend), w, h * y)
      ctx.lineTo(w, h)
      ctx.lineTo(0, h)
      ctx.fill()
    }
    return canvas
  }
  const tall = height > width
  const [short, long] = tall ? [canvas.width, canvas.height] : [canvas.height, canvas.width]
  const pad = short * 0.07
  const cell = (long - pad * 5) / 4
  ctx.fillStyle = '#f7f7f4'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  for (let i = 0; i < 4; i++) {
    const along = pad + i * (cell + pad)
    const [x, y, w, h] = tall ? [pad, along, short - pad * 2, cell] : [along, pad, cell, short - pad * 2]
    ctx.save()
    ctx.beginPath()
    ctx.rect(x, y, w, h)
    ctx.clip()
    ctx.fillStyle = '#b9bdbd'
    ctx.fillRect(x, y, w, h)
    const size = Math.min(w, h)
    const people = [[-0.2, 0.04 * (i % 2), '#3c4244'], [0.2, 0.05 * ((i + 1) % 2), '#6d7476']] as const
    for (const [dx, dy, coat] of people) {
      ctx.save()
      ctx.translate(x + w / 2 + dx * size, y + h * 0.48 + dy * size)
      ctx.rotate([-0.12, 0.16, -0.2, 0.08][i] * (dx < 0 ? -1 : 1))
      ctx.fillStyle = coat
      ctx.beginPath()
      ctx.ellipse(0, size * 0.56, size * 0.29, size * 0.33, 0, 0, 7)
      ctx.fill()
      ctx.fillStyle = '#e6e4df'
      ctx.beginPath()
      ctx.ellipse(0, 0, size * 0.16, size * 0.2, 0, 0, 7)
      ctx.fill()
      ctx.fillStyle = '#2a2e30'
      ctx.beginPath()
      ctx.ellipse(0, -size * 0.09, size * 0.175, size * 0.14, 0, Math.PI, 0)
      ctx.fill()
      ctx.restore()
    }
    ctx.restore()
  }
  return canvas
}

const vertexShader = `
varying vec2 at;
void main() {
  at = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`
const fragmentShader = `
varying vec2 at;
uniform float reach;
float lines(float pitch) {
  vec2 cell = at / pitch;
  vec2 width = fwidth(cell);
  vec2 gap = abs(fract(cell - 0.5) - 0.5) / width;
  return (1.0 - min(min(gap.x, gap.y), 1.0)) * (1.0 - smoothstep(0.2, 0.6, max(width.x, width.y)));
}
void main() {
  float fade = 1.0 - smoothstep(0.25, 1.0, length(at) / reach);
  gl_FragColor = vec4(0.93, 0.96, 0.98, max(lines(10.0) * 0.16, lines(50.0) * 0.4) * fade);
}`

interface Events {
  /** A click on a part, or null for a click on empty space. */
  pick(id: string | null): void
  /** The camera turned. Receives its world-to-camera matrix. */
  turn(matrix: THREE.Matrix4): void
  /** Formats a dimension label. */
  format(mm: number): string
}

export function createScene(canvas: HTMLCanvasElement, labels: HTMLElement, events: Events) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(12) // Narrow, so that parallel edges look parallel.
  const controls = new OrbitControls(camera, canvas)
  controls.addEventListener('change', render)
  controls.addEventListener('start', settle)

  scene.add(new THREE.HemisphereLight('#ffffff', '#9aa3a8', 2.1))
  const sun = new THREE.DirectionalLight('#ffffff', 2.3)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  sun.shadow.radius = 5
  scene.add(sun, sun.target)

  const frameMaterial = new THREE.MeshStandardMaterial({ roughness: 0.62, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })
  const activeMaterial = frameMaterial.clone()
  activeMaterial.color.set('#4fa3f0')
  const edgeMaterial = new THREE.LineBasicMaterial({ color: '#15181a', transparent: true, opacity: 0.55 })
  const activeEdgeMaterial = new THREE.LineBasicMaterial({ color: '#e6f3ff' })
  const photoMaterial = new THREE.MeshStandardMaterial({ roughness: 0.5 })
  const glassMaterial = new THREE.MeshStandardMaterial({ color: '#dff3f7', transparent: true, opacity: 0.16, roughness: 0.05, depthWrite: false })
  const unitBox = new THREE.BoxGeometry(1, 1, 1)
  const unitEdges = new THREE.EdgesGeometry(unitBox)

  const gridMaterial = new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { reach: { value: 1 } }, transparent: true, depthWrite: false, side: THREE.DoubleSide })
  const grid = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), gridMaterial)
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.28, depthWrite: false }))
  ground.receiveShadow = true
  grid.rotation.x = ground.rotation.x = -Math.PI / 2
  grid.position.y = ground.position.y = -0.1
  const bed = new THREE.Mesh(unitBox, new THREE.MeshStandardMaterial({ color: '#30363a', roughness: 0.9 }))
  bed.receiveShadow = true
  let bedGrid: THREE.GridHelper | undefined
  const model = new THREE.Group()
  const plate = new THREE.Group()
  plate.rotation.x = -Math.PI / 2
  const dimensionMaterial = new THREE.LineBasicMaterial({ color: '#ffffff' })
  const dimensionLines = new THREE.Group()
  scene.add(grid, ground, bed, model, plate, dimensionLines)

  const moving: { object: THREE.Object3D; home: THREE.Vector3; apart: THREE.Vector3 }[] = []
  let measured: { from: THREE.Vector3; to: THREE.Vector3; label: HTMLElement; lines: THREE.LineSegments }[] = []
  let view: View = 'shelf'
  let spread = 0
  let apartLift = 0 // How far the lowest part drops when taken apart.
  let animation = 0
  let frame = 0
  let sphere = new THREE.Sphere(new THREE.Vector3(), 100)
  let bitmap: ImageBitmap | null = null
  let settings: Settings | undefined
  let active: (string | null)[] = []
  let hidden: ReadonlySet<string> = new Set()
  let showDimensions = true

  function render() {
    frame ||= requestAnimationFrame(() => {
      frame = 0
      camera.updateMatrixWorld()
      placeDimensions()
      renderer.render(scene, camera)
      events.turn(camera.matrixWorldInverse)
    })
  }

  function placeDimensions() {
    const { clientWidth: w, clientHeight: h } = canvas
    const project = (point: THREE.Vector3) => {
      const { x, y } = point.clone().project(camera)
      return new THREE.Vector2(((x + 1) * w) / 2, ((1 - y) * h) / 2)
    }
    for (const { from, to, label, lines } of measured) {
      const [a, b] = [project(from), project(to)]
      // Seen end-on, a dimension says nothing and its label would cover another.
      lines.visible = a.distanceTo(b) >= 34
      label.hidden = !dimensionLines.visible || !lines.visible
      const middle = a.add(b).multiplyScalar(0.5)
      label.style.transform = `translate(${middle.x.toFixed(1)}px, ${middle.y.toFixed(1)}px) translate(-50%, -50%)`
    }
  }

  function placeParts() {
    for (const { object, home, apart } of moving) object.position.copy(home).addScaledVector(apart, spread)
    if (!settings) return
    const { lean, lift } = dimensions(settings)
    model.rotation.x = -THREE.MathUtils.degToRad(lean)
    model.position.y = lift + apartLift * spread // Keeps the stand on the ground.
  }

  /** Where the camera goes to fit the subject in view. */
  function fitted() {
    const height = canvas.clientHeight || 1
    const slope = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
    const clear = 1 - SWITCHER_HEIGHT / height
    const distance = (sphere.radius / Math.sin(Math.atan(slope * Math.min(clear, camera.aspect)))) * 1.06
    const target = sphere.center.clone()
    target.y -= (SWITCHER_HEIGHT / height) * slope * distance
    return { target, distance }
  }

  function limitZoom(distance: number) {
    controls.minDistance = distance * 0.15
    controls.maxDistance = distance * 3
    camera.near = distance * 0.04
    camera.far = distance * 6
    camera.updateProjectionMatrix()
  }

  function aim(target: THREE.Vector3, distance: number, direction: THREE.Vector3) {
    controls.target.copy(target)
    camera.position.copy(target).addScaledVector(direction.normalize(), distance)
    controls.update()
    render()
  }

  /** Runs `change`, then refits the view while keeping the user's angle, zoom and pan. */
  function refit(change: () => void) {
    settle()
    const before = fitted()
    const offset = camera.position.clone().sub(controls.target)
    const pan = controls.target.clone().sub(before.target)
    change()
    const after = fitted()
    const scale = after.distance / before.distance
    limitZoom(after.distance)
    aim(after.target.add(pan.multiplyScalar(scale)), offset.length() * scale, offset)
  }

  const openness = () => (view === 'apart' ? 1 : 0)

  /** Stops any camera move, leaving the parts where they were heading. */
  function settle() {
    cancelAnimationFrame(animation)
    spread = openness()
    placeParts()
  }

  function flyTo(direction: THREE.Vector3) {
    cancelAnimationFrame(animation)
    const goal = fitted()
    const start = controls.target.clone()
    const offset = camera.position.clone().sub(start)
    const from = new THREE.Spherical().setFromVector3(offset)
    const to = new THREE.Spherical().setFromVector3(direction).makeSafe()
    const turn = THREE.MathUtils.euclideanModulo(to.theta - from.theta + Math.PI, Math.PI * 2) - Math.PI
    const [closed, open] = [spread, openness()]
    limitZoom(goal.distance)
    const began = performance.now()
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 420
    const step = (now: number) => {
      const t = duration ? THREE.MathUtils.clamp((now - began) / duration, 0, 1) : 1
      const eased = 1 - (1 - t) ** 3
      const lerp = (a: number, b: number) => a + (b - a) * eased
      spread = lerp(closed, open)
      placeParts()
      aim(
        start.clone().lerp(goal.target, eased),
        lerp(from.radius, goal.distance),
        new THREE.Vector3().setFromSphericalCoords(1, lerp(from.phi, to.phi), from.theta + turn * eased),
      )
      if (t < 1) animation = requestAnimationFrame(step)
    }
    animation = requestAnimationFrame(step)
  }

  function measure() {
    if (!settings) return
    const d = dimensions(settings)
    if (view === 'plate') {
      new THREE.Box3().setFromObject(plate).union(new THREE.Box3().setFromObject(bed)).getBoundingSphere(sphere)
      sphere.radius *= 0.86
    } else {
      const extra = view === 'apart' ? 28 : showDimensions ? dimensionGap(d) * 1.2 : 0
      const lift = view === 'apart' ? (apartLift + 28) / 2 : 0
      sphere = new THREE.Sphere(
        new THREE.Vector3(0, d.height / 2 + lift, d.front - d.fullDepth / 2 - lift / 3),
        Math.hypot(d.width / 2 + extra, d.height / 2 + lift, d.fullDepth / 2),
      )
    }
    const r = sphere.radius
    sun.position.copy(sphere.center).add(new THREE.Vector3(-1.1, 2.2, 1.8).multiplyScalar(r))
    sun.target.position.copy(sphere.center)
    Object.assign(sun.shadow.camera, { left: -r * 1.6, right: r * 1.6, top: r * 1.6, bottom: -r * 1.6, near: 1, far: r * 7 })
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.normalBias = r / 400
    ground.scale.setScalar(r * 10)
  }

  const dimensionGap = (d: ReturnType<typeof dimensions>) => Math.max(8, Math.max(d.width, d.height) * 0.08)

  /** Draws the overall width, height and depth around the assembled frame. */
  function drawDimensions(d: ReturnType<typeof dimensions>) {
    const gap = dimensionGap(d)
    const [w, z, back] = [d.width / 2, d.front, d.front - d.fullDepth]
    const v = (x: number, y: number, depth: number) => new THREE.Vector3(x, y, depth)
    const spans = [
      { from: v(-w, 0, z), to: v(w, 0, z), out: v(0, 0, 1), length: d.width },
      { from: v(-w, 0, z), to: v(-w, d.height, z), out: v(-1, 0, 0), length: d.height },
      { from: v(w, 0, z), to: v(w, 0, back), out: v(1, 0, 0), length: d.fullDepth },
    ]
    for (const { lines } of measured) lines.geometry.dispose()
    dimensionLines.clear()
    labels.replaceChildren()
    measured = spans.map(({ from, to, out, length }) => {
      const points: THREE.Vector3[] = []
      const [a, b] = [from, to].map((p) => p.clone().addScaledVector(out, gap))
      for (const [corner, end] of [[from, a], [to, b]])
        points.push(corner.clone().addScaledVector(out, gap * 0.2), end.clone().addScaledVector(out, gap * 0.25))
      points.push(a, b)
      const along = b.clone().sub(a).normalize()
      for (const [tip, sign] of [[a, 1], [b, -1]] as const)
        for (const side of [-1, 1])
          points.push(tip, tip.clone().addScaledVector(along, sign * gap * 0.3).addScaledVector(out, side * gap * 0.12))
      const label = labels.appendChild(document.createElement('span'))
      label.textContent = events.format(length)
      const lines = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), dimensionMaterial)
      dimensionLines.add(lines)
      return { from: a, to: b, label, lines }
    })
  }

  /** Applies the view, hidden parts and highlights to everything in the scene. */
  function restyle() {
    const onPlate = view === 'plate'
    model.visible = grid.visible = ground.visible = !onPlate
    plate.visible = bed.visible = onPlate
    if (bedGrid) bedGrid.visible = onPlate
    dimensionLines.visible = showDimensions && view === 'shelf'
    for (const mesh of [...model.children, ...plate.children] as THREE.Mesh[]) {
      const { id } = mesh.userData
      const lit = active.includes(id)
      mesh.visible = !hidden.has(id)
      if (mesh.material === frameMaterial || mesh.material === activeMaterial) mesh.material = lit ? activeMaterial : frameMaterial
      const edges = mesh.children[0] as THREE.LineSegments
      edges.material = lit ? activeEdgeMaterial : edgeMaterial
    }
    render()
  }

  function updatePhoto() {
    if (!settings) return
    const { photoWidth: w, photoHeight: h } = settings
    photoMaterial.map?.dispose()
    const texture = new THREE.Texture(bitmap ?? placeholder(w, h))
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
    if (bitmap) {
      // ImageBitmaps ignore flipY, so flip while cropping the image to cover the photo.
      const scale = bitmap.width / bitmap.height / (w / h)
      const [u, v] = scale > 1 ? [1 / scale, 1] : [1, scale]
      texture.flipY = false
      texture.repeat.set(u, -v)
      texture.offset.set((1 - u) / 2, (1 + v) / 2)
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping
    }
    texture.needsUpdate = true
    photoMaterial.map = texture
    photoMaterial.needsUpdate = true
  }

  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!w || !h) return
    refit(() => {
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    })
  }).observe(canvas)
  {
    const { target, distance } = fitted()
    limitZoom(distance)
    aim(target, distance, DIRECTIONS.shelf.clone())
  }

  // A press that does not turn into a drag picks the part under the pointer.
  let press: PointerEvent | null = null
  canvas.addEventListener('pointerdown', (event) => (press = event.button === 0 ? event : null))
  canvas.addEventListener('pointerup', (event) => {
    if (!press || Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > 4) return
    const { left, top, width, height } = canvas.getBoundingClientRect()
    const ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(((event.clientX - left) / width) * 2 - 1, 1 - ((event.clientY - top) / height) * 2), camera)
    // The clear sheet covers the photo, so it can only be picked from the parts list.
    const targets = (view === 'plate' ? plate : model).children.filter((c) => c.visible && c.userData.id !== 'sheet')
    events.pick(ray.intersectObjects(targets, false)[0]?.object.userData.id ?? null)
  })

  return {
    update(next: Settings, parts: Part[], bedSize: number) {
      const old = settings
      refit(() => {
        settings = next
        const d = dimensions(next)
        for (const mesh of [...model.children, ...plate.children] as THREE.Mesh[]) {
          const edges = mesh.children[0] as THREE.LineSegments
          if (mesh.geometry !== unitBox) mesh.geometry.dispose()
          if (edges.geometry !== unitEdges) edges.geometry.dispose()
        }
        model.clear()
        plate.clear()
        moving.length = 0

        const make = (id: string, geometry: THREE.BufferGeometry, edges: THREE.BufferGeometry, material: THREE.Material) => {
          const mesh = new THREE.Mesh(geometry, material)
          mesh.userData.id = id
          mesh.castShadow = mesh.receiveShadow = material !== glassMaterial
          mesh.add(new THREE.LineSegments(edges, edgeMaterial))
          return mesh
        }
        apartLift = -Math.min(...parts.flatMap((part) => part.copies.map((copy) => copy.apart[1])))
        const add = (object: THREE.Mesh, home: THREE.Vector3, apart: THREE.Vector3) => {
          model.add(object)
          moving.push({ object, home, apart })
        }
        const shapes = new Map(
          parts.map((part) => {
            const geometry = geometryOf(part)
            const edges = new THREE.EdgesGeometry(geometry, 20)
            return [part, () => make(part.id, geometry, edges, frameMaterial)] as const
          }),
        )
        for (const part of parts)
          for (const copy of part.copies) {
            const mesh = shapes.get(part)!()
            const [x, y, z] = copy.rotation.map(THREE.MathUtils.degToRad)
            mesh.rotation.set(x, y, z, 'ZYX')
            add(mesh, new THREE.Vector3(...copy.offset), new THREE.Vector3(...copy.apart))
          }
        const front = d.depth / 2 - d.lip
        const paper = new THREE.PlaneGeometry(next.photoWidth, next.photoHeight)
        add(make('photo', paper, new THREE.EdgesGeometry(paper), photoMaterial), new THREE.Vector3(0, 0, front - next.glazing - 0.2), new THREE.Vector3(0, 0, -12))
        if (next.glazing) {
          const glass = make('sheet', unitBox, unitEdges, glassMaterial)
          glass.scale.set(next.photoWidth, next.photoHeight, next.glazing)
          add(glass, new THREE.Vector3(0, 0, front - next.glazing / 2 - 0.05), new THREE.Vector3(0, 0, 0))
        }

        for (const { part, x, y } of layoutPlate(parts, bedSize)) {
          const mesh = shapes.get(part)!()
          mesh.position.set(x, y, 0)
          plate.add(mesh)
        }
        bed.scale.set(bedSize, 4, bedSize)
        bed.position.y = -2.05
        if (bedGrid) {
          scene.remove(bedGrid)
          bedGrid.dispose()
        }
        bedGrid = new THREE.GridHelper(bedSize, Math.round(bedSize / 20), '#75838c', '#566169')
        scene.add(bedGrid)

        const reach = Math.max(d.width, d.height, d.fullDepth) * 2.2
        grid.geometry.dispose()
        grid.geometry = new THREE.PlaneGeometry(reach * 2, reach * 2)
        gridMaterial.uniforms.reach.value = reach

        placeParts()
        drawDimensions(d)
        if (!old || old.photoWidth !== next.photoWidth || old.photoHeight !== next.photoHeight) updatePhoto()
        measure()
      })
      restyle()
    },
    setView(next: View) {
      settle()
      view = next
      restyle()
      measure()
      // The parts start from where they were, so the change of view opens or closes the frame.
      flyTo(DIRECTIONS[view].clone())
    },
    look: flyTo,
    home: () => flyTo(DIRECTIONS[view].clone()),
    setColour(colour: string) {
      frameMaterial.color.set(colour)
      render()
    },
    setPhoto(next: ImageBitmap | null) {
      bitmap?.close()
      bitmap = next
      updatePhoto()
      render()
    },
    setDimensions(on: boolean) {
      showDimensions = on
      refit(measure)
      restyle()
    },
    setParts(nextActive: (string | null)[], nextHidden: ReadonlySet<string>) {
      active = nextActive
      hidden = nextHidden
      restyle()
    },
  }
}
