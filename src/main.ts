import './style.css'
import Module from 'manifold-3d'
import wasmUrl from 'manifold-3d/manifold.wasm?url'
import { to3mf, toStlZip } from './export'
import { bedFit, createFrameBuilder, dimensions, layoutPlate, LIMITS, type Part, type Settings } from './frame'
import { Vector3 } from 'three'
import { createScene, type View } from './scene'

const $ = <T extends HTMLElement = HTMLInputElement>(id: string) => document.getElementById(id) as T

const UNITS = { mm: 1, cm: 10, in: 25.4 }
const PRESETS: [string, number, number][] = [
  ['Booth strip, 2 × 6 in', 50.8, 152.4],
  ['6 × 4 in', 152.4, 101.6],
  ['7 × 5 in', 177.8, 127],
  ['10 × 8 in', 254, 203.2],
  ['Instax Mini', 54, 86],
  ['Polaroid', 88, 107],
  ['A6', 105, 148],
  ['A5', 148, 210],
  ['A4', 210, 297],
]
const COLOURS = { Red: '#c93a2b', Mustard: '#dba32a', Green: '#2f6b55', Blue: '#2f5f9e', White: '#f1f0ec', Black: '#2a2d2f' }
const FIELDS = ['railWidth', 'depth', 'baseDepth', 'overlap', 'glazing', 'clearance'] as const
const AUTO_FIELDS = ['depth', 'baseDepth'] as const
const STORAGE_KEY = 'frame-maker'

const defaults = {
  photoWidth: 50.8,
  photoHeight: 152.4,
  railWidth: 14,
  depth: null,
  stand: 'block',
  baseDepth: null,
  glazing: 1,
  overlap: 3,
  clearance: 0.15,
  unit: 'mm' as keyof typeof UNITS,
  bed: 220,
  colour: COLOURS.Red,
} satisfies Settings & Record<string, unknown>
type State = Settings & { unit: keyof typeof UNITS; bed: number; colour: string }

function load(): State {
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') }
  } catch {
    return { ...defaults }
  }
}
const state = load()

const preset = $<HTMLSelectElement>('preset')
preset.append(...PRESETS.map(([name], i) => new Option(name, String(i))), new Option('Custom size', 'custom'))
for (const id of FIELDS) [$(id).min, $(id).max] = LIMITS[id].map(String)
for (const [name, value] of Object.entries(COLOURS)) {
  const label = document.createElement('label')
  label.style.setProperty('--c', value)
  label.title = name
  label.innerHTML = `<input type="radio" name="colour" value="${value}" aria-label="${name}">`
  $('colours').append(label)
}

/** A length in the chosen unit, without the unit's name. */
const show = (mm: number) => String(+(mm / UNITS[state.unit]).toFixed(state.unit === 'mm' ? 1 : 2))
/** Copies the state into every control except the size inputs, which `resetSizeInputs` owns. */
function showControls() {
  const match = PRESETS.findIndex(([, w, h]) => {
    const near = (a: number, b: number) => Math.abs(a - b) < 0.05
    return (near(w, state.photoWidth) && near(h, state.photoHeight)) || (near(h, state.photoWidth) && near(w, state.photoHeight))
  })
  preset.value = match < 0 ? 'custom' : String(match)
  $('bed').value = String(state.bed)
  for (const id of AUTO_FIELDS) $(`${id}-auto`).ariaPressed = String(state[id] === null)
  $('frame-note').textContent = frameNote()
  $('frame-note').hidden = !$('frame-note').textContent
  for (const unit of document.querySelectorAll('.unit')) unit.textContent = state.unit
  for (const id of FIELDS) {
    const value = fieldValue(id)
    const [min, max] = LIMITS[id]
    // Leave the text alone while someone is typing in it.
    if (document.activeElement !== $(id)) $(id).value = String(value)
    $(id).parentElement!.style.setProperty('--amount', `${((value - min) / (max - min)) * 100}%`)
  }
  for (const name of ['colour', 'unit', 'stand'] as const)
    for (const input of document.querySelectorAll<HTMLInputElement>(`input[name=${name}]`)) input.checked = input.value === state[name]
}

function fieldValue(id: (typeof FIELDS)[number]) {
  // These can be raised above the chosen value, to leave room for the photo and joints.
  if (id === 'railWidth' || id === 'depth' || id === 'baseDepth') return +dimensions(state)[id].toFixed(1)
  return state[id]
}

