import { game } from '../data/index.ts'
import type { Amounts } from '../data/types.ts'
import { capacityOf, pathsOf } from '../model/belts.ts'
import { isAttachment } from '../model/catalog.ts'
import type { Belt, Factory, Placed } from '../model/factory.ts'
import { type FluidFlows, fluidsOf, type PipeFlow } from './fluids.ts'
import { choiceFor, flowOf, needsChoice } from '../model/machine.ts'

/** What the far end of a belt would take, before the belt's own limit. */
type Demand = {
  items: Amounts
  /** Takes anything, as storage does. */
  any: boolean
  /** Leads to something unfinished, so nothing can be said about it. */
  unsure: boolean
}

export type BeltFlow = {
  items: Amounts
  total: number
  capacity: number
  /** More would flow on a faster belt. */
  wanted: number | null
  /** Items sent down here that nothing at the end can use. In the game these jam the belt. */
  jammed: string[]
}

export type MachineFlow = {
  /** Share of full speed the belts and pipes allow, from 0 to 1. */
  speed: number
  /** What arrives too slowly, per minute missing. */
  missing: Amounts
  /** A product that cannot get away fast enough, which holds up everything else the machine makes. */
  stuck?: string
}

export type Flows = {
  belts: Map<string, BeltFlow>
  pipes: Map<string, PipeFlow>
  /** Machines fed by at least one belt or pipe. */
  machines: Map<string, MachineFlow>
  slow: string[]
  jammed: string[]
  starved: string[]
  /** Machines held up by a product with nowhere to go. */
  backed: string[]
  /** Belts that cannot be built as they are, for instance after a move. They carry nothing. */
  broken: string[]
  /** Pipes that hold machines back, that carry the wrong thing, and that fluid cannot climb. */
  full: string[]
  wrong: string[]
  tooHigh: string[]
}

/** `taken` is what gets away on belts, per machine; infinite when something further on is unfinished. */
type Solids = Flows & { taken: Map<string, Amounts> }

const EPSILON = 1e-6
const ROUNDS = 200

let last: { factory: Factory; result: Flows } | undefined

/** Steady flow through the belts, remembered for the latest factory. */
export function flowsOf(factory: Factory): Flows {
  if (last?.factory !== factory) last = { factory, result: combine(factory) }
  return last.result
}

/** Speed set by a product that cannot get away, by machine. */
type Backed = Map<string, { item: string; speed: number }>

/**
 * Belts and pipes hold each other back: a refinery short of oil makes less plastic, and one that cannot
 * get rid of its residue makes less of both.
 */
function combine(factory: Factory): Flows {
  const backed: Backed = new Map()
  let { fluids, solids } = supply(factory, backed)
  // Slowing one machine down changes what the next ones get, so look again until nothing new turns up.
  for (let i = 0; i < 12; i++) {
    const found = findBacked(factory, fluids, solids, backed)
    if (!found.size) break
    for (const [id, stuck] of found) backed.set(id, stuck)
    ;({ fluids, solids } = supply(factory, backed))
  }

  const machines = new Map(solids.machines)
  for (const [id, speed] of fluids.speeds) {
    const other = machines.get(id)
    const missing = Object.fromEntries(Object.entries(fluids.missing.get(id)!).filter(([, n]) => n > EPSILON))
    machines.set(id, { speed: Math.min(speed, other?.speed ?? 1), missing: { ...other?.missing, ...missing } })
  }
  const starved = [...machines].filter(([, m]) => m.speed < 1 - EPSILON).map(([id]) => id)
  for (const [id, { item, speed }] of backed) {
    const other = machines.get(id)
    machines.set(id, { speed: Math.min(speed, other?.speed ?? 1), missing: other?.missing ?? {}, stuck: item })
  }
  const pipes = [...fluids.pipes]
  const { taken: _, ...flows } = solids
  return {
    ...flows,
    machines,
    starved,
    backed: [...backed.keys()],
    pipes: fluids.pipes,
    full: pipes.filter(([, p]) => p.full).map(([id]) => id),
    wrong: pipes.filter(([, p]) => p.wrong).map(([id]) => id),
    tooHigh: pipes.filter(([, p]) => p.tooHigh !== null).map(([id]) => id),
  }
}

/** Works out belts and pipes in turn until neither changes. */
function supply(factory: Factory, backed: Backed): { fluids: FluidFlows; solids: Solids } {
  const most = (id: string) => backed.get(id)?.speed ?? 1
  let fluids = fluidsOf(factory, most)
  const limit = (id: string) => Math.min(most(id), fluids.speeds.get(id) ?? 1)
  let solids = work(factory, limit)
  if (fluids.pipes.size)
    for (let i = 0; i < 30; i++) {
      const before = { fluids, solids }
      fluids = fluidsOf(factory, (id) => Math.min(before.solids.machines.get(id)?.speed ?? 1, before.fluids.speeds.get(id) ?? 1, most(id)))
      const change = Math.max(0, ...[...fluids.speeds].map(([id, speed]) => Math.abs(speed - (before.fluids.speeds.get(id) ?? 1))))
      solids = work(factory, limit)
      if (change < 1e-4) break
    }
  return { fluids, solids }
}

