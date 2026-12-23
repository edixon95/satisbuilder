import { ports } from '../data/index.ts'
import type { Port, Vec3 } from '../data/types.ts'
import { buildingOf } from './catalog.ts'
import { type Level, type Placed, positionOf } from './factory.ts'
import { rotateVec } from './geometry.ts'

export type NamedPort = Port & { key: string }

const cache = new Map<string, NamedPort[]>()

/**
 * All ports with names such as `in0`, `out1` or `pipe-in0`, counted from left to right. Named by place rather
 * than by the id in the data, so belts and pipes stay connected when an estimated port is replaced by a
 * measured one.
 */
export function portsOf(type: string): NamedPort[] {
  let list = cache.get(type)
  if (!list) {
    const count: Record<string, number> = {}
    list = [...(ports[type] ?? [])]
      .sort((a, b) => a.position[0] - b.position[0] || a.position[2] - b.position[2] || a.position[1] - b.position[1])
      .map((p) => {
        const name = `${p.kind === 'pipe' ? 'pipe-' : ''}${p.dir}`
        const n = count[name] ?? 0
        count[name] = n + 1
        return { ...p, key: `${name}${n}` }
      })
    cache.set(type, list)
  }
  return list
}

export const beltPorts = (type: string) => portsOf(type).filter((p) => p.kind === 'belt')
export const pipePorts = (type: string) => portsOf(type).filter((p) => p.kind === 'pipe')
export const portNamed = (type: string, key: string) => portsOf(type).find((p) => p.key === key)

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]

/** Where a port is in the scene, and which way it faces. */
export function placePort(b: Placed, port: Port, levels: Level[]): { position: Vec3; facing: Vec3; edge: number } {
  return {
    position: add(positionOf(b, levels), rotateVec(port.position, b.rot)),
    facing: rotateVec(port.facing, b.rot),
    edge: edgeDistance(b.type, port),
  }
}

/** Ports sit inside the machine: how far it is from the port to the outside. */
function edgeDistance(type: string, port: Port): number {
  const { min, max } = buildingOf(type).bounds
  const axis = port.facing.findIndex((v) => v !== 0)
  return port.facing[axis]! > 0 ? max[axis]! - port.position[axis]! : port.position[axis]! - min[axis]!
}

/** Centre of the arrow drawn just outside the machine. */
export function arrowAt(b: Placed, port: Port, levels: Level[]): Vec3 {
  const { position, facing, edge } = placePort(b, port, levels)
  return add(position, facing, edge + 0.7)
}
