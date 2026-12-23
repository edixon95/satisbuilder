import { game } from '../data/index.ts'
import type { Vec3 } from '../data/types.ts'
import { labelOf, nameOf } from './catalog.ts'
import { connect, type Curve, type Pose, sample } from './dubins.ts'
import type { Belt, Factory, Level, Placed, PortRef, Tier, Via } from './factory.ts'
import { type NamedPort, placePort, portNamed } from './ports.ts'

const BELT_TIERS: Tier[] = [1, 2, 3, 4, 5, 6]
const PIPE_TIERS: Tier[] = [1, 2]
export const tiersOf = (pipe = false) => (pipe ? PIPE_TIERS : BELT_TIERS)
/** Longest stretch of belt or pipe between two supports. */
export const MAX_BELT = 56
/** Steepest slope and tightest bend, from the wiki. */
export const MAX_SLOPE = 35
const BEND = 2
/** Lift heights from the wiki. */
const LIFT = { min: 4, max: 48 }
/** Belts run this high above the floor they stand on, level with the ports of machines there. */
export const BELT_HEIGHT = 1
export const PIPE_HEIGHT = 1.75
export const heightOf = (pipe = false) => (pipe ? PIPE_HEIGHT : BELT_HEIGHT)

/** The game's building for a stretch of belt or pipe. */
export const partFor = (tier: Tier, pipe = false) =>
  pipe ? (tier === 1 ? 'Build_Pipeline_C' : 'Build_PipelineMK2_C') : `Build_ConveyorBeltMk${tier}_C`

/** Items per minute, or m³ for pipes. */
export const capacityOf = (tier: Tier, pipe = false) => game.buildings[partFor(tier, pipe)]!.throughput!

export type BeltPath = {
  /** Points along each stretch of belt. A lift starts a new stretch at the top. */
  runs: Vec3[][]
  lift: { x: number; z: number; from: number; to: number } | null
  /** Length of each separate belt between supports; what the game charges for. */
  stretches: number[]
  /** Belt length in metres, without the lift. */
  length: number
  /** Why the belt cannot be built like this. */
  problem: string | null
}

type End = { position: Vec3; heading: number; edge: number }

const headingOf = (v: Vec3) => Math.atan2(v[2], v[0])
const snapHeading = (dx: number, dz: number) => Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) * (Math.PI / 4)

const ahead = (p: Pose, distance: number): Pose => ({
  x: p.x + Math.cos(p.heading) * distance,
  z: p.z + Math.sin(p.heading) * distance,
  heading: p.heading,
})

export function viaPoint(via: Via, levels: Level[]): Vec3 {
  const level = levels.find((l) => l.id === via.levelId)
  return [via.x, (level?.elevation ?? 0) + via.yOffset, via.z]
}

