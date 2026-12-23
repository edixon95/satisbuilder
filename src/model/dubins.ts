/** Flat position with a heading in radians: 0 points along +x, a quarter turn along +z. */
export type Pose = { x: number; z: number; heading: number }

/** Turn left (positive angle) or right, or go straight. */
type Piece = { turn: 1 | -1 | 0; length: number }
export type Curve = { start: Pose; radius: number; pieces: Piece[]; length: number; tight: boolean }

const TAU = Math.PI * 2
/** An arc longer than this means the path loops round because there is no room for a normal bend. */
const LOOP = Math.PI * 1.35

function mod(a: number): number {
  const m = ((a % TAU) + TAU) % TAU
  return TAU - m < 1e-6 ? 0 : m // rounding just below zero must not become a full circle
}

/**
 * Shortest route between two poses that never bends tighter than `radius`: an arc, a straight, an arc
 * (a Dubins path). Marked `tight` when every such route has to loop.
 */
export function connect(from: Pose, to: Pose, radius: number): Curve {
  const [dx, dz] = [(to.x - from.x) / radius, (to.z - from.z) / radius]
  const d = Math.hypot(dx, dz)
  const angle = d > 1e-9 ? Math.atan2(dz, dx) : 0
  const [a, b] = [mod(from.heading - angle), mod(to.heading - angle)]
  const [sa, sb, ca, cb, cab] = [Math.sin(a), Math.sin(b), Math.cos(a), Math.cos(b), Math.cos(a - b)]

  const options: { arcs: [number, number]; straight: number; turns: [1 | -1, 1 | -1] }[] = []
  const add = (turns: [1 | -1, 1 | -1], square: number, arcs: (p: number) => [number, number]) => {
    if (square < -1e-9) return
    const straight = Math.sqrt(Math.max(0, square))
    const [first, second] = arcs(straight)
    options.push({ turns, straight, arcs: [mod(first), mod(second)] })
  }
  add([1, 1], 2 + d * d - 2 * cab + 2 * d * (sa - sb), () => {
    const t = Math.atan2(cb - ca, d + sa - sb)
    return [t - a, b - t]
  })
  add([-1, -1], 2 + d * d - 2 * cab + 2 * d * (sb - sa), () => {
    const t = Math.atan2(ca - cb, d - sa + sb)
    return [a - t, t - b]
  })
  add([1, -1], d * d - 2 + 2 * cab + 2 * d * (sa + sb), (p) => {
    const t = Math.atan2(-ca - cb, d + sa + sb) - Math.atan2(-2, p)
    return [t - a, t - b]
  })
  add([-1, 1], d * d - 2 + 2 * cab - 2 * d * (sa + sb), (p) => {
    const t = Math.atan2(ca + cb, d - sa - sb) - Math.atan2(2, p)
    return [a - t, b - t]
  })

  const total = (o: (typeof options)[number]) => o.arcs[0] + o.straight + o.arcs[1]
  const loops = (o: (typeof options)[number]) => Math.max(...o.arcs) > LOOP
  options.sort((p, q) => Number(loops(p)) - Number(loops(q)) || total(p) - total(q))
  const best = options[0]!
  return {
    start: from,
    radius,
    pieces: [
      { turn: best.turns[0], length: best.arcs[0] * radius },
      { turn: 0 as const, length: best.straight * radius },
      { turn: best.turns[1], length: best.arcs[1] * radius },
    ].filter((p) => p.length > 1e-6) as Piece[],
    length: total(best) * radius,
    tight: loops(best),
  }
}

/** Points along the curve with the distance travelled: ends of straights, and every few degrees of a bend. */
export function sample(curve: Curve, step = Math.PI / 16): (Pose & { at: number })[] {
  let { x, z, heading } = curve.start
  let at = 0
  const points = [{ x, z, heading, at }]
  for (const { turn, length } of curve.pieces) {
    const steps = turn === 0 ? 1 : Math.max(1, Math.ceil(length / curve.radius / step))
    for (let i = 0; i < steps; i++) {
      const part = length / steps
      if (turn === 0) {
        x += Math.cos(heading) * part
        z += Math.sin(heading) * part
      } else {
        const next = heading + (turn * part) / curve.radius
        x += (turn * curve.radius) * (Math.sin(next) - Math.sin(heading))
        z -= (turn * curve.radius) * (Math.cos(next) - Math.cos(heading))
        heading = next
      }
      at += part
      points.push({ x, z, heading, at })
    }
  }
  return points
}
