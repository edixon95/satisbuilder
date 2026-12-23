import { useMemo } from 'react'
import { productionOf } from '../calc/production.ts'
import { buildingOf } from '../model/catalog.ts'
import type { Placed, Purity } from '../model/factory.ts'
import { depositUnder, landName } from '../model/land.ts'
import { choiceFor, flowOf, MAX_CLOCK, shardsFor } from '../model/machine.ts'
import { usePlanner } from '../model/store.ts'
import { Field } from './Field.tsx'
import { itemName, perMinute, trimmed } from './format.ts'

const MIXED = 'mixed'
const PURITIES: [Purity, string][] = [['impure', 'Impure'], ['normal', 'Normal'], ['pure', 'Pure']]

/** Setup for one machine, or for several of the same kind at once. */
export function MachineSettings({ machines }: { machines: Placed[] }) {
  const factory = usePlanner((s) => s.factory)
  const { configure, selectLand } = usePlanner.getState()
  const type = machines[0]!.type
  const { overclock, purity } = buildingOf(type)
  const choice = choiceFor(type)
  const total = useMemo(() => productionOf(machines), [machines])
  if (!choice && !overclock && !purity) return null

  // On a deposit, what it holds decides these; otherwise they are picked by hand.
  const sites = machines.map((b) => depositUnder(b, factory))
  const sited = sites.every(Boolean)

  const ids = machines.map((b) => b.id)
  const same = <T,>(get: (b: Placed) => T): T | typeof MIXED => {
    const first = get(machines[0]!)
    return machines.every((b) => get(b) === first) ? first : MIXED
  }
  const clock = same((b) => b.clock ?? 100)
  const picked = choice ? same((b) => b[choice.key] ?? '') : ''
  const node = same((b) => b.purity ?? 'normal')

  // The first product at 100%, for working out a speed from a target rate.
  const base = flowOf({ ...machines[0]!, clock: 100 })
  const target = picked !== MIXED && node !== MIXED && overclock ? Object.entries(base?.makes ?? {})[0] : undefined
  function aimFor(rate: number) {
    const needed = Math.round((rate / (target![1] * machines.length)) * 1e6) / 1e4
    if (needed > MAX_CLOCK) {
      const count = Math.ceil(rate / (target![1] * (MAX_CLOCK / 100)))
      usePlanner.setState({ notice: `That needs ${trimmed(needed)}% speed. Use at least ${count} machines` })
    } else configure(ids, { clock: needed })
  }

  return (
    <div className="setup">
      {sited && (
        <>
          <span>On</span>
          {sites.length === 1
            ? <button onClick={() => selectLand(sites[0]!.id)}>{landName(sites[0]!)}</button>
            : <span>{sites.length} deposits</span>}
        </>
      )}
      {!sited && choice && choice.options.length > 1 && (
        <>
          <label htmlFor="setup-choice">{choice.title}</label>
          <select
            id="setup-choice"
            value={choice.options.some((o) => o.id === picked) || picked === MIXED ? picked : ''}
            onChange={(e) => configure(ids, { [choice.key]: e.target.value || undefined })}
          >
            <option value="">Not set</option>
            {picked === MIXED && <option value={MIXED} disabled>Mixed</option>}
            {choice.options.filter((o) => !o.alternate).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            {choice.options.some((o) => o.alternate) && (
              <optgroup label="Alternate recipes">
                {choice.options.filter((o) => o.alternate).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </optgroup>
            )}
          </select>
        </>
      )}
      {!sited && purity && (
        <>
          <label htmlFor="setup-node">{choice ? 'Node' : 'Geyser'}</label>
          <select id="setup-node" value={node} onChange={(e) => configure(ids, { purity: e.target.value as Purity })}>
            {node === MIXED && <option value={MIXED} disabled>Mixed</option>}
            {PURITIES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </>
      )}
      {overclock && (
        <>
          <label htmlFor="setup-clock">Speed (%)</label>
          <Field
            id="setup-clock"
            type="number"
            value={clock === MIXED ? '' : `${clock}`}
            placeholder="Mixed"
            onSave={(v) => v.trim() && Number(v) !== clock && configure(ids, { clock: Number(v) })}
          />
        </>
      )}
      {target && clock !== MIXED && (
        <>
          <label htmlFor="setup-target">{itemName(target[0])} per min</label>
          <Field
            id="setup-target"
            type="number"
            value={trimmed((target[1] * machines.length * clock) / 100)}
            onSave={(v) => v.trim() && v !== trimmed((target[1] * machines.length * clock) / 100) && aimFor(Number(v))}
          />
        </>
      )}
      {clock !== MIXED && clock > 100 && (
        <p className="hint">
          Needs {shardsFor(clock)} Power Shard{shardsFor(clock) === 1 ? '' : 's'}{machines.length > 1 && ' in each'}
        </p>
      )}
      <Rates title="Uses" rates={[...total.needs, ...total.short, ...total.balanced].map((f) => [f.item, f.used])} />
      <Rates title="Makes" rates={[...total.makes, ...total.short, ...total.balanced].map((f) => [f.item, f.made])} />
    </div>
  )
}

function Rates({ title, rates }: { title: string; rates: [string, number][] }) {
  if (!rates.length) return null
  return (
    <table>
      <caption>{title}</caption>
      <tbody>
        {rates.map(([item, rate]) => (
          <tr key={item}><th scope="row">{itemName(item)}</th><td>{perMinute(item, rate)}</td></tr>
        ))}
      </tbody>
    </table>
  )
}