/** The path from an output, over any waypoints, to an input or to a loose point while drawing. */
export function routeBelt(from: End, via: Vec3[], to: End | Vec3, lift: boolean, pipe = false): BeltPath {
  const stops: { position: Vec3; heading?: number }[] = [
    from,
    ...via.map((position) => ({ position })),
    Array.isArray(to) ? { position: to } : to,
  ]
  const path: BeltPath = { runs: [], lift: null, stretches: [], length: 0, problem: null }

  // Bends at waypoints split the corner evenly, in steps of 45°.
  const headings = stops.map((stop, i) => {
    if (stop.heading !== undefined) return stop.heading
    const [before, after] = [stops[i - 1]!.position, (stops[i + 1] ?? stop).position]
    return snapHeading(after[0] - before[0], after[2] - before[2])
  })

  let start: Pose = { x: from.position[0], z: from.position[2], heading: from.heading }
  let height = from.position[1]
  let run: Vec3[] = []

  if (lift) {
    // The lift stands right in front of the machine and takes up the whole difference in height.
    const reach = from.edge + 1.25
    const [x, z] = [start.x + Math.cos(start.heading) * reach, start.z + Math.sin(start.heading) * reach]
    const top = stops[1]!.position[1]
    path.runs.push([from.position, [x, height, z]])
    path.length += reach
    path.lift = { x, z, from: height, to: top }
    const rise = Math.abs(top - height)
    if (pipe) {
      if (rise > MAX_BELT) path.problem = `Too high for one pipe: ${Math.round(rise)} m, and the limit is ${MAX_BELT} m`
    } else if (rise < LIFT.min) path.problem = `Too low for a lift: it needs at least ${LIFT.min} m`
    else if (rise > LIFT.max) path.problem = `Too high for one lift: ${Math.round(rise)} m, and the limit is ${LIFT.max} m`
    // The top can face any of four ways; take the one that gives the easiest belt.
    const next: Pose = { x: stops[1]!.position[0], z: stops[1]!.position[2], heading: headings[1]! }
    const exits = [0, 1, 2, 3].map((quarter) => ({ x, z, heading: start.heading + (quarter * Math.PI) / 2 }))
    const rank = (pose: Pose) => {
      const curve = connect(pose, next, BEND)
      return curve.length + (curve.tight ? 1000 : 0)
    }
    start = exits.sort((a, b) => rank(a) - rank(b))[0]!
    height = top
  }

  for (let i = 1; i < stops.length; i++) {
    const { position } = stops[i]!
    const end: Pose = { x: position[0], z: position[2], heading: headings[i]! }
    // Keep straight until clear of the machine at either end, then bend. A dead straight belt needs none
    // of that, and may be too short for it, as between a splitter and the machine right behind it.
    const direct = connect(start, end, BEND)
    const straight = direct.pieces.length <= 1 && direct.pieces.every((p) => p.turn === 0)
    const lead = straight || i > 1 || lift ? 0 : from.edge
    const trail = straight || i < stops.length - 1 || Array.isArray(to) ? 0 : to.edge
    const middle = lead || trail ? connect(ahead(start, lead), ahead(end, -trail), BEND) : direct
    const curve: Curve = {
      ...middle,
      start,
      length: middle.length + lead + trail,
      pieces: [{ turn: 0 as const, length: lead }, ...middle.pieces, { turn: 0 as const, length: trail }].filter((p) => p.length),
    }
    const rise = position[1] - height
    const length = Math.hypot(curve.length, rise)
    for (const p of sample(curve)) {
      const point: Vec3 = [p.x, height + (curve.length ? rise * (p.at / curve.length) : 0), p.z]
      const last = run.at(-1)
      if (!last || Math.hypot(point[0] - last[0], point[1] - last[1], point[2] - last[2]) > 1e-4) run.push(point)
    }
    path.length += length
    path.stretches.push(length)
    const slope = (Math.atan2(Math.abs(rise), curve.length) * 180) / Math.PI
    path.problem ??=
      length < 0.5 ? 'Too close together'
      : curve.tight ? 'No room to bend. Move them apart, or click the floor to add a corner'
      : !pipe && slope > MAX_SLOPE + 0.01 ? `Too steep: ${Math.round(slope)}°, and the limit is ${MAX_SLOPE}°`
      : length > MAX_BELT + 0.001 ? `Too long: ${Math.round(length)} m without a support, and the limit is ${MAX_BELT} m. Click the floor along the way to add one`
      : null
    start = end
    height = position[1]
  }
  if (run.length > 1) path.runs.push(run)
  return path
}

const lineEnd = (b: Placed, port: NamedPort, levels: Level[], role: 'start' | 'end'): End => {
  const { position, facing, edge } = placePort(b, port, levels)
  // Lines leave a port the way it faces, and arrive at one the opposite way.
  const heading = headingOf(role === 'end' ? [-facing[0], 0, -facing[2]] : facing)
  return { position, heading, edge }
}

/** Null when either end no longer exists, for instance after a game update. */
export function pathOf(belt: Belt, find: (id: string) => Placed | undefined, levels: Level[]): BeltPath | null {
  const [a, b] = [find(belt.from.building), find(belt.to.building)]
  const [out, into] = [a && portNamed(a.type, belt.from.port), b && portNamed(b.type, belt.to.port)]
  if (!a || !b || !out || !into) return null
  return routeBelt(
    lineEnd(a, out, levels, 'start'), belt.via.map((v) => viaPoint(v, levels)), lineEnd(b, into, levels, 'end'), belt.lift ?? false, belt.pipe,
  )
}

let last: { factory: Factory; paths: Map<string, BeltPath> } | undefined

/** Paths of all belts, remembered for the latest factory. */
export function pathsOf(factory: Factory): Map<string, BeltPath> {
  if (last?.factory !== factory) {
    const byId = new Map(factory.buildings.map((b) => [b.id, b]))
    const paths = new Map<string, BeltPath>()
    for (const belt of factory.belts) {
      const path = pathOf(belt, (id) => byId.get(id), factory.levels)
      if (path) paths.set(belt.id, path)
    }
    last = { factory, paths }
  }
  return last.paths
}

