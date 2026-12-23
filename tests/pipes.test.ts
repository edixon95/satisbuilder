import { beforeEach, describe, expect, test } from 'vitest'
import { flowsOf } from '../src/calc/flow.ts'
import { materialsOf } from '../src/calc/materials.ts'
import { capacityOf, pathsOf, planBelt } from '../src/model/belts.ts'
import { type Belt, emptyFactory, type Factory, type Placed, type Settings, type Tier } from '../src/model/factory.ts'
import { parseFactory, toFile } from '../src/model/file.ts'
import { portsOf } from '../src/model/ports.ts'
import { usePlanner } from '../src/model/store.ts'

const WATER = 'Desc_Water_C'
const COAL = { fuel: 'Desc_Coal_C' } // 45 m³ of water per minute
const PUMP = 'WaterPump' // 120 m³ per minute

type Part = [type: string, up?: number, settings?: Settings]
/** Everything in one row, 34 m apart, so any pipe between neighbours fits. */
function build(parts: Record<string, Part>, links: [from: string, to: string, tier?: Tier][], more: Partial<Factory> = {}): Factory {
  const buildings = Object.entries(parts).map(([id, [type, up = 0, settings]], i): Placed => ({
    id, type: `Build_${type}_C`, levelId: 'ground', x: 0, z: i * 34, yOffset: up, rot: 0, ...settings,
  }))
  const used = new Set<string>()
  const port = (id: string, dir: 'in' | 'out') => {
    const all = portsOf(buildings.find((b) => b.id === id)!.type)
    const free = (dir === 'out' ? [...all].reverse() : all).find((p) => p.kind === 'pipe' && (p.dir === dir || p.dir === 'any') && !used.has(`${id} ${p.key}`))!
    used.add(`${id} ${free.key}`)
    return { building: id, port: free.key }
  }
  const belts = links.map(([a, b, tier = 1]): Belt => {
    const [from, to] = [port(a, 'out'), port(b, 'in')]
    const up = (id: string) => buildings.find((x) => x.id === id)!.yOffset
    // Corners half way keep each piece short, whatever the distance.
    const [p, q] = [a, b].map((id) => buildings.find((x) => x.id === id)!)
    const steps = Math.floor(Math.abs(p!.z - q!.z) / 41)
    const via = Array.from({ length: steps }, (_, i) => ({ levelId: 'ground', x: 14, z: p!.z + ((q!.z - p!.z) * (i + 1)) / (steps + 1), yOffset: Math.max(up(a), up(b)) + 1.75 }))
    return { id: `${a}>${b}`, tier, from, to, via, pipe: true, ...(up(a) !== up(b) && { lift: true as const }) }
  })
  const factory = { ...emptyFactory(), buildings, belts, ...more }
  expect([...pathsOf(factory)].filter(([, p]) => p.problem).map(([id, p]) => `${id}: ${p.problem}`)).toEqual([])
  return factory
}
const pipe = (f: Factory, id: string) => flowsOf(f).pipes.get(id)!
const speed = (f: Factory, id: string) => Math.round((flowsOf(f).machines.get(id)?.speed ?? NaN) * 100)

test('capacities come from the game', () => {
  expect([capacityOf(1, true), capacityOf(2, true)]).toEqual([300, 600])
})

