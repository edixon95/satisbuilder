import { beforeEach, describe, expect, test } from 'vitest'
import { palette } from '../src/model/catalog.ts'
import { emptyFactory, type Placed, type Rot } from '../src/model/factory.ts'
import { findClashes, snapPosition } from '../src/model/geometry.ts'
import { usePlanner } from '../src/model/store.ts'

const SMELTER = 'Build_SmelterMk1_C'
const CONSTRUCTOR = 'Build_ConstructorMk1_C'
const SPLITTER = 'Build_ConveyorAttachmentSplitter_C'
const FOUNDATION = 'Build_Foundation_8x1_01_C'
const HALF = 'Build_QuarterPipeMiddle_Ficsit_8x1_C'

const levels = emptyFactory().levels
const at = (type: string, x: number, z: number, yOffset = 0, rot: Rot = 0): Placed => ({
  id: `${type}${x},${z}`, type, levelId: 'ground', x, z, yOffset, rot,
})
const clash = (a: Placed, b: Placed) => findClashes([a], [b], levels).length > 0

describe('overlap', () => {
  test('touching is fine, overlapping is not', () => {
    expect(clash(at(CONSTRUCTOR, 0, 0), at(CONSTRUCTOR, 8, 0))).toBe(false)
    expect(clash(at(CONSTRUCTOR, 0, 0), at(CONSTRUCTOR, 7.5, 0))).toBe(true)
  })
  test('rotation changes the footprint', () => {
    expect(clash(at(CONSTRUCTOR, 0, 0), at(CONSTRUCTOR, 0, 9))).toBe(true)
    expect(clash(at(CONSTRUCTOR, 0, 0, 0, 90), at(CONSTRUCTOR, 0, 8, 0, 90))).toBe(false)
  })
  test('off-centre boxes turn with the building', () => {
    // Assembler reaches 8.5 m back but 7.5 m forward.
    const assembler = 'Build_AssemblerMk1_C'
    expect(clash(at(assembler, 0, 0), at(SMELTER, 0, 12.5))).toBe(false)
    expect(clash(at(assembler, 0, 0, 0, 180), at(SMELTER, 0, 12.5))).toBe(true)
  })
  test('machines stand on foundations but not in them', () => {
    expect(clash(at(SMELTER, 0, 0, 1), at(FOUNDATION, 4, 4, 0.5))).toBe(false)
    expect(clash(at(SMELTER, 0, 0, 0), at(FOUNDATION, 4, 4, 0.5))).toBe(true)
  })
  test('splitters may crowd machines but not each other', () => {
    expect(clash(at(SPLITTER, 0, 6, 1), at(CONSTRUCTOR, 0, 0))).toBe(false)
    expect(clash(at(SPLITTER, 0, 0, 1), at(SPLITTER, 1, 0, 1))).toBe(true)
    expect(clash(at(SPLITTER, 0, 0, 1), at(SPLITTER, 2, 0, 1))).toBe(false)
  })
  test('tilted boxes use their real shape', () => {
    const collider = 'Build_HadronCollider_C'
    expect(clash(at(collider, 0, 0), at(collider, 0, 0))).toBe(true)
    // High in the corner of its bounding box, outside the ring itself.
    expect(clash(at(collider, 0, 0), at('Build_StorageMedkit_C', 18, -12, 31))).toBe(false)
  })
})

test('snapping: machines to 1 m or 0.5 m, foundations edge to edge', () => {
  expect(snapPosition(SMELTER, 0, 3.4, -2.6, false)).toEqual([3, -3])
  expect(snapPosition(SMELTER, 0, 3.4, -2.6, true)).toEqual([3.5, -2.5])
  expect(snapPosition(FOUNDATION, 0, 1, 9, false)).toEqual([4, 12])
  expect(snapPosition(HALF, 0, 1, 1, false)).toEqual([2, 4])
  expect(snapPosition(HALF, 90, 1, 1, false)).toEqual([4, 2])
})

test('every palette entry can be placed', () => {
  expect(palette.every((g) => g.types.length > 0)).toBe(true)
  for (const type of palette.flatMap((g) => g.types)) {
    usePlanner.setState(usePlanner.getInitialState(), true)
    place(type, 0, 0)
    expect(buildings(), type).toHaveLength(1)
  }
})

