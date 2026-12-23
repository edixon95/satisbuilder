import { create } from 'zustand'
import { buildingOf, isFloor, labelOf, restHeight } from './catalog.ts'
import { type Belt, emptyFactory, type Deposit, type Factory, type Land, type Level, newId, type Placed, type Rot, type PortRef, positionOf, type Purity, type Settings, settingsOf, type Tier, topDown, turnBy, turnXZ, type Via, type Wire } from './factory.ts'
import { findClashes, snapPosition, topOf } from './geometry.ts'
import { depositNear, fits, machineOn, machineWaiting, MAX_SIZE, MIN_SIZE, needsDeposit, settingsFrom } from './land.ts'
import { beltAt, heightOf, tiersOf, planBelt, viaPoint } from './belts.ts'
import { choiceFor, MAX_CLOCK, MIN_CLOCK } from './machine.ts'
import { isPole, wireBetween, wireProblem, wireSlots, wiresOn } from './wiring.ts'

const HISTORY = 200

/** A building in hand, positioned relative to the first one (the anchor). */
type CarryItem = { id: string; type: string; rot: Rot; dx: number; dy: number; dz: number; settings?: Settings }

/** A belt inside a carried group. Ports are on items; waypoints are relative to the anchor. */
export type CarryBelt = Omit<Belt, 'via'> & { via: { dx: number; dy: number; dz: number }[] }

export type Carry = {
  source: 'new' | 'copy' | 'move'
  items: CarryItem[]
  /** Ids being moved; hidden from view until dropped. */
  moving: string[]
  /** Power lines within a copied group, between item ids. */
  wires: [a: string, b: string][]
  belts: CarryBelt[]
}

/** Where the pointer meets the ground or a foundation, before snapping. */
export type Cursor = { x: number; z: number; surface: number }

/** `factory` is what the clashes were checked against. */
export type Ghost = { buildings: Placed[]; clashes: Placed[]; factory: Factory }

/** How levels other than the active one are drawn. */
export type OtherLevels = 'show' | 'fade' | 'hide'

export type PlannerState = {
  factory: Factory
  past: Factory[]
  future: Factory[]
  /** Always buildings on the active level. */
  selection: string[]
  activeLevel: string
  otherLevels: OtherLevels
  fineSnap: boolean
  carry: Carry | null
  /** The wire tool, and the building the next wire starts from. */
  wiring: { from: string | null } | null
  /** The belt and pipe tool: where the belt being drawn starts, its corners so far, and what the pointer is over. */
  belting: { pipe: boolean; from: PortRef | null; via: Via[]; hover: PortRef | null; point: Via | null } | null
  /** Tiers for new belts and pipes. */
  beltTier: Tier
  pipeTier: Tier
  /** Selected belts. Never set together with `selection`. */
  selectedBelts: string[]
  /** The map tool: a kind of deposit to place, or a shape to block out. */
  landing: { kind: 'deposit'; type: string } | { kind: 'mountain' | 'lake' } | null
  /** The shape being drawn or dragged, shown in place of the stored one until let go. */
  draft: Land | null
  /** Selected deposit, mountain or lake. Never set together with the other selections. */
  selectedLand: string | null
  cursor: Cursor | null
  ghost: Ghost | null
  notice: string | null
  /** Set while the factory cannot be saved. */
  saveError: string | null

  /** Switches to another factory, with a clean history. */
  openFactory(factory: Factory): void
  /** Takes on changes made to this factory in another tab. Undo brings back what was here. */
  adoptFactory(factory: Factory): void
  renameFactory(name: string): void

  startPlacing(type: string): void
  startMoving(): void
  startCopying(): void
  setCursor(cursor: Cursor | null): void
  drop(): void
  cancel(): void
  rotate(): void
  select(id: string | null, add?: boolean): void
  selectAll(): void
  remove(): void
  undo(): void
  redo(): void
  toggleFineSnap(): void

  /** Starts the wire tool, from the selected building if there is just one. */
  startWiring(): void
  /** Picks a building with the wire tool: starts a wire, finishes one, or removes one already there. */
  wireTo(id: string): void
  disconnect(ids: string[]): void
  /** Sets the MW a pole brings in from outside the plan; 0 for none. */
  setSupply(id: string, megawatts: number): void
  setDaisyChain(on: boolean): void
  /** Picks how a material is made in the breakdown; null for the normal way. */
  chooseRecipe(item: string, recipe: string | null): void
  /** Selects those of the buildings that share a level, preferring the active one. */
  selectGroup(ids: string[]): void
  /** Changes the setup of machines. Undefined clears a setting. */
  configure(ids: string[], change: Settings): void

  startBelting(pipe?: boolean): void
  /** Tells the belt tool what the pointer is over: a port, or a spot on the floor. */
  aimBelt(hover: PortRef | null, cursor: Cursor | null): void
  /** Starts a belt at a port, or finishes one there. */
  beltTo(port: PortRef): void
  /** Adds a corner where the pointer is. */
  addCorner(): void
  setBeltTier(tier: Tier): void
  selectBelt(id: string, add?: boolean): void
  selectBelts(ids: string[]): void
  changeBelts(ids: string[], change: { tier?: Tier; lift?: boolean }): void

  startLanding(tool: NonNullable<PlannerState['landing']>): void
  /** Puts down a deposit from the map tool at the cursor. */
  placeDeposit(): void
  setDraft(draft: Land | null): void
  /** Keeps the shape being drawn or dragged. */
  keepDraft(): void
  selectLand(id: string): void
  changeLand(id: string, change: { width?: number; depth?: number; height?: number; type?: string; purity?: Purity }): void

  setActiveLevel(id: string): void
  /** Activates the next level up (1) or down (-1). */
  stepLevel(by: 1 | -1): void
  addLevel(): void
  renameLevel(id: string, name: string): void
  setElevation(id: string, elevation: number): void
  /** Trades places with the next level up (1) or down (-1), taking its buildings along. */
  swapLevel(id: string, by: 1 | -1): void
  removeLevel(id: string): void
  setOtherLevels(mode: OtherLevels): void
}