describe('flow', () => {
  test('water to a coal generator', () => {
    const f = build({ pump: [PUMP], gen: ['GeneratorCoal', 0, COAL] }, [['pump', 'gen']])
    expect(pipe(f, 'pump>gen')).toMatchObject({ fluid: WATER, rate: 45, reverse: false, full: false, wrong: null, tooHigh: null })
    expect(flowsOf(f).starved).toEqual([])
  })

  test('a shortage is shared evenly', () => {
    const f = build(
      { pump: [PUMP], j: ['PipelineJunction_Cross', 1.75], a: ['GeneratorCoal', 0, COAL], b: ['GeneratorCoal', 0, COAL], j2: ['PipelineJunction_Cross', 1.75], c: ['GeneratorCoal', 0, COAL] },
      [['pump', 'j'], ['j', 'a'], ['j', 'b'], ['j', 'j2'], ['j2', 'c']],
    )
    // 120 for three that want 45 each
    for (const id of ['a', 'b', 'c']) expect(Math.abs(speed(f, id) - 89)).toBeLessThanOrEqual(3)
    expect(pipe(f, 'pump>j').rate).toBeCloseTo(120)
    expect(flowsOf(f).full).toEqual([]) // the supply is short, not the pipe
  })

  test('a full pipe is found, and Mk.2 fixes it', () => {
    const parts: Record<string, Part> = {
      a: ['OilPump', 0, { purity: 'pure', clock: 200 }], j: ['PipelineJunction_Cross', 1.75],
      r1: ['OilRefinery', 0, { recipe: 'Recipe_Plastic_C', clock: 250 }], r2: ['OilRefinery', 0, { recipe: 'Recipe_Plastic_C', clock: 250 }], r3: ['OilRefinery', 0, { recipe: 'Recipe_Plastic_C', clock: 250 }],
    }
    const links = (tier: Tier): Parameters<typeof build>[1] => [['a', 'j', tier], ['j', 'r1'], ['j', 'r2'], ['j', 'r3']]
    const slow = build(parts, links(1)) // 480 to give, 225 wanted: fits
    expect(flowsOf(slow).full).toEqual([])
    const hungry = { ...slow, buildings: slow.buildings.map((b) => (b.id === 'r1' ? { ...b, recipe: 'Recipe_LiquidFuel_C' } : b)) }
    expect(pipe(hungry, 'a>j').rate).toBeCloseTo(300) // 150 + 75 + 75, exactly full, and enough
    expect(flowsOf(hungry).full).toEqual([])
    const more = { ...slow, buildings: slow.buildings.map((b) => (b.id[0] === 'r' ? { ...b, recipe: 'Recipe_LiquidFuel_C' } : b)) }
    expect(flowsOf(more).full).toEqual(['a>j'])
    const fast = { ...more, belts: more.belts.map((b) => ({ ...b, tier: 2 as Tier })) }
    expect(flowsOf(fast)).toMatchObject({ full: [], starved: [] })
  })

  test('tanks pass fluid on, and count as full when nobody fills them', () => {
    const through = build({ pump: [PUMP], tank: ['PipeStorageTank'], gen: ['GeneratorCoal', 0, COAL] }, [['pump', 'tank'], ['tank', 'gen']])
    expect(pipe(through, 'pump>tank').rate).toBeCloseTo(45)
    const alone = build({ tank: ['PipeStorageTank'], gen: ['GeneratorCoal', 0, COAL] }, [['tank', 'gen']])
    expect(pipe(alone, 'tank>gen')).toMatchObject({ fluid: WATER, rate: 45 })
  })

  test('two pipes into one machine do not count double', () => {
    const f = build(
      { pump: [PUMP, 0, { clock: 12.5 }], j: ['PipelineJunction_Cross', 1.75], mix: ['Blender', 0, { recipe: 'Recipe_CoolingSystem_C' }] },
      [['pump', 'j'], ['j', 'mix'], ['j', 'mix']],
    )
    const { speed: at, missing } = flowsOf(f).machines.get('mix')!
    expect(at).toBe(0) // it needs nitrogen as well
    expect(missing[WATER]).toBeCloseTo(15) // 15 of the 30 it wants
  })

  test('mixing fluids, and the wrong fluid', () => {
    const mixed = build(
      { water: [PUMP], j: ['PipelineJunction_Cross', 1.75], oil: ['OilPump'], gen: ['GeneratorCoal', 0, COAL] },
      [['water', 'j'], ['oil', 'j'], ['j', 'gen']],
    )
    expect(flowsOf(mixed).wrong).toHaveLength(3)
    expect(speed(mixed, 'gen')).toBe(0)
    const wrong = build({ oil: ['OilPump'], gen: ['GeneratorCoal', 0, COAL] }, [['oil', 'gen']])
    expect(pipe(wrong, 'oil>gen').wrong).toMatch(/Crude Oil/)
    expect(speed(wrong, 'gen')).toBe(0)
  })

  test('nothing said about a machine that is not set up', () => {
    const f = build({ pump: [PUMP], blank: ['OilRefinery'] }, [['pump', 'blank']])
    expect(flowsOf(f)).toMatchObject({ wrong: [], starved: [], full: [] })
  })
})

describe('height', () => {
  test('10 m from a machine is fine, more needs a pump', () => {
    const at = (up: number) => build({ pump: [PUMP], gen: ['GeneratorCoal', up, COAL] }, [['pump', 'gen']])
    expect(speed(at(8), 'gen')).toBe(100)
    const high = at(16)
    expect(speed(high, 'gen')).toBe(0)
    expect(pipe(high, 'pump>gen').tooHigh).toBeCloseTo(7.75) // the port is at 17.75, and water gets to 10
  })
  test('pumps start afresh instead of adding up', () => {
    const at = (up: number, type = 'PipelinePump') =>
      build({ water: [PUMP], p: [type, 1.75], gen: ['GeneratorCoal', up, COAL] }, [['water', 'p'], ['p', 'gen']])
    expect(speed(at(18), 'gen')).toBe(100)
    expect(speed(at(24), 'gen')).toBe(0)
    expect(speed(at(24, 'PipelinePumpMk2'), 'gen')).toBe(100)
    const two = build({ water: [PUMP], p: ['PipelinePump', 1.75], q: ['PipelinePump', 1.75], gen: ['GeneratorCoal', 24, COAL] }, [['water', 'p'], ['p', 'q'], ['q', 'gen']])
    expect(speed(two, 'gen')).toBe(0)
  })
  test('a pump the wrong way round lets nothing through', () => {
    const f = build({ water: [PUMP], p: ['PipelinePump', 1.75], gen: ['GeneratorCoal', 0, COAL] }, [['water', 'p'], ['p', 'gen']])
    const flip = (key: string) => (key === 'pipe-in0' ? 'pipe-out0' : 'pipe-in0')
    f.belts = f.belts.map((b) => ({
      ...b,
      from: b.from.building === 'p' ? { ...b.from, port: flip(b.from.port) } : b.from,
      to: b.to.building === 'p' ? { ...b.to, port: flip(b.to.port) } : b.to,
    }))
    expect(speed({ ...f }, 'gen')).toBe(0)
  })
  test('a pump on a dead grid does not lift', () => {
    const f = build({ water: [PUMP], p: ['PipelinePump', 1.75], gen: ['GeneratorCoal', 14, COAL], pole: ['PowerPoleMk1'] }, [['water', 'p'], ['p', 'gen']])
    expect(speed(f, 'gen')).toBe(100)
    expect(speed({ ...f, wires: [{ id: 'w', a: 'p', b: 'pole' }] }, 'gen')).toBe(0)
  })
  test('gas climbs anywhere', () => {
    const f = build(
      { gas: ['FrackingExtractor', 0, { resource: 'Desc_NitrogenGas_C' }], b: ['Packager', 40, { recipe: 'Recipe_PackagedNitrogen_C' }] },
      [['gas', 'b']],
    )
    expect(flowsOf(f).tooHigh).toEqual([])
    expect(pipe(f, 'gas>b').rate).toBeGreaterThan(0)
  })
})

