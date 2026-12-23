import { useState } from 'react'
import { labelOf } from '../model/catalog.ts'
import { flowsOf } from '../calc/flow.ts'
import { wiringOf } from '../calc/grids.ts'
import { describeBelt, pathsOf, previewBelt, tiersOf } from '../model/belts.ts'
import type { Belt, Factory, Land, Tier } from '../model/factory.ts'
import { describeClashes, type PlannerState, usePlanner } from '../model/store.ts'
import { itemName, perMinute, tierName, trimmed } from './format.ts'
import { depositName, describeDeposit, landName, siteHint } from '../model/land.ts'
import { describe } from '../model/machine.ts'
import { wireBetween, wireLength, wireProblem } from '../model/wiring.ts'
import { Scene } from '../scene/Scene.tsx'
import { BeltInspector, pipeProblem } from './BeltInspector.tsx'
import { FactoryMenu } from './FactoryMenu.tsx'
import { Inspector } from './Inspector.tsx'
import { LandInspector } from './LandInspector.tsx'
import { LevelPanel } from './LevelPanel.tsx'
import { MaterialsPanel } from './MaterialsPanel.tsx'
import { Palette } from './Palette.tsx'
import { PowerPanel } from './PowerPanel.tsx'
import { ProductionPanel } from './ProductionPanel.tsx'
import { useShortcuts } from './useShortcuts.ts'
import './app.css'

export function App() {
  useShortcuts()
  const [hovered, setHovered] = useState<string | null>(null)
  return (
    <div className="app">
      <Palette />
      <main onPointerLeave={() => { setHovered(null); usePlanner.getState().setCursor(null) }}>
        <Scene hovered={hovered} onHover={setHovered} />
        <div className="left">
          <FactoryMenu />
          <Toolbar />
          <LevelPanel />
        </div>
        <div className="right">
          <Inspector />
          <BeltInspector />
          <LandInspector />
          <PowerPanel />
          <ProductionPanel />
          <MaterialsPanel />
        </div>
        <Status hovered={hovered} />
      </main>
    </div>
  )
}

function Toolbar() {
  const canUndo = usePlanner((s) => s.past.length > 0)
  const canRedo = usePlanner((s) => s.future.length > 0)
  const fine = usePlanner((s) => s.fineSnap)
  const wiring = usePlanner((s) => s.wiring !== null)
  const belting = usePlanner((s) => s.belting && (s.belting.pipe ? 'pipe' : 'belt'))
  const tier = usePlanner((s) => (s.belting?.pipe ? s.pipeTier : s.beltTier))
  const { undo, redo, toggleFineSnap, startWiring, startBelting, setBeltTier } = usePlanner.getState()
  return (
    <div className="panel toolbar">
      <button onClick={undo} disabled={!canUndo} title="Ctrl+Z">Undo</button>
      <button onClick={redo} disabled={!canRedo} title="Ctrl+Y">Redo</button>
      <button onClick={toggleFineSnap} aria-pressed={fine} title="G">Fine snap</button>
      <button
        onClick={() => (wiring ? usePlanner.setState({ wiring: null, notice: null }) : startWiring())}
        aria-pressed={wiring}
        title="W"
      >
        Wire
      </button>
      <button
        onClick={() => (belting === 'belt' ? usePlanner.setState({ belting: null, notice: null }) : startBelting())}
        aria-pressed={belting === 'belt'}
        title="B"
      >
        Belt
      </button>
      <button
        onClick={() => (belting === 'pipe' ? usePlanner.setState({ belting: null, notice: null }) : startBelting(true))}
        aria-pressed={belting === 'pipe'}
        title="P"
      >
        Pipe
      </button>
      {belting && (
        <select aria-label={belting === 'pipe' ? 'Pipe tier' : 'Belt tier'} value={tier} onChange={(e) => setBeltTier(Number(e.target.value) as Tier)}>
          {tiersOf(belting === 'pipe').map((t) => <option key={t} value={t}>{tierName(t, belting === 'pipe')}</option>)}
        </select>
      )}
    </div>
  )
}

