import { game } from '../data/index.ts'
import type { Amounts } from '../data/types.ts'
import { capacityOf, pathsOf } from '../model/belts.ts'
import { type Belt, type Factory, type Placed, type PortRef, positionOf } from '../model/factory.ts'
import { flowOf, needsChoice } from '../model/machine.ts'
import { portNamed } from '../model/ports.ts'
import { wiringOf } from './grids.ts'

/** How far up machines push what they put out, and how full tanks do, in metres. From the wiki. */
const MACHINE_LIFT = 10
const TANK_LIFT: Record<string, number> = { Build_PipeStorageTank_C: 8, Build_IndustrialTank_C: 12 }
/** Metres above the pump, from the game's own description. Lift does not add up; each pump starts afresh. */
export const PUMP_LIFT: Record<string, number> = { Build_PipelinePump_C: 20, Build_PipelinePumpMk2_C: 50 }
const VALVE = 'Build_Valve_C'

const EPSILON = 1e-6

export type PipeFlow = {
  /** What is in the pipe, or null when nothing reaches it. */
  fluid: string | null
  /** m³ per minute. */
  rate: number
  /** Flows from `to` to `from`. */
  reverse: boolean
  capacity: number
  /** Holding back machines that need more. */
  full: boolean
  /** Several fluids are being pushed into this network, or one that the machine at the end cannot use. */
  wrong: string | null
  /** Metres of lift missing for the fluid to get over the highest point. */
  tooHigh: number | null
}

export type FluidFlows = {
  pipes: Map<string, PipeFlow>
  /** Fluids arriving too slowly, per minute missing, for machines with a pipe leading in. */
  missing: Map<string, Amounts>
  /** Share of full speed the pipes allow. */
  speeds: Map<string, number>
  /**
   * m³ per minute that get away from each machine with a pipe leading out. Infinite when that cannot be
   * told yet, because something further on is unfinished or gets the wrong fluid.
   */
  taken: Map<string, number>
}

/** `leftover` marks what is made along with something else. */
type Node = { sources: { building: string; rate: number; head: number; leftover: boolean }[]; sinks: { building: string; port: string }[] }
/** A way through the network. `limit` is per minute; `peak` is the height fluid has to get over. */
type Link = { a: string; b: string; limit: number; peak: number; oneWay: boolean; pipe?: string; pump?: { head: number } }

const isFluid = (item: string) => (game.items[item]?.form ?? 'solid') !== 'solid'
const fluidsIn = (a: Amounts) => Object.entries(a).filter(([item]) => isFluid(item))

/**
 * Steady flow of fluids once pipes and tanks have filled up. `speedOf` tells how fast a machine can run as
 * far as anything else is concerned, so that a starved refinery also puts out less.
 *
 * Simplifications: the pipes share a shortage evenly, sloshing is ignored, and by-products are used up before
 * anything made on purpose, which in the game takes a careful layout.
 */
