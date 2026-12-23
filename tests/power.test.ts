import { expect, test } from 'vitest'
import { powerOf } from '../src/calc/power.ts'
import { game } from '../src/data/index.ts'
import type { Placed } from '../src/model/factory.ts'

const some = (counts: Record<string, number>): Placed[] =>
  Object.entries(counts).flatMap(([type, n]) =>
    Array.from({ length: n }, (_, i) => ({ id: `${type}${i}`, type: `Build_${type}_C`, levelId: 'ground', x: 0, z: 0, yOffset: 0, rot: 0 as const })),
  )

test('imported figures match the game descriptions', () => {
  expect(game.buildings.Build_GeneratorGeoThermal_C!.generates).toEqual({ min: 100, max: 300 })
  expect(game.buildings.Build_AlienPowerBuilding_C).toMatchObject({ generates: 500, gridBoost: 0.1 })
})

test('adds up use and generation, biggest first', () => {
  const p = powerOf(some({ SmelterMk1: 3, ConstructorMk1: 5, GeneratorCoal: 1, Foundation_8x1_01: 9, ConveyorAttachmentSplitter: 2 }))
  expect(p.users.map((r) => [r.count, r.total])).toEqual([[5, 20], [3, 12]])
  expect([p.used, p.generated, p.boost, p.varies]).toEqual([32, 75, 0, false])
})

test('fluctuating buildings count at their worst', () => {
  const p = powerOf(some({ HadronCollider: 2, GeneratorGeoThermal: 1 }))
  expect([p.used, p.generated, p.varies]).toEqual([3000, 100, true])
})

test('augmenters add power and boost the grid', () => {
  // The wiki's example: 5,000 MW with two unfuelled augmenters gives 7,200 MW.
  const p = powerOf(some({ GeneratorNuclear: 2, AlienPowerBuilding: 2 }))
  expect(p.boost).toBeCloseTo(1200)
  expect(p.generated).toBeCloseTo(7200)
})

test('nothing placed, or nothing the game knows, uses nothing', () => {
  expect(powerOf([])).toMatchObject({ used: 0, generated: 0 })
  expect(powerOf(some({ Removed: 3 }))).toMatchObject({ used: 0, generated: 0 })
})
