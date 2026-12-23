import { game, powerPoints } from '../data/index.ts'
import type { Vec3 } from '../data/types.ts'
import { labelOf } from './catalog.ts'
import { type Factory, type Level, type Placed, positionOf, type Wire } from './factory.ts'
import { rotateVec } from './geometry.ts'

export const MAX_WIRE = game.buildings.Build_PowerLine_C!.maxLength!

export const isPole = (type: string) => game.buildings[type]?.maxWires !== undefined

/** How many power lines a building can hold; 0 when it has no use for one. */
export function wireSlots(type: string, daisyChain = false): number {
  if (!powerPoints[type]) return 0
  return game.buildings[type]?.maxWires ?? (daisyChain ? 2 : 1)
}

export const wiresOn = (wires: Wire[], id: string) => wires.filter((w) => w.a === id || w.b === id)

/** Where a power line meets the building, in the scene. */
export function wirePoint(b: Placed, levels: Level[]): Vec3 {
  const at = positionOf(b, levels)
  const point = rotateVec(powerPoints[b.type]?.position ?? [0, 0, 0], b.rot)
  return [at[0] + point[0], at[1] + point[1], at[2] + point[2]]
}

export function wireLength(a: Placed, b: Placed, levels: Level[]): number {
  const [p, q] = [wirePoint(a, levels), wirePoint(b, levels)]
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
}

export const wireBetween = (wires: Wire[], a: string, b: string) =>
  wires.find((w) => (w.a === a && w.b === b) || (w.a === b && w.b === a))

/** Why these two cannot be connected, or null when they can. */
export function wireProblem(factory: Factory, a: Placed, b: Placed): string | null {
  if (a.id === b.id) return 'Pick a different building to connect to'
  for (const end of [a, b]) {
    const slots = wireSlots(end.type, factory.daisyChain)
    if (!slots) return `${labelOf(end.type)} does not use power`
    const used = wiresOn(factory.wires, end.id).length
    if (used >= slots)
      return isPole(end.type)
        ? `This ${labelOf(end.type)} is full (${slots} wires)`
        : `${labelOf(end.type)} only takes ${slots === 1 ? 'one wire' : `${slots} wires`}. Use a power pole to branch off`
  }
  const length = wireLength(a, b, factory.levels)
  return length > MAX_WIRE ? `Too far: ${Math.round(length)} m, and a wire reaches ${MAX_WIRE} m` : null
}
