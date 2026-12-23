import { beforeEach, describe, expect, test } from 'vitest'
import { emptyFactory, type Placed } from '../src/model/factory.ts'
import { findClashes } from '../src/model/geometry.ts'
import { usePlanner } from '../src/model/store.ts'

const SMELTER = 'Build_SmelterMk1_C' // 8.5 m tall
const CONSTRUCTOR = 'Build_ConstructorMk1_C' // 6 m tall
const FOUNDATION = 'Build_Foundation_8x1_01_C'

const planner = () => usePlanner.getState()
const buildings = () => planner().factory.buildings
const levels = () => planner().factory.levels
const level = (name: string) => levels().find((l) => l.name === name)!
const active = () => levels().find((l) => l.id === planner().activeLevel)!

/** `above` is the height of the surface over the active level. */
function place(type: string, x: number, z: number, above = 0) {
  planner().startPlacing(type)
  planner().setCursor({ x, z, surface: active().elevation + above })
  planner().drop()
  planner().cancel()
}

beforeEach(() => usePlanner.setState(usePlanner.getInitialState(), true))

test('a two-storey factory', () => {
  place(FOUNDATION, 4, 4)
  place(SMELTER, 4, 4, 1)
  planner().addLevel()
  expect(active()).toMatchObject({ name: 'Level 2', elevation: 12 }) // clears the smelter's 9.5 m
  place(FOUNDATION, 4, 4)
  place(CONSTRUCTOR, 4, 4, 1)
  expect(buildings().map((b) => [b.levelId === 'ground', b.yOffset])).toEqual([
    [true, 0.5], [true, 1], [false, 0.5], [false, 1],
  ])
})

test('new levels are at least 8 m up and take unused names', () => {
  planner().addLevel()
  planner().addLevel()
  expect(levels().map((l) => l.elevation)).toEqual([0, 8, 16])
  planner().removeLevel(level('Level 2').id)
  planner().addLevel()
  expect(new Set(levels().map((l) => l.name)).size).toBe(3)
})

describe('height', () => {
  beforeEach(() => {
    place(SMELTER, 0, 0)
    planner().addLevel()
    place(FOUNDATION, 4, 4)
  })

  test('raising a level takes its buildings along', () => {
    const before = buildings()
    planner().setElevation(level('Level 2').id, 20)
    expect(level('Level 2').elevation).toBe(20)
    expect(buildings()).toBe(before)
  })

  test('lowering a level into the one below is refused, naming the level', () => {
    planner().setElevation(level('Level 2').id, 6)
    expect(level('Level 2').elevation).toBe(12)
    expect(planner().notice).toBe('Level 2 would overlap Smelter on Ground')
  })

  test('two levels cannot share a height, and nonsense is ignored', () => {
    planner().setElevation(level('Level 2').id, 0)
    planner().setElevation(level('Level 2').id, NaN)
    expect(level('Level 2').elevation).toBe(12)
  })

  test('swapping trades heights and can be undone', () => {
    planner().swapLevel('ground', 1)
    expect([level('Ground').elevation, level('Level 2').elevation]).toEqual([12, 0])
    planner().swapLevel('ground', 1) // already at the top
    expect(level('Ground').elevation).toBe(12)
    planner().undo()
    expect([level('Ground').elevation, level('Level 2').elevation]).toEqual([0, 12])
  })
})

test('a building on another level blocks placement', () => {
  place(SMELTER, 0, 0)
  planner().addLevel()
  planner().setElevation(active().id, 40)
  planner().addLevel()
  planner().setElevation(active().id, 4)
  place(CONSTRUCTOR, 0, 0)
  expect(buildings()).toHaveLength(1)
})

test('copying a whole floor to the next level', () => {
  place(FOUNDATION, 4, 4)
  place(CONSTRUCTOR, 4, 4, 1)
  planner().addLevel()
  planner().setActiveLevel('ground')
  planner().selectAll()
  planner().startCopying()
  planner().setCursor({ x: 4, z: 4, surface: 0 })
  expect(planner().ghost!.clashes).toHaveLength(2)
  planner().stepLevel(1)
  expect(planner().ghost!.clashes).toHaveLength(0)
  planner().drop()
  const up = buildings().filter((b) => b.levelId === level('Level 2').id)
  expect(up.map((b) => [b.type, b.x, b.z, b.yOffset])).toEqual([[FOUNDATION, 4, 4, 0.5], [CONSTRUCTOR, 4, 4, 1]])
})

test('moving to another level keeps the building', () => {
  place(CONSTRUCTOR, 0, 0)
  const { id } = buildings()[0]!
  planner().addLevel()
  planner().setActiveLevel('ground')
  planner().select(id)
  planner().startMoving()
  planner().stepLevel(1)
  planner().setCursor({ x: 0, z: 0, surface: active().elevation })
  planner().drop()
  expect(buildings()).toEqual([expect.objectContaining({ id, levelId: active().id })])
  expect(planner().selection).toEqual([id])
})

test('selection stays on the active level', () => {
  place(CONSTRUCTOR, 0, 0)
  planner().addLevel()
  place(CONSTRUCTOR, 0, 0)
  planner().selectAll()
  expect(planner().selection).toEqual([buildings()[1]!.id])
  planner().select(buildings()[0]!.id, true) // on the other level: switches to it
  expect(planner().activeLevel).toBe('ground')
  expect(planner().selection).toEqual([buildings()[0]!.id])
  planner().stepLevel(1)
  expect(planner().selection).toEqual([])
})

test('deleting a level takes its buildings and undo brings both back', () => {
  planner().addLevel()
  place(CONSTRUCTOR, 0, 0)
  planner().removeLevel(active().id)
  expect([levels().length, buildings().length, planner().activeLevel]).toEqual([1, 0, 'ground'])
  planner().removeLevel('ground') // the last one stays
  expect(levels()).toHaveLength(1)
  planner().undo()
  expect([levels().length, buildings().length]).toEqual([2, 1])
})

test('undoing the active level away falls back to one that exists', () => {
  planner().addLevel()
  planner().undo()
  expect(planner().activeLevel).toBe('ground')
})

test('changing heights re-checks the building in hand', () => {
  planner().addLevel()
  place(CONSTRUCTOR, 0, 0)
  planner().setActiveLevel('ground')
  planner().startPlacing(CONSTRUCTOR)
  planner().setCursor({ x: 0, z: 0, surface: 0 })
  expect(planner().ghost!.clashes).toHaveLength(0)
  planner().setElevation(level('Level 2').id, 3)
  expect(planner().ghost!.clashes).toHaveLength(1)
})

test('neighbour search agrees with comparing everything', () => {
  const { levels } = emptyFactory()
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const types = [SMELTER, CONSTRUCTOR, FOUNDATION, 'Build_HadronCollider_C', 'Build_ConveyorAttachmentSplitter_C']
  const some = (n: number, tag: string): Placed[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `${tag}${i}`,
      type: types[Math.floor(random() * types.length)]!,
      levelId: 'ground',
      x: Math.round(random() * 160 - 80),
      z: Math.round(random() * 160 - 80),
      yOffset: Math.round(random() * 6),
      rot: ([0, 90, 180, 270] as const)[Math.floor(random() * 4)]!,
    }))
  const [a, b] = [some(40, 'a'), some(120, 'b')]
  const slow = b.filter((other) => a.some((c) => findClashes([c], [other], levels).length > 0))
  expect(slow.length).toBeGreaterThan(10)
  expect(findClashes(a, b, levels)).toEqual(slow)
})
