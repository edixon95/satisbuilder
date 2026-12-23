import { useMemo, useState } from 'react'
import { madeFrom, materialsOf, rawOf, recipeFor, type RecipeChoice, recipesFor, wholeItems } from '../calc/materials.ts'
import { game } from '../data/index.ts'
import type { Amounts } from '../data/types.ts'
import { usePlanner } from '../model/store.ts'
import { itemName } from './format.ts'

const NONE: RecipeChoice = {}
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })
const amountOf = (item: string, n: number) =>
  game.items[item]?.form === 'solid' ? number.format(wholeItems(n)) : `${number.format(n)} m³`

/** Most first. */
const sorted = (amounts: Amounts) =>
  Object.entries(amounts).sort(([a, n], [b, m]) => m - n || itemName(a).localeCompare(itemName(b)))

/** Everything needed to build the factory. */
export function MaterialsPanel() {
  const [open, setOpen] = useState(false)
  const [raw, setRaw] = useState(false)
  const factory = usePlanner((s) => s.factory)
  const choice = factory.recipeChoice ?? NONE
  const { parts, unknown } = useMemo(() => materialsOf(factory), [factory])
  const list = useMemo(() => sorted(raw ? rawOf(parts, choice) : parts), [parts, choice, raw])
  const kinds = Object.keys(parts).length
  if (!kinds) return null

  return (
    <section className="panel production" aria-label="Materials">
      <button className="summary" aria-expanded={open} onClick={() => setOpen(!open)}>
        <h2>Materials <span aria-hidden>{open ? '▴' : '▾'}</span></h2>
        {!open && <p>{kinds} kind{kinds === 1 ? '' : 's'} of part to build this</p>}
      </button>
      {open && (
        <div className="breakdown">
          <div className="views">
            <button aria-pressed={!raw} onClick={() => setRaw(false)}>Parts</button>
            <button aria-pressed={raw} onClick={() => setRaw(true)}>Raw materials</button>
          </div>
          {list.map(([item, amount]) =>
            raw ? <div key={item} className="line"><span>{itemName(item)}</span><span>{amountOf(item, amount)}</span></div>
              : <Part key={item} item={item} amount={amount} choice={choice} above={[]} />)}
          <p className="hint">
            {raw ? 'To make every part from scratch. By-products are not reused.' : 'To build everything here. Click a part to see what it’s made from.'}
            {unknown > 0 && ` Leaves out ${unknown} building${unknown === 1 ? '' : 's'} with no known cost.`}
          </p>
        </div>
      )}
    </section>
  )
}

/** One part; clicking it shows what goes into it, all the way down. */
function Part({ item, amount, choice, above }: { item: string; amount: number; choice: RecipeChoice; above: string[] }) {
  const [open, setOpen] = useState(false)
  const made = madeFrom(item, amount, choice, above)
  if (!made)
    return <div className="line leaf"><span>{itemName(item)}</span><span>{amountOf(item, amount)}</span></div>
  const options = recipesFor(item)
  return (
    <>
      <button className="line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>{open ? '▾' : '▸'} {itemName(item)}</span>
        <span>{amountOf(item, amount)}</span>
      </button>
      {open && (
        <div className="inside">
          {options.length > 1 && (
            <select
              aria-label={`Recipe for ${itemName(item)}`}
              value={recipeFor(item, choice)!.id}
              onChange={(e) => usePlanner.getState().chooseRecipe(item, e.target.value === options[0]!.id ? null : e.target.value)}
            >
              {options.map((o) => <option key={o.id} value={o.id}>{o.name}{o.alternate ? ' (alternate)' : ''}</option>)}
            </select>
          )}
          {sorted(made).map(([id, n]) => <Part key={id} item={id} amount={n} choice={choice} above={[...above, item]} />)}
        </div>
      )}
    </>
  )
}
