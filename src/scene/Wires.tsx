import { Line } from '@react-three/drei'
import { useMemo } from 'react'
import { Color } from 'three'
import type { Vec3 } from '../data/types.ts'
import type { Level, Placed } from '../model/factory.ts'
import { wirePoint } from '../model/wiring.ts'

const STEPS = 12

export type Span = { a: Placed; b: Placed; color: string }

/** Draws power lines, hanging a little like the game's, and faintly where a building is in the way. */
export function Wires({ spans, levels, opacity = 1 }: { spans: Span[]; levels: Level[]; opacity?: number }) {
  const { points, colors } = useMemo(() => {
    const points: Vec3[] = []
    const colors: Vec3[] = []
    for (const { a, b, color } of spans) {
      const [p, q] = [wirePoint(a, levels), wirePoint(b, levels)]
      const sag = Math.min(2.5, Math.hypot(p[0] - q[0], p[2] - q[2]) * 0.05)
      const at = (t: number): Vec3 => [
        p[0] + (q[0] - p[0]) * t,
        p[1] + (q[1] - p[1]) * t - sag * 4 * t * (1 - t),
        p[2] + (q[2] - p[2]) * t,
      ]
      const rgb = new Color(color).toArray() as Vec3
      for (let i = 0; i < STEPS; i++) {
        points.push(at(i / STEPS), at((i + 1) / STEPS))
        colors.push(rgb, rgb)
      }
    }
    return { points, colors }
  }, [spans, levels])

  if (!points.length) return null
  // Remounted when the number of points changes, because the line's buffers cannot grow.
  return (
    <group key={points.length}>
      <Line points={points} vertexColors={colors} segments lineWidth={2.5} transparent={opacity < 1} opacity={opacity} />
      <Line
        points={points}
        vertexColors={colors}
        segments
        lineWidth={1.5}
        transparent
        opacity={opacity * 0.35}
        depthTest={false}
      />
    </group>
  )
}
