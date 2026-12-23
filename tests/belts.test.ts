import { describe, expect, test } from 'vitest'
import { game, ports } from '../src/data/index.ts'
import { capacityOf, planBelt, routeBelt } from '../src/model/belts.ts'
import { connect, sample } from '../src/model/dubins.ts'
import { emptyFactory, type Factory, type Placed, type Rot } from '../src/model/factory.ts'
import { beltPorts } from '../src/model/ports.ts'

describe('curves', () => {
  test('always arrive exactly, facing the right way, without bending too tightly', () => {
    let seed = 11
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let i = 0; i < 2000; i++) {
      const pose = (size: number) => ({
        x: random() * size - size / 2, z: random() * size - size / 2, heading: Math.floor(random() * 8) * (Math.PI / 4),
      })
      const [from, to] = [pose(4), pose(60)]
      const curve = connect(from, to, 2)
      const points = sample(curve)
      const end = points.at(-1)!
      expect(Math.hypot(end.x - to.x, end.z - to.z)).toBeLessThan(1e-6)
      expect(Math.cos(end.heading - to.heading)).toBeCloseTo(1, 9)
      expect(curve.length).toBeGreaterThanOrEqual(Math.hypot(from.x - to.x, from.z - to.z) - 1e-9)
      for (let k = 1; k < points.length; k++) {
        const [a, b] = [points[k - 1]!, points[k]!]
        expect(Math.abs(b.heading - a.heading)).toBeLessThanOrEqual((b.at - a.at) / 2 + 1e-9)
      }
    }
  })
  test('straight ahead is a straight line', () => {
    const curve = connect({ x: 0, z: 0, heading: 0 }, { x: 10, z: 0, heading: 0 }, 2)
    expect([curve.length, sample(curve).length, curve.tight]).toEqual([10, 2, false])
  })
  test('a sidestep needs room', () => {
    const step = (ahead: number) => connect({ x: 0, z: 0, heading: 0 }, { x: ahead, z: 1, heading: 0 }, 2).tight
    expect([step(4), step(2)]).toEqual([false, true])
  })
})

test('port names count from the left and survive a change of id', () => {
  expect(beltPorts('Build_ManufacturerMk1_C').map((p) => p.key)).toEqual(['in0', 'in1', 'out0', 'in2', 'in3'])
  expect(beltPorts('Build_OilRefinery_C').map((p) => p.kind)).toEqual(['belt', 'belt'])
  for (const type of Object.keys(ports)) {
    const keys = beltPorts(type).map((p) => p.key)
    expect(new Set(keys).size).toBe(keys.length)
  }
})

test('belt speeds come from the game', () => {
  expect(([1, 2, 3, 4, 5, 6] as const).map((t) => capacityOf(t))).toEqual([60, 120, 270, 480, 780, 1200])
  expect(game.buildings.Build_ConveyorLiftMk1_C!.throughput).toBe(60)
})