export const samePort = (a: PortRef, b: PortRef) => a.building === b.building && a.port === b.port
export const beltAt = (belts: Belt[], ref: PortRef) => belts.find((b) => samePort(b.from, ref) || samePort(b.to, ref))

export type Plan = { from: PortRef; to: PortRef; via: Via[]; lift: boolean; path: BeltPath } | { problem: string }

/**
 * Works out the belt or pipe between two ports, picked in either order. Uses a lift, or a pipe straight up,
 * when it would otherwise be too steep.
 */
export function planBelt(factory: Factory, first: PortRef, second: PortRef, via: Via[]): Plan {
  const find = (id: string) => factory.buildings.find((b) => b.id === id)
  const [a, b] = [find(first.building), find(second.building)]
  const [p, q] = [a && portNamed(a.type, first.port), b && portNamed(b.type, second.port)]
  if (!a || !b || !p || !q) return { problem: 'That has no free port' }
  if (p.kind !== q.kind) return { problem: 'A pipe cannot connect to a belt port' }
  if (a === b) return { problem: 'Pick a different building to connect to' }
  if (p.dir === q.dir && p.dir !== 'any') return { problem: `Both are ${p.dir === 'in' ? 'inputs' : 'outputs'}. Connect an output to an input` }
  for (const [ref, building] of [[first, a], [second, b]] as const)
    if (beltAt(factory.belts, ref)) return { problem: `That port on the ${nameOf(building.type)} already has a ${p.kind}` }

  const pipe = p.kind === 'pipe'
  const forward = p.dir === 'out' || q.dir === 'in' || (p.dir === 'any' && q.dir === 'any')
  const [from, to] = forward ? [first, second] : [second, first]
  const ordered = forward ? via : [...via].reverse()
  const [start, end] = forward
    ? [lineEnd(a, p, factory.levels, 'start'), lineEnd(b, q, factory.levels, 'end')]
    : [lineEnd(b, q, factory.levels, 'start'), lineEnd(a, p, factory.levels, 'end')]
  const points = ordered.map((v) => viaPoint(v, factory.levels))
  const flat = routeBelt(start, points, end, false, pipe)
  // Pipes may be any slope, but one that would be too steep for a belt looks and fits better straight up.
  if (flat.problem?.startsWith('Too steep') || (pipe && routeBelt(start, points, end, false).problem?.startsWith('Too steep'))) {
    const lifted = routeBelt(start, points, end, true, pipe)
    if (!lifted.problem) return { from, to, via: ordered, lift: true, path: lifted }
  }
  return flat.problem ? { problem: flat.problem } : { from, to, via: ordered, lift: false, path: flat }
}

export function describeBelt(belt: Belt, factory: Factory): string {
  const name = (ref: PortRef) => labelOf(factory.buildings.find((b) => b.id === ref.building)?.type ?? '')
  return `${name(belt.from)} to ${name(belt.to)}`
}

/** The belt being drawn: complete when over a port that fits, otherwise loose at the pointer. */
export function previewBelt(
  factory: Factory,
  belting: { from: PortRef | null; via: Via[]; hover: PortRef | null; point: Via | null },
): { path: BeltPath; plan: Plan | null } | null {
  const { from, via, hover, point } = belting
  const building = factory.buildings.find((b) => b.id === from?.building)
  const port = building && portNamed(building.type, from!.port)
  if (!from || !building || !port) return null

  const plan = hover && planBelt(factory, from, hover, via)
  if (plan && 'path' in plan) return { path: plan.path, plan }

  // Not possible (yet): still show where it would go, drawn outwards from the first port.
  const start = lineEnd(building, port, factory.levels, 'start')
  const corners = via.map((v) => viaPoint(v, factory.levels))
  const target = hover && factory.buildings.find((b) => b.id === hover.building)
  const targetPort = target && portNamed(target.type, hover!.port)
  const end = targetPort ? placePort(target!, targetPort, factory.levels).position : point && viaPoint(point, factory.levels)
  const stops = end ? [...corners, end] : corners
  if (!stops.length) return plan ? { path: { runs: [], lift: null, stretches: [], length: 0, problem: null }, plan } : null
  return { path: routeBelt(start, stops.slice(0, -1), stops.at(-1)!, false, port.kind === 'pipe'), plan }
}