function Status({ hovered }: { hovered: string | null }) {
  const carry = usePlanner((s) => s.carry)
  const clash = usePlanner((s) => s.ghost?.clashes.length ? describeClashes(s.ghost.clashes, s.factory, s.activeLevel) : null)
  const notice = usePlanner((s) => s.notice)
  const saveError = usePlanner((s) => s.saveError)
  const factory = usePlanner((s) => s.factory)
  const wiring = usePlanner((s) => s.wiring)
  const wire = wiring && wireHint(factory, wiring.from, hovered)
  const belting = usePlanner((s) => s.belting)
  const belt = belting && beltHint(factory, belting)
  const hoveredBelt = factory.belts.find((b) => b.id === hovered)
  const starved = flowsOf(factory).starved.length > 0
  const backed = flowsOf(factory).backed.length > 0
  const power = wiringOf(factory)
  const flagged = power.started ? new Set(power.states.values()) : new Set()
  const manyLevels = usePlanner((s) => s.factory.levels.length > 1)
  const building = usePlanner((s) => s.factory.buildings.find((b) => b.id === hovered))

  const landing = usePlanner((s) => s.landing)
  const draft = usePlanner((s) => s.draft)
  const selectedLand = usePlanner((s) => s.selectedLand)
  const shape = factory.land.find((l) => l.id === (hovered ?? selectedLand)) ?? factory.land.find((l) => l.id === selectedLand)
  const held = usePlanner((s) => (s.carry?.items.length === 1 ? s.ghost?.buildings[0] : undefined))
  const hint = held && siteHint(held.type, held, factory)

  let text = 'Pick a building to place, or click one to select it. Drag to pan, right-drag to orbit, scroll to zoom.'
  let bad = false
  if (clash) {
    text = `Overlaps ${clash}`
    bad = true
  } else if (notice || saveError) {
    text = notice ?? saveError!
    bad = true
  } else if (carry) {
    const what = carry.items.length === 1 ? labelOf(carry.items[0]!.type) : `${carry.items.length} buildings`
    text = `${what}: click to ${carry.source === 'move' ? 'drop' : 'place'}, R to rotate, ${manyLevels ? 'Page Up/Down to change level, ' : ''}Esc to ${carry.source === 'move' ? 'cancel' : 'stop'}`
    if (hint) text = `${what}: ${hint}. Click to place it here anyway`
  } else if (draft) text = sizeOf(draft)
  else if (landing) {
    text = landing.kind === 'deposit'
      ? `${depositName(landing.type)}: click where it is, Esc to stop`
      : `${landing.kind === 'mountain' ? 'Mountain' : 'Lake'}: drag across the ground to block it out, Esc to stop`
  } else if (wire) {
    text = wire.text
    bad = wire.bad
  } else if (belt) {
    text = belt.text
    bad = belt.bad
  } else if (hoveredBelt) {
    const summary = beltSummary(factory, hoveredBelt)
    text = summary.text
    bad = summary.bad
  } else if (building) text = describe(building)
  else if (shape && shape.id !== selectedLand) text = shape.kind === 'deposit' ? describeDeposit(shape, factory) : sizeOf(shape)
  else if (shape) {
    text = shape.kind === 'deposit' ? 'Drag the ring to move it'
      : shape.kind === 'lake' ? 'Drag a corner to resize it, or the ring to move it'
      : 'Drag the arrow up or down for height, a corner to resize, or the ring to move'
  }

  return (
    <footer className="panel status">
      <span role="status" className={bad ? 'bad' : undefined}>{text}</span>
      <span className="legend">
        {flagged.has('off') && <><i className="off" />No power</>}
        {flagged.has('short') && <><i className="short" />Grid overloaded</>}
        {starved && <><i className="starved" />Not enough items</>}
        {backed && <><i className="backed" />Backed up</>}
        <i className="in" />Input <i className="out" />Output <i className="est" />Paler = estimated
      </span>
    </footer>
  )
}

