import { describe, expect, test } from 'vitest'
import { madeFrom, materialsOf, rawOf, recipeFor, recipesFor, wholeItems } from '../src/calc/materials.ts'
import { game } from '../src/data/index.ts'
import { type Belt, emptyFactory, type Factory, type Placed } from '../src/model/factory.ts'
import { parseFactory, toFile } from '../src/model/file.ts'
import { usePlanner } from '../src/model/store.ts'

const PLATE = 'Desc_IronPlate_C'
const INGOT = 'Desc_IronIngot_C'
const ORE = 'Desc_OreIron_C'
const at = (id: string, type: string, x: number, z: number, extra: Partial<Placed> = {}): Placed => ({
  id, type: `Build_${type}_C`, levelId: 'ground', x, z, yOffset: 0, rot: 0, ...extra,
})
const factory = (buildings: Placed[], more: Partial<Factory> = {}): Factory => ({ ...emptyFactory(), buildings, ...more })
const belt = (from: string, to: string, more: Partial<Belt> = {}): Belt => ({
  id: 'belt', tier: 1, from: { building: from, port: 'out0' }, to: { building: to, port: 'in0' }, via: [], ...more,
})

describe('build cost', () => {
  test('adds up buildings', () => {
    const { parts } = materialsOf(factory([at('a', 'ConstructorMk1', 0, 0), at('b', 'ConstructorMk1', 20, 0)]))
    expect(parts).toEqual({ Desc_IronPlateReinforced_C: 4, Desc_Cable_C: 16 })
  })
  test('belts cost 1 per 2 m, rounded up', () => {
    const pair = [at('a', 'SmelterMk1', 0, 0), at('b', 'ConstructorMk1', 0, 14)]
    const without = materialsOf(factory(pair)).parts[PLATE] ?? 0
    expect((materialsOf(factory(pair, { belts: [belt('a', 'b')] })).parts[PLATE] ?? 0) - without).toBe(5) // 9 m
  })
  test('a corner splits the belt and adds a pole', () => {
    const pair = [at('a', 'SmelterMk1', 0, 0), at('b', 'ConstructorMk1', 0, 30)]
    const bent = belt('a', 'b', { via: [{ levelId: 'ground', x: 0, z: 11, yOffset: 1 }] })
    const { parts } = materialsOf(factory(pair, { belts: [bent] }))
    expect(parts[PLATE]).toBe(5 + 8 + 1) // 9 m, 16 m, and the pole
    expect(parts.Desc_Cement_C).toBe(1)
  })
  test('lifts cost by height, as the wiki’s example: 10 m for 10 plates', () => {
    const pair = [at('a', 'SmelterMk1', 0, 0), at('b', 'ConstructorMk1', 0, 24, { yOffset: 10 })]
    const lifted = factory(pair, { belts: [belt('a', 'b', { lift: true })] })
    const flat = materialsOf(factory(pair, { belts: [belt('a', 'b')] })).parts[PLATE]!
    expect(materialsOf(lifted).parts[PLATE]).toBeGreaterThan(10)
    expect(game.buildings.Build_ConveyorLiftMk1_C).toMatchObject({ cost: { [PLATE]: 2 }, costPerMetres: 2 })
    expect(flat).toBeGreaterThan(0)
  })
  test('wires cost a Cable per 25 m, and overclocking costs Power Shards', () => {
    const poles = [at('a', 'PowerPoleMk1', 0, 0), at('b', 'PowerPoleMk1', 30, 0)]
    const bare = materialsOf(factory(poles)).parts.Desc_Cable_C ?? 0
    expect((materialsOf(factory(poles, { wires: [{ id: 'w', a: 'a', b: 'b' }] })).parts.Desc_Cable_C ?? 0) - bare).toBe(2)
    expect(materialsOf(factory([at('a', 'ConstructorMk1', 0, 0, { clock: 180 })])).parts.Desc_CrystalShard_C).toBe(2)
  })
  test('buildings without a known cost are counted, not hidden', () => {
    expect(materialsOf(factory([at('a', 'Nonsense', 0, 0)]))).toEqual({ parts: {}, unknown: 1 })
  })
})

describe('breakdown', () => {
  test('30 plates are 45 ingots are 45 ore', () => {
    expect(madeFrom(PLATE, 30, {})).toEqual({ [INGOT]: 45 })
    expect(madeFrom(INGOT, 45, {})).toEqual({ [ORE]: 45 })
    expect(madeFrom(ORE, 45, {})).toBeNull()
    expect(rawOf({ [PLATE]: 30 }, {})).toEqual({ [ORE]: 45 })
  })
  test('reinforced plates, checked by hand', () => {
    // 6 plates (9 ingots) and 12 screws (3 rods, 3 ingots)
    expect(rawOf({ Desc_IronPlateReinforced_C: 1 }, {})).toEqual({ [ORE]: 12 })
  })
  test('an alternate changes everything above it', () => {
    const pure = recipesFor(INGOT).find((o) => o.name === 'Pure Iron Ingot')!
    expect(pure.alternate).toBe(true)
    const raw = rawOf({ [PLATE]: 30 }, { [INGOT]: pure.id })
    expect(raw[ORE]).toBeLessThan(45)
    expect(raw.Desc_Water_C).toBeGreaterThan(0)
  })
  test('the normal recipe comes first, and unknown choices fall back to it', () => {
    for (const item of [PLATE, INGOT, 'Desc_Plastic_C', 'Desc_Rubber_C', 'Desc_Silica_C', 'Desc_CrystalShard_C']) {
      expect(recipesFor(item)[0]!.alternate).toBe(false)
      expect(recipeFor(item, { [item]: 'gone' })!.id).toBe(recipesFor(item)[0]!.id)
    }
    expect(recipesFor('Desc_Plastic_C')[0]!.name).toBe('Plastic')
  })
  test('recipes that feed each other stop instead of going round', () => {
    const recycled = Object.fromEntries(['Desc_Plastic_C', 'Desc_Rubber_C'].map((item) => [item, recipesFor(item).find((o) => /Recycled/.test(o.name))!.id]))
    const raw = rawOf({ Desc_Plastic_C: 10 }, recycled)
    expect(Object.values(raw).every((n) => n > 0 && Number.isFinite(n))).toBe(true)
  })
  test('every building can be broken down quickly', () => {
    const start = performance.now()
    for (const b of Object.values(game.buildings)) if (b.cost) rawOf(b.cost, {})
    expect(performance.now() - start).toBeLessThan(500)
  })
  test('rounding up ignores calculation noise', () => {
    expect([wholeItems(3.0000000001), wholeItems(3.01), wholeItems(0.2)]).toEqual([3, 4, 1])
  })
})

test('recipe choices are saved, undone and checked', () => {
  usePlanner.setState(usePlanner.getInitialState(), true)
  const { chooseRecipe, undo } = usePlanner.getState()
  const get = () => usePlanner.getState().factory
  chooseRecipe(INGOT, 'Recipe_Pure_IronIngot_C')
  expect(parseFactory(toFile(get())).recipeChoice).toEqual({ [INGOT]: 'Recipe_Pure_IronIngot_C' })
  chooseRecipe(INGOT, null)
  expect(get().recipeChoice).toEqual({})
  undo()
  undo()
  expect(get().recipeChoice).toBeUndefined()
  expect(() => parseFactory(JSON.stringify({ ...get(), recipeChoice: { x: 3 } }))).toThrow(/recipes/)
})
