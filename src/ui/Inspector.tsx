import { game, ports } from '../data/index.ts'
import { buildingOf, labelOf } from '../model/catalog.ts'
import type { Placed } from '../model/factory.ts'
import { drawOf, outputOf } from '../model/machine.ts'
import { isPole, wireSlots, wiresOn } from '../model/wiring.ts'
import { Field } from './Field.tsx'
import { MachineSettings } from './MachineSettings.tsx'
import { usePlanner } from '../model/store.ts'
import { flowsOf } from '../calc/flow.ts'
import { wiringOf } from '../calc/grids.ts'
import { powerOf } from '../calc/power.ts'
import { itemName, megawatts, perMinute } from './format.ts'

export function Inspector() {
  const selection = usePlanner((s) => s.selection)
  const buildings = usePlanner((s) => s.factory.buildings)
  const carrying = usePlanner((s) => s.carry !== null)
  const { startMoving, startCopying, rotate, remove } = usePlanner.getState()
  const chosen = buildings.filter((b) => selection.includes(b.id))
  if (!chosen.length || carrying) return null

  const one = chosen.length === 1 ? chosen[0]! : null
  return (
    <aside className="panel inspector" aria-label="Selection">
      <h2>{one ? labelOf(one.type) : chosen.every((b) => b.type === chosen[0]!.type) ? `${chosen.length} × ${labelOf(chosen[0]!.type)}` : `${chosen.length} buildings`}</h2>
      {chosen.every((b) => b.type === chosen[0]!.type) && <MachineSettings machines={chosen} />}
      {one && <Supply building={one} />}
      {one && wireSlots(one.type) > 0 && <WireDetails building={one} />}
      {!one && <GroupPower buildings={chosen} />}
      {one && <Details building={one} />}
      <div className="actions">
        <button onClick={startMoving}>Move <kbd>M</kbd></button>
        <button onClick={rotate}>Rotate <kbd>R</kbd></button>
        <button onClick={startCopying}>Duplicate <kbd>Ctrl D</kbd></button>
        <button className="danger" onClick={remove}>Delete <kbd>Del</kbd></button>
      </div>
    </aside>
  )
}

/** What the belts allow this machine to do, when they hold it back. */
function Supply({ building }: { building: Placed }) {
  const flow = usePlanner((s) => flowsOf(s.factory).machines.get(building.id))
  const missing = Object.entries(flow?.missing ?? {})
  if (!flow || (!missing.length && !flow.stuck)) return null
  const speed = Math.floor(flow.speed * 100 + 0.01)
  return (
    <>
      {flow.stuck && (
        <p className="bad supply-note">
          {speed === 0 ? 'Stops' : `Runs at ${speed}%`}: {itemName(flow.stuck)} {speed === 0 ? 'has nowhere to go' : 'isn’t used up fast enough'}.{' '}
          {game.items[flow.stuck]?.form === 'solid'
            ? 'Send it to another machine, storage or an AWESOME Sink.'
            : 'Use it in another machine, or package it for an AWESOME Sink.'}
        </p>
      )}
      {missing.length > 0 && <p className="bad supply-note">
      Runs at {speed}%: needs {missing.map(([item, rate]) => `${perMinute(item, rate)} more ${itemName(item)}`).join(' and ')}
      </p>}
    </>
  )
}

function WireDetails({ building: b }: { building: Placed }) {
  const factory = usePlanner((s) => s.factory)
  const { startWiring, disconnect, setSupply } = usePlanner.getState()
  const used = wiresOn(factory.wires, b.id).length
  const { started, states } = wiringOf(factory)
  const state = started ? states.get(b.id) : undefined
  return (
    <div className="wiring">
      <dl>
        <dt>Wires</dt><dd>{used} of {wireSlots(b.type, factory.daisyChain)}</dd>
        {state && (
          <>
            <dt>Power</dt>
            <dd className={state === 'on' ? 'good' : 'bad'}>
              {state === 'on' ? 'On' : state === 'short' ? 'Off, grid overloaded' : 'Not powered'}
            </dd>
          </>
        )}
      </dl>
      {isPole(b.type) && (
        <div className="supply">
          <label htmlFor="supply">From main grid (MW)</label>
          <Field id="supply" type="number" value={`${b.supply ?? 0}`} onSave={(v) => Number(v) !== (b.supply ?? 0) && setSupply(b.id, v.trim() ? Number(v) : 0)} />
        </div>
      )}
      <div className="row">
        <button onClick={startWiring}>Wire <kbd>W</kbd></button>
        <button disabled={!used} onClick={() => disconnect([b.id])}>Unplug all</button>
      </div>
    </div>
  )
}

function GroupPower({ buildings }: { buildings: Placed[] }) {
  const { used, generated } = powerOf(buildings)
  if (!used && !generated) return null
  return (
    <dl>
      {used > 0 && <><dt>Uses</dt><dd>{megawatts(used)}</dd></>}
      {generated > 0 && <><dt>Generates</dt><dd>{megawatts(generated)}</dd></>}
    </dl>
  )
}

function Details({ building }: { building: Placed }) {
  const { type, x, z, yOffset: height, rot } = building
  const { bounds } = buildingOf(type)
  const [power, generates] = [drawOf(building), outputOf(building)]
  const [w, h, d] = [0, 1, 2].map((i) => Math.round((bounds.max[i]! - bounds.min[i]!) * 10) / 10)
  const list = ports[type] ?? []
  const count = (dir: string) => list.filter((p) => p.dir === dir).length
  return (
    <>
      <dl>
        <dt>Size</dt><dd>{w} × {d} × {h} m</dd>
        <dt>Position</dt><dd>{x}, {z}, up {height} m, {rot}°</dd>
        {power !== 0 && <><dt>Uses</dt><dd>{megawatts(power)}</dd></>}
        {generates !== 0 && <><dt>Generates</dt><dd>{megawatts(generates)}</dd></>}
        {list.length > 0 && <><dt>Ports</dt><dd>{count('in')} in, {count('out')} out</dd></>}
      </dl>
      {list.some((p) => !p.verified) && <p className="hint">Port positions are estimates.</p>}
    </>
  )
}