export function fluidsOf(factory: Factory, speedOf: (id: string) => number): FluidFlows {
  const result: FluidFlows = { pipes: new Map(), missing: new Map(), speeds: new Map(), taken: new Map() }
  const paths = pathsOf(factory)
  const pipes = factory.belts.filter((b) => b.pipe && paths.get(b.id)?.problem === null)
  if (!pipes.length) return result

  const byId = new Map(factory.buildings.map((b) => [b.id, b]))
  const power = wiringOf(factory)
  const nodes = new Map<string, Node>()
  const links: Link[] = []
  const inner = new Set<string>()

  /** The point in the network a port belongs to. Ports of a junction or tank are one; a pump has two sides. */
  const nodeAt = (ref: PortRef): string => {
    const b = byId.get(ref.building)!
    const port = portNamed(b.type, ref.port)!
    const separate = port.dir !== 'any'
    const id = separate ? `${b.id} ${port.key}` : b.id
    if (nodes.has(id)) return id
    const node: Node = { sources: [], sinks: [] }
    nodes.set(id, node)

    if (PUMP_LIFT[b.type] !== undefined || b.type === VALVE) addOneWay(b)
    else if (port.dir === 'out') {
      const makes = needsChoice(b) ? {} : (flowOf(b)?.makes ?? {})
      const made = fluidsIn(makes)[0]
      const lift = game.items[made?.[0] ?? '']?.form === 'gas' ? Infinity : MACHINE_LIFT
      if (made) node.sources.push({ building: b.id, rate: made[1] * speedOf(b.id), head: heightOf(b) + lift, leftover: Object.keys(makes).length > 1 })
    } else if (port.dir === 'in') node.sinks.push({ building: b.id, port: port.key })
    return id
  }
  const heightOf = (b: Placed) => positionOf(b, factory.levels)[1]

  function addOneWay(b: Placed) {
    if (inner.has(b.id)) return
    inner.add(b.id)
    const ends = (['in', 'out'] as const).map((dir) => {
      const id = `${b.id} pipe-${dir}0`
      if (!nodes.has(id)) nodes.set(id, { sources: [], sinks: [] })
      return id
    })
    const lift = PUMP_LIFT[b.type]
    // Without power a pump lifts nothing, and lets fluid through one way only.
    const off = power.started && power.states.get(b.id) !== 'on'
    links.push({
      a: ends[0]!, b: ends[1]!, limit: Infinity, peak: -Infinity, oneWay: true,
      ...(lift !== undefined && { pump: { head: heightOf(b) + (off ? 0 : lift) } }),
    })
  }

  for (const pipe of pipes) {
    const path = paths.get(pipe.id)!
    const peak = Math.max(...path.runs.flat().map((p) => p[1]), path.lift?.to ?? -Infinity)
    links.push({ a: nodeAt(pipe.from), b: nodeAt(pipe.to), limit: capacityOf(pipe.tier, true), peak, oneWay: false, pipe: pipe.id })
  }

  for (const group of networks(nodes, links)) solve(group)
  for (const [id, missing] of result.missing) {
    const uses = flowOf(byId.get(id)!)!.uses
    result.speeds.set(id, Math.min(1, ...Object.entries(missing).map(([item, n]) => Math.max(0, 1 - n / uses[item]!))))
  }
  return result

  function solve({ ids, ways }: { ids: string[]; ways: Link[] }) {
    const supplies = ids.flatMap((id) => nodes.get(id)!.sources.map((s) => ({ ...s, node: id })))
    const sinks = ids.flatMap((id) => nodes.get(id)!.sinks.map((s) => ({ ...s, node: id })))
    const usesOf = (id: string): Amounts => {
      const b = byId.get(id)!
      return needsChoice(b) ? {} : Object.fromEntries(fluidsIn(flowOf(b)?.uses ?? {}))
    }
    const offered = [...new Set(supplies.map((s) => fluidsIn(flowOf(byId.get(s.building)!)!.makes)[0]![0]))]
    // Tanks nobody fills count as already full of whatever is wanted, if that is one thing.
    const tanks = supplies.length ? [] : ids.filter((id) => TANK_LIFT[byId.get(id)?.type ?? ''] !== undefined)
    const wanted = [...new Set(sinks.flatMap((s) => Object.keys(usesOf(s.building))))]
    const fluid = offered[0] ?? (tanks.length && wanted.length === 1 ? wanted[0]! : null)
    const mixed = offered.length > 1 ? `${offered.map(nameOf).join(' and ')} meet here` : null

    for (const id of tanks) {
      const b = byId.get(id)!
      const head = game.items[fluid ?? '']?.form === 'gas' ? Infinity : heightOf(b) + TANK_LIFT[b.type]!
      supplies.push({ building: id, rate: Infinity, head, node: id, leftover: false })
    }

    const head = fluid && !mixed ? reach(supplies, ways) : new Map<string, number>()
    const users = fluid && !mixed ? sinks.filter((s) => usesOf(s.building)[fluid] !== undefined) : []
    const { flow, unmet, full, given } = share(supplies, users, ways, head, (id) => usesOf(id)[fluid!]!)

    const unclear = mixed !== null || sinks.some((s) => needsChoice(byId.get(s.building)!) || (fluid && usesOf(s.building)[fluid] === undefined))
    supplies.forEach((s, i) => result.taken.set(s.building, unclear ? Infinity : given[i]!))

    // Every fluid a machine uses has to arrive, once any pipe leads in.
    for (const building of new Set(sinks.map((s) => s.building))) {
      const uses = usesOf(building)
      if (!Object.keys(uses).length) continue
      const known = result.missing.get(building) ?? { ...uses }
      if (fluid && uses[fluid] !== undefined && !mixed) {
        const left = unmet.get(building) ?? 0
        // Several networks may feed one machine; what one brings, the others need not.
        known[fluid] = Math.max(0, (known[fluid] ?? 0) - (uses[fluid]! - left))
      }
      result.missing.set(building, known)
    }

    for (const way of ways) {
      if (!way.pipe) continue
      const pipe = factory.belts.find((b) => b.id === way.pipe)!
      const rate = flow.get(way) ?? 0
      const [u, v] = [head.get(way.a), head.get(way.b)]
      // Fluid stands on one side only: it was not pushed high enough to get across.
      const stuck = (u === undefined) !== (v === undefined) ? way.peak - (u ?? v)! : null
      result.pipes.set(pipe.id, {
        fluid: mixed || (u === undefined && v === undefined) ? null : fluid,
        rate: Math.abs(rate),
        reverse: rate < 0,
        capacity: way.limit,
        full: full.has(way),
        wrong: mixed ?? misfit(pipe),
        tooHigh: stuck !== null && stuck > EPSILON ? stuck : null,
      })
    }

    function misfit(pipe: Belt): string | null {
      if (!fluid) return null
      for (const end of [pipe.from, pipe.to]) {
        const b = byId.get(end.building)!
        if (portNamed(b.type, end.port)!.dir !== 'in' || PUMP_LIFT[b.type] !== undefined || b.type === VALVE || needsChoice(b)) continue
        if (usesOf(b.id)[fluid] === undefined) return `nothing here uses ${nameOf(fluid)}`
      }
      return null
    }
  }
}

