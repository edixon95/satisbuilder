import { type BeltFlow, flowsOf } from '../calc/flow.ts'
import type { PipeFlow } from '../calc/fluids.ts'
import { capacityOf, describeBelt, pathsOf, tiersOf } from '../model/belts.ts'
import type { Tier } from '../model/factory.ts'
import { usePlanner } from '../model/store.ts'
import { itemName, perMinute, tierName, trimmed } from './format.ts'

export function BeltInspector() {
  const factory = usePlanner((s) => s.factory)
  const selected = usePlanner((s) => s.selectedBelts)
  const { changeBelts, remove } = usePlanner.getState()
  const belts = factory.belts.filter((b) => selected.includes(b.id))
  if (!belts.length) return null

  const ids = belts.map((b) => b.id)
  const one = belts.length === 1 ? belts[0]! : null
  const tier = belts.every((b) => b.tier === belts[0]!.tier) ? belts[0]!.tier : ''
  const path = one && pathsOf(factory).get(one.id)
  const flow = one && flowsOf(factory).belts.get(one.id)
  const fluid = one && flowsOf(factory).pipes.get(one.id)
  const pipes = belts.filter((b) => b.pipe).length
  const kind = pipes === belts.length ? 'pipe' : pipes ? 'belts and pipes' : 'belt'
  const title = one ? (one.pipe ? 'Pipe' : 'Conveyor belt') : `${belts.length} ${kind}${kind.endsWith('s') ? '' : 's'}`

  return (
    <aside className="panel inspector" aria-label="Belt">
      <h2>{title}</h2>
      {one && <p className="hint">{describeBelt(one, factory)}</p>}
      <div className="setup">
        <label htmlFor="belt-tier">Tier</label>
        <select id="belt-tier" value={tier} onChange={(e) => changeBelts(ids, { tier: Number(e.target.value) as Tier })}>
          {!tier && <option value="" disabled>Mixed</option>}
          {tiersOf(pipes > 0).map((t) => <option key={t} value={t}>{kind === 'belts and pipes' ? `Mk.${t}` : tierName(t, pipes > 0)}</option>)}
        </select>
      </div>
      {path?.problem && <p className="bad">{path.problem}. Nothing moves along it.</p>}
      {flow && <Load flow={flow} />}
      {fluid && <PipeLoad flow={fluid} tier={one!.tier} />}
      {path && (
        <dl>
          <dt>Length</dt><dd>{trimmed(Math.round(path.length * 10) / 10)} m</dd>
          {path.lift && <><dt>{one!.pipe ? 'Straight up' : 'Lift'}</dt><dd>{trimmed(Math.round(Math.abs(path.lift.to - path.lift.from) * 10) / 10)} m</dd></>}
        </dl>
      )}
      {one && (
        <label className="check">
          <input type="checkbox" checked={one.lift ?? false} onChange={(e) => changeBelts(ids, { lift: e.target.checked })} />
          {one.pipe ? 'Go straight up, not at a slope' : 'Use a lift for the change in height'}
        </label>
      )}
      <div className="actions">
        <button className="danger" onClick={remove}>Delete <kbd>Del</kbd></button>
      </div>
    </aside>
  )
}

function Load({ flow }: { flow: BeltFlow }) {
  const items = Object.entries(flow.items)
  const enough = flow.wanted !== null ? tiersOf().find((t) => capacityOf(t) >= flow.wanted! * (1 - 1e-6)) : undefined
  return (
    <>
      <table>
        <caption>Carries</caption>
        <tbody>
          {items.map(([item, rate]) => <tr key={item}><th scope="row">{itemName(item)}</th><td>{perMinute(item, rate)}</td></tr>)}
          {!items.length && <tr><th scope="row">Nothing</th><td /></tr>}
        </tbody>
      </table>
      <div className="meter" role="img" aria-label={`${Math.round((flow.total / flow.capacity) * 100)}% full`}>
        <i style={{ width: `${Math.min(100, (flow.total / flow.capacity) * 100)}%` }} className={flow.wanted ? 'full' : undefined} />
      </div>
      {flow.wanted !== null && (
        <p className="bad">
          Too slow: {trimmed(Math.round(flow.wanted * 10) / 10)}/min could flow.{' '}
          {enough ? `Mk.${enough} is enough.` : 'Split it over more belts.'}
        </p>
      )}
      {flow.jammed.length > 0 && <p className="bad">Jammed: nothing at the end uses {flow.jammed.map(itemName).join(' or ')}.</p>}
    </>
  )
}

/** What is wrong with a pipe and how to fix it, or null. */
export function pipeProblem(flow: PipeFlow, tier: Tier): string | null {
  const metres = flow.tooHigh !== null && Math.ceil(flow.tooHigh * 10) / 10
  if (flow.wrong) return `Wrong fluid: ${flow.wrong}`
  if (metres) return `Too high: the fluid falls ${metres} m short. Add a pump lower down`
  if (flow.full) return tier === 1 ? 'Full, and more is needed. Use Mk.2' : 'Full, and more is needed. Lay a second pipe'
  return null
}

function PipeLoad({ flow, tier }: { flow: PipeFlow; tier: Tier }) {
  const problem = pipeProblem(flow, tier)
  return (
    <>
      <table>
        <caption>Carries</caption>
        <tbody>
          <tr>
            <th scope="row">{flow.fluid ? itemName(flow.fluid) : 'Nothing'}</th>
            <td>{flow.fluid && perMinute(flow.fluid, flow.rate)}</td>
          </tr>
        </tbody>
      </table>
      <div className="meter" role="img" aria-label={`${Math.round((flow.rate / flow.capacity) * 100)}% full`}>
        <i style={{ width: `${Math.min(100, (flow.rate / flow.capacity) * 100)}%` }} className={flow.full ? 'full' : undefined} />
      </div>
      {problem && <p className="bad">{problem}.</p>}
    </>
  )
}
