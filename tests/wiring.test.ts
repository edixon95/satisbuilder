import { beforeEach, describe, expect, test } from 'vitest'
import { wiringOf } from '../src/calc/grids.ts'
import { game, powerPoints } from '../src/data/index.ts'
import { parseFactory, toFile } from '../src/model/file.ts'
import { usePlanner } from '../src/model/store.ts'
import { wirePoint } from '../src/model/wiring.ts'

const BURNER = 'Build_GeneratorBiomass_Automated_C' // 30 MW
const SMELTER = 'Build_SmelterMk1_C' // 4 MW
const POLE = 'Build_PowerPoleMk1_C'
const FOUNDATION = 'Build_Foundation_8x1_01_C'

const planner = () => usePlanner.getState()
const factory = () => planner().factory
const wiring = () => wiringOf(factory())
const state = (id: string) => wiring().states.get(id)

function place(type: string, x: number, z = 0): string {
  planner().startPlacing(type)
  const level = factory().levels.find((l) => l.id === planner().activeLevel)!
  planner().setCursor({ x, z, surface: level.elevation })
  planner().drop()
  planner().cancel()
  return factory().buildings.at(-1)!.id
}
function wire(...ids: string[]) {
  for (let i = 1; i < ids.length; i++) {
    usePlanner.setState({ wiring: { from: ids[i - 1]! }, notice: null })
    planner().wireTo(ids[i]!)
  }
  usePlanner.setState({ wiring: null })
}

beforeEach(() => usePlanner.setState(usePlanner.getInitialState(), true))

test('imported limits', () => {
  expect([1, 2, 3].map((n) => game.buildings[`Build_PowerPoleMk${n}_C`]!.maxWires)).toEqual([4, 7, 10])
  expect(game.buildings.Build_PowerLine_C).toMatchObject({ maxLength: 100, costPerMetres: 25 })
  expect(powerPoints.Build_ConstructorMk1_C).toEqual({ position: [2.1, 6.87, -4.7], verified: true })
  for (const [id, b] of Object.entries(game.buildings))
    if (b.bounds && (b.power || b.generates)) expect(powerPoints[id], id).toBeDefined()
})

test('burner, pole, machine: the machine gets power', () => {
  const [burner, pole, smelter] = [place(BURNER, 0), place(POLE, 8), place(SMELTER, 16)]
  expect(wiring().started).toBe(false)
  wire(burner, pole)
  expect([wiring().started, state(smelter)]).toEqual([true, 'off'])
  wire(pole, smelter)
  expect(state(smelter)).toBe('on')
  expect(wiring().grids).toHaveLength(1)
  expect(wiring().grids[0]!.power).toMatchObject({ used: 4, generated: 30 })
})

test('too many machines shut down their own grid but not another', () => {
  const [burner, a, b] = [place(BURNER, 0), place(POLE, 8), place(POLE, 8, 10)]
  const c = place(POLE, 8, 20)
  wire(burner, a, b, c)
  const row = Array.from({ length: 7 }, (_, i) => place(SMELTER, 20 + i * 6))
  row.forEach((id, i) => wire([a, a, b, b, c, c, c][i]!, id))
  expect(row.map(state)).toEqual(Array(7).fill('on')) // 28 of 30 MW
  const extra = place(SMELTER, 20, 30)
  planner().select(a)
  const spare = place(POLE, 8, 30)
  wire(b, extra) // b is full: burner side, c, and two machines
  expect(state(extra)).toBe('off')
  planner().disconnect([row[6]!])
  wire(c, spare, row[6]!)
  wire(spare, extra)
  expect([...row, extra].map(state)).toEqual(Array(8).fill('short')) // 32 of 30 MW

  const [burner2, pole2, other] = [place(BURNER, 0, 80), place(POLE, 8, 80), place(SMELTER, 16, 80)]
  wire(burner2, pole2, other)
  expect(state(other)).toBe('on')
  expect(wiring().grids.map((g) => g.state)).toEqual(['short', 'on'])
})