const nameOf = (item: string) => game.items[item]?.name ?? item

function networks(nodes: Map<string, Node>, links: Link[]): { ids: string[]; ways: Link[] }[] {
  const at = new Map<string, Link[]>([...nodes.keys()].map((id) => [id, []]))
  for (const link of links) {
    at.get(link.a)!.push(link)
    at.get(link.b)!.push(link)
  }
  const seen = new Set<string>()
  return [...nodes.keys()].flatMap((start) => {
    if (seen.has(start)) return []
    seen.add(start)
    const ids = [start]
    const ways = new Set<Link>()
    for (const id of ids)
      for (const link of at.get(id)!) {
        ways.add(link)
        const next = link.a === id ? link.b : link.a
        if (!seen.has(next)) {
          seen.add(next)
          ids.push(next)
        }
      }
    return [{ ids, ways: [...ways] }]
  })
}

/** How high fluid can climb from each point it gets to. Where several supplies meet, the strongest counts. */
function reach(supplies: { node: string; head: number }[], ways: Link[]): Map<string, number> {
  const head = new Map<string, number>()
  const raise = (id: string, to: number) => {
    if (to <= (head.get(id) ?? -Infinity)) return false
    head.set(id, to)
    return true
  }
  for (const s of supplies) raise(s.node, s.head)
  const across = (from: string, to: string, way: Link) => {
    const h = head.get(from)
    if (h === undefined || h < way.peak - EPSILON) return false
    return raise(to, way.pump && h !== Infinity ? way.pump.head : h)
  }
  for (let changed = true; changed; ) {
    changed = false
    for (const way of ways) {
      if (across(way.a, way.b, way)) changed = true
      if (!way.oneWay && across(way.b, way.a, way)) changed = true
    }
  }
  return head
}

type Edge = { to: number; left: number; back: number; way?: Link; sign: 1 | -1 }

/**
 * Sends as much as possible from supplies to users. When there is not enough, everyone gets about the same
 * share of what they need, as levels in connected pipes even out.
 */