/** Explains a limit that has just been reached, or a frame thin enough to need care. */
function frameNote() {
  const d = dimensions(state)
  const sheet = state.glazing ? `a ${state.glazing} mm clear front` : 'no clear front'
  return [
    d.railWidth > state.railWidth && `${+d.railWidth.toFixed(1)} mm is the narrowest border that can cover ${state.overlap} mm of the photo.`,
    state.depth !== null && d.depth > state.depth && `${+d.depth.toFixed(1)} mm is the thinnest frame with ${sheet}.`,
    // They print standing on their outer edge. PrusaSlicer starts to warn at about this ratio.
    d.railWidth / d.depth > 1.75 && 'The sides are tall and thin on the bed, so they may come loose while printing. Use a wide brim, or a narrower border.',
    d.railWidth < 10 && 'Narrow borders have small tabs, so slide the top on gently.',
  ].filter(Boolean).join(' ')
}

let selected: string | null = null
let hovered: string | null = null
const hidden = new Set<string>()
const EYE = '<svg viewBox="0 0 16 16"><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/>'

/** Applies the selection, hover and hidden parts to the list and the model. */
function showSelection() {
  for (const row of $('parts').children as HTMLCollectionOf<HTMLElement>) {
    const id = row.dataset.id!
    row.classList.toggle('selected', id === selected)
    row.classList.toggle('off', hidden.has(id))
    row.querySelector('.pick')!.ariaPressed = String(id === selected)
    const eye = row.querySelector('.eye')!
    eye.ariaPressed = String(!hidden.has(id))
    eye.innerHTML = `${EYE}${hidden.has(id) ? '<path d="m3 13 10-10"/>' : '<circle cx="8" cy="8" r="2"/>'}</svg>`
  }
  scene.setParts([selected, hovered], hidden)
}

function select(id: string | null) {
  selected = id === selected ? null : id
  showSelection()
}

function partRow(id: string, name: string, detail: string) {
  const row = document.createElement('li')
  row.dataset.id = id
  const pick = Object.assign(document.createElement('button'), { type: 'button', className: 'pick' })
  pick.append(Object.assign(document.createElement('b'), { textContent: name }), Object.assign(document.createElement('span'), { textContent: detail }))
  pick.addEventListener('click', () => select(id))
  const eye = Object.assign(document.createElement('button'), { type: 'button', className: 'eye', title: 'Show or hide', ariaLabel: `Show ${name}` })
  eye.addEventListener('click', () => {
    if (!hidden.delete(id)) hidden.add(id)
    showSelection()
  })
  row.addEventListener('pointerenter', () => ((hovered = id), showSelection()))
  row.addEventListener('pointerleave', () => ((hovered = null), showSelection()))
  row.append(pick, eye)
  return row
}

