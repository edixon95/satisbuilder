import type { Purity } from '../model/factory.ts'
import { nameOf } from '../model/catalog.ts'
import { depositName, depositTypes, landName, machineOn } from '../model/land.ts'
import { usePlanner } from '../model/store.ts'
import { Field } from './Field.tsx'

/** Details of the selected deposit, mountain or lake. */
export function LandInspector() {
  const factory = usePlanner((s) => s.factory)
  const id = usePlanner((s) => s.selectedLand)
  const draft = usePlanner((s) => s.draft)
  const { changeLand, remove } = usePlanner.getState()
  const land = draft ?? factory.land.find((l) => l.id === id)
  if (!land) return null
  const machine = land.kind === 'deposit' ? machineOn(land, factory) : undefined

  const size = (key: 'width' | 'depth' | 'height', label: string, value: number) => (
    <>
      <label htmlFor={`land-${key}`}>{label} (m)</label>
      <Field id={`land-${key}`} type="number" value={`${value}`} onSave={(v) => v.trim() && Number(v) !== value && changeLand(land.id, { [key]: Number(v) })} />
    </>
  )
  return (
    <aside className="panel inspector" aria-label="Map shape">
      <h2>{land.kind === 'deposit' ? 'Deposit' : landName(land)}</h2>
      <div className="setup">
        {land.kind === 'deposit' ? (
          <>
            <label htmlFor="land-type">Resource</label>
            <select id="land-type" value={land.type} onChange={(e) => changeLand(land.id, { type: e.target.value })}>
              {!depositTypes.includes(land.type) && <option value={land.type}>{depositName(land.type)}</option>}
              {depositTypes.map((t) => <option key={t} value={t}>{depositName(t)}</option>)}
            </select>
            <label htmlFor="land-purity">Purity</label>
            <select id="land-purity" value={land.purity ?? 'normal'} onChange={(e) => changeLand(land.id, { purity: e.target.value as Purity })}>
              <option value="impure">Impure</option>
              <option value="normal">Normal</option>
              <option value="pure">Pure</option>
            </select>
          </>
        ) : (
          <>
            {size('width', 'Width', land.width)}
            {size('depth', 'Length', land.depth)}
            {land.kind === 'mountain' && size('height', 'Height', land.height)}
          </>
        )}
      </div>
      {land.kind === 'deposit' && (
        <p className="hint">{machine ? `Used by the ${nameOf(machine.type)} on it.` : 'Nothing is using it yet.'}</p>
      )}
      <div className="actions">
        <button className="danger" onClick={remove}>Delete <kbd>Del</kbd></button>
      </div>
    </aside>
  )
}
