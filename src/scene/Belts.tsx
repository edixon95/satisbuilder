import { useThree } from '@react-three/fiber'
import { useLayoutEffect, useMemo } from 'react'
import { BufferAttribute, BufferGeometry, Color } from 'three'
import type { Vec3 } from '../data/types.ts'
import { BELT_HEIGHT, type BeltPath, PIPE_HEIGHT } from '../model/belts.ts'

const WIDTH = 1.6
const THICK = 0.3
const LIFT_WIDTH = 1.8
const ARROW_GAP = 3
const PIPE_RADIUS = 0.6
const PIPE_SIDES = 10

/** `id` is null for previews. */
export type DrawnBelt = {
  id: string | null
  path: BeltPath
  corners: Vec3[]
  color: string
  /** Set for pipes: which way fluid runs, or null when none does. */
  pipe?: { flow: 'forward' | 'back' | null }
}

/**
 * Draws all belts as one mesh. `userData.belts` maps each triangle to its belt, for picking.
 */
export function Belts({ belts, opacity = 1, pickable = false }: { belts: DrawnBelt[]; opacity?: number; pickable?: boolean }) {
  const invalidate = useThree((s) => s.invalidate)
  const { geometry, owners } = useMemo(() => build(belts), [belts])
  useLayoutEffect(() => {
    invalidate()
    return () => geometry.dispose()
  }, [geometry, invalidate])
  if (!owners.length) return null
  return (
    <mesh geometry={geometry} userData={{ belts: owners }} {...(!pickable && { raycast: () => null })}>
      <meshLambertMaterial vertexColors transparent={opacity < 1} opacity={opacity} depthWrite={opacity === 1} side={2} />
    </mesh>
  )
}