function showParts(parts: Part[]) {
  const size = `${show(state.photoWidth)} × ${show(state.photoHeight)}`
  const rows: [string, string, string][] = parts.map((part) => [
    part.id,
    part.copies.length > 1 ? `${part.name} × ${part.copies.length}` : part.name,
    `${part.size.map((v) => +v.toFixed(1)).join(' × ')} mm`,
  ])
  rows.push(['photo', 'Photo', `${size} ${state.unit}`])
  if (state.glazing) rows.push(['sheet', 'Clear sheet', `Cut ${state.glazing} mm acrylic to ${size} ${state.unit}`])
  // Rebuild the rows only when the parts change, so that dragging a value keeps focus and hover.
  const list = $('parts')
  if ([...list.children].map((row) => (row as HTMLElement).dataset.id).join() !== rows.map(([id]) => id).join())
    list.replaceChildren(...rows.map((row) => partRow(...row)))
  rows.forEach(([, name, detail], i) => {
    list.children[i].querySelector('b')!.textContent = name
    list.children[i].querySelector('span')!.textContent = detail
  })

  const d = dimensions(state)
  $('document').textContent = `${size} ${state.unit} photo`
  $('overall').textContent = `Overall ${[d.width, d.height, d.fullDepth].map(show).join(' × ')} ${state.unit}`

  const fits = parts.map((part) => ({ name: part.name.toLowerCase(), fit: bedFit(part.size, state.bed) }))
  const named = (fit: string) => new Intl.ListFormat('en-GB').format(fits.filter((f) => f.fit === fit).map((f) => f.name))
  const [diagonal, none] = [named('diagonal'), named('none')]
  const crowded = layoutPlate(parts, state.bed).some(
    ({ part, x, y }) => Math.max(Math.abs(x) + part.size[0] / 2, Math.abs(y) + part.size[1] / 2) > state.bed / 2,
  )
  const warnings = [
    none && `Too big for a ${state.bed} mm bed: ${none}.`,
    diagonal && `Turn diagonally to fit: ${diagonal}.`,
    !none && !diagonal && crowded && `Too many parts for one ${state.bed} mm bed. Rearrange them in your slicer, or print in batches.`,
  ].filter(Boolean)
  $('bed-status').classList.toggle('warn', warnings.length > 0)
  $('bed-status').textContent = warnings.join(' ') || `Fits a ${state.bed} mm bed`

  const stack = state.glazing ? 'clear sheet, photo and back panel' : 'photo and back panel'
  const steps = [
    ...{
      block: ['Push both sides down into the base.'],
      feet: ['Push the bottom onto both sides from the front.', 'Slide a foot into each slot under the bottom, from behind.'],
      lean: ['Push the bottom onto both sides from the front.', 'Slide a foot into each slot under the bottom, from behind.'],
      pedestal: ['Push the bottom onto both sides from the front.', 'Slide the pedestal into the slot under the bottom, from behind.'],
    }[state.stand],
    `Slide the ${stack} down the channel from the top.`,
    'Push the top on from the front, so the slanted tabs slide in from behind.',
    'Slide the top forwards again to change the photo.',
  ]
  $('steps').replaceChildren(...steps.map((text) => Object.assign(document.createElement('li'), { textContent: text })))
}