/**
 * Machines that one of their products holds up. The game stops a machine as soon as any output is full, so
 * it runs no faster than its slowest product gets away. That only matters when something else it makes is
 * still wanted: a machine with one product simply waits until more is needed.
 */
function findBacked(factory: Factory, fluids: FluidFlows, solids: Solids, backed: Backed): Backed {
  const found: Backed = new Map()
  const connected = new Set<string>()
  const leading = new Set<string>()
  const unclear = new Set<string>()
  const broken = new Set(solids.broken)
  for (const line of factory.belts) {
    connected.add(line.from.building).add(line.to.building)
    leading.add(line.from.building)
    if (broken.has(line.id)) unclear.add(line.from.building)
  }
  for (const b of factory.buildings) {
    if (!connected.has(b.id) || unclear.has(b.id) || needsChoice(b)) continue
    // Power is a product as well, and always wanted: a reactor stops when its waste piles up.
    const generator = choiceFor(b.type)?.key === 'fuel'
    // Before anything leads out, the machine is simply not finished.
    if (!generator && !leading.has(b.id)) continue
    const makes = Object.entries(flowOf(b)?.makes ?? {})
    if (makes.length + Number(generator) < 2) continue

    const speed = Math.min(solids.machines.get(b.id)?.speed ?? 1, fluids.speeds.get(b.id) ?? 1, backed.get(b.id)?.speed ?? 1)
    const away = makes.map(([item, rate]) => {
      const taken = (game.items[item]?.form === 'solid' ? solids.taken.get(b.id)?.[item] : fluids.taken.get(b.id)) ?? 0
      return { item, speed: Math.min(speed, taken / rate) }
    })
    const best = generator ? speed : Math.max(...away.map((a) => a.speed))
    const worst = away.reduce((a, c) => (c.speed < a.speed ? c : a))
    if (worst.speed < best - 0.005) found.set(b.id, worst)
  }
  return found
}

/**
 * Finds the flow once everything has settled and filled up: machines take only what they use, and
 * splitters pass on what one side cannot take. Two passes, each repeated until nothing changes (loops of
 * belts need that): first what every belt's far end wants, then what actually arrives.
 *
 * Simplifications: fluids are taken as supplied, smart splitters behave like plain ones, and a machine
 * missing one ingredient still asks for its full share of the others.
 */
