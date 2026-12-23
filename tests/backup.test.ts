import { describe, expect, test } from 'vitest'
import { flowsOf } from '../src/calc/flow.ts'
import { game } from '../src/data/index.ts'
import { pathsOf } from '../src/model/belts.ts'
import { type Belt, emptyFactory, type Factory, type Placed, type Settings } from '../src/model/factory.ts'
import { portsOf } from '../src/model/ports.ts'

const PLASTIC = { recipe: 'Recipe_Plastic_C' } // 30 oil in; 20 plastic and 10 residue out
const RESIDUE = 'Desc_HeavyOilResidue_C'
const FUEL = { recipe: 'Recipe_ResidualFuel_C' } // 60 residue in, 40 fuel out

type Part = [type: string, settings?: Settings]
/** One row, 36 m apart. Links ending in `~` are pipes. */
function build(parts: Record<string, Part>, links: [from: string, to: string][]): Factory {
  const buildings = Object.entries(parts).map(([id, [type, settings]], i): Placed => ({
    id, type: `Build_${type}_C`, levelId: 'ground', x: 0, z: i * 36, yOffset: /Pipeline/.test(type) ? 1.75 : /Attachment/.test(type) ? 1 : 0, rot: 0, ...settings,
  }))
  const used = new Set<string>()
  const find = (id: string) => buildings.find((b) => b.id === id)!
  const port = (id: string, dir: 'in' | 'out', kind: string) => {
    const all = portsOf(find(id).type).filter((p) => p.kind === kind && (p.dir === dir || p.dir === 'any') && !used.has(`${id} ${p.key}`))
    const free = dir === 'out' ? all.at(-1)! : all[0]!
    used.add(`${id} ${free.key}`)
    return { building: id, port: free.key }
  }
  const belts = links.map(([a, target], i): Belt => {
    const pipe = target.endsWith('~')
    const b = target.replace('~', '')
    const kind = pipe ? 'pipe' : 'belt'
    const [p, q] = [find(a), find(b)]
    const steps = Math.floor(Math.abs(p.z - q.z) / 37) + (q.z < p.z ? 1 : 0) // going back needs room to turn
    const via = Array.from({ length: steps }, (_, k) => ({ levelId: 'ground', x: 16 + i * 3, z: p.z + ((q.z - p.z) * (k + 1)) / (steps + 1), yOffset: pipe ? 1.75 : 1 }))
    return { id: `${a}>${b}`, tier: pipe ? 2 : 3, from: port(a, 'out', kind), to: port(b, 'in', kind), via, ...(pipe && { pipe: true as const }) }
  })
  const factory = { ...emptyFactory(), buildings, belts }
  expect([...pathsOf(factory)].filter(([, p]) => p.problem).map(([id, p]) => `${id}: ${p.problem}`)).toEqual([])
  return factory
}
const at = (f: Factory, id: string) => flowsOf(f).machines.get(id)
const BOX: Part = ['StorageContainerMk1']

test('recipes make at most one solid and one fluid', () => {
  for (const r of Object.values(game.recipes)) {
    const solids = Object.keys(r.products).filter((i) => game.items[i]!.form === 'solid').length
    if (r.machine) expect([solids <= 1, Object.keys(r.products).length - solids <= 1]).toEqual([true, true])
  }
})

