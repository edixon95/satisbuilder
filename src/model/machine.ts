import { game } from '../data/index.ts'
import type { Amounts } from '../data/types.ts'
import { labelOf, nameOf } from './catalog.ts'
import type { Placed, Purity, Settings } from './factory.ts'

export const MIN_CLOCK = 1
export const MAX_CLOCK = 250
export const PURITY: Record<Purity, number> = { impure: 0.5, normal: 1, pure: 2 }

type Range = { min: number; max: number }

/** Items (or m³) per minute going in and coming out. */
export type Flow = { uses: Amounts; makes: Amounts }

export type Choice = { key: 'recipe' | 'fuel' | 'resource'; title: string; options: { id: string; name: string; alternate: boolean }[] }

const recipesByMachine = new Map<string, Choice['options']>()
for (const [id, r] of Object.entries(game.recipes)) {
  if (!r.machine) continue
  const list = recipesByMachine.get(r.machine) ?? []
  list.push({ id, name: r.name.replace(/^Alternate: /, ''), alternate: r.alternate })
  recipesByMachine.set(r.machine, list)
}
for (const list of recipesByMachine.values()) list.sort((a, b) => a.name.localeCompare(b.name))

const items = (ids: string[]) =>
  ids.map((id) => ({ id, name: game.items[id]!.name, alternate: false })).sort((a, b) => a.name.localeCompare(b.name))

const choices = new Map<string, Choice | null>()

/** What has to be picked before this kind of machine does anything, or null when there is nothing to pick. */
export function choiceFor(type: string): Choice | null {
  if (!choices.has(type)) choices.set(type, findChoice(type))
  return choices.get(type)!
}

function findChoice(type: string): Choice | null {
  const b = game.buildings[type]
  const recipes = recipesByMachine.get(type)
  if (recipes) return { key: 'recipe', title: 'Recipe', options: recipes }
  if (b?.fuels) return { key: 'fuel', title: 'Fuel', options: items(b.fuels.map((f) => f.item)) }
  if (b?.resources) return { key: 'resource', title: 'Collects', options: items(b.resources) }
  return null
}

/** The option in use, or undefined when none is set or the game no longer has it. */
export function chosen(b: { type: string } & Settings): Choice['options'][number] | undefined {
  const choice = choiceFor(b.type)
  if (!choice) return undefined
  // With one possibility, such as water, there is nothing to ask.
  if (choice.options.length === 1) return choice.options[0]
  return choice.options.find((o) => o.id === b[choice.key])
}

export const needsChoice = (b: Placed) => choiceFor(b.type) !== null && !chosen(b)

const speed = (b: Settings) => (b.clock ?? 100) / 100
const scale = (n: number | Range, by: number): number | Range =>
  typeof n === 'number' ? n * by : { min: n.min * by, max: n.max * by }

/** MW used, from the recipe where the machine's draw depends on it. */
export function drawOf(b: { type: string } & Settings): number | Range {
  const building = game.buildings[b.type]
  if (!building?.power) return 0
  const recipe = building.power && choiceFor(b.type)?.key === 'recipe' ? game.recipes[chosen(b)?.id ?? ''] : undefined
  return scale(recipe?.power ?? building.power, speed(b) ** (building.powerExponent ?? 1))
}

/** MW generated. */
export function outputOf(b: { type: string } & Settings): number | Range {
  const building = game.buildings[b.type]
  if (!building?.generates) return 0
  return scale(building.generates, speed(b) * (building.purity ? PURITY[b.purity ?? 'normal'] : 1))
}

/** What goes in and out each minute, or null when nothing is set up. */
export function flowOf(b: { type: string } & Settings): Flow | null {
  const building = game.buildings[b.type]
  const option = chosen(b)
  const choice = choiceFor(b.type)
  if (!building || !choice || !option) return null

  if (choice.key === 'recipe') {
    const recipe = game.recipes[option.id]!
    const perMinute = (60 / recipe.seconds) * speed(b)
    return { uses: times(recipe.ingredients, perMinute), makes: times(recipe.products, perMinute) }
  }
  if (choice.key === 'resource') {
    const purity = building.purity ? PURITY[b.purity ?? 'normal'] : 1
    return { uses: {}, makes: { [option.id]: building.extractsPerMinute! * purity * speed(b) } }
  }
  const fuel = building.fuels!.find((f) => f.item === option.id)!
  const burned = ((outputOf(b) as number) * 60) / game.items[option.id]!.energy!
  return {
    uses: {
      [option.id]: burned,
      ...(fuel.supplement && { [fuel.supplement]: fuel.supplementPerMinute! * speed(b) }),
    },
    makes: fuel.byproduct ? { [fuel.byproduct]: burned * fuel.byproductAmount! } : {},
  }
}

function times(amounts: Amounts, by: number): Amounts {
  return Object.fromEntries(Object.entries(amounts).map(([id, n]) => [id, n * by]))
}

/** Power Shards needed for a speed: one for every 50% above normal. */
export const shardsFor = (clock: number) => Math.max(0, Math.ceil((clock - 100) / 50))

/** Name plus setup, e.g. "Constructor: Iron Plate, 150%". */
export function describe(b: Placed): string {
  const option = chosen(b)
  const parts = [
    ...(option && choiceFor(b.type)!.options.length > 1 ? [option.name] : []),
    ...(b.clock && b.clock !== 100 ? [`${b.clock}%`] : []),
  ]
  return parts.length ? `${nameOf(b.type)}: ${parts.join(', ')}` : labelOf(b.type)
}
