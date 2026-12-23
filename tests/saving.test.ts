import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { labelOf } from '../src/model/catalog.ts'
import { emptyFactory } from '../src/model/factory.ts'
import { FileError, parseFactory, toFile } from '../src/model/file.ts'
import { createLibrary, type Library } from '../src/model/library.ts'
import { usePlanner } from '../src/model/store.ts'

const SMELTER = 'Build_SmelterMk1_C'

class FakeStorage implements Storage {
  data = new Map<string, string>()
  full = false
  get length() { return this.data.size }
  key(i: number) { return [...this.data.keys()][i] ?? null }
  getItem(k: string) { return this.data.get(k) ?? null }
  setItem(k: string, v: string) {
    if (this.full) throw new DOMException('full', 'QuotaExceededError')
    this.data.set(k, v)
  }
  removeItem(k: string) { this.data.delete(k) }
  clear() { this.data.clear() }
}

const planner = () => usePlanner.getState()
const xs = () => planner().factory.buildings.map((b) => b.x)
function place(x: number, type = SMELTER) {
  planner().startPlacing(type)
  planner().setCursor({ x, z: 0, surface: 0 })
  planner().drop()
  planner().cancel()
}

let storage: FakeStorage
let library: Library
let stop: () => void

/** What a page load does: fresh memory, same storage. */
function reload() {
  stop?.()
  usePlanner.setState({ ...usePlanner.getInitialState(), factory: emptyFactory() }, true)
  library = createLibrary(storage)
  stop = library.start()
}

beforeEach(() => {
  vi.useFakeTimers()
  storage = new FakeStorage()
  reload()
})
afterEach(() => vi.useRealTimers())

describe('auto-save', () => {
  test('a reload restores everything', () => {
    place(0)
    planner().addLevel()
    place(20)
    planner().renameFactory('Iron works')
    vi.runAllTimers()
    const before = planner().factory
    reload()
    expect(planner().factory).toEqual(before)
    expect(planner().past).toEqual([])
  })

  test('undo is saved too', () => {
    place(0)
    place(20)
    vi.runAllTimers()
    planner().undo()
    vi.runAllTimers()
    reload()
    expect(xs()).toEqual([0])
  })

  test('an untouched new factory is not stored', () => {
    library.create()
    vi.runAllTimers()
    expect(library.list()).toEqual([])
  })

  test('full storage is reported, blocks leaving the factory, and clears once there is room', () => {
    place(0)
    vi.runAllTimers()
    storage.full = true
    place(20)
    vi.runAllTimers()
    expect(planner().saveError).toContain('Not saved')
    library.create()
    expect(xs()).toEqual([0, 20])
    storage.full = false
    place(40)
    vi.runAllTimers()
    expect(planner().saveError).toBeNull()
    reload()
    expect(xs()).toEqual([0, 20, 40])
  })

  test('a damaged save is reported and left in place', () => {
    place(0)
    vi.runAllTimers()
    const key = [...storage.data.keys()].find((k) => k.includes('.factory.'))!
    storage.data.set(key, '{"updated":1,"factory":{"version":1')
    reload()
    expect(planner().notice).toContain('could not be opened')
    expect(xs()).toEqual([])
    place(60)
    vi.runAllTimers()
    expect(storage.data.get(key)).toBe('{"updated":1,"factory":{"version":1')
  })
})

