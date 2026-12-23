import { game } from '../data/index.ts'
import type { Amounts, Recipe } from '../data/types.ts'
import { partFor, pathsOf } from '../model/belts.ts'
import type { Factory } from '../model/factory.ts'
import { shardsFor } from '../model/machine.ts'
import { wireLength } from '../model/wiring.ts'

const SHARD = 'Desc_CrystalShard_C'
const EPSILON = 1e-6

/** Recipe picked per item, where it is not the normal one. */
export type RecipeChoice = Record<string, string>

export type Materials = {
  /** Parts needed to build everything, exactly as the build menu asks for them. */
  parts: Amounts
  /** Buildings the game gives no build cost for. */
  unknown: number
}

/** What it costs to build the whole factory, including belts, supports, wires and Power Shards. */
export function materialsOf(factory: Factory): Materials {
  const parts: Amounts = {}
  let unknown = 0
  const add = (type: string, times = 1) => {
    const cost = game.buildings[type]?.cost
    if (!cost) unknown++
    else for (const [item, n] of Object.entries(cost)) parts[item] = (parts[item] ?? 0) + n * times
  }
  /** Belts, lifts and wires cost by length, rounded up for each piece. */
  const addLength = (type: string, metres: number) =>
    add(type, Math.max(1, Math.ceil(metres / game.buildings[type]!.costPerMetres! - EPSILON)))

  for (const b of factory.buildings) {
    add(b.type)
    const shards = shardsFor(b.clock ?? 100)
    if (shards) parts[SHARD] = (parts[SHARD] ?? 0) + shards
  }
  const paths = pathsOf(factory)
  for (const belt of factory.belts) {
    const path = paths.get(belt.id)
    if (!path) continue
    for (const metres of path.stretches) addLength(partFor(belt.tier, belt.pipe), metres)
    if (path.lift) addLength(belt.pipe ? partFor(belt.tier, true) : `Build_ConveyorLiftMk${belt.tier}_C`, Math.abs(path.lift.to - path.lift.from))
    if (belt.via.length) add(belt.pipe ? 'Build_PipelineSupport_C' : 'Build_ConveyorPole_C', belt.via.length)
  }
  const byId = new Map(factory.buildings.map((b) => [b.id, b]))
  for (const w of factory.wires) {
    const [a, b] = [byId.get(w.a), byId.get(w.b)]
    if (a && b) addLength('Build_PowerLine_C', wireLength(a, b, factory.levels))
  }
  return { parts, unknown }
}

/** Taken from the world, so never broken down, even though Converters can also make some of them. */
const RAW = new Set(Object.values(game.buildings).flatMap((b) => b.resources ?? []))

/** Where several normal recipes make the same thing, the simplest to supply. */
const PREFERRED: RecipeChoice = {
  Desc_FicsiteIngot_C: 'Recipe_FicsiteIngot_Iron_C',
  Desc_GenericBiomass_C: 'Recipe_Biomass_Leaves_C',
}

export type Option = { id: string; name: string; alternate: boolean }
const options = new Map<string, Option[]>()

/** Recipes meant for making an item, the normal one first. Empty for raw materials. */
export function recipesFor(item: string): Option[] {
  let list = options.get(item)
  if (!list) {
    const main = game.items[item]?.name
    const rank = (o: Option) => (o.id === PREFERRED[item] ? 0 : o.name === main && !o.alternate ? 1 : o.alternate ? 3 : 2)
    list = RAW.has(item) ? [] : Object.entries(game.recipes)
      // By-products and unpacking are not how anyone sets out to make something.
      .filter(([id, r]) => Object.keys(r.products)[0] === item && !id.startsWith('Recipe_Unpackage'))
      .map(([id, r]) => ({ id, name: r.name.replace(/^Alternate: /, ''), alternate: r.alternate }))
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    options.set(item, list)
  }
  return list
}

export function recipeFor(item: string, choice: RecipeChoice): { id: string; recipe: Recipe } | null {
  const list = recipesFor(item)
  const id = (list.find((o) => o.id === choice[item]) ?? list[0])?.id
  return id ? { id, recipe: game.recipes[id]! } : null
}

/**
 * What goes into an amount of an item, one step down. Null when it is a raw material, or already being
 * made further up: some recipes lead back to themselves, such as recycled plastic and rubber.
 */
export function madeFrom(item: string, amount: number, choice: RecipeChoice, above: string[] = []): Amounts | null {
  if (above.includes(item)) return null
  const recipe = recipeFor(item, choice)?.recipe
  if (!recipe) return null
  const crafts = amount / recipe.products[item]!
  return Object.fromEntries(Object.entries(recipe.ingredients).map(([id, n]) => [id, n * crafts]))
}

/** Everything taken back to raw materials. By-products are not used up anywhere, so this errs on the high side. */
export function rawOf(parts: Amounts, choice: RecipeChoice): Amounts {
  const total: Amounts = {}
  const visit = (item: string, amount: number, above: string[]) => {
    const made = madeFrom(item, amount, choice, above)
    if (!made) total[item] = (total[item] ?? 0) + amount
    else for (const [id, n] of Object.entries(made)) visit(id, n, [...above, item])
  }
  for (const [item, amount] of Object.entries(parts)) visit(item, amount, [])
  return total
}

/** Whole items, rounded up; rounding errors must not add one. */
export const wholeItems = (n: number) => Math.ceil(n - EPSILON)