describe('a by-product with nowhere to go', () => {
  test('stops the refinery, and with it the plastic', () => {
    const f = build({ r: ['OilRefinery', PLASTIC], box: BOX }, [['r', 'box']])
    expect(flowsOf(f).backed).toEqual(['r'])
    expect(at(f, 'r')).toMatchObject({ speed: 0, stuck: RESIDUE })
    expect(flowsOf(f).belts.get('r>box')!.total).toBe(0)
    expect(flowsOf(f).starved).toEqual([]) // nothing is missing; it is stuck
  })
  test('is fine once something uses it', () => {
    const f = build({ r: ['OilRefinery', { ...PLASTIC, clock: 120 }], box: BOX, fuel: ['OilRefinery', { ...FUEL, clock: 20 }] }, [['r', 'box'], ['r', 'fuel~']])
    expect(flowsOf(f)).toMatchObject({ backed: [], starved: [] })
    expect(flowsOf(f).belts.get('r>box')!.total).toBeCloseTo(24)
  })
  test('slows it when only part is used', () => {
    const f = build({ r: ['OilRefinery', PLASTIC], box: BOX, fuel: ['OilRefinery', { ...FUEL, clock: 10 }] }, [['r', 'box'], ['r', 'fuel~']])
    expect(at(f, 'r')!.stuck).toBe(RESIDUE)
    expect(at(f, 'r')!.speed).toBeCloseTo(0.6) // 6 of 10
    expect(flowsOf(f).belts.get('r>box')!.total).toBeCloseTo(12)
  })
  test('a tank only helps until it is full', () => {
    const f = build({ r: ['OilRefinery', PLASTIC], box: BOX, tank: ['PipeStorageTank'] }, [['r', 'box'], ['r', 'tank~']])
    expect(at(f, 'r')).toMatchObject({ speed: 0, stuck: RESIDUE })
  })
  test('two refineries share what gets away', () => {
    const f = build(
      { a: ['OilRefinery', PLASTIC], j: ['PipelineJunction_Cross'], b: ['OilRefinery', PLASTIC], fuel: ['OilRefinery', { ...FUEL, clock: 20 }], one: BOX, two: BOX },
      [['a', 'j~'], ['b', 'j~'], ['j', 'fuel~'], ['a', 'one'], ['b', 'two']],
    )
    for (const id of ['a', 'b']) expect(at(f, id)!.speed).toBeCloseTo(0.6, 1) // 12 of 20
  })
  test('solids count too, also when they meet at a merger', () => {
    const fuel = { recipe: 'Recipe_LiquidFuel_C' } // 40 fuel and 30 resin
    const parts: Record<string, Part> = {
      a: ['OilRefinery', fuel], b: ['OilRefinery', fuel], join: ['ConveyorAttachmentMerger'],
      use: ['OilRefinery', { recipe: 'Recipe_ResidualPlastic_C', clock: 50 }], // 30 resin
      g1: ['GeneratorFuel', { fuel: 'Desc_LiquidFuel_C', clock: 200 }], g2: ['GeneratorFuel', { fuel: 'Desc_LiquidFuel_C', clock: 200 }],
    }
    const f = build(parts, [['a', 'join'], ['b', 'join'], ['join', 'use'], ['a', 'g1~'], ['b', 'g2~']])
    for (const id of ['a', 'b']) {
      expect(at(f, id)!.stuck).toBe('Desc_PolymerResin_C')
      expect(at(f, id)!.speed).toBeCloseTo(0.5, 1)
    }
  })
  test('a reactor stops when its waste piles up', () => {
    const rods = { fuel: 'Desc_NuclearFuelRod_C' }
    const parts: Record<string, Part> = { rods: BOX, plant: ['GeneratorNuclear', rods], waste: BOX }
    const alone = build(parts, [['rods', 'plant']])
    expect(at(alone, 'plant')).toMatchObject({ speed: 0, stuck: 'Desc_NuclearWaste_C' })
    expect(flowsOf(build(parts, [['rods', 'plant'], ['plant', 'waste']])).backed).toEqual([])
  })
})

describe('no false alarms', () => {
  test('one product waiting for customers', () => {
    const f = build({ r: ['SmelterMk1', { recipe: 'Recipe_IngotIron_C' }], c: ['ConstructorMk1', { recipe: 'Recipe_IronPlate_C', clock: 20 }] }, [['r', 'c']])
    expect(flowsOf(f).backed).toEqual([])
  })
  test('nothing leads out yet', () => {
    const f = build({ oil: ['OilPump'], r: ['OilRefinery', PLASTIC] }, [['oil', 'r~']])
    expect(flowsOf(f).backed).toEqual([])
  })
  test('the by-product goes to a machine that is not set up', () => {
    const f = build({ r: ['OilRefinery', PLASTIC], box: BOX, next: ['OilRefinery'] }, [['r', 'box'], ['r', 'next~']])
    expect(flowsOf(f).backed).toEqual([])
  })
  test('water recycled into a line that also gets fresh water', () => {
    // Scrap gives 120 m³ of water back; the solution takes 180, topped up by an extractor.
    const f = build(
      { well: ['WaterPump'], j: ['PipelineJunction_Cross'], sol: ['OilRefinery', { recipe: 'Recipe_AluminaSolution_C' }], scrap: ['OilRefinery', { recipe: 'Recipe_AluminumScrap_C', clock: 50 }], silica: BOX, box: BOX },
      [['well', 'j~'], ['scrap', 'j~'], ['j', 'sol~'], ['sol', 'scrap~'], ['scrap', 'box'], ['sol', 'silica']],
    )
    expect(flowsOf(f).backed).toEqual([])
    expect(flowsOf(f).pipes.get('scrap>j')!.rate).toBeCloseTo(60)
    expect(flowsOf(f).pipes.get('well>j')!.rate).toBeCloseTo(120)
  })
})
