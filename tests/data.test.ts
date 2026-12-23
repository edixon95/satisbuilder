import { describe, expect, test } from 'vitest'
import { countsFromRecipes } from '../scripts/port-estimates.ts'
import { game, ports } from '../src/data/index.ts'

const footprint = (id: string) => {
  const { min, max } = game.buildings[id]!.bounds!
  return [max[0] - min[0], max[2] - min[2]]
}
const perMinute = (recipe: string, item: string) => {
  const r = game.recipes[recipe]!
  return ((r.ingredients[item] ?? r.products[item]!) * 60) / r.seconds
}

describe('buildings', () => {
  test('Constructor', () => {
    const c = game.buildings.Build_ConstructorMk1_C!
    expect(footprint('Build_ConstructorMk1_C')).toEqual([8, 10])
    expect(c.cost).toEqual({ Desc_IronPlateReinforced_C: 2, Desc_Cable_C: 8 })
    expect(c.power).toBe(4)
    expect([c.category, c.subcategory]).toEqual(['Production', 'Manufacturers'])
  })
  test('foundations are 8 x 8', () => {
    expect(footprint('Build_Foundation_8x1_01_C')).toEqual([8, 8])
  })
  test('belt, lift and pipe rates', () => {
    const rate = (id: string) => game.buildings[id]!.throughput
    const marks = [1, 2, 3, 4, 5, 6]
    expect(marks.map((m) => rate(`Build_ConveyorBeltMk${m}_C`))).toEqual([60, 120, 270, 480, 780, 1200])
    expect(marks.map((m) => rate(`Build_ConveyorLiftMk${m}_C`))).toEqual([60, 120, 270, 480, 780, 1200])
    expect([rate('Build_Pipeline_C'), rate('Build_PipelineMK2_C')]).toEqual([300, 600])
  })
  test('extraction rates', () => {
    const rate = (id: string) => game.buildings[id]!.extractsPerMinute
    expect([1, 2, 3].map((m) => rate(`Build_MinerMk${m}_C`))).toEqual([60, 120, 240])
    expect([rate('Build_WaterPump_C'), rate('Build_OilPump_C')]).toEqual([120, 120])
  })
  test('variable power machines have a range', () => {
    expect(game.buildings.Build_HadronCollider_C!.power).toEqual({ min: 250, max: 1500 })
  })
})

describe('recipes', () => {
  test('solids', () => {
    expect(perMinute('Recipe_IronPlate_C', 'Desc_IronIngot_C')).toBe(30)
    expect(perMinute('Recipe_IronPlate_C', 'Desc_IronPlate_C')).toBe(20)
  })
  test('fluids are in m³, not litres', () => {
    const plastic = Object.values(game.recipes).find((r) => r.name === 'Plastic')!
    expect(plastic.ingredients.Desc_LiquidOil_C).toBe(3)
  })
})

test('every reference points at something that exists', () => {
  const missing: string[] = []
  const check = (from: string, ids: (string | undefined)[]) =>
    ids.forEach((id) => id && !game.items[id]?.name && missing.push(`${from} -> ${id}`))
  for (const [id, r] of Object.entries(game.recipes)) {
    check(id, [...Object.keys(r.ingredients), ...Object.keys(r.products)])
    if (r.machine && !game.buildings[r.machine]) missing.push(`${id} -> ${r.machine}`)
    if (!(r.seconds > 0) || !Object.keys(r.products).length) missing.push(`${id} is empty`)
  }
  for (const [id, b] of Object.entries(game.buildings)) {
    check(id, Object.keys(b.cost ?? {}))
    check(id, (b.fuels ?? []).flatMap((f) => [f.item, f.supplement, f.byproduct]))
  }
  expect(missing).toEqual([])
})

test('all amounts are positive numbers', () => {
  const all = [...Object.values(game.recipes).flatMap((r) => [r.ingredients, r.products]),
    ...Object.values(game.buildings).map((b) => b.cost ?? {})].flatMap((a) => Object.values(a))
  expect(all.length).toBeGreaterThan(1000)
  expect(all.filter((n) => !(n > 0) || !Number.isFinite(n))).toEqual([])
})

describe('ports', () => {
  test('measured machines', () => {
    const at = (id: string) => ports[id]!.map((p) => [p.dir, ...p.position, p.verified])
    expect(at('Build_ConstructorMk1_C')).toEqual([['in', 0, 1, -3, true], ['out', 0, 1, 3, true]])
    expect(at('Build_SmelterMk1_C')).toEqual([['in', 0, 1, -3, true], ['out', 0, 1, 2, true]])
  })
  test('every machine has enough ports for its recipes', () => {
    for (const [id, need] of Object.entries(countsFromRecipes(game)))
      for (const dir of ['in', 'out'] as const)
        for (const kind of ['belt', 'pipe'] as const) {
          const have = ports[id]!.filter((p) => p.dir === dir && p.kind === kind).length
          expect(have, `${id} ${dir} ${kind}`).toBe(need[dir][kind])
        }
  })
  test('ports sit within their building and have unique ids', () => {
    for (const [id, list] of Object.entries(ports)) {
      const { min, max } = game.buildings[id]!.bounds!
      expect(new Set(list.map((p) => p.id)).size, id).toBe(list.length)
      for (const p of list) {
        expect(Math.hypot(...p.facing)).toBe(1)
        p.position.forEach((v, i) => {
          expect(v, `${id} ${p.id}`).toBeGreaterThanOrEqual(min[i]! - 0.01)
          expect(v, `${id} ${p.id}`).toBeLessThanOrEqual(max[i]! + 0.01)
        })
      }
    }
  })
})
