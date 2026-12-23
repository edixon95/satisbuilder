import { buildingOf } from '../model/catalog.ts'
import type { Placed } from '../model/factory.ts'
import { drawOf, outputOf } from '../model/machine.ts'

export type PowerRow = { type: string; count: number; total: number; varies: boolean }

export type PowerSummary = {
  /** Highest first. */
  users: PowerRow[]
  generators: PowerRow[]
  /** Extra MW from Alien Power Augmenters, on top of the generator rows. */
  boost: number
  /** MW brought in from outside the plan. */
  supply: number
  used: number
  generated: number
  /** Some figures fluctuate in the game. */
  varies: boolean
}

/**
 * Adds up power for the worst moment: fluctuating machines at their highest draw, fluctuating generators
 * at their lowest output. The game shuts down a whole grid when use passes supply, so averages would
 * give plans that trip. Treats the buildings as one grid with every machine working nonstop.
 */
export function powerOf(buildings: Placed[]): PowerSummary {
  const users = new Map<string, PowerRow>()
  const generators = new Map<string, PowerRow>()
  let multiplier = 0
  let supply = 0
  for (const b of buildings) {
    add(users, b.type, drawOf(b), 'max')
    add(generators, b.type, outputOf(b), 'min')
    multiplier += buildingOf(b.type).gridBoost ?? 0
    supply += b.supply ?? 0
  }

  const highestFirst = (a: PowerRow, b: PowerRow) => b.total - a.total
  const base = sum(generators.values())
  const boost = base * multiplier
  return {
    users: [...users.values()].sort(highestFirst),
    generators: [...generators.values()].sort(highestFirst),
    boost,
    supply,
    used: sum(users.values()),
    generated: base + boost + supply,
    varies: [...users.values(), ...generators.values()].some((r) => r.varies),
  }
}

function add(rows: Map<string, PowerRow>, type: string, mw: number | { min: number; max: number }, worst: 'min' | 'max') {
  const varies = typeof mw !== 'number'
  const amount = varies ? mw[worst] : mw
  if (!amount) return
  const row = rows.get(type)
  if (row) {
    row.count++
    row.total += amount
  } else rows.set(type, { type, count: 1, total: amount, varies })
}

const sum = (rows: Iterable<PowerRow>) => [...rows].reduce((total, r) => total + r.total, 0)