describe('planning a belt', () => {
  const at = (id: string, type: string, x: number, z: number, y = 0, rot: Rot = 0): Placed => ({
    id, type: `Build_${type}_C`, levelId: 'ground', x, z, yOffset: y, rot,
  })
  const factory = (...buildings: Placed[]): Factory => ({ ...emptyFactory(), buildings })
  const plan = (f: Factory, a = 'a', b = 'b', via: Factory['belts'][number]['via'] = []) =>
    planBelt(f, { building: a, port: 'out0' }, { building: b, port: 'in0' }, via)
  const problem = (p: ReturnType<typeof plan>) => ('problem' in p ? p.problem : null)

  test('smelter straight into a constructor', () => {
    const p = plan(factory(at('a', 'SmelterMk1', 0, 0), at('b', 'ConstructorMk1', 0, 14)))
    expect(p).toMatchObject({ lift: false, path: { length: 9, lift: null } }) // from 2 m in front to 11 m
  })
  test('either end can be picked first', () => {
    const f = factory(at('a', 'SmelterMk1', 0, 0), at('b', 'ConstructorMk1', 0, 14))
    expect(planBelt(f, { building: 'b', port: 'in0' }, { building: 'a', port: 'out0' }, [])).toMatchObject({ from: { building: 'a' }, to: { building: 'b' } })
  })
  test('two outputs, the same machine and a taken port are refused', () => {
    const f = factory(at('a', 'SmelterMk1', 0, 0), at('b', 'ConstructorMk1', 0, 14))
    expect(problem(planBelt(f, { building: 'a', port: 'out0' }, { building: 'b', port: 'out0' }, []))).toContain('Both are outputs')
    expect(problem(planBelt(f, { building: 'a', port: 'out0' }, { building: 'a', port: 'in0' }, []))).toContain('different building')
    f.belts.push({ id: 'x', tier: 1, from: { building: 'a', port: 'out0' }, to: { building: 'b', port: 'in0' }, via: [] })
    expect(problem(plan(f))).toContain('already has a belt')
  })
  test('too long without a support; a waypoint fixes it', () => {
    const f = factory(at('a', 'SmelterMk1', 0, 0), at('b', 'ConstructorMk1', 0, 80))
    expect(problem(plan(f))).toContain('Too long: 75 m')
    expect(problem(plan(f, 'a', 'b', [{ levelId: 'ground', x: 0, z: 40, yOffset: 1 }]))).toBeNull()
  })
  test('gentle rises are belts, steep ones become lifts', () => {
    const near = factory(at('a', 'SmelterMk1', 0, 0), at('b', 'ConstructorMk1', 0, 20, 12))
    const far = factory(at('a', 'SmelterMk1', 0, 0), at('b', 'ConstructorMk1', 0, 44, 12))
    expect(plan(near)).toMatchObject({ lift: true, path: { lift: { from: 1, to: 13 }, problem: null } })
    expect(plan(far)).toMatchObject({ lift: false, path: { lift: null } })
  })
  test('steep but too low for a lift says so', () => {
    const f = factory(at('a', 'SmelterMk1', 0, 0), at('b', 'ConstructorMk1', 0, 8, 3))
    expect(problem(plan(f))).toContain('Too steep')
  })
  test('lifts have the game’s height limit', () => {
    const f = factory(at('a', 'SmelterMk1', 0, 0), at('b', 'ConstructorMk1', 0, 24, 60))
    expect(problem(plan(f))).toContain('Too steep')
    expect(routeBelt({ position: [0, 1, 0], heading: 0, edge: 2 }, [], [20, 61, 0], true).problem).toContain('60 m')
  })
  test('belts keep straight until clear of the machines at both ends', () => {
    const p = plan(factory(at('a', 'ConstructorMk1', 0, 0), at('b', 'StorageContainerMk1', 12, 0)))
    if ('problem' in p) throw new Error(p.problem)
    // The Constructor ends at z = 5 and its output is at 3; Storage starts at z = -5.5 with its input at -4.
    for (const [x, , z] of p.path.runs[0]!) {
      if (Math.abs(x) < 3.9 && Math.abs(z) < 4.99) expect(x).toBeCloseTo(0)
      if (Math.abs(x - 12) < 2.4 && Math.abs(z) < 5.49) expect(x).toBeCloseTo(12)
    }
  })
  test('a splitter fits right behind a machine', () => {
    expect(problem(plan(factory(at('a', 'ConstructorMk1', 0, 0), at('b', 'ConveyorAttachmentSplitter', 0, 6, 1, 90))))).toBeNull()
  })
  test('turned machines connect the way they face', () => {
    const p = plan(factory(at('a', 'SmelterMk1', 0, 0, 0, 90), at('b', 'ConstructorMk1', -14, 0, 0, 90)))
    expect(p).toMatchObject({ path: { length: 9 } }) // a quarter turn clockwise faces -x
  })
})