function build(belts: DrawnBelt[]) {
  const points: number[] = []
  const colors: number[] = []
  const owners: (string | null)[] = []
  const color = new Color()
  let owner: string | null = null

  const triangle = (a: Vec3, b: Vec3, c: Vec3) => {
    points.push(...a, ...b, ...c)
    for (let i = 0; i < 3; i++) colors.push(color.r, color.g, color.b)
    owners.push(owner)
  }
  const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => {
    triangle(a, b, c)
    triangle(a, c, d)
  }
  const box = (x: number, z: number, low: number, high: number, width: number) => {
    const r = width / 2
    const ring = (y: number): Vec3[] => [[x - r, y, z - r], [x - r, y, z + r], [x + r, y, z + r], [x + r, y, z - r]]
    const [bottom, top] = [ring(low), ring(high)]
    for (let i = 0; i < 4; i++) quad(bottom[i]!, bottom[(i + 1) % 4]!, top[(i + 1) % 4]!, top[i]!)
    quad(top[0]!, top[1]!, top[2]!, top[3]!)
  }

  /** A round pipe through these points. */
  const tube = (line: Vec3[]) => {
    let side: Vec3 = [1, 0, 0]
    const rings = line.map((p, i) => {
      const [a, b] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!]
      const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
      const [flat, length] = [Math.hypot(d[0], d[2]), Math.hypot(...d) || 1]
      if (flat > 1e-3) side = [-d[2] / flat, 0, d[0] / flat] // straight up keeps the side it had
      const t: Vec3 = [d[0] / length, d[1] / length, d[2] / length]
      const up: Vec3 = [side[1] * t[2] - side[2] * t[1], side[2] * t[0] - side[0] * t[2], side[0] * t[1] - side[1] * t[0]]
      return Array.from({ length: PIPE_SIDES }, (_, k): Vec3 => {
        const angle = (k / PIPE_SIDES) * Math.PI * 2
        const [c, s] = [Math.cos(angle) * PIPE_RADIUS, Math.sin(angle) * PIPE_RADIUS]
        return [p[0] + side[0] * c + up[0] * s, p[1] + side[1] * c + up[1] * s, p[2] + side[2] * c + up[2] * s]
      })
    })
    for (let i = 1; i < rings.length; i++)
      for (let k = 0; k < PIPE_SIDES; k++) {
        const next = (k + 1) % PIPE_SIDES
        quad(rings[i - 1]![k]!, rings[i - 1]![next]!, rings[i]![next]!, rings[i]![k]!)
      }
  }

  for (const belt of belts) {
    owner = belt.id
    const base = new Color(belt.color)
    const mark = base.clone().lerp(new Color('#ffffff'), 0.55)
    if (belt.pipe) {
      const line = belt.path.runs.flat().filter((p, i, all) => !i || Math.hypot(...p.map((v, k) => v - all[i - 1]![k]!)) > 1e-3)
      color.copy(base)
      tube(line)
      for (const [x, y, z] of belt.corners) box(x, z, y - PIPE_HEIGHT, y - PIPE_RADIUS, 0.4)
      if (!belt.pipe.flow) continue
      color.copy(mark)
      for (const run of belt.path.runs) {
        const top = run.map(([x, y, z]): Vec3 => [x, y + PIPE_RADIUS, z])
        arrows(belt.pipe.flow === 'forward' ? top : top.reverse(), triangle)
      }
      continue
    }
    for (const run of belt.path.runs) {
      color.copy(base)
      const sides = run.map((p, i) => {
        const [a, b] = [run[Math.max(0, i - 1)]!, run[Math.min(run.length - 1, i + 1)]!]
        const [dx, dz] = [b[0] - a[0], b[2] - a[2]]
        const l = Math.hypot(dx, dz) || 1
        const [sx, sz] = [(-dz / l) * (WIDTH / 2), (dx / l) * (WIDTH / 2)]
        const at = (k: number, y: number): Vec3 => [p[0] + sx * k, p[1] + y, p[2] + sz * k]
        return { left: at(-1, 0), right: at(1, 0), lowLeft: at(-1, -THICK), lowRight: at(1, -THICK) }
      })
      for (let i = 1; i < sides.length; i++) {
        const [p, q] = [sides[i - 1]!, sides[i]!]
        quad(p.left, p.right, q.right, q.left)
        quad(p.lowLeft, p.left, q.left, q.lowLeft)
        quad(p.right, p.lowRight, q.lowRight, q.right)
      }
      color.copy(mark)
      arrows(run, triangle)
    }
    color.copy(base)
    const { lift } = belt.path
    if (lift) {
      const [low, high] = [Math.min(lift.from, lift.to), Math.max(lift.from, lift.to)]
      box(lift.x, lift.z, low - BELT_HEIGHT, high + 0.6, LIFT_WIDTH)
    }
    for (const [x, y, z] of belt.corners) box(x, z, y - BELT_HEIGHT, y - THICK, 0.4)
  }

  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(points), 3))
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3))
  geometry.computeVertexNormals()
  return { geometry, owners }
}

/** Small arrowheads along the top, pointing the way items travel. */
function arrows(run: Vec3[], triangle: (a: Vec3, b: Vec3, c: Vec3) => void) {
  let next = ARROW_GAP / 2
  let travelled = 0
  for (let i = 1; i < run.length; i++) {
    const [a, b] = [run[i - 1]!, run[i]!]
    const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const length = Math.hypot(...d)
    const flat = Math.hypot(d[0], d[2]) || 1
    const [fx, fy, fz] = [d[0] / length, d[1] / length, d[2] / length]
    const [sx, sz] = [-d[2] / flat, d[0] / flat]
    for (; next <= travelled + length; next += ARROW_GAP) {
      const t = next - travelled
      const at = (forward: number, side: number): Vec3 => [
        a[0] + fx * (t + forward) + sx * side,
        a[1] + fy * (t + forward) + 0.04,
        a[2] + fz * (t + forward) + sz * side,
      ]
      // Long and notched, so the direction reads from any angle.
      triangle(at(0.75, 0), at(-0.6, -0.5), at(-0.2, 0))
      triangle(at(0.75, 0), at(-0.2, 0), at(-0.6, 0.5))
    }
    travelled += length
  }
}