function work(factory: Factory, limitOf: (id: string) => number): Solids {
  const paths = pathsOf(factory)
  const broken = factory.belts.filter((b) => paths.get(b.id)?.problem !== null).map((b) => b.id)
  const belts = factory.belts.filter((b) => !b.pipe && paths.get(b.id)?.problem === null)
  const result: Solids = { taken: new Map(), backed: [], belts: new Map(), machines: new Map(), slow: [], jammed: [], starved: [], broken, pipes: new Map(), full: [], wrong: [], tooHigh: [] }
  if (!belts.length) return result

  const buildings = new Map(factory.buildings.map((b) => [b.id, b]))
  const into = group(belts, (b) => b.to.building)
  const outOf = group(belts, (b) => b.from.building)
  const order = downstream(belts, outOf, into)
  const plans = new Map([...buildings.values()].map((b) => [b.id, planOf(b)]))

  const demand = new Map<string, Demand>()
  settle(() => {
    let change = 0
    for (const belt of [...order].reverse()) {
      const next = demandAt(belt)
      const before = demand.get(belt.id)
      if (!before || !sameDemand(before, next)) change = 1
      demand.set(belt.id, next)
    }
    return change
  })

  function demandAt(belt: Belt): Demand {
    const plan = plans.get(belt.to.building)!
    if (plan.kind === 'machine') return { items: plan.uses, any: false, unsure: false }
    if (plan.kind === 'unset') return { items: {}, any: false, unsure: true }
    if (plan.kind === 'store') return { items: {}, any: true, unsure: false }
    const next = outOf.get(belt.to.building) ?? []
    if (!next.length) return { items: {}, any: false, unsure: true }
    const items: Amounts = {}
    let [any, unsure] = [false, false]
    for (const out of next) {
      const d = demand.get(out.id)
      if (!d) continue
      any ||= d.any
      unsure ||= d.unsure
      // A belt cannot pass on a wish for more than it can carry.
      for (const [item, rate] of Object.entries(capped(d.items, capacityOf(out.tier)))) items[item] = (items[item] ?? 0) + rate
    }
    return { items, any, unsure }
  }

  const load = new Map<string, Amounts>(belts.map((b) => [b.id, {}]))
  const wanted = new Map<string, number>()
  const speeds = new Map<string, MachineFlow>()

  settle(() => {
    let change = 0
    for (const id of new Set(order.flatMap((b) => [b.from.building, b.to.building]))) {
      const offer = offerFrom(id)
      for (const [belt, items] of share(offer, outOf.get(id) ?? [])) {
        change = Math.max(change, difference(load.get(belt.id)!, items))
        load.set(belt.id, items)
      }
    }
    return change
  })

  function received(id: string): Amounts {
    const sum: Amounts = {}
    for (const belt of into.get(id) ?? [])
      for (const [item, rate] of Object.entries(load.get(belt.id)!)) sum[item] = (sum[item] ?? 0) + rate
    return sum
  }

  function offerFrom(id: string): Amounts {
    const plan = plans.get(id)!
    if (plan.kind === 'unset') return {}
    if (plan.kind !== 'machine') {
      if (plan.kind === 'split' || into.has(id)) return received(id)
      // Storage nobody fills counts as already full, and hands out whatever is asked for.
      const asked: Amounts = {}
      for (const belt of outOf.get(id) ?? [])
        for (const [item, rate] of Object.entries(demand.get(belt.id)!.items)) asked[item] = (asked[item] ?? 0) + rate
      return asked
    }
    const at = (speed: number) => Object.fromEntries(Object.entries(plan.makes).map(([item, rate]) => [item, rate * speed]))
    // Without any belts in, the machine is taken as supplied some other way.
    if (!into.has(id) || !Object.keys(plan.uses).length) return at(limitOf(id))
    const got = received(id)
    const missing: Amounts = {}
    let speed = 1
    for (const [item, need] of Object.entries(plan.uses)) {
      const have = got[item] ?? 0
      if (have < need * (1 - EPSILON)) {
        missing[item] = need - have
        speed = Math.min(speed, have / need)
      }
    }
    speeds.set(id, { speed, missing })
    return at(Math.min(speed, limitOf(id)))
  }

  /** Splits what is on offer over the belts leading away. */
  function share(offer: Amounts, outs: Belt[]): [Belt, Amounts][] {
    const given = new Map<string, Amounts>(outs.map((b) => [b.id, {}]))
    for (const [item, rate] of Object.entries(offer)) {
      const limits = outs.map((b) => {
        const d = demand.get(b.id)!
        return d.any ? capacityOf(b.tier) : Math.min(d.items[item] ?? 0, capacityOf(b.tier))
      })
      fill(rate, limits).forEach((part, i) => {
        if (part > 0) given.get(outs[i]!.id)![item] = part
      })
    }
    return outs.map((belt) => {
      const mine = given.get(belt.id)!
      const others = outs.filter((b) => b !== belt)
      // What a belt without limits would have carried: the offer, less what the others took.
      const d = demand.get(belt.id)!
      let potential = 0
      for (const [item, rate] of Object.entries(offer)) {
        const left = rate - others.reduce((sum, b) => sum + (given.get(b.id)![item] ?? 0), 0)
        potential += Math.max(0, d.any ? left : Math.min(left, d.items[item] ?? 0))
      }
      wanted.set(belt.id, potential)
      return [belt, capped(mine, capacityOf(belt.tier))]
    })
  }

  for (const belt of belts) {
    const items = clean(load.get(belt.id)!)
    const total = sum(items)
    const capacity = capacityOf(belt.tier)
    const potential = wanted.get(belt.id) ?? 0
    const slow = potential > capacity * (1 + EPSILON) && total > capacity * (1 - EPSILON)
    const d = demand.get(belt.id)!
    const source = plans.get(belt.from.building)!
    // Splitters are left out: what they cannot pass on already shows on the belt from the machine before them.
    const sent = source.kind === 'machine' ? Object.keys(source.makes) : source.kind === 'store' ? Object.keys(clean(received(belt.from.building))) : []
    const jammed = d.any || d.unsure ? [] : sent.filter((item) => !d.items[item])
    result.belts.set(belt.id, { items, total, capacity, wanted: slow ? potential : null, jammed })
    if (slow) result.slow.push(belt.id)
    if (jammed.length) result.jammed.push(belt.id)
  }
  // Merging belts are each offered the whole of what follows, so check what really gets through.
  const shares = new Map<string, number>()
  function passes(id: string, item: string): number {
    const key = `${id} ${item}`
    const known = shares.get(key)
    if (known !== undefined) return known
    shares.set(key, 1) // a loop of belts ends up back here
    const plan = plans.get(id)!
    const got = received(id)[item] ?? 0
    const outs = outOf.get(id) ?? []
    const used = plan.kind === 'machine' ? (plan.uses[item] ?? 0) : plan.kind === 'split' && outs.length ? outs.reduce((n, b) => n + gone(b, item), 0) : got
    const share = got > EPSILON ? Math.min(1, used / got) : 1
    shares.set(key, share)
    return share
  }
  const gone = (belt: Belt, item: string) => (demand.get(belt.id)!.unsure ? Infinity : (load.get(belt.id)![item] ?? 0) * passes(belt.to.building, item))
  for (const [id, outs] of outOf) {
    const plan = plans.get(id)!
    if (plan.kind !== 'machine') continue
    result.taken.set(id, Object.fromEntries(Object.keys(plan.makes).map((item) => [item, outs.reduce((n, b) => n + gone(b, item), 0)])))
  }

  for (const [id, flow] of speeds) {
    result.machines.set(id, flow)
    if (flow.speed < 1 - EPSILON) result.starved.push(id)
  }
  return result
}