const planner = () => usePlanner.getState()
const buildings = () => planner().factory.buildings
function place(type: string, x: number, z: number, surface = 0) {
  planner().startPlacing(type)
  planner().setCursor({ x, z, surface })
  planner().drop()
}

describe('planner', () => {
  beforeEach(() => usePlanner.setState(usePlanner.getInitialState(), true))

  test('a row of smelters and constructors on foundations', () => {
    for (let x = 4; x < 40; x += 8) for (const z of [4, 12, 20]) place(FOUNDATION, x, z)
    for (const x of [4, 12, 20, 28, 36]) {
      place(SMELTER, x, 6, 1)
      place(CONSTRUCTOR, x, 18, 1)
    }
    expect(buildings()).toHaveLength(25)
    expect(new Set(buildings().map((b) => b.id)).size).toBe(25)
    expect(buildings().filter((b) => b.type === SMELTER).every((b) => b.yOffset === 1)).toBe(true)
  })

  test('foundations stay at level height even when pointing at a machine-height surface', () => {
    place(FOUNDATION, 4, 4)
    place(FOUNDATION, 12, 4, 1)
    expect(buildings().map((b) => b.yOffset)).toEqual([0.5, 0.5])
  })

  test('refuses to overlap and says what is in the way', () => {
    place(CONSTRUCTOR, 0, 0)
    place(SMELTER, 1, 0)
    expect(buildings()).toHaveLength(1)
    expect(planner().notice).toContain('Constructor')
    expect(planner().past).toHaveLength(1)
  })

  test('undo and redo', () => {
    place(SMELTER, 0, 0)
    place(SMELTER, 10, 0)
    planner().undo()
    expect(buildings().map((b) => b.x)).toEqual([0])
    planner().redo()
    expect(buildings().map((b) => b.x)).toEqual([0, 10])
    planner().undo()
    place(SMELTER, 20, 0)
    planner().redo()
    expect(buildings().map((b) => b.x)).toEqual([0, 20])
  })

  test('moving keeps ids and may overlap its own old position', () => {
    place(CONSTRUCTOR, 0, 0)
    planner().cancel()
    const { id } = buildings()[0]!
    planner().select(id)
    planner().startMoving()
    planner().setCursor({ x: 2, z: 0, surface: 0 })
    planner().drop()
    expect(buildings()).toEqual([expect.objectContaining({ id, x: 2 })])
    expect(planner().carry).toBeNull()
  })

  test('cancelling a move leaves everything alone', () => {
    place(CONSTRUCTOR, 0, 0)
    planner().cancel()
    const before = buildings()
    planner().selectAll()
    planner().startMoving()
    planner().setCursor({ x: 30, z: 0, surface: 0 })
    planner().cancel()
    expect(buildings()).toBe(before)
  })

  test('copying a rotated group keeps its layout and heights', () => {
    place(FOUNDATION, 4, 4)
    place(SMELTER, 4, 4, 1)
    planner().cancel()
    planner().selectAll()
    planner().startCopying()
    planner().rotate()
    planner().setCursor({ x: 20, z: 4, surface: 0 })
    planner().drop()
    expect(buildings().slice(2)).toEqual([
      expect.objectContaining({ type: FOUNDATION, x: 20, z: 4, yOffset: 0.5, rot: 90 }),
      expect.objectContaining({ type: SMELTER, x: 20, z: 4, yOffset: 1, rot: 90 }),
    ])
  })

  test('four rotations return to the start', () => {
    place(SMELTER, 0, 0)
    place(SMELTER, 20, 6)
    planner().cancel()
    planner().selectAll()
    const before = buildings()
    for (let i = 0; i < 4; i++) planner().rotate()
    expect(buildings()).toEqual(before)
  })

  test('rotating into a neighbour is refused', () => {
    place(SMELTER, 0, 0)
    place(SMELTER, 5, 0)
    planner().cancel()
    planner().select(buildings()[0]!.id)
    planner().rotate()
    expect(buildings()[0]!.rot).toBe(0)
    expect(planner().notice).toContain('Smelter')
  })

  test('delete removes the selection only', () => {
    place(SMELTER, 0, 0)
    place(CONSTRUCTOR, 20, 0)
    planner().cancel()
    planner().select(buildings()[0]!.id)
    planner().remove()
    expect(buildings().map((b) => b.type)).toEqual([CONSTRUCTOR])
    expect(planner().selection).toEqual([])
  })
})