function share(
  supplies: { node: string; rate: number; leftover: boolean }[],
  users: { node: string; building: string }[],
  ways: Link[],
  head: Map<string, number>,
  needOf: (building: string) => number,
): { flow: Map<Link, number>; unmet: Map<string, number>; full: Set<Link>; given: number[] } {
  const flow = new Map<Link, number>()
  const unmet = new Map(users.map((u) => [u.building, needOf(u.building)]))
  const full = new Set<Link>()
  if (!users.length) return { flow, unmet, full, given: supplies.map(() => 0) }

  const index = new Map<string, number>()
  const edges: Edge[][] = []
  const at = (id: string) => {
    let i = index.get(id)
    if (i === undefined) {
      i = edges.push([]) - 1
      index.set(id, i)
    }
    return i
  }
  const connect = (a: number, b: number, there: number, back: number, way?: Link) => {
    edges[a]!.push({ to: b, left: there, back: edges[b]!.length, way, sign: 1 })
    edges[b]!.push({ to: a, left: back, back: edges[a]!.length - 1, way, sign: -1 })
    return edges[a]!.at(-1)!
  }
  const [start, end] = [at('start'), at('end')]
  const total = [...unmet.values()].reduce((x, y) => x + y, 0)
  const most = (n: number) => Math.min(n, total) // keeps endless supplies out of the sums
  const taps = supplies.map((s) => ({ ...s, rate: most(s.rate), edge: connect(start, at(s.node), 0, 0), held: 0 }))
  for (const way of ways) {
    const open = (from: string) => (head.get(from) ?? -Infinity) >= way.peak - EPSILON && head.has(from)
    connect(at(way.a), at(way.b), open(way.a) ? most(way.limit) : 0, !way.oneWay && open(way.b) ? most(way.limit) : 0, way)
  }
  // A machine with two pipes from here still only takes what it needs.
  for (const u of users) connect(at(u.node), at(`machine ${u.building}`), total, 0)
  const doors = [...unmet].map(([building, need]) => ({ building, need, edge: connect(at(`machine ${building}`), end, need, 0) }))

  /** Finds a way with room left from the start, or marks everything that can still be got to. */
  function search(): { from: Int32Array; via: (Edge | undefined)[] } {
    const from = new Int32Array(edges.length).fill(-1)
    const via: (Edge | undefined)[] = []
    from[start] = start
    const queue = [start]
    for (const i of queue)
      for (const e of edges[i]!)
        if (e.left > EPSILON && from[e.to] === -1) {
          from[e.to] = i
          via[e.to] = e
          queue.push(e.to)
        }
    return { from, via }
  }
  function push() {
    for (;;) {
      const { from, via } = search()
      if (from[end] === -1) return
      let amount = Infinity
      for (let i = end; i !== start; i = from[i]!) amount = Math.min(amount, via[i]!.left)
      for (let i = end; i !== start; i = from[i]!) {
        via[i]!.left -= amount
        edges[i]![via[i]!.back]!.left += amount
      }
    }
  }

  // A little more for everyone at a time, so that nobody is first in line.
  const STEPS = 40
  for (const door of doors) door.edge.left = 0
  const leftovers = taps.filter((t) => t.leftover)
  const others = taps.filter((t) => !t.leftover)
  // By-products go first. When there is more than anyone needs, each gets rid of the same share.
  const portion = Math.min(1, total / leftovers.reduce((sum, t) => sum + t.rate, 0))
  for (const tap of others) tap.held = tap.rate
  for (let step = 1; step <= STEPS; step++) {
    for (const door of doors) door.edge.left += door.need / STEPS
    if (leftovers.length) {
      for (const tap of leftovers) tap.edge.left += (tap.rate * portion) / STEPS
      push()
      if (portion < 1 && step === STEPS) {
        for (const tap of leftovers) tap.edge.left += tap.rate * (1 - portion)
        push()
      }
    }
    for (const tap of others) tap.edge.left = tap.held
    push()
    for (const tap of others) [tap.held, tap.edge.left] = [tap.edge.left, 0]
  }
  for (const tap of others) tap.edge.left = tap.held
  const given = taps.map((t) => t.rate - t.edge.left)

  for (const { building, edge } of doors) unmet.set(building, edge.left < EPSILON * total ? 0 : edge.left)
  for (const list of edges)
    for (const e of list) {
      if (!e.way || e.sign !== 1) continue
      const open = head.has(e.way.a) && head.get(e.way.a)! >= e.way.peak - EPSILON
      flow.set(e.way, (open ? most(e.way.limit) : 0) - e.left)
    }

  // Pipes that are the last thing in the way of more: those on the edge of what can still be reached, seen
  // from the supplies and from the machines that are short.
  if ([...unmet.values()].some((n) => n > 0)) {
    const reachable = search().from
    const wanting = new Set<number>()
    const queue = doors.filter((d) => unmet.get(d.building)! > 0).map((d) => at(`machine ${d.building}`))
    queue.forEach((i) => wanting.add(i))
    for (const i of queue)
      for (const e of edges[i]!) {
        const forward = edges[e.to]![e.back]! // the edge that leads from there to here
        if (forward.left > EPSILON && !wanting.has(e.to)) {
          wanting.add(e.to)
          queue.push(e.to)
        }
      }
    const spare = supplies.some((s) => reachable[at(s.node)] !== -1)
    for (let i = 0; i < edges.length; i++)
      for (const e of edges[i]!) {
        if (!e.way?.pipe || e.left > EPSILON) continue
        const crossing = (reachable[i] !== -1 && reachable[e.to] === -1) || (!wanting.has(i) && wanting.has(e.to))
        const used = Math.abs(flow.get(e.way) ?? 0) >= e.way.limit - 1e-3
        if (spare && crossing && used) full.add(e.way)
      }
  }
  return { flow, unmet, full, given }
}