const NO_BELT = { pipe: false, from: null, via: [], hover: null, point: null }
const freshBelt = (belting: PlannerState['belting']) => belting && { ...NO_BELT, pipe: belting.pipe }
/** Puts down whatever tool or selection was active. */
const IDLE = {
  carry: null, wiring: null, belting: null, ghost: null, selection: [] as string[], selectedBelts: [] as string[], selectedLand: null, landing: null, draft: null, notice: null,
}

export const usePlanner = create<PlannerState>()((set, get) => {
  /** Every change to the factory goes through here so it can be undone. */
  function commit(change: Partial<Pick<Factory, 'name' | 'buildings' | 'levels' | 'wires' | 'belts' | 'land' | 'daisyChain' | 'recipeChoice'>>, rest: Partial<PlannerState> = {}) {
    const { factory, past } = get()
    update({
      factory: { ...factory, ...change },
      past: [...past, factory].slice(-HISTORY),
      future: [],
      notice: null,
      ...rest,
    })
  }

  function restore(factory: Factory, rest: Partial<PlannerState>) {
    const { activeLevel, selection } = get()
    const level = factory.levels.some((l) => l.id === activeLevel) ? activeLevel : factory.levels[0]!.id
    const here = new Set(factory.buildings.filter((b) => b.levelId === level).map((b) => b.id))
    set({
      factory,
      activeLevel: level,
      selection: selection.filter((id) => here.has(id)),
      carry: null,
      wiring: get().wiring && { from: null },
      belting: freshBelt(get().belting),
      draft: null,
      selectedLand: factory.land.some((l) => l.id === get().selectedLand) ? get().selectedLand : null,
      selectedBelts: get().selectedBelts.filter((id) => factory.belts.some((b) => b.id === id)),
      ghost: null,
      notice: null,
      ...rest,
    })
  }

  /** Applies a change, then works out what the buildings in hand would look like if dropped now. */
  function update(change: Partial<PlannerState>) {
    const s = { ...get(), ...change }
    set({ ...change, ghost: ghostFor(s) })
  }

  /** Applies new level heights, unless that would push floors into each other. */
  function moveLevels(levels: Level[]) {
    const { factory } = get()
    const moved = levels.filter((l) => factory.levels.find((o) => o.id === l.id)!.elevation !== l.elevation)
    for (const level of moved) {
      const inside = factory.buildings.filter((b) => b.levelId === level.id)
      const outside = factory.buildings.filter((b) => b.levelId !== level.id)
      const clashes = findClashes(inside, outside, levels)
      if (clashes.length) {
        set({ notice: `${level.name} would overlap ${describeClashes(clashes, { ...factory, levels }, level.id)}` })
        return
      }
    }
    if (moved.length) commit({ levels })
  }

  function pickUp(source: 'copy' | 'move') {
    const { factory, selection } = get()
    const chosen = factory.buildings.filter((b) => selection.includes(b.id))
    if (!chosen.length) return
    // Heights hang off the anchor, so the lowest foundation leads when there is one.
    const floors = chosen.filter((b) => isFloor(b.type)).sort((a, b) => a.yOffset - b.yOffset)
    const anchor = floors[0] ?? chosen[0]!
    const items = [anchor, ...chosen.filter((b) => b !== anchor)].map((b, i) => ({
      id: source === 'move' ? b.id : `ghost-${i}`,
      type: b.type,
      rot: b.rot,
      dx: b.x - anchor.x,
      dy: b.yOffset - anchor.yOffset,
      dz: b.z - anchor.z,
      settings: settingsOf(b),
    }))
    const itemOf = new Map([anchor, ...chosen.filter((b) => b !== anchor)].map((b, i) => [b.id, items[i]!.id]))
    const wires = source === 'move' ? [] : factory.wires.flatMap((w): Carry['wires'] => {
      const [a, b] = [itemOf.get(w.a), itemOf.get(w.b)]
      return a && b ? [[a, b]] : []
    })
    const origin = positionOf(anchor, factory.levels)
    const belts = factory.belts.flatMap((belt): CarryBelt[] => {
      const [from, to] = [itemOf.get(belt.from.building), itemOf.get(belt.to.building)]
      if (!from || !to) return []
      return [{
        ...belt,
        from: { building: from, port: belt.from.port },
        to: { building: to, port: belt.to.port },
        via: belt.via.map((v) => {
          const [x, y, z] = viaPoint(v, factory.levels)
          return { dx: x - origin[0], dy: y - origin[1], dz: z - origin[2] }
        }),
      }]
    })
    const moving = source === 'move' ? selection : []
    update({ carry: { source, items, moving, wires, belts }, landing: null, wiring: null, belting: null, notice: null })
  }

  return {
    factory: emptyFactory(),
    past: [],
    future: [],
    selection: [],
    activeLevel: 'ground',
    otherLevels: 'fade',
    fineSnap: false,
    carry: null,
    wiring: null,
    belting: null,
    beltTier: 1,
    pipeTier: 1,
    landing: null,
    draft: null,
    selectedBelts: [], selectedLand: null,
    cursor: null,
    ghost: null,
    notice: null,
    saveError: null,

    openFactory(factory) {
      set({
        factory,
        past: [],
        future: [],
        selection: [],
        activeLevel: factory.levels[0]!.id,
        carry: null,
        wiring: null,
        belting: null,
        landing: null,
        draft: null,
        selectedBelts: [], selectedLand: null,
        cursor: null,
        ghost: null,
        notice: null,
      })
    },

    adoptFactory(factory) {
      const { past, factory: mine } = get()
      restore(factory, { past: [...past, mine].slice(-HISTORY), future: [] })
    },

    renameFactory(name) {
      const trimmed = name.trim()
      if (trimmed && trimmed !== get().factory.name) commit({ name: trimmed })
    },

    startPlacing(type) {
      const rot = get().carry?.items[0]?.rot ?? 0
      const items = [{ id: 'ghost-0', type, rot, dx: 0, dy: 0, dz: 0 }]
      update({ ...IDLE, carry: { source: 'new', items, moving: [], wires: [], belts: [] } })
    },
    startMoving: () => pickUp('move'),
    startCopying: () => pickUp('copy'),

    setCursor(cursor) {
      update({ cursor })
    },

    drop() {
      const { carry, ghost, factory } = get()
      if (!carry || !ghost) return
      if (ghost.clashes.length) {
        set({ notice: `No room: overlaps ${describeClashes(ghost.clashes, factory, get().activeLevel)}` })
        return
      }
      if (carry.source === 'move') {
        const moved = new Map(ghost.buildings.map((b) => [b.id, b]))
        const ids = [...moved.keys()]
        const carried = new Map(laidBelts(carry, ghost.buildings[0]!).map((b) => [b.id, b]))
        commit({
          buildings: factory.buildings.map((b) => ({ ...b, ...moved.get(b.id) })),
          belts: factory.belts.map((b) => carried.get(b.id) ?? b),
        }, { carry: null, ghost: null, selection: ids })
        return
      }
      const ids = new Map(ghost.buildings.map((b) => [b.id, newId()]))
      const added = ghost.buildings.map((b) => ({ ...b, id: ids.get(b.id)! }))
      const wires = carry.wires.map(([a, b]): Wire => ({ id: newId(), a: ids.get(a)!, b: ids.get(b)! }))
      // Hide the preview until the pointer moves, or it would show as clashing with what was just placed.
      const belts = laidBelts(carry, ghost.buildings[0]!).map((b): Belt => ({
        ...b,
        id: newId(),
        from: { ...b.from, building: ids.get(b.from.building)! },
        to: { ...b.to, building: ids.get(b.to.building)! },
      }))
      commit({
        buildings: [...factory.buildings, ...added],
        wires: [...factory.wires, ...wires],
        belts: [...factory.belts, ...belts],
      }, { cursor: null, ghost: null })
    },

    cancel() {
      const { carry, wiring, belting, landing } = get()
      if (carry) set({ carry: null, ghost: null, notice: null })
      else if (wiring) set({ wiring: wiring.from ? { from: null } : null, notice: null })
      else if (belting) {
        // One step back at a time: last corner, then the start, then the tool itself.
        const next = belting.via.length ? { ...belting, via: belting.via.slice(0, -1) } : belting.from ? freshBelt(belting) : null
        set({ belting: next, notice: null })
      } else if (landing) set({ landing: null, draft: null, notice: null })
      else set({ selection: [], selectedBelts: [], selectedLand: null, notice: null })
    },

    rotate() {
      const { carry, selection, factory } = get()
      if (carry) {
        const items = carry.items.map((i) => {
          const [dx, dz] = turnXZ(i.dx, i.dz, 90)
          return { ...i, dx, dz, rot: turnBy(i.rot, 90) }
        })
        const belts = carry.belts.map((b) => ({
          ...b,
          via: b.via.map((v) => {
            const [dx, dz] = turnXZ(v.dx, v.dz, 90)
            return { dx, dy: v.dy, dz }
          }),
        }))
        update({ carry: { ...carry, items, belts }, notice: null })
        return
      }
      const chosen = factory.buildings.filter((b) => selection.includes(b.id))
      if (!chosen.length) return
      const pivot = chosen.find((b) => isFloor(b.type)) ?? chosen[0]!
      const turned = chosen.map((b) => {
        const [dx, dz] = turnXZ(b.x - pivot.x, b.z - pivot.z, 90)
        return { ...b, x: pivot.x + dx, z: pivot.z + dz, rot: turnBy(b.rot, 90) }
      })
      const others = factory.buildings.filter((b) => !selection.includes(b.id))
      const clashes = findClashes(turned, others, factory.levels)
      if (clashes.length) {
        set({ notice: `No room to rotate: would overlap ${describeClashes(clashes, factory, get().activeLevel)}` })
        return
      }
      const byId = new Map(turned.map((b) => [b.id, b]))
      commit({
        buildings: factory.buildings.map((b) => byId.get(b.id) ?? b),
        // Corners between two turned buildings turn with them.
        belts: factory.belts.map((b) =>
          !byId.has(b.from.building) || !byId.has(b.to.building) ? b : {
            ...b,
            via: b.via.map((v) => {
              const [dx, dz] = turnXZ(v.x - pivot.x, v.z - pivot.z, 90)
              return { ...v, x: pivot.x + dx, z: pivot.z + dz }
            }),
          },
        ),
      })
    },

    select(id, add = false) {
      const { selection, factory, activeLevel } = get()
      const levelId = factory.buildings.find((b) => b.id === id)?.levelId
      if (id && levelId && levelId !== activeLevel) {
        set({ activeLevel: levelId, selection: [id], selectedBelts: [], selectedLand: null, notice: null })
        return
      }
      if (!id) {
        if (!add) set({ selection: [], selectedBelts: [], selectedLand: null, notice: null })
        return
      }
      const next = !add ? [id] : selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id]
      set({ selection: next, selectedBelts: [], selectedLand: null, notice: null })
    },

    selectAll() {
      const { carry, factory, activeLevel } = get()
      if (carry) return
      const here = factory.buildings.filter((b) => b.levelId === activeLevel)
      set({ selection: here.map((b) => b.id), selectedBelts: [], selectedLand: null, notice: null })
    },

    remove() {
      const { carry, wiring, selection, selectedBelts, selectedLand, factory } = get()
      if (carry) return
      if (selectedLand) {
        commit({ land: factory.land.filter((l) => l.id !== selectedLand) }, { selectedLand: null, draft: null })
        return
      }
      if (selectedBelts.length) {
        commit({ belts: factory.belts.filter((b) => !selectedBelts.includes(b.id)) }, { selectedBelts: [], selectedLand: null })
        return
      }
      if (!selection.length) return
      const gone = new Set(selection)
      commit(without(factory, (b) => gone.has(b.id)), { selection: [], wiring: wiring && { from: null }, belting: freshBelt(get().belting) })
    },

    undo() {
      const { past, future, factory } = get()
      const previous = past.at(-1)
      if (previous) restore(previous, { past: past.slice(0, -1), future: [factory, ...future] })
    },

    redo() {
      const { past, future, factory } = get()
      const next = future[0]
      if (next) restore(next, { past: [...past, factory], future: future.slice(1) })
    },

    toggleFineSnap() {
      update({ fineSnap: !get().fineSnap })
    },

    startWiring() {
      const { selection, factory } = get()
      const only = selection.length === 1 ? factory.buildings.find((b) => b.id === selection[0]) : undefined
      const from = only && wireSlots(only.type) ? only.id : null
      set({ ...IDLE, wiring: { from } })
    },

    wireTo(id) {
      const { wiring, factory } = get()
      const target = factory.buildings.find((b) => b.id === id)
      if (!wiring || !target) return
      const from = factory.buildings.find((b) => b.id === wiring.from)
      if (!from) {
        if (wireSlots(target.type)) set({ wiring: { from: id }, notice: null })
        else set({ notice: `${labelOf(target.type)} does not use power` })
        return
      }
      const existing = wireBetween(factory.wires, from.id, id)
      if (existing) {
        commit({ wires: factory.wires.filter((w) => w !== existing) })
        return
      }
      const problem = wireProblem(factory, from, target)
      if (problem) {
        set({ notice: problem })
        return
      }
      const wires = [...factory.wires, { id: newId(), a: from.id, b: id }]
      // Carry on from whichever end is a pole with room, so wiring up a row is one click per machine.
      const open = (b: Placed) => isPole(b.type) && wiresOn(wires, b.id).length < wireSlots(b.type)
      commit({ wires }, { wiring: { from: open(target) ? id : open(from) ? from.id : null } })
    },

    disconnect(ids) {
      const { wires } = get().factory
      const kept = wires.filter((w) => !ids.includes(w.a) && !ids.includes(w.b))
      if (kept.length < wires.length) commit({ wires: kept })
    },

    setSupply(id, megawatts) {
      const { buildings } = get().factory
      if (!Number.isFinite(megawatts) || megawatts < 0) {
        set({ notice: 'Enter the power coming in as a number of MW, 0 or more' })
        return
      }
      commit({
        buildings: buildings.map((b) => {
          if (b.id !== id) return b
          const { supply: _, ...rest } = b
          return megawatts > 0 ? { ...rest, supply: megawatts } : rest
        }),
      })
    },

    configure(ids, change) {
      const { clock } = change
      if (clock !== undefined && !(clock >= MIN_CLOCK && clock <= MAX_CLOCK)) {
        set({ notice: `Speed has to be between ${MIN_CLOCK}% and ${MAX_CLOCK}%` })
        return
      }
      const wanted = new Set(ids)
      commit({
        buildings: get().factory.buildings.map((b) => {
          if (!wanted.has(b.id) || !(choiceFor(b.type) || buildingOf(b.type).overclock || buildingOf(b.type).purity)) return b
          return setUp(b, change)
        }),
      })
    },

    startBelting(pipe = false) {
      set({ ...IDLE, belting: { ...NO_BELT, pipe } })
    },

    aimBelt(hover, cursor) {
      const { belting, factory, activeLevel, fineSnap } = get()
      if (!belting) return
      const elevation = factory.levels.find((l) => l.id === activeLevel)!.elevation
      const step = fineSnap ? 0.5 : 1
      const point = cursor && {
        levelId: activeLevel,
        x: Math.round(cursor.x / step) * step + 0,
        z: Math.round(cursor.z / step) * step + 0,
        yOffset: cursor.surface - elevation + heightOf(belting.pipe),
      }
      const same = JSON.stringify([hover, point]) === JSON.stringify([belting.hover, belting.point])
      if (!same) set({ belting: { ...belting, hover, point } })
    },

    beltTo(port) {
      const { belting, factory, beltTier, pipeTier } = get()
      if (!belting) return
      const { pipe } = belting
      if (!belting.from) {
        const taken = beltAt(factory.belts, port)
        set(taken ? { notice: `That port already has a ${pipe ? 'pipe' : 'belt'}` } : { belting: { ...NO_BELT, pipe, from: port }, notice: null })
        return
      }
      const plan = planBelt(factory, belting.from, port, belting.via)
      if ('problem' in plan) {
        set({ notice: plan.problem })
        return
      }
      const { from, to, via, lift } = plan
      const belt: Belt = { id: newId(), tier: pipe ? pipeTier : beltTier, from, to, via, ...(lift && { lift }), ...(pipe && { pipe }) }
      commit({ belts: [...factory.belts, belt] }, { belting: freshBelt(belting) })
    },

    addCorner() {
      const { belting } = get()
      if (belting?.from && belting.point) set({ belting: { ...belting, via: [...belting.via, belting.point] }, notice: null })
    },

    setBeltTier(tier) {
      if (!tiersOf(get().belting?.pipe).includes(tier)) return
      set(get().belting?.pipe ? { pipeTier: tier } : { beltTier: tier })
    },

    selectBelt(id, add = false) {
      const { selectedBelts } = get()
      const next = !add ? [id] : selectedBelts.includes(id) ? selectedBelts.filter((b) => b !== id) : [...selectedBelts, id]
      set({ ...IDLE, selectedBelts: next })
    },

    selectBelts(ids) {
      set({ ...IDLE, selectedBelts: ids })
    },

    changeBelts(ids, { tier, lift }) {
      const { belts } = get().factory
      commit({
        belts: belts.map((b) => {
          if (!ids.includes(b.id)) return b
          const { lift: had, ...rest } = b
          return { ...rest, tier: tier && tiersOf(b.pipe).includes(tier) ? tier : b.tier, ...((lift ?? had) && { lift: true as const }) }
        }),
      })
    },

    startLanding(landing) {
      set({ ...IDLE, landing })
    },

    placeDeposit() {
      const { landing, cursor, factory, fineSnap } = get()
      if (landing?.kind !== 'deposit' || !cursor) return
      const step = fineSnap ? 0.5 : 1
      const at = { x: Math.round(cursor.x / step) * step + 0, y: cursor.surface, z: Math.round(cursor.z / step) * step + 0 }
      // Goes exactly under a machine that has none yet.
      const waiting = machineWaiting(factory, landing.type, at)
      if (waiting) [at.x, at.y, at.z] = positionOf(waiting, factory.levels)
      if (factory.land.some((l) => l.kind === 'deposit' && l.y === at.y && Math.hypot(l.x - at.x, l.z - at.z) < 4)) {
        set({ notice: 'There is already a deposit here' })
        return
      }
      const deposit: Deposit = { id: newId(), kind: 'deposit', type: landing.type, ...at }
      commit({
        land: [...factory.land, deposit],
        buildings: waiting ? factory.buildings.map((b) => (b === waiting ? setUp(b, settingsFrom(b.type, deposit)) : b)) : factory.buildings,
      })
    },

    setDraft(draft) {
      set({ draft })
    },

    keepDraft() {
      const { draft, factory } = get()
      if (!draft) return
      const old = factory.land.find((l) => l.id === draft.id)
      if (JSON.stringify(old) === JSON.stringify(draft)) {
        set({ draft: null })
        return
      }
      const rest = { ...IDLE, selectedLand: draft.id }
      if (!old) {
        commit({ land: [...factory.land, draft] }, rest)
        return
      }
      commit({ land: factory.land.map((l) => (l.id === draft.id ? draft : l)), ...(old.kind === 'deposit' && { buildings: follow(factory, old, draft as Deposit) }) }, rest)
    },

    selectLand(id) {
      set({ ...IDLE, selectedLand: id })
    },

    changeLand(id, change) {
      const { factory } = get()
      const old = factory.land.find((l) => l.id === id)
      if (!old) return
      for (const size of [change.width, change.depth, change.height]) {
        const least = size === change.height ? 1 : MIN_SIZE
        if (size !== undefined && !(size >= least && size <= MAX_SIZE)) {
          set({ notice: `Enter a size between ${least} and ${MAX_SIZE} m` })
          return
        }
      }
      const next = { ...old, ...change } as Land
      if (next.kind === 'deposit' && (next.purity === 'normal' || !next.purity)) delete next.purity
      commit({
        land: factory.land.map((l) => (l === old ? next : l)),
        ...(old.kind === 'deposit' && { buildings: follow(factory, old, next as Deposit) }),
      })
    },

    setDaisyChain(on) {
      const { factory } = get()
      const over = on ? 0 : factory.buildings.filter((b) => wiresOn(factory.wires, b.id).length > wireSlots(b.type)).length
      if (over) set({ notice: `${over} machine${over === 1 ? ' has' : 's have'} two wires. Remove the extra ones first` })
      else commit({ daisyChain: on })
    },

    chooseRecipe(item, recipe) {
      const { [item]: _, ...rest } = get().factory.recipeChoice ?? {}
      commit({ recipeChoice: recipe ? { ...rest, [item]: recipe } : rest })
    },

    selectGroup(ids) {
      const { factory, activeLevel } = get()
      const wanted = new Set(ids)
      const group = factory.buildings.filter((b) => wanted.has(b.id))
      if (!group.length) return
      const level = group.some((b) => b.levelId === activeLevel) ? activeLevel : group[0]!.levelId
      get().setActiveLevel(level)
      set({ selection: group.filter((b) => b.levelId === level).map((b) => b.id), carry: null, ghost: null, wiring: null, belting: null, selectedBelts: [], selectedLand: null })
    },

    setActiveLevel(id) {
      const { activeLevel, factory, cursor } = get()
      const level = factory.levels.find((l) => l.id === id)
      if (!level || id === activeLevel) return
      // Whatever is in hand comes along, so this is also how buildings move between levels.
      update({
        activeLevel: id,
        selection: [],
        notice: null,
        cursor: cursor && { ...cursor, surface: level.elevation },
      })
    },

    stepLevel(by) {
      const { factory, activeLevel } = get()
      const next = neighbour(factory.levels, activeLevel, by)
      if (next) get().setActiveLevel(next.id)
    },

    addLevel() {
      const { factory } = get()
      const top = topDown(factory.levels)[0]!
      const reach = topOf(factory.buildings.filter((b) => b.levelId === top.id), factory.levels) ?? top.elevation
      // At least 8 m up, clear of everything below, in 4 m steps to suit the game's walls.
      const rise = Math.max(8, Math.ceil((reach - top.elevation) / 4) * 4)
      let n = factory.levels.length + 1
      while (factory.levels.some((l) => l.name === `Level ${n}`)) n++
      const level = { id: newId(), name: `Level ${n}`, elevation: top.elevation + rise }
      commit({ levels: [...factory.levels, level] })
      get().setActiveLevel(level.id)
    },

    renameLevel(id, name) {
      const { levels } = get().factory
      const trimmed = name.trim()
      if (!trimmed || levels.find((l) => l.id === id)?.name === trimmed) return
      commit({ levels: levels.map((l) => (l.id === id ? { ...l, name: trimmed } : l)) })
    },

    setElevation(id, elevation) {
      const { levels } = get().factory
      if (!Number.isFinite(elevation)) return
      const taken = levels.find((l) => l.id !== id && l.elevation === elevation)
      if (taken) set({ notice: `${taken.name} is already at ${elevation} m` })
      else moveLevels(levels.map((l) => (l.id === id ? { ...l, elevation } : l)))
    },

    swapLevel(id, by) {
      const { levels } = get().factory
      const other = neighbour(levels, id, by)
      if (!other) return
      const { elevation } = levels.find((l) => l.id === id)!
      moveLevels(levels.map((l) =>
        l.id === id ? { ...l, elevation: other.elevation } : l.id === other.id ? { ...l, elevation } : l,
      ))
    },

    removeLevel(id) {
      const { factory, activeLevel } = get()
      if (factory.levels.length === 1) return
      const next = neighbour(factory.levels, id, -1) ?? neighbour(factory.levels, id, 1)!
      const rest = without(factory, (b) => b.levelId === id)
      // Nothing in hand may outlive its level.
      commit(
        {
          levels: factory.levels.filter((l) => l.id !== id),
          ...rest,
          // Belts between other levels may have had a corner on this one.
          belts: rest.belts.map((b) => ({ ...b, via: b.via.filter((v) => v.levelId !== id) })),
        },
        { carry: null, wiring: null, belting: null, selectedBelts: [], selectedLand: null, selection: [], activeLevel: activeLevel === id ? next.id : activeLevel },
      )
    },

    setOtherLevels(otherLevels) {
      set({ otherLevels })
    },
  }
})

