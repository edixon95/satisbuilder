import { beforeEach, describe, expect, test } from 'vitest'
import type { Deposit, Mountain } from '../src/model/factory.ts'
import { parseFactory, toFile } from '../src/model/file.ts'
import { depositName, depositTypes, depositUnder, fits, siteHint } from '../src/model/land.ts'
import { flowOf } from '../src/model/machine.ts'
import { usePlanner } from '../src/model/store.ts'

const planner = () => usePlanner.getState()
const factory = () => planner().factory
beforeEach(() => usePlanner.setState(usePlanner.getInitialState(), true))

function deposit(type: string, x: number, z: number, y = 0): Deposit {
  planner().startLanding({ kind: 'deposit', type })
  planner().setCursor({ x, z, surface: y })
  planner().placeDeposit()
  planner().cancel()
  return factory().land.at(-1) as Deposit
}
function place(type: string, x: number, z: number, surface = 0) {
  planner().startPlacing(`Build_${type}_C`)
  planner().setCursor({ x, z, surface })
  planner().drop()
  planner().cancel()
  return factory().buildings.at(-1)!
}
const hill: Mountain = { id: 'hill', kind: 'mountain', x: 0, y: 0, z: 0, width: 40, depth: 60, height: 20 }

test('every deposit has a name and a machine that works it', () => {
  expect(depositTypes).toHaveLength(15) // 10 ores, oil, 3 wells, geyser
  expect(depositTypes.map(depositName)).toEqual(expect.arrayContaining(['Iron Ore', 'Crude Oil', 'Nitrogen Gas well', 'Geyser']))
  expect(fits('Build_MinerMk2_C', 'Desc_OreIron_C')).toBe(true)
  expect(fits('Build_MinerMk2_C', 'Desc_LiquidOil_C')).toBe(false)
  expect(fits('Build_OilPump_C', 'Desc_LiquidOil_C')).toBe(true)
  expect(fits('Build_OilPump_C', 'well:Desc_LiquidOil_C')).toBe(false)
  expect(fits('Build_FrackingExtractor_C', 'well:Desc_LiquidOil_C')).toBe(true)
  expect(fits('Build_GeneratorGeoThermal_C', 'geyser')).toBe(true)
  expect(fits('Build_ConstructorMk1_C', 'Desc_OreIron_C')).toBe(false)
})

