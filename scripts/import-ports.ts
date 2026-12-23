/**
 * Works out where machine ports are from belts, pipes and power lines in real saves, and writes
 * src/data/ports.json and src/data/power-points.json.
 * Saves are only ever read. Pass save files as arguments, or none to use every local save.
 * Ports measured in earlier runs are kept unless this run measures them again.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { Parser } from '@etothepii/satisfactory-file-parser'
import type { GameData, Port, PortData, PowerPointData, Quat, Vec3 } from '../src/data/types.ts'
import { estimatePorts, estimatePowerPoints } from './port-estimates.ts'
import { rotate, toScene } from './unreal.ts'

type XYZ = { x: number; y: number; z: number }
type Sample = { kind: Port['kind']; dir: Port['dir']; position: Vec3; facing: Vec3 }

const MAX_SPREAD = 0.05 // metres; the same port should measure the same every time
const game: GameData = JSON.parse(readFileSync(new URL('../src/data/game.json', import.meta.url), 'utf8'))

const files = process.argv.length > 2 ? process.argv.slice(2) : localSaves()
const samples = new Map<string, Map<string, Sample[]>>()
const wireSamples = new Map<string, Vec3[]>()
const seenPorts = new Map<string, Set<string>>()
let read = 0
for (const file of files) {
  try {
    measure(file)
    read++
  } catch (error) {
    console.warn(`Skipped ${basename(file)}: ${(error as Error).message}`)
  }
}

const target = new URL('../src/data/ports.json', import.meta.url)
const previous: PortData = existsSync(target) ? JSON.parse(readFileSync(target, 'utf8')) : {}
const ports: PortData = estimatePorts(game)
const warnings: string[] = []
for (const building of new Set([...Object.keys(previous), ...samples.keys()])) {
  if (!game.buildings[building]) continue
  const measured = [...(samples.get(building) ?? [])].flatMap(([id, list]) => combine(building, id, list) ?? [])
  const kept = (previous[building] ?? []).filter((p) => p.verified && !measured.some((m) => m.id === p.id))
  measured.push(...kept)
  ports[building] = merge(ports[building] ?? [], measured)
}

const sorted = Object.fromEntries(Object.entries(ports).sort(([a], [b]) => (a < b ? -1 : 1)))
writeFileSync(target, JSON.stringify(sorted, null, 1) + '\n')

writePowerPoints()

console.log(`Read ${read} of ${files.length} saves -> src/data/ports.json\n`)
for (const [id, list] of Object.entries(sorted)) {
  const real = list.filter((p) => p.verified)
  const status = real.length === list.length ? 'measured ' : real.length ? 'partly   ' : 'estimated'
  const detail = real.map((p) => `${p.id} ${p.dir} (${p.position.join(', ')}) x${samples.get(id)?.get(p.id)?.length ?? 'earlier run'}`)
  console.log(`${status} ${game.buildings[id]!.name}: ${real.length}/${list.length}  ${detail.join('  ')}`)
  const unmeasured = [...(seenPorts.get(id) ?? [])].filter((p) => !real.some((r) => r.id === p))
  if (real.length && unmeasured.length) console.log(`          in saves but never connected: ${unmeasured.join(', ')}`)
}
warnings.forEach((w) => console.warn('WARNING ' + w))

function localSaves(): string[] {
  const root = join(process.env.LOCALAPPDATA ?? '', 'FactoryGame', 'Saved', 'SaveGames')
  if (!existsSync(root)) return []
  return readdirSync(root, { recursive: true })
    .map((f) => join(root, String(f)))
    .filter((f) => f.endsWith('.sav') && statSync(f).size > 50_000) // smaller ones are settings, not worlds
}

function measure(file: string) {
  const bytes = new Uint8Array(readFileSync(file))
  const save = Parser.ParseSave(basename(file), bytes.buffer)
  const objects: any[] = Object.values(save.levels).flatMap((level: any) => level.objects)
  const byName = new Map(objects.map((o) => [o.instanceName, o]))

  measureWires(objects, byName)
  for (const o of objects) {
    const owner = byName.get(o.parentEntityName)
    if (!owner || !/FG(Factory|Pipe)Connection/.test(o.typePath)) continue
    const building = typeOf(owner)
    if (!game.buildings[building]?.bounds) continue // belts, poles and other sizeless parts
    const port = o.instanceName.split('.').pop()!
    if (port.startsWith('SnapOnly')) continue
    getOrAdd(seenPorts, building, () => new Set<string>()).add(port)

    const other = byName.get(o.properties.mConnectedComponent?.value?.pathName)
    const line = other && byName.get(other.parentEntityName)
    if (!line || !/^Build_(ConveyorBelt|Pipeline)Mk|^Build_Pipeline(MK2)?(_NoIndicator)?_C$/.test(typeOf(line))) continue

    // Items flow from a belt's end 0 to its end 1, so a port touching end 0 is an output.
    const atStart = other.instanceName.endsWith('0')
    const isBelt = /ConveyorBelt/.test(typeOf(line))
    const points = line.properties.mSplineData.values
    const end = (atStart ? points[0] : points.at(-1)).properties
    const tangent: XYZ = (atStart ? end.LeaveTangent : end.ArriveTangent).value
    const sign = atStart ? 1 : -1

    const world = add(turn(end.Location.value, line.transform.rotation), line.transform.translation)
    const undo = inverse(owner.transform.rotation)
    const local = turn(add(world, owner.transform.translation, -1), undo)
    const outward = turn(turn(tangent, line.transform.rotation), undo)

    getOrAdd(getOrAdd(samples, building, () => new Map<string, Sample[]>()), port, () => []).push({
      kind: isBelt ? 'belt' : 'pipe',
      dir: isBelt ? (atStart ? 'out' : 'in') : /in(put)?/i.test(port) ? 'in' : /out(put)?/i.test(port) ? 'out' : 'any',
      position: toScene(local.x, local.y, local.z),
      facing: axis(toScene(outward.x * sign, outward.y * sign, outward.z * sign)),
    })
  }
}

/** Each end of a power line sits exactly on the socket it is plugged into. */
function measureWires(objects: any[], byName: Map<string, any>) {
  for (const wire of objects) {
    if (wire.type !== 'SaveEntity' || typeOf(wire) !== 'Build_PowerLine_C') continue
    const ends = wire.properties.mWireInstances?.values?.[0]?.properties?.Locations
    if (!Array.isArray(ends) || ends.length !== 2) continue
    ;[wire.specialProperties?.source, wire.specialProperties?.target].forEach((ref, i) => {
      const owner = byName.get(byName.get(ref?.pathName)?.parentEntityName)
      if (!owner || !game.buildings[typeOf(owner)]?.bounds) return
      const local = turn(add(ends[i].value, owner.transform.translation, -1), inverse(owner.transform.rotation))
      getOrAdd(wireSamples, typeOf(owner), () => []).push(toScene(local.x, local.y, local.z))
    })
  }
}