function setUp(b: Placed, change: Settings): Placed {
  const { recipe: _r, fuel: _f, resource: _o, purity: _p, clock: _c, ...rest } = b
  const next = { ...settingsOf(b), ...change }
  // Leave normal values out, so a machine set back to normal equals an untouched one.
  if (next.clock === 100) delete next.clock
  if (next.purity === 'normal') delete next.purity
  return { ...rest, ...settingsOf(next) }
}

/** The machine on a deposit goes where it goes and takes on what it holds. */
function follow(factory: Factory, before: Deposit, after: Deposit): Placed[] {
  const machine = machineOn(before, factory)
  if (!machine) return factory.buildings
  const moved = { ...machine, x: machine.x + after.x - before.x, z: machine.z + after.z - before.z, yOffset: machine.yOffset + after.y - before.y }
  const next = fits(machine.type, after.type) ? setUp(moved, settingsFrom(machine.type, after)) : moved
  return factory.buildings.map((b) => (b === machine ? next : b))
}

function ghostFor(s: PlannerState): Ghost | null {
  const { carry, cursor, factory } = s
  if (!carry || !cursor) return null
  const level = factory.levels.find((l) => l.id === s.activeLevel)!
  const anchor = carry.items[0]!
  let [x, z] = snapPosition(anchor.type, anchor.rot, cursor.x, cursor.z, s.fineSnap)
  // Foundations tile across the level; everything else stands on whatever is under the pointer.
  const surface = isFloor(anchor.type) ? 0 : cursor.surface - level.elevation
  let y = surface + restHeight(anchor.type)
  // On its own, a miner or pump jumps to a deposit nearby and takes on what is there.
  const deposit = carry.items.length === 1 && needsDeposit(anchor.type)
    ? depositNear(factory.land, anchor.type, { x: cursor.x, y: cursor.surface, z: cursor.z })
    : undefined
  if (deposit) [x, y, z] = [deposit.x, deposit.y - level.elevation, deposit.z]

  const old = s.ghost?.buildings
  const buildings = carry.items.map((item): Placed => ({
    id: item.id,
    type: item.type,
    levelId: level.id,
    x: x + item.dx,
    z: z + item.dz,
    yOffset: y + item.dy,
    rot: item.rot,
    ...item.settings,
  })).map((b) => (deposit ? setUp(b, settingsFrom(b.type, deposit)) : b))
  if (old && s.ghost!.factory === factory && old.length === buildings.length && old.every((b, i) => samePlace(b, buildings[i]!))) return s.ghost

  const others = factory.buildings.filter((b) => !carry.moving.includes(b.id))
  return { buildings, clashes: findClashes(buildings, others, factory.levels), factory }
}

