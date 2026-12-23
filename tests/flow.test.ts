import { beforeEach, describe, expect, test } from 'vitest'
import { fill, flowsOf } from '../src/calc/flow.ts'
import { pathsOf } from '../src/model/belts.ts'
import { emptyFactory, type Belt, type Factory, type Placed, type Settings, type Tier } from '../src/model/factory.ts'
import { parseFactory, toFile } from '../src/model/file.ts'
import { usePlanner } from '../src/model/store.ts'

const ORE = 'Desc_OreIron_C'
const INGOT = 'Desc_IronIngot_C'
const INGOTS = { recipe: 'Recipe_IngotIron_C' } // 30 in, 30 out
const PLATES = { recipe: 'Recipe_IronPlate_C' } // 30 in, 20 out

/** Buildings far enough apart that any belt between them is fine; positions do not affect flow. */
function build(parts: Record<string, [type: string, settings?: Settings]>, links: [from: string, to: string, tier?: Tier][]): Factory {
  const names = Object.keys(parts)
  const buildings = names.map((id, i): Placed => ({
    id, type: `Build_${parts[id]![0]}_C`, levelId: 'ground', x: (i % 4) * 16, z: Math.floor(i / 4) * 30, yOffset: 0, rot: 0, ...parts[id]![1],
  }))
  const used: Record<string, number> = {}
  const port = (id: string, dir: 'in' | 'out') => {
    const [name, fixed] = id.split('.')
    const n = fixed ? Number(fixed) : (used[name! + dir] = (used[name! + dir] ?? -1) + 1)
    return { building: name!, port: `${dir}${n}` }
  }
  const belts = links.map(([a, b, tier = 1]): Belt => ({ id: `${a}>${b}`, tier, from: port(a, 'out'), to: port(b, 'in'), via: [] }))
  const factory = { ...emptyFactory(), buildings, belts }
  // Names the reason, should a layout here not be buildable.
  expect([...pathsOf(factory)].filter(([, p]) => p.problem).map(([id, p]) => `${id}: ${p.problem}`)).toEqual([])
  return factory
}
const rate = (f: Factory, belt: string) => Math.round((flowsOf(f).belts.get(belt)?.total ?? NaN) * 1000) / 1000

test('sharing passes on what one side cannot take', () => {
  expect(fill(90, [10, 100, 100])).toEqual([10, 40, 40])
  expect(fill(30, [100, 100])).toEqual([15, 15])
  expect(fill(500, [10, 20])).toEqual([10, 20])
})

