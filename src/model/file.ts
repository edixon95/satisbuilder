import { type Belt, type Factory, type Land, type Level, type Placed, type Purity, type Rot, type Settings, settingsOf, type Tier, type Via, type Wire } from './factory.ts'
import { tiersOf } from './belts.ts'
import { MAX_CLOCK, MIN_CLOCK } from './machine.ts'

/** Explains what is wrong in words meant for the person opening the file. */
export class FileError extends Error {}

export const toFile = (factory: Factory) => JSON.stringify(factory, null, 1)

/**
 * Reads a saved or imported factory. Everything is checked and copied field by field, so a damaged or
 * hand-edited file is refused here instead of breaking the planner later.
 */
export function parseFactory(text: string): Factory {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new FileError('This is not a factory file')
  }
  return checkFactory(data)
}

export function checkFactory(data: unknown): Factory {
  if (!isRecord(data) || !('version' in data) || !Array.isArray(data.levels) || !Array.isArray(data.buildings))
    throw new FileError('This is not a factory file')
  if (data.version !== 1) throw new FileError('This factory was made with a newer version of the planner')

  const levels = data.levels.map((l: unknown, i): Level => {
    const where = `level ${i + 1}`
    const level = record(l, where)
    return { id: string(level.id, where), name: string(level.name, where), elevation: number(level.elevation, where) }
  })
  if (!levels.length) throw new FileError('This factory file is damaged: it has no levels')
  unique(levels, 'levels')

  const levelIds = new Set(levels.map((l) => l.id))
  const buildings = data.buildings.map((b: unknown, i): Placed => {
    const where = `building ${i + 1}`
    const building = record(b, where)
    const levelId = string(building.levelId, where)
    if (!levelIds.has(levelId)) throw damaged(where)
    if (![0, 90, 180, 270].includes(building.rot as number)) throw damaged(where)
    return {
      id: string(building.id, where),
      type: string(building.type, where),
      levelId,
      x: number(building.x, where),
      z: number(building.z, where),
      yOffset: number(building.yOffset, where),
      rot: building.rot as Rot,
      ...(building.supply !== undefined && { supply: positive(building.supply, where) }),
      ...settings(building, where),
    }
  })
  unique(buildings, 'buildings')

  // Factories saved before wiring existed have no wires.
  const buildingIds = new Set(buildings.map((b) => b.id))
  const wires = (Array.isArray(data.wires) ? data.wires : []).map((w: unknown, i): Wire => {
    const where = `power line ${i + 1}`
    const wire = record(w, where)
    const [a, b] = [string(wire.a, where), string(wire.b, where)]
    if (a === b || !buildingIds.has(a) || !buildingIds.has(b)) throw damaged(where)
    return { id: string(wire.id, where), a, b }
  })
  unique(wires, 'power lines')

  const port = (v: unknown, where: string) => {
    const ref = record(v, where)
    const building = string(ref.building, where)
    if (!buildingIds.has(building)) throw damaged(where)
    return { building, port: string(ref.port, where) }
  }
  const belts = (Array.isArray(data.belts) ? data.belts : []).map((v: unknown, i): Belt => {
    const where = `belt ${i + 1}`
    const belt = record(v, where)
    const pipe = belt.pipe === true
    if (!tiersOf(pipe).includes(belt.tier as Tier) || !Array.isArray(belt.via)) throw damaged(where)
    const via = belt.via.map((p: unknown): Via => {
      const point = record(p, where)
      const levelId = string(point.levelId, where)
      if (!levelIds.has(levelId)) throw damaged(where)
      return { levelId, x: number(point.x, where), z: number(point.z, where), yOffset: number(point.yOffset, where) }
    })
    return {
      id: string(belt.id, where),
      tier: belt.tier as Tier,
      from: port(belt.from, where),
      to: port(belt.to, where),
      via,
      ...(belt.lift === true && { lift: true as const }),
      ...(pipe && { pipe: true as const }),
    }
  })
  unique(belts, 'belts')
  const ends = belts.flatMap((b) => [`${b.from.building} ${b.from.port}`, `${b.to.building} ${b.to.port}`])
  if (new Set(ends).size !== ends.length) throw new FileError('This factory file is damaged: two belts on one port')

  const land = (Array.isArray(data.land) ? data.land : []).map((v: unknown, i): Land => {
    const where = `map shape ${i + 1}`
    const l = record(v, where)
    const spot = { id: string(l.id, where), x: number(l.x, where), z: number(l.z, where), y: number(l.y, where) }
    const size = (n: unknown) => {
      if (!(number(n, where) > 0)) throw damaged(where)
      return n as number
    }
    if (l.kind === 'deposit') {
      const { purity } = settings({ purity: l.purity }, where)
      return { ...spot, kind: 'deposit', type: string(l.type, where), ...(purity && { purity }) }
    }
    if (l.kind === 'lake') return { ...spot, kind: 'lake', width: size(l.width), depth: size(l.depth) }
    if (l.kind === 'mountain') return { ...spot, kind: 'mountain', width: size(l.width), depth: size(l.depth), height: size(l.height) }
    throw damaged(where)
  })
  unique(land, 'map shapes')

  const recipeChoice = data.recipeChoice === undefined ? {} : record(data.recipeChoice, 'its recipes')
  for (const recipe of Object.values(recipeChoice)) string(recipe, 'its recipes')

  return {
    version: 1,
    id: string(data.id, 'its id'),
    name: string(data.name, 'its name'),
    levels,
    buildings,
    wires,
    belts,
    land,
    ...(data.daisyChain === true && { daisyChain: true }),
    ...(Object.keys(recipeChoice).length > 0 && { recipeChoice: recipeChoice as Record<string, string> }),
  }
}

const damaged = (where: string) => new FileError(`This factory file is damaged: problem with ${where}`)

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function record(v: unknown, where: string) {
  if (!isRecord(v)) throw damaged(where)
  return v
}

function string(v: unknown, where: string): string {
  if (typeof v !== 'string' || !v) throw damaged(where)
  return v
}

function number(v: unknown, where: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw damaged(where)
  return v
}

/** Recipes and items are kept even if this game version lacks them; the machine then counts as not set. */
function settings(b: Record<string, unknown>, where: string): Settings {
  const name = (v: unknown) => (v === undefined ? undefined : string(v, where))
  const clock = b.clock === undefined ? undefined : number(b.clock, where)
  if (clock !== undefined && (clock < MIN_CLOCK || clock > MAX_CLOCK)) throw damaged(where)
  if (b.purity !== undefined && !['impure', 'normal', 'pure'].includes(b.purity as string)) throw damaged(where)
  return settingsOf({
    recipe: name(b.recipe),
    fuel: name(b.fuel),
    resource: name(b.resource),
    purity: b.purity as Purity | undefined,
    clock,
  })
}

function positive(v: unknown, where: string): number {
  const n = number(v, where)
  if (n < 0) throw damaged(where)
  return n
}

function unique(list: { id: string }[], what: string) {
  if (new Set(list.map((x) => x.id)).size !== list.length) throw new FileError(`This factory file is damaged: repeated ${what}`)
}
