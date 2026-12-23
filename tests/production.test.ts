import { beforeEach, describe, expect, test } from 'vitest'
import { powerOf } from '../src/calc/power.ts'
import { productionOf } from '../src/calc/production.ts'
import { game } from '../src/data/index.ts'
import type { Placed, Settings } from '../src/model/factory.ts'
import { parseFactory, toFile } from '../src/model/file.ts'
import { choiceFor, describe as nameWithSetup, flowOf, shardsFor } from '../src/model/machine.ts'
import { usePlanner } from '../src/model/store.ts'

const machine = (type: string, settings: Settings = {}): Placed => ({
  id: Math.random().toString(36), type: `Build_${type}_C`, levelId: 'ground', x: 0, z: 0, yOffset: 0, rot: 0, ...settings,
})
const flow = (type: string, settings?: Settings) => flowOf(machine(type, settings))
const draw = (type: string, settings?: Settings) => powerOf([machine(type, settings)]).used
const output = (type: string, settings?: Settings) => powerOf([machine(type, settings)]).generated

const PLATE = 'Recipe_IronPlate_C'
const INGOT = 'Recipe_IngotIron_C'

describe('machines', () => {
  test('recipes run at the right rate and scale with speed', () => {
    expect(flow('ConstructorMk1', { recipe: PLATE })).toEqual({ uses: { Desc_IronIngot_C: 30 }, makes: { Desc_IronPlate_C: 20 } })
    expect(flow('ConstructorMk1', { recipe: PLATE, clock: 250 })!.makes).toEqual({ Desc_IronPlate_C: 50 })
  })
  test('power follows the game’s published overclock table', () => {
    const percent = (clock: number) => Math.round((draw('ConstructorMk1', { clock }) / 4) * 10000) / 100
    const published = [4.76, 40, 100, 170.91, 250, 335.77]
    // The wiki's last digit is off by one in places.
    ;[10, 50, 100, 150, 200, 250].forEach((clock, i) => expect(Math.abs(percent(clock) - published[i]!)).toBeLessThan(0.02))
    expect(Math.round(draw('MinerMk3', { clock: 250 }) * 10) / 10).toBe(151.1)
  })
  test('the Particle Accelerator uses its recipe’s range', () => {
    const recipe = (name: string) => Object.entries(game.recipes).find(([, r]) => r.name === name)![0]
    expect(draw('HadronCollider')).toBe(1500)
    expect(draw('HadronCollider', { recipe: recipe('Diamonds') })).toBe(750)
  })
  test('miners depend on node purity and speed', () => {
    const rate = (type: string, s: Settings) => flow(type, { resource: 'Desc_OreIron_C', ...s })!.makes.Desc_OreIron_C
    expect([rate('MinerMk1', { purity: 'impure' }), rate('MinerMk2', {}), rate('MinerMk3', { purity: 'pure', clock: 250 })]).toEqual([30, 120, 1200])
  })
  test('water needs no choice', () => {
    expect(flow('WaterPump')).toEqual({ uses: {}, makes: { Desc_Water_C: 120 } })
  })
  test('generators burn fuel and water in step with their speed', () => {
    expect(flow('GeneratorCoal', { fuel: 'Desc_Coal_C' })).toEqual({ uses: { Desc_Coal_C: 15, Desc_Water_C: 45 }, makes: {} })
    expect(flow('GeneratorCoal', { fuel: 'Desc_Coal_C', clock: 200 })!.uses).toEqual({ Desc_Coal_C: 30, Desc_Water_C: 90 })
    expect(output('GeneratorCoal', { clock: 200 })).toBe(150)
    const nuclear = flow('GeneratorNuclear', { fuel: 'Desc_NuclearFuelRod_C' })!
    expect(nuclear.uses.Desc_NuclearFuelRod_C).toBeCloseTo(0.2)
    expect(nuclear.uses.Desc_Water_C).toBeCloseTo(240)
    expect(nuclear.makes.Desc_NuclearWaste_C).toBeCloseTo(10)
  })
  test('geothermal follows the geyser', () => {
    expect([output('GeneratorGeoThermal', { purity: 'impure' }), output('GeneratorGeoThermal', { purity: 'pure' })]).toEqual([50, 200])
  })
  test('shards and names', () => {
    expect([50, 100, 101, 150, 151, 250].map(shardsFor)).toEqual([0, 0, 1, 1, 2, 3])
    expect(nameWithSetup(machine('ConstructorMk1', { recipe: PLATE, clock: 150 }))).toBe('Constructor: Iron Plate, 150%')
    expect(nameWithSetup(machine('ConstructorMk1'))).toBe('Constructor')
  })
  test('every option of every machine gives sensible numbers', () => {
    let checked = 0
    for (const type of Object.keys(game.buildings)) {
      const choice = choiceFor(type)
      for (const option of choice?.options ?? []) {
        const f = flowOf({ type, [choice!.key]: option.id })!
        const rates = [...Object.values(f.uses), ...Object.values(f.makes)]
        expect(rates.length, option.id).toBeGreaterThan(0)
        expect(rates.every((r) => r > 0 && Number.isFinite(r)), option.id).toBe(true)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(280)
  })
})

describe('factory totals', () => {
  const names = (list: { item: string; net: number }[]) => list.map((f) => [f.item, Math.round(f.net * 100) / 100])

  test('makes, needs and balanced', () => {
    const p = productionOf([
      machine('SmelterMk1', { recipe: INGOT }), machine('SmelterMk1', { recipe: INGOT }),
      machine('ConstructorMk1', { recipe: PLATE }), machine('ConstructorMk1', { recipe: PLATE }), machine('ConstructorMk1'),
    ])
    expect(names(p.makes)).toEqual([['Desc_IronPlate_C', 40]])
    expect(names(p.needs)).toEqual([['Desc_OreIron_C', -60]])
    expect(p.balanced.map((f) => f.item)).toEqual(['Desc_IronIngot_C'])
    expect(p.short).toEqual([])
    expect([...p.unset].map(([type, ids]) => [type, ids.length])).toEqual([['Build_ConstructorMk1_C', 1]])
  })
  test('too few ingots is a shortage, not an import', () => {
    const p = productionOf([
      machine('SmelterMk1', { recipe: INGOT }), machine('ConstructorMk1', { recipe: PLATE }), machine('ConstructorMk1', { recipe: PLATE }),
    ])
    expect(names(p.short)).toEqual([['Desc_IronIngot_C', -30]])
    expect(p.short[0]!.makers).toEqual([{ type: 'Build_SmelterMk1_C', count: 1, rate: 30 }])
  })
  test('awkward speeds that cancel out still count as balanced', () => {
    const p = productionOf([
      ...[33.3333, 33.3333, 33.3334].map((clock) => machine('SmelterMk1', { recipe: INGOT, clock })),
      machine('ConstructorMk1', { recipe: PLATE }),
    ])
    expect(p.balanced.map((f) => f.item)).toEqual(['Desc_IronIngot_C'])
  })
})

describe('settings', () => {
  const planner = () => usePlanner.getState()
  const first = () => planner().factory.buildings[0]!
  beforeEach(() => {
    usePlanner.setState(usePlanner.getInitialState(), true)
    planner().startPlacing('Build_ConstructorMk1_C')
    planner().setCursor({ x: 0, z: 0, surface: 0 })
    planner().drop()
    planner().cancel()
  })

  test('set, reset and undo', () => {
    const before = first()
    planner().configure([before.id], { recipe: PLATE, clock: 150 })
    expect(first()).toMatchObject({ recipe: PLATE, clock: 150 })
    planner().configure([before.id], { clock: 100, recipe: undefined })
    expect(first()).toEqual(before)
    planner().undo()
    expect(first().clock).toBe(150)
  })
  test('speeds outside the game’s limits are refused', () => {
    for (const clock of [0, 251, NaN]) planner().configure([first().id], { clock })
    expect(first().clock).toBeUndefined()
    expect(planner().notice).toContain('between 1% and 250%')
  })
  test('copies and moves keep the setup', () => {
    planner().configure([first().id], { recipe: PLATE, clock: 75 })
    planner().selectAll()
    planner().startCopying()
    planner().setCursor({ x: 20, z: 0, surface: 0 })
    planner().drop()
    planner().cancel()
    planner().select(first().id)
    planner().startMoving()
    planner().setCursor({ x: -20, z: 0, surface: 0 })
    planner().drop()
    expect(planner().factory.buildings.map((b) => [b.x, b.recipe, b.clock])).toEqual([[-20, PLATE, 75], [20, PLATE, 75]])
  })
  test('files keep the setup, tolerate missing recipes and refuse bad speeds', () => {
    planner().configure([first().id], { recipe: PLATE, clock: 75 })
    expect(parseFactory(toFile(planner().factory))).toEqual(planner().factory)
    const file = JSON.parse(toFile(planner().factory))
    file.buildings[0].recipe = 'Recipe_Removed_C'
    expect(productionOf(parseFactory(JSON.stringify(file)).buildings).unset.size).toBe(1)
    file.buildings[0].clock = 900
    expect(() => parseFactory(JSON.stringify(file))).toThrow(/building 1/)
  })
})