describe('flow', () => {
  test('miner to smelter to constructor to storage', () => {
    const f = build(
      { miner: ['MinerMk1', { resource: ORE }], smelter: ['SmelterMk1', INGOTS], maker: ['ConstructorMk1', PLATES], box: ['StorageContainerMk1'] },
      [['miner', 'smelter'], ['smelter', 'maker'], ['maker', 'box']],
    )
    expect([rate(f, 'miner>smelter'), rate(f, 'smelter>maker'), rate(f, 'maker>box')]).toEqual([30, 30, 20])
    expect(flowsOf(f)).toMatchObject({ slow: [], jammed: [], starved: [], broken: [] })
  })

  test('a starved machine slows everything after it', () => {
    const f = build(
      { miner: ['MinerMk1', { resource: ORE, purity: 'impure', clock: 50 }], smelter: ['SmelterMk1', INGOTS], maker: ['ConstructorMk1', PLATES], box: ['StorageContainerMk1'] },
      [['miner', 'smelter'], ['smelter', 'maker'], ['maker', 'box']],
    )
    expect(rate(f, 'maker>box')).toBe(10)
    expect(flowsOf(f).machines.get('smelter')).toEqual({ speed: 0.5, missing: { [ORE]: 15 } })
    expect(flowsOf(f).starved).toEqual(['smelter', 'maker'])
  })

  test('a slow belt is spotted, and a faster one fixes it', () => {
    const parts: Parameters<typeof build>[0] = {
      miner: ['MinerMk3', { resource: ORE }], split: ['ConveyorAttachmentSplitter'],
      a: ['SmelterMk1', { ...INGOTS, clock: 200 }], b: ['SmelterMk1', { ...INGOTS, clock: 200 }],
    }
    const links = (tier: Tier): Parameters<typeof build>[1] => [['miner', 'split', tier], ['split', 'a'], ['split', 'b']]
    const slow = build(parts, links(1))
    expect(flowsOf(slow).slow).toEqual(['miner>split'])
    expect(flowsOf(slow).belts.get('miner>split')).toMatchObject({ total: 60, wanted: 120 })
    expect(flowsOf(slow).starved).toEqual(['a', 'b'])
    const fast = build(parts, links(2))
    expect(flowsOf(fast)).toMatchObject({ slow: [], starved: [] })
  })

  test('a row of splitters fills every machine, though the first gets an equal share', () => {
    const f = build(
      { miner: ['MinerMk2', { resource: ORE }], s1: ['ConveyorAttachmentSplitter'], s2: ['ConveyorAttachmentSplitter'],
        a: ['SmelterMk1', INGOTS], b: ['SmelterMk1', INGOTS], c: ['SmelterMk1', INGOTS], d: ['SmelterMk1', INGOTS] },
      [['miner', 's1', 2], ['s1', 'a'], ['s1', 's2', 2], ['s1', 'b'], ['s2', 'c'], ['s2', 'd']],
    )
    expect(rate(f, 's1>s2')).toBe(60)
    expect(flowsOf(f).starved).toEqual([])
  })

  test('mergers join belts, up to the limit of the one leading out', () => {
    const f = build(
      { a: ['MinerMk1', { resource: ORE }], b: ['MinerMk1', { resource: ORE }], join: ['ConveyorAttachmentMerger'], box: ['StorageContainerMk1'] },
      [['a', 'join'], ['b', 'join'], ['join', 'box']],
    )
    expect(rate(f, 'join>box')).toBe(60)
    expect(flowsOf(f).slow).toEqual(['join>box'])
  })

  test('the wrong item jams a belt, but unfinished machines are not blamed', () => {
    const f = build(
      { miner: ['MinerMk1', { resource: ORE }], maker: ['ConstructorMk1', PLATES], other: ['MinerMk1', { resource: ORE }], blank: ['ConstructorMk1'] },
      [['miner', 'maker'], ['other', 'blank']],
    )
    expect(flowsOf(f).jammed).toEqual(['miner>maker'])
    expect(flowsOf(f).belts.get('miner>maker')!.jammed).toEqual([ORE])
    expect(flowsOf(f).machines.get('maker')!.speed).toBe(0)
  })

  test('storage passes on what it was given, even where nothing can use it', () => {
    const f = build(
      { miner: ['MinerMk1', { resource: ORE }], box: ['StorageContainerMk1'], maker: ['ConstructorMk1', PLATES] },
      [['miner', 'box'], ['box', 'maker']],
    )
    expect(flowsOf(f).jammed).toEqual(['box>maker'])
    expect(rate(f, 'miner>box')).toBe(60)
  })

  test('storage nobody fills hands out what is needed', () => {
    const f = build({ box: ['StorageContainerMk1'], maker: ['ConstructorMk1', PLATES] }, [['box', 'maker']])
    expect(flowsOf(f).belts.get('box>maker')!.items).toEqual({ [INGOT]: 30 })
  })

  test('assemblers need both ingredients', () => {
    const recipe = 'Recipe_IronPlateReinforced_C'
    const f = build({ plates: ['ConstructorMk1', PLATES], maker: ['AssemblerMk1', { recipe }] }, [['plates', 'maker']])
    expect(flowsOf(f).machines.get('maker')).toMatchObject({ speed: 0, missing: { Desc_IronScrew_C: 60 } })
  })

  test('a loop of belts settles instead of running away', () => {
    const f = build(
      { miner: ['MinerMk1', { resource: ORE }], join: ['ConveyorAttachmentMerger'], split: ['ConveyorAttachmentSplitter'], smelter: ['SmelterMk1', INGOTS] },
      [['miner', 'join'], ['join', 'split'], ['split', 'join'], ['split', 'smelter']],
    )
    expect(rate(f, 'split>smelter')).toBe(30)
    expect(flowsOf(f).starved).toEqual([])
  })
})