function writePowerPoints() {
  const file = new URL('../src/data/power-points.json', import.meta.url)
  const before: PowerPointData = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
  const points = estimatePowerPoints(game)
  for (const [id, point] of Object.entries(before)) if (point.verified && game.buildings[id]) points[id] = point
  for (const [id, list] of wireSamples) {
    const middle = median(list)
    const spread = Math.max(...list.map((p) => Math.hypot(...p.map((v, i) => v - middle[i]!))))
    if (spread > MAX_SPREAD) warnings.push(`${id}: power line positions disagree by ${spread.toFixed(2)} m, not used`)
    else points[id] = { position: middle, verified: true }
  }
  const order = Object.fromEntries(Object.entries(points).sort(([a], [b]) => (a < b ? -1 : 1)))
  writeFileSync(file, JSON.stringify(order, null, 1) + '\n')
  const known = Object.values(points).filter((p) => p.verified).length
  console.log(`Power line points: ${known} measured, ${Object.keys(points).length - known} estimated -> src/data/power-points.json`)
}

function median(list: Vec3[]): Vec3 {
  return [0, 1, 2].map((i) => {
    const values = list.map((p) => p[i]!).sort((a, b) => a - b)
    return Math.round(values[values.length >> 1]! * 100) / 100 + 0
  }) as Vec3
}

/** One port from many sightings, or undefined (with a warning) if they disagree. */
function combine(building: string, id: string, list: Sample[]): Port | undefined {
  const position = median(list.map((s) => s.position))
  const spread = Math.max(...list.map((s) => Math.hypot(...s.position.map((v, i) => v - position[i]!))))
  const consistent = list.every((s) => s.dir === list[0]!.dir && s.facing.join() === list[0]!.facing.join())
  if (spread > MAX_SPREAD || !consistent) {
    warnings.push(`${building} ${id}: ${list.length} sightings disagree (spread ${spread.toFixed(2)} m), left as an estimate`)
    return undefined
  }
  const { kind, dir, facing } = list[0]!
  return { id, kind, dir, position, facing, verified: true }
}

/** Each measured port replaces the closest estimate of the same sort. */
function merge(estimates: Port[], measured: Port[]): Port[] {
  const left = [...estimates]
  for (const port of measured) {
    const matches = left
      .filter((e) => e.kind === port.kind && e.dir === port.dir)
      .sort((a, b) => distance(a, port) - distance(b, port))
    if (matches[0]) left.splice(left.indexOf(matches[0]), 1)
  }
  return [...measured, ...left].sort((a, b) => (a.dir + a.id < b.dir + b.id ? -1 : 1))
}

function distance(a: Port, b: Port): number {
  return Math.hypot(...a.position.map((v, i) => v - b.position[i]!))
}

/** Ports face straight along an axis; belts leave them within rounding error of it. */
function axis(v: Vec3): Vec3 {
  const longest = v.reduce((best, n, i) => (Math.abs(n) > Math.abs(v[best]!) ? i : best), 0)
  return v.map((n, i) => (i === longest ? Math.sign(n) : 0)) as Vec3
}

function typeOf(o: any): string {
  return o.typePath.split('.').pop()
}

function turn(v: XYZ, q: XYZ & { w: number }): XYZ {
  const [x, y, z] = rotate([v.x, v.y, v.z], [q.x, q.y, q.z, q.w] as Quat)
  return { x, y, z }
}

function inverse(q: XYZ & { w: number }) {
  return { x: -q.x, y: -q.y, z: -q.z, w: q.w }
}

function add(a: XYZ, b: XYZ, k = 1): XYZ {
  return { x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k }
}

function getOrAdd<K, V>(map: Map<K, V>, key: K, make: () => V): V {
  if (!map.has(key)) map.set(key, make())
  return map.get(key)!
}
