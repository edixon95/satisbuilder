import type { Vec3 } from '../data/types.ts'

/** Degrees clockwise, seen from above. */
export type Rot = 0 | 90 | 180 | 270

export type Level = { id: string; name: string; elevation: number }

export type Purity = 'impure' | 'normal' | 'pure'

/** How a machine is set up. Copied along with it. */
export type Settings = {
  recipe?: string
  /** Item a generator burns. */
  fuel?: string
  /** Item an extractor collects. */
  resource?: string
  /** Normal when absent. */
  purity?: Purity
  /** Speed in percent; 100 when absent. */
  clock?: number
}

export type Placed = Settings & {
  id: string
  type: string
  levelId: string
  x: number
  z: number
  /** Height of the building's origin above its level. */
  yOffset: number
  rot: Rot
  /** MW this pole brings in from outside the plan, such as the main grid of the world. */
  supply?: number
}

/** A power line between two buildings, by id. */
export type Wire = { id: string; a: string; b: string }

/** A port, by building id and the name from `portsOf`. */
export type PortRef = { building: string; port: string }

/** A support a belt runs over, like a conveyor pole. */
export type Via = { levelId: string; x: number; z: number; yOffset: number }

export type Tier = 1 | 2 | 3 | 4 | 5 | 6

/**
 * A conveyor belt from an output to an input, or a pipe. Pipes come in tiers 1 and 2, and fluid may run
 * through them either way. With `lift`, the change in height happens all at once at the start.
 */
export type Belt = { id: string; tier: Tier; from: PortRef; to: PortRef; via: Via[]; lift?: true; pipe?: true }

type Spot = { id: string; x: number; z: number; /** Height above the world's zero, not tied to any level. */ y: number }

/** Something to extract from: `type` is one of `depositTypes`. */
export type Deposit = Spot & { kind: 'deposit'; type: string; /** Normal when absent. */ purity?: Purity }
export type Mountain = Spot & { kind: 'mountain'; width: number; depth: number; height: number }
export type Lake = Spot & { kind: 'lake'; width: number; depth: number }

/** The surroundings, sketched by hand. Positions are centres. Nothing here blocks building. */
export type Land = Deposit | Mountain | Lake

export type Factory = {
  version: 1
  id: string
  name: string
  levels: Level[]
  buildings: Placed[]
  wires: Wire[]
  belts: Belt[]
  land: Land[]
  /** The game's daisy-chain unlock: machines take two power lines instead of one. */
  daisyChain?: boolean
  /** Item to recipe, for materials that should not be made the normal way. */
  recipeChoice?: Record<string, string>
}

export const settingsOf = ({ recipe, fuel, resource, purity, clock }: Settings): Settings => ({
  ...(recipe && { recipe }),
  ...(fuel && { fuel }),
  ...(resource && { resource }),
  ...(purity && { purity }),
  ...(clock && { clock }),
})

export const newId = () => Math.random().toString(36).slice(2, 10)

export const emptyFactory = (): Factory => ({
  version: 1,
  id: newId(),
  name: 'New factory',
  levels: [{ id: 'ground', name: 'Ground', elevation: 0 }],
  buildings: [],
  wires: [],
  belts: [],
  land: [],
})

export const turnBy = (rot: Rot, by: Rot) => ((rot + by) % 360) as Rot

/** Rotates a horizontal offset by a building rotation. */
export function turnXZ(x: number, z: number, rot: Rot): [number, number] {
  switch (rot) {
    case 0: return [x, z]
    case 90: return [0 - z, x]
    case 180: return [0 - x, 0 - z]
    case 270: return [z, 0 - x]
  }
}

/** Highest first, the way floors stack. */
export const topDown = (levels: Level[]) => [...levels].sort((a, b) => b.elevation - a.elevation)

export function positionOf(b: Placed, levels: Level[]): Vec3 {
  const level = levels.find((l) => l.id === b.levelId)
  if (!level) throw new Error(`Building ${b.id} is on unknown level ${b.levelId}`)
  return [b.x, level.elevation + b.yOffset, b.z]
}