describe('machines on deposits', () => {
  test('a miner jumps onto a deposit nearby and knows what it mines', () => {
    const iron = deposit('Desc_OreIron_C', 10, 10)
    planner().changeLand(iron.id, { purity: 'pure' })
    const miner = place('MinerMk1', 13, 12)
    expect(miner).toMatchObject({ x: 10, z: 10, yOffset: 0, resource: 'Desc_OreIron_C', purity: 'pure' })
    expect(flowOf(miner)!.makes).toEqual({ Desc_OreIron_C: 120 })
    expect(depositUnder(miner, factory())?.id).toBe(iron.id)
  })
  test('not onto the wrong kind, one far away, or one on another height', () => {
    deposit('Desc_LiquidOil_C', 0, 0)
    deposit('Desc_OreIron_C', 40, 0)
    deposit('Desc_OreIron_C', 80, 0, 20)
    expect(place('MinerMk1', 2, 0)).toMatchObject({ x: 2 })
    expect(place('MinerMk1', 30, 0)).toMatchObject({ x: 30 })
    expect(place('MinerMk1', 82, 0)).toMatchObject({ x: 82 })
    expect(place('MinerMk1', 82, 30, 20)).toMatchObject({ x: 82, yOffset: 20 })
  })
  test('changing the deposit changes its miner; undo puts both back', () => {
    const iron = deposit('Desc_OreIron_C', 0, 0)
    place('MinerMk1', 1, 1)
    planner().changeLand(iron.id, { type: 'Desc_Coal_C', purity: 'impure' })
    expect(factory().buildings[0]).toMatchObject({ resource: 'Desc_Coal_C', purity: 'impure' })
    planner().undo()
    expect(factory().buildings[0]).toMatchObject({ resource: 'Desc_OreIron_C' })
    expect(factory().buildings[0]).not.toHaveProperty('purity')
  })
  test('dragging the deposit takes its miner along', () => {
    const iron = deposit('Desc_OreIron_C', 0, 0)
    place('MinerMk1', 1, 1)
    planner().setDraft({ ...iron, x: 25, z: -5 })
    expect(factory().land[0]).toEqual(iron) // nothing kept until let go
    planner().keepDraft()
    expect(factory().land[0]).toMatchObject({ x: 25, z: -5 })
    expect(factory().buildings[0]).toMatchObject({ x: 25, z: -5 })
  })
  test('a deposit goes under a miner that is already there', () => {
    place('MinerMk1', 20, 20)
    deposit('Desc_Coal_C', 22, 19)
    expect(factory().land[0]).toMatchObject({ x: 20, z: 20 })
    expect(factory().buildings[0]).toMatchObject({ resource: 'Desc_Coal_C' })
  })
  test('no two deposits in one spot', () => {
    deposit('Desc_Coal_C', 0, 0)
    deposit('Desc_OreIron_C', 1, 1)
    expect(factory().land).toHaveLength(1)
  })
  test('says what a machine still needs, without refusing it', () => {
    const lone = place('MinerMk1', 0, 0)
    expect(siteHint(lone.type, lone, factory())).toMatch(/deposit/)
    const pump = place('WaterPump', 60, 60)
    expect(siteHint(pump.type, pump, factory())).toMatch(/water/)
    planner().setDraft({ id: 'l', kind: 'lake', x: 60, y: 0, z: 60, width: 30, depth: 30 })
    planner().keepDraft()
    expect(siteHint(pump.type, pump, factory())).toBeNull()
    const maker = place('ConstructorMk1', 100, 0)
    expect(siteHint(maker.type, maker, factory())).toBeNull()
  })
})

describe('shapes', () => {
  test('drawing selects it; sizes can be typed; silly ones are refused', () => {
    planner().startLanding({ kind: 'mountain' })
    planner().setDraft(hill)
    planner().keepDraft()
    expect(planner()).toMatchObject({ selectedLand: 'hill', landing: null, draft: null })
    planner().changeLand('hill', { height: 75 })
    expect(factory().land[0]).toMatchObject({ height: 75 })
    planner().changeLand('hill', { width: 0 })
    expect(factory().land[0]).toMatchObject({ width: 40 })
    expect(planner().notice).toMatch(/size/)
  })
  test('letting go without a change is not something to undo', () => {
    planner().setDraft(hill)
    planner().keepDraft()
    const steps = planner().past.length
    planner().setDraft({ ...hill })
    planner().keepDraft()
    expect(planner().past.length).toBe(steps)
    expect(planner().draft).toBeNull()
  })
  test('only one thing is selected at a time, and Delete removes just that', () => {
    const maker = place('ConstructorMk1', 100, 0)
    planner().select(maker.id)
    planner().setDraft(hill)
    planner().keepDraft()
    expect(planner().selection).toEqual([])
    planner().remove()
    expect([factory().land.length, factory().buildings.length]).toEqual([0, 1])
    planner().undo()
    planner().selectLand('hill')
    planner().select(maker.id)
    expect(planner().selectedLand).toBeNull()
  })
  test('files keep land, open without it, and refuse damage', () => {
    deposit('geyser', 70, 0)
    planner().setDraft(hill)
    planner().keepDraft()
    expect(parseFactory(toFile(factory()))).toEqual(factory())
    const file = JSON.parse(toFile(factory()))
    file.land[1].height = -3
    expect(() => parseFactory(JSON.stringify(file))).toThrow(/map shape 2/)
    delete file.land
    expect(parseFactory(JSON.stringify(file)).land).toEqual([])
  })
})