describe('limits', () => {
  test('a pole holds only so many wires', () => {
    const pole = place(POLE, 0)
    const row = Array.from({ length: 5 }, (_, i) => place(SMELTER, 8 + i * 6))
    row.forEach((id) => wire(pole, id))
    expect(factory().wires).toHaveLength(4)
  })
  test('a machine takes one wire, or two once daisy-chaining is on', () => {
    const [a, b, c] = [place(SMELTER, 0), place(SMELTER, 8), place(SMELTER, 16)]
    wire(a, b, c)
    expect(factory().wires).toHaveLength(1)
    planner().setDaisyChain(true)
    wire(b, c)
    expect(factory().wires).toHaveLength(2)
    planner().setDaisyChain(false)
    expect(factory().daisyChain).toBe(true)
    expect(planner().notice).toContain('1 machine has two wires')
  })
  test('wires reach 100 m, and one stretched by a move stops working', () => {
    const [burner, near, far] = [place(BURNER, 0), place(POLE, 90), place(POLE, 220)]
    wire(burner, near)
    wire(near, far)
    expect(factory().wires).toHaveLength(1)
    planner().select(near)
    planner().startMoving()
    planner().setCursor({ x: 150, z: 0, surface: 0 })
    planner().drop()
    expect(factory().wires).toHaveLength(1)
    expect(wiring().tooLong.size).toBe(1)
    expect(wiring().grids).toEqual([])
  })
  test('foundations cannot be wired', () => {
    const [pole, floor] = [place(POLE, 20), place(FOUNDATION, 4)]
    wire(pole, floor)
    expect(factory().wires).toEqual([])
  })
})

describe('the wire tool', () => {
  test('keeps going from the pole, and clicking a connected building removes the wire', () => {
    const [burner, pole, a, b] = [place(BURNER, 0), place(POLE, 8), place(SMELTER, 16), place(SMELTER, 24)]
    planner().startWiring()
    for (const id of [burner, pole, a, b]) planner().wireTo(id)
    expect(factory().wires).toHaveLength(3)
    expect(planner().wiring).toEqual({ from: pole })
    planner().wireTo(b)
    expect(factory().wires).toHaveLength(2)
    planner().cancel()
    expect(planner().wiring).toEqual({ from: null })
    planner().cancel()
    expect(planner().wiring).toBeNull()
  })
  test('starts from the selected building', () => {
    const pole = place(POLE, 0)
    planner().select(pole)
    planner().startWiring()
    expect(planner().wiring).toEqual({ from: pole })
  })
})

test('deleting a building or level removes its wires, and undo restores them', () => {
  const [burner, pole] = [place(BURNER, 0), place(POLE, 8)]
  wire(burner, pole)
  planner().select(pole)
  planner().remove()
  expect(factory().wires).toEqual([])
  planner().undo()
  expect(factory().wires).toHaveLength(1)
  planner().addLevel()
  const up = place(POLE, 8)
  wire(pole, up)
  expect(factory().wires).toHaveLength(2)
  planner().removeLevel(planner().activeLevel)
  expect(factory().wires).toHaveLength(1)
})

test('copying a group copies the wires inside it, but not power from outside', () => {
  const [burner, pole, smelter, outside] = [place(BURNER, 0), place(POLE, 8), place(SMELTER, 16), place(POLE, 40)]
  wire(burner, pole, smelter)
  wire(pole, outside)
  planner().setSupply(pole, 50)
  usePlanner.setState({ selection: [burner, pole, smelter] })
  planner().startCopying()
  planner().setCursor({ x: 0, z: 60, surface: 0 })
  planner().drop()
  expect(factory().wires).toHaveLength(5)
  expect(wiring().grids).toHaveLength(2)
  expect(factory().buildings.filter((b) => b.supply)).toHaveLength(1)
})

test('power from outside feeds a grid and survives a move', () => {
  const [pole, smelter] = [place(POLE, 0), place(SMELTER, 8)]
  wire(pole, smelter)
  expect(state(smelter)).toBe('off')
  planner().setSupply(pole, 3)
  expect(state(smelter)).toBe('short')
  planner().setSupply(pole, 100)
  expect(state(smelter)).toBe('on')
  planner().select(pole)
  planner().startMoving()
  planner().setCursor({ x: 0, z: 10, surface: 0 })
  planner().drop()
  expect(state(smelter)).toBe('on')
  planner().setSupply(pole, 0)
  expect(factory().buildings[0]).not.toHaveProperty('supply')
  planner().setSupply(pole, -5)
  expect(planner().notice).toContain('0 or more')
})

test('wires attach to the turned building', () => {
  const id = place(SMELTER, 10)
  planner().select(id)
  planner().rotate()
  const [x, y, z] = wirePoint(factory().buildings[0]!, factory().levels)
  expect([x, y, z].map((v) => Math.round(v * 100) / 100)).toEqual([13.1, 4.8, 2.2])
})

test('files keep wiring, open without it, and refuse broken wires', () => {
  const [burner, pole] = [place(BURNER, 0), place(POLE, 8)]
  wire(burner, pole)
  planner().setSupply(pole, 12.5)
  planner().setDaisyChain(true)
  expect(parseFactory(toFile(factory()))).toEqual(factory())
  const old = JSON.parse(toFile(factory()))
  delete old.wires
  expect(parseFactory(JSON.stringify(old)).wires).toEqual([])
  const bad = JSON.parse(toFile(factory()))
  bad.wires[0].b = 'gone'
  expect(() => parseFactory(JSON.stringify(bad))).toThrow(/power line 1/)
})