test('a refinery short of water also sends less plastic down its belt', () => {
  const f = build(
    { well: [PUMP, 0, { clock: 10 }], r: ['OilRefinery', 0, { recipe: 'Recipe_ResidualPlastic_C' }], box: ['StorageContainerMk1'] },
    [['well', 'r']],
  )
  f.belts = [...f.belts, { id: 'out', tier: 1, from: { building: 'r', port: 'out0' }, to: { building: 'box', port: 'in0' }, via: [] }]
  const g = { ...f }
  expect(speed(g, 'r')).toBe(60) // 12 of the 20 it wants
  expect(flowsOf(g).belts.get('out')!.items.Desc_Plastic_C).toBeCloseTo(12)
})

describe('laying pipes', () => {
  const planner = () => usePlanner.getState()
  const factory = () => planner().factory
  beforeEach(() => usePlanner.setState(usePlanner.getInitialState(), true))
  const place = (type: string, x: number, z: number, surface = 0) => {
    planner().startPlacing(`Build_${type}_C`)
    planner().setCursor({ x, z, surface })
    planner().drop()
    planner().cancel()
    return factory().buildings.at(-1)!
  }

  test('connect, save, copy and delete', () => {
    const [pump, tank] = [place(PUMP, 0, 0), place('PipeStorageTank', 0, 40)]
    planner().startBelting(true)
    planner().setBeltTier(2)
    planner().beltTo({ building: tank.id, port: 'pipe-any0' })
    planner().beltTo({ building: pump.id, port: 'pipe-out0' })
    expect(factory().belts[0]).toMatchObject({ pipe: true, tier: 2, from: { building: pump.id }, to: { building: tank.id } })
    expect(planner().belting).toMatchObject({ pipe: true, from: null }) // ready for the next one
    expect(planner().beltTier).toBe(1)
    planner().cancel()
    expect(parseFactory(toFile(factory()))).toEqual(factory())
    planner().selectAll()
    planner().startCopying()
    planner().setCursor({ x: 60, z: 0, surface: 0 })
    planner().drop()
    planner().cancel()
    expect(factory().belts.map((b) => b.pipe)).toEqual([true, true])
    const file = JSON.parse(toFile(factory()))
    file.belts[0].tier = 3
    expect(() => parseFactory(JSON.stringify(file))).toThrow(/belt 1/)
  })
  test('belts and pipes do not mix', () => {
    const [r, box] = [place('OilRefinery', 0, 0), place('StorageContainerMk1', 0, 30)]
    const plan = planBelt(factory(), { building: r.id, port: 'pipe-out0' }, { building: box.id, port: 'in0' }, [])
    expect(plan).toMatchObject({ problem: expect.stringContaining('belt port') })
  })
  test('pipes go straight up where a belt would be too steep', () => {
    const [low, high] = [place('PipeStorageTank', 0, 0), place('PipeStorageTank', 0, 14, 30)]
    const plan = planBelt(factory(), { building: low.id, port: 'pipe-any1' }, { building: high.id, port: 'pipe-any0' }, [])
    expect(plan).toMatchObject({ lift: true, path: { problem: null, lift: { from: 1.75, to: 31.75 } } })
  })
  test('cost a Copper Sheet per 2 m', () => {
    const f = build({ a: ['PipeStorageTank'], b: ['PipeStorageTank'] }, [['a', 'b']])
    const sheets = (x: Factory) => materialsOf(x).parts.Desc_CopperSheet_C!
    expect(sheets(f) - sheets({ ...f, belts: [] })).toBe(16) // 32 m
  })
})