function download(bytes: Uint8Array<ArrayBuffer>, name: string) {
  const url = URL.createObjectURL(new Blob([bytes]))
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

const FACES: [string, string, Vector3][] = [
  ['Front', '', new Vector3(0, 0, 1)],
  ['Back', 'rotateY(180deg)', new Vector3(0, 0, -1)],
  ['Right', 'rotateY(90deg)', new Vector3(1, 0, 0)],
  ['Left', 'rotateY(-90deg)', new Vector3(-1, 0, 0)],
  ['Top', 'rotateX(90deg)', new Vector3(0, 1, 0)],
  ['Under', 'rotateX(-90deg)', new Vector3(0, -1, 0)],
]
for (const [name, turn, direction] of FACES) {
  const face = Object.assign(document.createElement('button'), { type: 'button', textContent: name })
  face.style.transform = `${turn} translateZ(27px)`
  face.addEventListener('click', () => scene.look(direction))
  $('cube').append(face)
}

const scene = createScene($<HTMLCanvasElement>('canvas'), $('labels'), {
  pick: (id) => select(id),
  format: (mm) => `${show(mm)} ${state.unit}`,
  // CSS measures y downwards, so flip it on the way in and on the way out.
  turn: ({ elements: e }) =>
    ($('cube').style.transform = `matrix3d(${[e[0], -e[1], e[2], 0, -e[4], e[5], -e[6], 0, e[8], -e[9], e[10], 0, 0, 0, 0, 1].map((v) => v.toFixed(5))})`),
})
const wasm = await Module({ locateFile: () => wasmUrl })
wasm.setup()
const builder = createFrameBuilder(wasm)
let parts: Part[] = []

// Undo history: each step is the whole state, as saved to storage.
let committed = JSON.stringify(state)
const past: string[] = []
const future: string[] = []

/** Records any change since the last step as one new step. Returns whether there was one. */
function commit() {
  const now = JSON.stringify(state)
  const changed = now !== committed
  if (changed) {
    past.push(committed)
    future.length = 0
    committed = now
  }
  showHistory()
  return changed
}

function showHistory() {
  const pending = JSON.stringify(state) !== committed
  $('undo').disabled = !past.length && !pending
  $('redo').disabled = !future.length || pending
}

function timeTravel(from: string[], to: string[]) {
  if (document.querySelector('.dragging')) return
  // Leaving a field commits what was typed in it, so that it is the first thing undone.
  const field = document.activeElement
  if (field instanceof HTMLInputElement && field.type === 'number') field.blur()
  // A size that was never valid is not a step. Undoing it restores the text.
  const pending = commit()
  if (from === past && !pending && !$('size-error').hidden) return resetSizeInputs()
  const next = from.pop()
  if (!next) return
  to.push(committed)
  committed = next
  Object.assign(state, JSON.parse(next))
  resetSizeInputs()
}

function refresh() {
  showControls()
  for (const { solid } of parts) solid.delete()
  parts = builder.buildFrame(state)
  scene.setColour(state.colour)
  scene.update({ ...state }, parts, state.bed)
  showParts(parts)
  showSelection()
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  // Typing and dragging pass through many values. They commit once, when they end.
  if (document.querySelector('.dragging, input[type=number]:focus')) showHistory()
  else commit()
}

function readSize() {
  const [min, max] = LIMITS.photo
  const [width, height] = (['photoWidth', 'photoHeight'] as const).map((id) => {
    const mm = $(id).valueAsNumber * UNITS[state.unit]
    const ok = mm >= min && mm <= max
    $(id).setAttribute('aria-invalid', String(!ok))
    return ok ? mm : null
  })
  const valid = width !== null && height !== null
  $('size-error').hidden = valid
  $('size-error').textContent = valid ? '' : `Enter a width and height between ${show(min)} and ${show(max)} ${state.unit}.`
  $('download-3mf').disabled = $('download-stl').disabled = !valid
  if (!valid) return
  state.photoWidth = width
  state.photoHeight = height
  refresh()
}

/** Shows the exact stored size, which the rounded input text must not overwrite. */
function resetSizeInputs() {
  for (const id of ['photoWidth', 'photoHeight'] as const) {
    $(id).value = show(state[id])
    $(id).step = { mm: '0.5', cm: '0.05', in: '0.02' }[state.unit]
    $(id).removeAttribute('aria-invalid')
  }
  $('size-error').hidden = true
  $('download-3mf').disabled = $('download-stl').disabled = false
  refresh()
}

$('photoWidth').addEventListener('input', readSize)
$('photoHeight').addEventListener('input', readSize)
for (const id of ['photoWidth', 'photoHeight'])
  $(id).addEventListener('change', () => {
    if ($('size-error').hidden) commit()
  })
preset.addEventListener('change', () => {
  if (preset.value === 'custom') return $('photoWidth').select()
  ;[, state.photoWidth, state.photoHeight] = PRESETS[+preset.value]
  resetSizeInputs()
})
$('swap').addEventListener('click', () => {
  ;[state.photoWidth, state.photoHeight] = [state.photoHeight, state.photoWidth]
  resetSizeInputs()
})
for (const id of FIELDS) {
  const [min, max] = LIMITS[id]
  $(id).addEventListener('input', () => {
    const value = $(id).valueAsNumber
    if (!(value >= min && value <= max)) return // Half-typed. Leaving the field tidies it up.
    state[id] = value
    refresh()
  })
  $(id).addEventListener('change', () => {
    const value = $(id).valueAsNumber
    if (!Number.isNaN(value)) state[id] = Math.min(max, Math.max(min, value))
    refresh()
    $(id).value = String(fieldValue(id))
    commit()
  })
  scrub($(id), () => [min, max], () => (max - min) / $(id).parentElement!.clientWidth)
}
for (const id of ['photoWidth', 'photoHeight'])
  scrub($(id), () => LIMITS.photo.map((mm) => mm / UNITS[state.unit]), () => +$(id).step)

/** Lets a number be dragged sideways to change it. A click without a drag starts typing. */
function scrub(input: HTMLInputElement, limits: () => number[], perPixel: () => number) {
  const field = input.parentElement!
  let last = 0
  let travel = 0
  let value: number | null = null
  field.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || document.activeElement === input) return
    field.setPointerCapture(event.pointerId)
    last = event.clientX
    travel = 0
    value = input.valueAsNumber || 0
  })
  field.addEventListener('pointermove', (event) => {
    if (value === null) return
    const moved = event.clientX - last
    last = event.clientX
    travel += Math.abs(moved)
    if (travel < 3) return
    field.classList.add('dragging')
    const [min, max] = limits()
    const step = +input.step
    value = Math.min(max, Math.max(min, value + moved * perPixel() * (event.shiftKey ? 0.1 : 1)))
    const snapped = Math.min(max, Math.max(min, Math.round(value / step) * step))
    const text = String(+snapped.toFixed(2))
    if (text === input.value) return
    input.value = text
    input.dispatchEvent(new Event('input'))
  })
  const stop = () => {
    field.classList.remove('dragging')
    if (value !== null && travel >= 3) commit()
    value = null
  }
  field.addEventListener('pointerup', () => {
    if (value !== null && travel < 3) {
      input.focus()
      input.select()
    }
    stop()
  })
  field.addEventListener('pointercancel', stop)
}

