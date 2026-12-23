import type { Factory, Placed } from '../model/factory.ts'
import { MAX_WIRE, wireLength } from '../model/wiring.ts'
import { type PowerSummary, powerOf } from './power.ts'

/** `short` means use passes supply, which in the game shuts the whole grid down. */
export type PowerState = 'on' | 'short' | 'off'

export type Grid = { buildings: Placed[]; power: PowerSummary; state: PowerState }

export type Wiring = {
  /** False until the first wire: before that, the plan is treated as one grid and nothing is flagged. */
  started: boolean
  /** Everything joined by wires, biggest user first. */
  grids: Grid[]
  /** Machines and generators with no wire at all. */
  loose: Placed[]
  /** For every machine that needs power. */
  states: Map<string, PowerState>
  /** Wires stretched past the limit by a later move. They carry nothing. */
  tooLong: Set<string>
}

let last: { factory: Factory; result: Wiring } | undefined

/** Remembers the latest answer, since several parts of the screen ask about the same factory. */
export function wiringOf(factory: Factory): Wiring {
  if (last?.factory !== factory) last = { factory, result: work(factory) }
  return last.result
}

function work({ buildings, wires, levels }: Factory): Wiring {
  const byId = new Map(buildings.map((b) => [b.id, b]))
  const parent = new Map<string, string>()
  const root = (id: string): string => {
    let top = id
    while (parent.get(top) !== undefined) top = parent.get(top)!
    if (top !== id) parent.set(id, top) // shortcut for next time
    return top
  }

  const tooLong = new Set<string>()
  const joined = new Set<string>()
  for (const w of wires) {
    if (wireLength(byId.get(w.a)!, byId.get(w.b)!, levels) > MAX_WIRE) {
      tooLong.add(w.id)
      continue
    }
    joined.add(w.a).add(w.b)
    const [a, b] = [root(w.a), root(w.b)]
    if (a !== b) parent.set(a, b)
  }

  const groups = new Map<string, Placed[]>()
  const loose: Placed[] = []
  for (const b of buildings) {
    if (joined.has(b.id)) {
      const key = root(b.id)
      const group = groups.get(key)
      if (group) group.push(b)
      else groups.set(key, [b])
    } else if (needs(b) || powerOf([b]).generated > 0) loose.push(b)
  }

  const states = new Map<string, PowerState>()
  const grids = [...groups.values()].map((group): Grid => {
    const power = powerOf(group)
    const state = power.used <= power.generated + 1e-6 ? 'on' : power.generated > 0 ? 'short' : 'off'
    for (const b of group) if (needs(b)) states.set(b.id, state)
    return { buildings: group, power, state }
  })
  for (const b of loose) if (needs(b)) states.set(b.id, 'off')

  return {
    started: wires.length > 0,
    grids: grids.sort((a, b) => b.power.used - a.power.used || b.power.generated - a.power.generated),
    loose,
    states,
    tooLong,
  }
}

const needs = (b: Placed) => powerOf([b]).used > 0