type Plan = { kind: 'machine'; uses: Amounts; makes: Amounts } | { kind: 'unset' } | { kind: 'store' } | { kind: 'split' }

function planOf(b: Placed): Plan {
  if (isAttachment(b.type)) return { kind: 'split' }
  if (needsChoice(b)) return { kind: 'unset' }
  if (!choiceFor(b.type)) return { kind: 'store' } // containers, and the sink, which takes anything
  const { uses, makes } = flowOf(b)!
  return { kind: 'machine', uses: solids(uses), makes: solids(makes) }
}

const solids = (a: Amounts): Amounts =>
  Object.fromEntries(Object.entries(a).filter(([item]) => game.items[item]?.form === 'solid'))

const sum = (a: Amounts) => Object.values(a).reduce((x, y) => x + y, 0)
const clean = (a: Amounts): Amounts => Object.fromEntries(Object.entries(a).filter(([, rate]) => rate > EPSILON))

/** Scales a mix down to fit a belt. */
function capped(items: Amounts, capacity: number): Amounts {
  const total = sum(items)
  if (total <= capacity) return items
  return Object.fromEntries(Object.entries(items).map(([item, rate]) => [item, (rate * capacity) / total]))
}

/** Shares an amount equally, with whatever one side cannot take going to the rest. */
export function fill(amount: number, limits: number[]): number[] {
  const given = limits.map(() => 0)
  let left = amount
  let open = limits.map((_, i) => i).filter((i) => limits[i]! > 0)
  while (left > 1e-9 && open.length) {
    const part = left / open.length
    for (const i of open) {
      const take = Math.min(part, limits[i]! - given[i]!)
      given[i]! += take
      left -= take
    }
    open = open.filter((i) => limits[i]! - given[i]! > 1e-9)
  }
  return given
}

function settle(round: () => number) {
  for (let i = 0; i < ROUNDS; i++) if (round() < 1e-7) return
}

function difference(a: Amounts, b: Amounts): number {
  let most = 0
  for (const item of new Set([...Object.keys(a), ...Object.keys(b)])) most = Math.max(most, Math.abs((a[item] ?? 0) - (b[item] ?? 0)))
  return most
}

const sameDemand = (a: Demand, b: Demand) => a.any === b.any && a.unsure === b.unsure && difference(a.items, b.items) < 1e-7

function group(belts: Belt[], key: (b: Belt) => string): Map<string, Belt[]> {
  const map = new Map<string, Belt[]>()
  for (const belt of belts) {
    const list = map.get(key(belt))
    if (list) list.push(belt)
    else map.set(key(belt), [belt])
  }
  return map
}

/** Belts in the order items travel, so each pass mostly settles in one go. Loops are cut wherever they are met. */
function downstream(belts: Belt[], outOf: Map<string, Belt[]>, into: Map<string, Belt[]>): Belt[] {
  const waiting = new Map<string, number>()
  for (const b of belts) waiting.set(b.to.building, into.get(b.to.building)!.length)
  const ready = [...new Set(belts.map((b) => b.from.building))].filter((id) => !into.has(id))
  const order: Belt[] = []
  const done = new Set<string>()
  const visit = (start: string[]) => {
    const queue = [...start]
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (done.has(id)) continue
      done.add(id)
      for (const belt of outOf.get(id) ?? []) {
        order.push(belt)
        const left = waiting.get(belt.to.building)! - 1
        waiting.set(belt.to.building, left)
        if (left === 0) queue.push(belt.to.building)
      }
    }
  }
  visit(ready)
  for (const belt of belts) if (!done.has(belt.from.building)) visit([belt.from.building])
  return order
}