for (const id of AUTO_FIELDS)
  $(`${id}-auto`).addEventListener('click', () => {
    state[id] = state[id] === null ? fieldValue(id) : null
    refresh()
  })
$('bed').addEventListener('change', () => {
  state.bed = +$('bed').value
  refresh()
})
$('form').addEventListener('change', ({ target }) => {
  const input = target as HTMLInputElement
  if (input.name === 'colour') state.colour = input.value
  else if (input.name === 'stand') state.stand = input.value as State['stand']
  else if (input.name === 'unit') {
    state.unit = input.value as State['unit']
    return resetSizeInputs()
  }
  else return
  refresh()
})
$('form').addEventListener('submit', (event) => event.preventDefault())
for (const input of document.querySelectorAll<HTMLInputElement>('input[name=view]'))
  input.addEventListener('change', () => {
    scene.setView(input.value as View)
    $('dimensions').disabled = input.value !== 'shelf' // Only the assembled frame is dimensioned.
  })
$('home').addEventListener('click', scene.home)
$('dimensions').addEventListener('click', () => {
  const on = $('dimensions').ariaPressed !== 'true'
  $('dimensions').ariaPressed = String(on)
  scene.setDimensions(on)
})
$('undo').addEventListener('click', () => timeTravel(past, future))
$('redo').addEventListener('click', () => timeTravel(future, past))
addEventListener('keydown', (event) => {
  if ($<HTMLDialogElement>('disclaimer').open) return
  const key = event.key.toLowerCase()
  if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y')) {
    event.preventDefault()
    if (key === 'y' || event.shiftKey) timeTravel(future, past)
    else timeTravel(past, future)
    return
  }
  if (event.ctrlKey || event.metaKey || event.altKey || (event.target as HTMLElement).matches('input[type=number], select')) return
  const view = { 1: 'shelf', 2: 'apart', 3: 'plate' }[event.key]
  if (view) document.querySelector<HTMLInputElement>(`input[name=view][value=${view}]`)!.click()
  else if (event.key === 'f') scene.home()
  else if (event.key === 'd') $('dimensions').click()
  else if (event.key === 'Escape' && selected) select(null)
})

const photoNote = $('photo-note').textContent
$('photo').addEventListener('change', async () => {
  const file = $('photo').files?.[0]
  if (!file) return
  try {
    scene.setPhoto(await createImageBitmap(file))
    $('clear-photo').hidden = false
    $('photo-name').textContent = file.name
    $('photo-note').textContent = photoNote
  } catch {
    $('photo-note').textContent = 'That image couldn’t be opened. Try a JPEG or PNG.'
  }
  $('photo').value = ''
})
$('clear-photo').addEventListener('click', () => {
  scene.setPhoto(null)
  $('clear-photo').hidden = true
  $('photo-name').textContent = 'Choose image'
})

const fileName = () => `frame-${+state.photoWidth.toFixed(1)}x${+state.photoHeight.toFixed(1)}mm`
$('download-3mf').addEventListener('click', () => download(to3mf(parts, state.bed), `${fileName()}.3mf`))
$('download-stl').addEventListener('click', () => download(toStlZip(parts), `${fileName()}-stl.zip`))
$('download-fit').addEventListener('click', () => {
  const test = builder.buildFitTest(state)
  download(to3mf(test, state.bed), 'fit-test.3mf')
  for (const { solid } of test) solid.delete()
})

const DISCLAIMER_KEY = 'snugshot-disclaimer-seen'
$('disclaimer').addEventListener('close', () => localStorage.setItem(DISCLAIMER_KEY, 'true'))
if (!localStorage.getItem(DISCLAIMER_KEY)) $<HTMLDialogElement>('disclaimer').showModal()

resetSizeInputs()
