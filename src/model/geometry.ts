import type { Box, Quat, Vec3 } from '../data/types.ts'
import { buildingOf, isAttachment, isFloor } from './catalog.ts'
import { type Level, type Placed, positionOf, type Rot, turnXZ } from './factory.ts'

/** Buildings may touch, and rounding must not turn touching into overlapping. */
const SLACK = 0.01

type Oriented = { center: Vec3; half: Vec3; axes: [Vec3, Vec3, Vec3] }
type Shape = { min: Vec3; max: Vec3; boxes: Oriented[] }

/** Extent on the ground, after rotation. */
export function footprint(type: string, rot: Rot): { width: number; depth: number } {
  const { min, max } = buildingOf(type).bounds
  const [w, d] = [max[0] - min[0], max[2] - min[2]]
  return rot % 180 === 0 ? { width: w, depth: d } : { width: d, depth: w }
}

export function rotateVec([x, y, z]: Vec3, rot: Rot): Vec3 {
  const [rx, rz] = turnXZ(x, z, rot)
  return [rx, y, rz]
}

function applyQuat([x, y, z]: Vec3, [qx, qy, qz, qw]: Quat): Vec3 {
  const tx = 2 * (qy * z - qz * y)
  const ty = 2 * (qz * x - qx * z)
  const tz = 2 * (qx * y - qy * x)
  return [x + qw * tx + qy * tz - qz * ty, y + qw * ty + qz * tx - qx * tz, z + qw * tz + qx * ty - qy * tx]
}

/** The boxes that keep other buildings out. */
function solidBoxes(type: string): Box[] {
  const { boxes } = buildingOf(type)
  const hard = boxes.filter((b) => !b.soft)
  if (hard.length) return hard
  // The game lets splitters and mergers crowd each other; only their inner half is really solid.
  if (isAttachment(type)) return boxes.map((b) => ({ ...b, size: b.size.map((s) => s / 2) as Vec3 }))
  return boxes
}

/** Buildings never change in place, so a shape stays right until its level moves. */
const shapes = new WeakMap<Placed, { y: number; shape: Shape }>()

function shapeOf(b: Placed, levels: Level[]): Shape {
  const at = positionOf(b, levels)
  const known = shapes.get(b)
  if (known?.y === at[1]) return known.shape
  const shape = makeShape(b, at)
  shapes.set(b, { y: at[1], shape })
  return shape
}

/** Top of the highest solid part, or null if there are no buildings. */
export function topOf(buildings: Placed[], levels: Level[]): number | null {
  if (!buildings.length) return null
  return buildings.reduce((top, b) => Math.max(top, shapeOf(b, levels).max[1]), -Infinity)
}

function makeShape(b: Placed, at: Vec3): Shape {
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  const boxes = solidBoxes(b.type).map((box): Oriented => {
    const center = rotateVec(box.center, b.rot).map((v, i) => v + at[i]!) as Vec3
    const half = box.size.map((s) => s / 2 - SLACK / 2) as Vec3
    const axes = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).map((a) =>
      rotateVec(box.rotation ? applyQuat(a, box.rotation) : a, b.rot),
    ) as Oriented['axes']
    for (let i = 0; i < 3; i++) {
      const reach = axes.reduce((sum, a, k) => sum + Math.abs(a[i]!) * half[k]!, 0)
      min[i] = Math.min(min[i]!, center[i]! - reach)
      max[i] = Math.max(max[i]!, center[i]! + reach)
    }
    return { center, half, axes }
  })
  return { min, max, boxes }
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
]

/** Separating axis test: two boxes are apart if any of these directions shows a gap. */
function boxesOverlap(a: Oriented, b: Oriented): boolean {
  const between: Vec3 = [b.center[0] - a.center[0], b.center[1] - a.center[1], b.center[2] - a.center[2]]
  const directions = [...a.axes, ...b.axes, ...a.axes.flatMap((p) => b.axes.map((q) => cross(p, q)))]
  return directions.every((d) => {
    if (dot(d, d) < 1e-6) return true // parallel edges give no direction
    const reach = (o: Oriented) => o.axes.reduce((sum, axis, i) => sum + Math.abs(dot(d, axis)) * o.half[i]!, 0)
    return Math.abs(dot(d, between)) <= reach(a) + reach(b)
  })
}

/** Splitters and mergers are allowed to sit up against (and slightly inside) a machine, as in the game. */
function mayOverlap(a: Placed, b: Placed): boolean {
  const [aFit, bFit] = [isAttachment(a.type), isAttachment(b.type)]
  if (aFit === bFit) return false
  return !isFloor(aFit ? b.type : a.type)
}

/** Side of the squares used to find neighbours quickly, in metres. */
const CELL = 16

/** Everything in `others` that any of `candidates` runs into. */
export function findClashes(candidates: Placed[], others: Placed[], levels: Level[]): Placed[] {
  // Sort candidates into ground squares, so each building is only compared with those near it.
  const squares = new Map<string, { b: Placed; shape: Shape }[]>()
  for (const b of candidates) {
    const entry = { b, shape: shapeOf(b, levels) }
    for (const key of squaresUnder(entry.shape)) {
      const list = squares.get(key)
      if (list) list.push(entry)
      else squares.set(key, [entry])
    }
  }
  return others.filter((other) => {
    const shape = shapeOf(other, levels)
    return squaresUnder(shape).some((key) =>
      squares.get(key)?.some(
        (c) =>
          [0, 1, 2].every((i) => c.shape.min[i]! <= shape.max[i]! && shape.min[i]! <= c.shape.max[i]!) &&
          !mayOverlap(c.b, other) &&
          c.shape.boxes.some((p) => shape.boxes.some((q) => boxesOverlap(p, q))),
      ),
    )
  })
}

function squaresUnder({ min, max }: Shape): string[] {
  const keys: string[] = []
  for (let x = Math.floor(min[0] / CELL); x <= Math.floor(max[0] / CELL); x++)
    for (let z = Math.floor(min[2] / CELL); z <= Math.floor(max[2] / CELL); z++) keys.push(`${x},${z}`)
  return keys
}

/** Lines up a building with the grid. Foundations line up by their edges so they tile. */
export function snapPosition(type: string, rot: Rot, x: number, z: number, fine: boolean): [number, number] {
  if (isFloor(type)) {
    const { width, depth } = footprint(type, rot)
    const edge = (v: number, size: number) => {
      const step = fine ? 1 : size
      return Math.round((v - size / 2) / step) * step + size / 2
    }
    return [edge(x, width), edge(z, depth)]
  }
  const step = fine ? 0.5 : 1
  return [Math.round(x / step) * step + 0, Math.round(z / step) * step + 0]
}