function sizeOf(l: Land): string {
  if (l.kind === 'deposit') return landName(l)
  return `${landName(l)}, ${l.width} × ${l.depth} m${l.kind === 'mountain' ? `, ${l.height} m high` : ''}`
}

function wireHint(factory: Factory, fromId: string | null, hoveredId: string | null): { text: string; bad: boolean } {
  const find = (id: string | null) => factory.buildings.find((b) => b.id === id)
  const [from, to] = [find(fromId), find(hoveredId)]
  if (!from) return { text: 'Wire: click a generator, pole or machine to start from. Esc to stop', bad: false }
  const start = `Wire from ${labelOf(from.type)}`
  if (!to || to === from) return { text: `${start}: click what to connect, Esc to start elsewhere`, bad: false }
  if (wireBetween(factory.wires, from.id, to.id)) return { text: `${start}: click to unplug ${labelOf(to.type)}`, bad: false }
  const problem = wireProblem(factory, from, to)
  if (problem) return { text: problem, bad: true }
  return { text: `${start}: click to connect ${labelOf(to.type)} (${Math.round(wireLength(from, to, factory.levels))} m)`, bad: false }
}

function beltHint(factory: Factory, belting: NonNullable<PlannerState['belting']>): { text: string; bad: boolean } {
  const name = (id?: string) => labelOf(factory.buildings.find((b) => b.id === id)?.type ?? '')
  if (!belting.from) return { text: `${belting.pipe ? 'Pipe' : 'Belt'}: click a machine or a port arrow to start from. Keys 1 to ${belting.pipe ? 2 : 6} pick the tier, Esc to stop`, bad: false }
  const start = `${belting.pipe ? 'Pipe' : 'Belt'} from ${name(belting.from.building)}`
  const preview = previewBelt(factory, belting)
  if (!belting.hover || !preview?.plan) {
    const problem = belting.point && preview?.path.problem
    return problem ? { text: problem, bad: true } : { text: `${start}: click where it goes, or the floor to add a corner. Esc to step back`, bad: false }
  }
  if ('problem' in preview.plan) return { text: preview.plan.problem, bad: true }
  const length = `${Math.round(preview.path.length)} m${preview.path.lift ? (belting.pipe ? ', going straight up' : ' with a lift') : ''}`
  return { text: `${start}: click to connect ${name(belting.hover.building)} (${length})`, bad: false }
}

function beltSummary(factory: Factory, belt: Belt): { text: string; bad: boolean } {
  const start = `Mk.${belt.tier} ${belt.pipe ? 'pipe' : 'belt'}, ${describeBelt(belt, factory)}`
  const problem = pathsOf(factory).get(belt.id)?.problem
  if (problem) return { text: `${start}. ${problem}`, bad: true }
  const pipe = flowsOf(factory).pipes.get(belt.id)
  if (pipe) {
    const problem = pipeProblem(pipe, belt.tier)
    if (problem) return { text: `${start}. ${problem}`, bad: true }
    return { text: `${start}: ${pipe.fluid ? `${perMinute(pipe.fluid, pipe.rate)} ${itemName(pipe.fluid)}, of ${pipe.capacity}` : 'empty'}`, bad: false }
  }
  const flow = flowsOf(factory).belts.get(belt.id)
  if (!flow) return { text: start, bad: false }
  if (flow.jammed.length) return { text: `${start}: jammed, nothing there uses ${flow.jammed.map(itemName).join(' or ')}`, bad: true }
  const load = `${trimmed(Math.round(flow.total * 100) / 100)} of ${flow.capacity}/min`
  const items = Object.keys(flow.items).map(itemName).join(', ')
  return { text: `${start}: ${load}${items && ` ${items}`}${flow.wanted ? ', too slow' : ''}`, bad: flow.wanted !== null }
}
