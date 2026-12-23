import { emptyFactory, type Factory, newId } from './factory.ts'
import { checkFactory, parseFactory } from './file.ts'
import { usePlanner } from './store.ts'

const PREFIX = 'satisfactory-planner.factory.'
const CURRENT = 'satisfactory-planner.current'
const SAVE_DELAY = 300 // ms after the last change

export type Entry = { id: string; name: string; updated: number; buildings: number }
type Saved = { updated: number; factory: Factory }

/** Keeps factories in the browser's storage and saves the open one as it changes. */
export function createLibrary(storage: Storage) {
  const planner = usePlanner
  /** The version of the open factory that needs no saving: stored already, or untouched since it was made. */
  let clean = planner.getState().factory
  let timer: ReturnType<typeof setTimeout> | undefined

  /** Saves now if anything changed. False means the work is still only in memory. */
  function save(): boolean {
    clearTimeout(timer)
    timer = undefined
    const { factory, saveError } = planner.getState()
    if (factory === clean) return true
    try {
      storage.setItem(PREFIX + factory.id, JSON.stringify({ updated: Date.now(), factory } satisfies Saved))
      storage.setItem(CURRENT, factory.id)
    } catch {
      planner.setState({ saveError: 'Not saved: the browser’s storage is full or blocked. Export this factory to keep it.' })
      return false
    }
    clean = factory
    if (saveError) planner.setState({ saveError: null })
    return true
  }

  function read(id: string): Saved | null {
    const text = storage.getItem(PREFIX + id)
    if (text === null) return null
    const { updated, factory } = JSON.parse(text)
    return { updated: Number(updated) || 0, factory: checkFactory(factory) }
  }

  /** Shows a factory that needs no saving. */
  function show(factory: Factory) {
    clean = factory
    planner.getState().openFactory(factory)
    try {
      storage.setItem(CURRENT, factory.id)
    } catch {
      // Only costs the memory of which factory was open last.
    }
  }

  function list(): Entry[] {
    const entries: Entry[] = []
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)!
      if (!key.startsWith(PREFIX)) continue
      try {
        const { updated, factory } = read(key.slice(PREFIX.length))!
        entries.push({ id: factory.id, name: factory.name, updated, buildings: factory.buildings.length })
      } catch {
        // Unreadable: leave it in storage untouched, but there is nothing to list.
      }
    }
    return entries.sort((a, b) => b.updated - a.updated)
  }

  function freeName(name: string): string {
    const taken = new Set([...list().map((e) => e.name), planner.getState().factory.name])
    if (!taken.has(name)) return name
    const base = name.replace(/ \d+$/, '')
    let n = 2
    while (taken.has(`${base} ${n}`)) n++
    return `${base} ${n}`
  }

  /** Opens a factory that is not in storage yet and saves it straight away. */
  function add(factory: Factory) {
    planner.getState().openFactory(factory)
    save()
  }

  return {
    list,
    save,

    /** Opens the factory from last time and starts saving changes. Returns a function that stops it. */
    start(): () => void {
      const id = storage.getItem(CURRENT)
      try {
        const saved = id && read(id)
        if (saved) show(saved.factory)
      } catch {
        planner.setState({ notice: 'The last factory could not be opened. Its data has been left in place.' })
      }
      return planner.subscribe((s, before) => {
        if (s.factory === before.factory || s.factory === clean) return
        clearTimeout(timer)
        timer = setTimeout(save, SAVE_DELAY)
      })
    },

    open(id: string) {
      if (id === planner.getState().factory.id || !save()) return
      try {
        const saved = read(id)
        if (saved) show(saved.factory)
      } catch {
        planner.setState({ notice: 'That factory is damaged and could not be opened' })
      }
    },

    create() {
      if (save()) show({ ...emptyFactory(), name: freeName('New factory') })
    },

    duplicate() {
      const { factory } = planner.getState()
      if (save()) add({ ...factory, id: newId(), name: freeName(factory.name) })
    },

    /** Always arrives as a new factory, so importing an old copy cannot replace newer work. */
    importText(text: string) {
      const factory = parseFactory(text)
      if (save()) add({ ...factory, id: newId(), name: freeName(factory.name) })
    },

    remove(id: string) {
      storage.removeItem(PREFIX + id)
      if (id !== planner.getState().factory.id) return
      clearTimeout(timer)
      const next = list()[0]
      show(next ? read(next.id)!.factory : emptyFactory())
    },

    /** Another tab saved the factory that is open here: take its version, or the older one would overwrite it. */
    onOtherTab(key: string | null, value: string | null) {
      if (key !== PREFIX + planner.getState().factory.id || value === null || timer !== undefined) return
      try {
        const factory = checkFactory(JSON.parse(value).factory)
        clean = factory
        planner.getState().adoptFactory(factory)
      } catch {
        // Not something this version can read; keep what is here.
      }
    },
  }
}

export type Library = ReturnType<typeof createLibrary>
