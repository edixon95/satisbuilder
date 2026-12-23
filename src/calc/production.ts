import type { Placed } from '../model/factory.ts'
import { flowOf, needsChoice } from '../model/machine.ts'

export type Share = { type: string; count: number; rate: number }

export type ItemFlow = {
  item: string
  made: number
  used: number
  /** Made minus used, per minute. */
  net: number
  makers: Share[]
  users: Share[]
}

export type Production = {
  /** More made than used here. */
  makes: ItemFlow[]
  /** Made here, but not enough. */
  short: ItemFlow[]
  /** Used but not made here at all. */
  needs: ItemFlow[]
  /** Made and used in equal amounts. */
  balanced: ItemFlow[]
  /** Machines still waiting for a recipe, fuel or resource, by type. */
  unset: Map<string, string[]>
}

/** Differences this small are rounding, not a shortage. Relative, because rates run from 0.1 to thousands. */
const TOLERANCE = 1e-6

/** Adds up every machine as if all items were shared across the factory. */
export function productionOf(buildings: Placed[]): Production {
  const flows = new Map<string, ItemFlow>()
  const unset = new Map<string, string[]>()

  const add = (b: Placed, item: string, rate: number, side: 'makers' | 'users') => {
    let flow = flows.get(item)
    if (!flow) flows.set(item, (flow = { item, made: 0, used: 0, net: 0, makers: [], users: [] }))
    if (side === 'makers') flow.made += rate
    else flow.used += rate
    const share = flow[side].find((s) => s.type === b.type)
    if (share) {
      share.count++
      share.rate += rate
    } else flow[side].push({ type: b.type, count: 1, rate })
  }

  for (const b of buildings) {
    if (needsChoice(b)) {
      const list = unset.get(b.type)
      if (list) list.push(b.id)
      else unset.set(b.type, [b.id])
      continue
    }
    const flow = flowOf(b)
    if (!flow) continue
    for (const [item, rate] of Object.entries(flow.makes)) add(b, item, rate, 'makers')
    for (const [item, rate] of Object.entries(flow.uses)) add(b, item, rate, 'users')
  }

  const result: Production = { makes: [], short: [], needs: [], balanced: [], unset }
  for (const flow of flows.values()) {
    const difference = flow.made - flow.used
    flow.net = Math.abs(difference) <= TOLERANCE * Math.max(flow.made, flow.used) ? 0 : difference
    flow.makers.sort((a, b) => b.rate - a.rate)
    flow.users.sort((a, b) => b.rate - a.rate)
    if (flow.net > 0) result.makes.push(flow)
    else if (flow.net === 0) result.balanced.push(flow)
    else if (flow.made > 0) result.short.push(flow)
    else result.needs.push(flow)
  }
  for (const list of [result.makes, result.short, result.needs, result.balanced])
    list.sort((a, b) => Math.abs(b.net) - Math.abs(a.net) || b.made - a.made)
  return result
}
