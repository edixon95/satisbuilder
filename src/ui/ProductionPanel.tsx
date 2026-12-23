import { useMemo, useState } from 'react'
import { flowsOf } from '../calc/flow.ts'
import { type ItemFlow, productionOf, type Share } from '../calc/production.ts'
import { nameOf } from '../model/catalog.ts'
import type { Factory } from '../model/factory.ts'
import { choiceFor } from '../model/machine.ts'
import { usePlanner } from '../model/store.ts'
import { itemName, perMinute } from './format.ts'

export function ProductionPanel() {
  const [open, setOpen] = useState(false)
  const factory = usePlanner((s) => s.factory)
  const { buildings } = factory
  const belts = beltProblems(factory)
  const p = useMemo(() => productionOf(buildings), [buildings])
  const waiting = [...p.unset.values()].reduce((n, ids) => n + ids.length, 0)
  const empty = !p.makes.length && !p.short.length && !p.needs.length && !p.balanced.length
  if (empty && !waiting && !belts.length) return null

  return (
    <section className="panel production" aria-label="Production">
      <button className="summary" aria-expanded={open} onClick={() => setOpen(!open)}>
        <h2>Production <span aria-hidden>{open ? '▴' : '▾'}</span></h2>
        {!open && p.makes[0] && (
          <p>Makes {perMinute(p.makes[0].item, p.makes[0].net)} {itemName(p.makes[0].item)}{p.makes.length > 1 && ` and ${p.makes.length - 1} more`}</p>
        )}
        {p.short.length > 0 && <p className="bad">Short of {p.short.map((f) => itemName(f.item)).join(', ')}</p>}
        {!open && belts.map((b) => <p key={b.text} className="bad">{b.text}</p>)}
        {!open && waiting > 0 && <p className="hint">{waiting} machine{waiting === 1 ? '' : 's'} not set up</p>}
      </button>
      {open && (
        <div className="breakdown">
          {belts.length > 0 && (
            <>
              <h3>Belts and pipes</h3>
              {belts.map((b) => (
                <button key={b.text} className="line" onClick={b.show}><span>{b.text}</span><span className="hint">Show</span></button>
              ))}
            </>
          )}
          <Items title="Makes" flows={p.makes} />
          <Items title="Not making enough" flows={p.short} bad />
          <Items title="Needs bringing in" flows={p.needs} />
          <Items title="Made and used up here" flows={p.balanced} />
          {p.unset.size > 0 && (
            <>
              <h3>Not set up yet</h3>
              {[...p.unset].map(([type, ids]) => (
                <button key={type} className="line" onClick={() => usePlanner.getState().selectGroup(ids)}>
                  <span>{ids.length} × {nameOf(type)}</span>
                  <span className="hint">Pick {choiceFor(type)!.key}</span>
                </button>
              ))}
            </>
          )}
          <p className="hint">Per minute, with every machine working nonstop and items shared across the whole factory{factory.belts.length > 0 && '. Belt and pipe warnings follow what you have laid'}.</p>
        </div>
      )}
    </section>
  )
}

function beltProblems(factory: Factory): { text: string; show: () => void }[] {
  const { slow, jammed, starved, backed, broken, full, wrong, tooHigh } = flowsOf(factory)
  const { selectBelts, selectGroup } = usePlanner.getState()
  const belts = (n: number) => `${n} belt${n === 1 ? '' : 's'}`
  const pipes = (n: number) => `${n} pipe${n === 1 ? '' : 's'}`
  const isPipe = new Set(factory.belts.filter((b) => b.pipe).map((b) => b.id))
  const brokenPipes = broken.filter((id) => isPipe.has(id)).length
  const brokenText = [broken.length - brokenPipes && belts(broken.length - brokenPipes), brokenPipes && pipes(brokenPipes)].filter(Boolean).join(' and ')
  const machines = (n: number) => `${n} machine${n === 1 ? '' : 's'}`
  return [
    ...(backed.length ? [{ text: `${machines(backed.length)} held up by a by-product`, show: () => selectGroup(backed) }] : []),
    ...(broken.length ? [{ text: `${brokenText} can’t be built`, show: () => selectBelts(broken) }] : []),
    ...(slow.length ? [{ text: `${belts(slow.length)} too slow`, show: () => selectBelts(slow) }] : []),
    ...(jammed.length ? [{ text: `${belts(jammed.length)} jammed by the wrong item`, show: () => selectBelts(jammed) }] : []),
    ...(full.length ? [{ text: `${pipes(full.length)} too small`, show: () => selectBelts(full) }] : []),
    ...(tooHigh.length ? [{ text: `${pipes(tooHigh.length)} too high without a pump`, show: () => selectBelts(tooHigh) }] : []),
    ...(wrong.length ? [{ text: `${pipes(wrong.length)} with the wrong fluid`, show: () => selectBelts(wrong) }] : []),
    ...(starved.length ? [{ text: `${machines(starved.length)} not getting enough`, show: () => selectGroup(starved) }] : []),
  ]
}

function Items({ title, flows, bad = false }: { title: string; flows: ItemFlow[]; bad?: boolean }) {
  if (!flows.length) return null
  return (
    <>
      <h3>{title}</h3>
      {flows.map((f) => <Item key={f.item} flow={f} bad={bad} />)}
    </>
  )
}

/** One item; clicking it lists the machines behind the number. */
function Item({ flow, bad }: { flow: ItemFlow; bad: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button className="line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{open ? '▾' : '▸'} {itemName(flow.item)}</span>
        <span className={bad ? 'bad' : undefined}>
          {flow.net === 0 ? perMinute(flow.item, flow.made) : perMinute(flow.item, Math.abs(flow.net))}
          {bad && ' short'}
        </span>
      </button>
      {open && (
        <div className="shares">
          <Shares title="Made by" item={flow.item} shares={flow.makers} />
          <Shares title="Used by" item={flow.item} shares={flow.users} />
        </div>
      )}
    </>
  )
}

function Shares({ title, item, shares }: { title: string; item: string; shares: Share[] }) {
  return shares.map((s, i) => (
    <div key={s.type}>
      <span>{i === 0 && `${title} `}{s.count} × {nameOf(s.type)}</span>
      <span>{perMinute(item, s.rate)}</span>
    </div>
  ))
}