/** A carried group's belts, set down around its anchor. */
export function laidBelts(carry: Carry, anchor: Placed): Belt[] {
  return carry.belts.map((b) => ({
    ...b,
    via: b.via.map((v) => ({ levelId: anchor.levelId, x: anchor.x + v.dx, z: anchor.z + v.dz, yOffset: anchor.yOffset + v.dy })),
  }))
}

/** The factory minus some buildings and any wires and belts that led to them. */
function without(factory: Factory, gone: (b: Placed) => boolean): Pick<Factory, 'buildings' | 'wires' | 'belts'> {
  const buildings = factory.buildings.filter((b) => !gone(b))
  const left = new Set(buildings.map((b) => b.id))
  return {
    buildings,
    wires: factory.wires.filter((w) => left.has(w.a) && left.has(w.b)),
    belts: factory.belts.filter((b) => left.has(b.from.building) && left.has(b.to.building)),
  }
}

function samePlace(a: Placed, b: Placed) {
  return a.id === b.id && a.type === b.type && a.levelId === b.levelId && a.x === b.x && a.z === b.z && a.yOffset === b.yOffset && a.rot === b.rot
}

function neighbour(levels: Level[], id: string, by: 1 | -1): Level | undefined {
  const order = topDown(levels)
  return order[order.findIndex((l) => l.id === id) - by]
}

/** Names what is in the way, and its level when that is not the one being worked on. */
export function describeClashes(clashes: Placed[], factory: Factory, levelId: string): string {
  const first = clashes[0]!
  const elsewhere = first.levelId === levelId ? '' : ` on ${factory.levels.find((l) => l.id === first.levelId)!.name}`
  return `${labelOf(first.type)}${elsewhere}${clashes.length > 1 ? ` and ${clashes.length - 1} more` : ''}`
}