describe('belts in the planner', () => {
  const planner = () => usePlanner.getState()
  const factory = () => planner().factory
  beforeEach(() => usePlanner.setState(usePlanner.getInitialState(), true))

  function place(type: string, x: number, z: number, above = 0): string {
    const level = factory().levels.find((l) => l.id === planner().activeLevel)!
    planner().startPlacing(`Build_${type}_C`)
    planner().setCursor({ x, z, surface: level.elevation + above })
    planner().drop()
    planner().cancel()
    return factory().buildings.at(-1)!.id
  }
  function belt(a: string, b: string) {
    planner().startBelting()
    planner().beltTo({ building: a, port: 'out0' })
    planner().beltTo({ building: b, port: 'in0' })
    planner().cancel()
  }
  const problems = () => flowsOf(factory()).broken.length

  test('miner to storage across two levels, surviving a move', () => {
    const [miner, smelter] = [place('MinerMk1', 0, 0), place('SmelterMk1', 0, 20)]
    planner().addLevel()
    planner().setElevation(planner().activeLevel, 20)
    const [maker, box] = [place('ConstructorMk1', 0, 40), place('StorageContainerMk1', 0, 56)]
    belt(miner, smelter)
    belt(smelter, maker)
    belt(maker, box)
    planner().configure([miner], { resource: ORE })
    planner().configure([smelter], INGOTS)
    planner().configure([maker], PLATES)
    expect(factory().belts.map((b) => b.lift ?? false)).toEqual([false, true, false])
    expect(flowsOf(factory()).belts.get(factory().belts[2]!.id)!.items).toEqual({ Desc_IronPlate_C: 20 })

    planner().select(maker)
    planner().startMoving()
    planner().setCursor({ x: 6, z: 38, surface: 20 })
    planner().drop()
    expect(factory().belts).toHaveLength(3)
    expect(problems()).toBe(0)
    expect(parseFactory(toFile(factory()))).toEqual(factory())
  })

  test('corners, stepping back with cancel, and undo', () => {
    const [a, b] = [place('SmelterMk1', 0, 0), place('ConstructorMk1', 30, 40)]
    planner().startBelting()
    planner().beltTo({ building: a, port: 'out0' })
    planner().aimBelt(null, { x: 0.2, z: 19.8, surface: 0 })
    planner().addCorner()
    planner().addCorner()
    planner().cancel()
    expect(planner().belting!.via).toEqual([{ levelId: 'ground', x: 0, z: 20, yOffset: 1 }])
    planner().beltTo({ building: b, port: 'in0' })
    expect(factory().belts[0]!.via).toHaveLength(1)
    planner().undo()
    expect(factory().belts).toEqual([])
  })

  test('copying and turning a line takes its belts and corners along', () => {
    const [a, b] = [place('SmelterMk1', 0, 0), place('ConstructorMk1', 10, 30)]
    planner().startBelting()
    planner().beltTo({ building: a, port: 'out0' })
    planner().aimBelt(null, { x: 0, z: 12, surface: 0 })
    planner().addCorner()
    planner().beltTo({ building: b, port: 'in0' })
    planner().cancel()
    planner().selectAll()
    planner().startCopying()
    planner().rotate()
    planner().setCursor({ x: 80, z: 0, surface: 0 })
    planner().drop()
    planner().cancel()
    const copy = factory().belts[1]!
    expect(copy.via).toEqual([{ levelId: 'ground', x: 68, z: 0, yOffset: 1 }])
    expect(factory().belts[0]!.via[0]!.z).toBe(12)
    expect(problems()).toBe(0)

    planner().selectAll()
    for (let i = 0; i < 4; i++) planner().rotate()
    expect(factory().belts[1]!.via).toEqual(copy.via)
    expect(problems()).toBe(0)
  })

  test('moving a group shifts its corners; moving one end leaves them', () => {
    const [a, b] = [place('SmelterMk1', 0, 0), place('ConstructorMk1', 10, 30)]
    planner().startBelting()
    planner().beltTo({ building: a, port: 'out0' })
    planner().aimBelt(null, { x: 0, z: 12, surface: 0 })
    planner().addCorner()
    planner().beltTo({ building: b, port: 'in0' })
    planner().cancel()
    const move = (ids: string[], x: number) => {
      usePlanner.setState({ selection: ids })
      planner().startMoving()
      planner().setCursor({ x, z: 0, surface: 0 })
      planner().drop()
    }
    move([a, b], 100)
    expect(factory().belts[0]!.via[0]).toMatchObject({ x: 100, z: 12 })
    move([a], 104)
    expect(factory().belts[0]!.via[0]).toMatchObject({ x: 100, z: 12 })
  })

  test('deleting buildings, levels and belts', () => {
    const [a, b] = [place('SmelterMk1', 0, 0), place('ConstructorMk1', 0, 20)]
    belt(a, b)
    planner().selectBelt(factory().belts[0]!.id)
    planner().changeBelts(planner().selectedBelts, { tier: 3 })
    expect(factory().belts[0]!.tier).toBe(3)
    planner().remove()
    expect([factory().belts.length, factory().buildings.length]).toEqual([0, 2])
    planner().undo()
    planner().select(a)
    expect(planner().selectedBelts).toEqual([])
    planner().remove()
    expect(factory().belts).toEqual([])
  })

  test('files refuse belts that share a port or lead nowhere', () => {
    belt(place('SmelterMk1', 0, 0), place('ConstructorMk1', 0, 20))
    const file = JSON.parse(toFile(factory()))
    file.belts.push({ ...file.belts[0], id: 'other' })
    expect(() => parseFactory(JSON.stringify(file))).toThrow(/two belts on one port/)
    file.belts.pop()
    file.belts[0].to.building = 'gone'
    expect(() => parseFactory(JSON.stringify(file))).toThrow(/belt 1/)
  })
})