describe('several factories', () => {
  test('switching saves first and keeps them apart', () => {
    place(0)
    const first = planner().factory.id
    library.create() // before the save delay has passed
    place(20)
    const second = planner().factory.id
    library.open(first)
    expect(xs()).toEqual([0])
    planner().undo() // history belongs to one factory
    expect(xs()).toEqual([0])
    library.open(second)
    expect(xs()).toEqual([20])
    expect(library.list().map((e) => e.name).sort()).toEqual(['New factory', 'New factory 2'])
  })

  test('duplicating leaves the original alone', () => {
    place(0)
    library.duplicate()
    place(20)
    vi.runAllTimers()
    expect(library.list().map((e) => [e.name, e.buildings])).toEqual([['New factory 2', 2], ['New factory', 1]])
  })

  test('deleting the open factory shows another and it stays deleted', () => {
    place(0)
    library.create()
    place(20)
    library.remove(planner().factory.id)
    vi.runAllTimers()
    expect(xs()).toEqual([0])
    expect(library.list()).toHaveLength(1)
    library.remove(planner().factory.id)
    vi.runAllTimers()
    expect(library.list()).toEqual([])
    expect(xs()).toEqual([])
  })
})

describe('two tabs', () => {
  test('changes from the other tab are taken on, without bouncing back', () => {
    place(0)
    vi.runAllTimers()
    const [key, text] = [...storage.data].find(([k]) => k.includes('.factory.'))!
    const theirs = JSON.parse(text)
    theirs.factory.buildings[0].x = 50
    storage.data.set(key, JSON.stringify(theirs))
    library.onOtherTab(key, JSON.stringify(theirs))
    expect(xs()).toEqual([50])
    const write = vi.spyOn(storage, 'setItem')
    vi.runAllTimers()
    expect(write).not.toHaveBeenCalled()
    planner().undo()
    expect(xs()).toEqual([0])
  })

  test('other factories and rubbish are ignored', () => {
    place(0)
    vi.runAllTimers()
    library.onOtherTab('satisfactory-planner.factory.else', '{}')
    library.onOtherTab(`satisfactory-planner.factory.${planner().factory.id}`, 'rubbish')
    expect(xs()).toEqual([0])
  })
})

describe('files', () => {
  test('export then import gives the same factory under a new id', () => {
    place(0)
    planner().addLevel()
    const original = planner().factory
    library.importText(toFile(original))
    const { id, name, ...rest } = planner().factory
    expect(id).not.toBe(original.id)
    expect(name).toBe('New factory 2')
    expect(rest).toEqual({ version: 1, levels: original.levels, buildings: original.buildings, wires: [], belts: [], land: [] })
    vi.runAllTimers()
    expect(library.list()).toHaveLength(2)
  })

  test('a bad import changes nothing', () => {
    place(0)
    const before = planner().factory
    expect(() => library.importText('hello')).toThrow(FileError)
    expect(planner().factory).toBe(before)
  })

  test('damaged files are refused with a reason', () => {
    place(0)
    const good = JSON.parse(toFile(planner().factory))
    const broken: [change: (f: any) => void, reason: RegExp][] = [
      [(f) => { f.version = 2 }, /newer version/],
      [(f) => { delete f.buildings }, /not a factory/],
      [(f) => { f.levels = [] }, /no levels/],
      [(f) => { f.buildings[0].x = 'left' }, /building 1/],
      [(f) => { f.buildings[0].rot = 45 }, /building 1/],
      [(f) => { f.buildings[0].levelId = 'attic' }, /building 1/],
      [(f) => { f.buildings.push(f.buildings[0]) }, /repeated/],
      [(f) => { f.buildings[0] = null }, /building 1/],
    ]
    for (const [change, reason] of broken) {
      const copy = structuredClone(good)
      change(copy)
      expect(() => parseFactory(JSON.stringify(copy))).toThrow(reason)
    }
    expect(() => parseFactory('null')).toThrow(FileError)
  })

  test('buildings the game no longer has still open, and can be moved around', () => {
    place(0)
    const file = JSON.parse(toFile(planner().factory))
    file.buildings[0].type = 'Build_Removed_C'
    library.importText(JSON.stringify(file))
    expect(labelOf('Build_Removed_C')).toBe('Unknown building (Build_Removed_C)')
    planner().selectAll()
    planner().rotate()
    expect(planner().factory.buildings[0]).toMatchObject({ type: 'Build_Removed_C', rot: 90 })
  })
})
