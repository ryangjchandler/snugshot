import type { Manifold } from 'manifold-3d'
import { strToU8, zipSync } from 'fflate'
import { layoutPlate, type Part } from './frame'

export function toStl(solid: Manifold): Uint8Array {
  const { numProp, vertProperties, triVerts, numTri } = solid.getMesh()
  const bytes = new Uint8Array(84 + numTri * 50)
  const view = new DataView(bytes.buffer)
  view.setUint32(80, numTri, true)
  for (let t = 0; t < numTri; t++) {
    const [a, b, c] = [0, 1, 2].map((k) => {
      const start = triVerts[t * 3 + k] * numProp
      return vertProperties.subarray(start, start + 3)
    })
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    const length = Math.hypot(...n) || 1
    const values = [...n.map((x) => x / length), ...a, ...b, ...c]
    values.forEach((value, i) => view.setFloat32(84 + t * 50 + i * 4, value, true))
  }
  return bytes
}

/** One STL per part, with the number to print in each file name. */
export function toStlZip(parts: Part[]): Uint8Array<ArrayBuffer> {
  return zipSync(Object.fromEntries(parts.map((p) => [`${p.id}-print-${p.copies.length}.stl`, toStl(p.solid)])))
}

/** A single 3MF plate with every copy laid out on the bed as its own named object. */
export function to3mf(parts: Part[], bed: number): Uint8Array<ArrayBuffer> {
  const objects = parts.map(({ name, solid }, i) => {
    const { numProp, vertProperties, triVerts } = solid.getMesh()
    let vertices = ''
    for (let v = 0; v < vertProperties.length; v += numProp) {
      const [x, y, z] = vertProperties.subarray(v, v + 3)
      vertices += `<vertex x="${+x.toFixed(5)}" y="${+y.toFixed(5)}" z="${+z.toFixed(5)}"/>`
    }
    let triangles = ''
    for (let t = 0; t < triVerts.length; t += 3)
      triangles += `<triangle v1="${triVerts[t]}" v2="${triVerts[t + 1]}" v3="${triVerts[t + 2]}"/>`
    return `<object id="${i + 1}" type="model" name="${name}"><mesh><vertices>${vertices}</vertices><triangles>${triangles}</triangles></mesh></object>`
  })
  const items = layoutPlate(parts, bed).map(
    ({ part, x, y }) =>
      `<item objectid="${parts.indexOf(part) + 1}" transform="1 0 0 0 1 0 0 0 1 ${(x + bed / 2).toFixed(3)} ${(y + bed / 2).toFixed(3)} 0"/>`,
  )
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n'
  return zipSync({
    '[Content_Types].xml': strToU8(
      `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>`,
    ),
    '_rels/.rels': strToU8(
      `${xml}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>`,
    ),
    '3D/3dmodel.model': strToU8(
      `${xml}<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${objects.join('')}</resources><build>${items.join('')}</build></model>`,
    ),
  })
}
