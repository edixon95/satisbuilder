import { useState } from 'react'
import { finishes, finishOf, isFloor, nameOf, palette } from '../model/catalog.ts'
import { footprint } from '../model/geometry.ts'
import { depositColor, depositName, depositTypes } from '../model/land.ts'
import { usePlanner } from '../model/store.ts'
import { COLORS, colorOf } from '../scene/colors.ts'

export function Palette() {
  const [query, setQuery] = useState('')
  const [finish, setFinish] = useState(finishes[0]!)
  const landing = usePlanner((s) => s.landing)
  const { startLanding } = usePlanner.getState()
  const startPlacing = usePlanner((s) => s.startPlacing)
  const placing = usePlanner((s) => (s.carry?.source === 'new' ? s.carry.items[0]!.type : null))

  /** Swaps the foundation in hand too, so the new finish applies straight away. */
  function changeFinish(next: string) {
    setFinish(next)
    if (!placing || !isFloor(placing)) return
    const same = palette.flatMap((g) => g.types).find((t) => nameOf(t) === nameOf(placing) && finishOf(t) === next)
    if (same) startPlacing(same)
  }

  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const groups = palette
    .map((g) => ({
      ...g,
      types: g.types.filter((t) => (!isFloor(t) || finishOf(t) === finish) && words.every((w) => `${nameOf(t)} ${g.title}`.toLowerCase().includes(w))),
    }))
    .filter((g) => g.types.length)

  const land = [
    { name: 'Mountain', color: COLORS.mountain, tool: { kind: 'mountain' as const } },
    { name: 'Lake', color: COLORS.lake, tool: { kind: 'lake' as const } },
    ...depositTypes.map((type) => ({ name: depositName(type), color: depositColor(type), tool: { kind: 'deposit' as const, type } })),
  ].filter(({ name }) => words.every((w) => `${name} map land resource deposit node`.toLowerCase().includes(w)))

  return (
    <aside className="panel palette" aria-label="Buildings">
      <input
        type="search"
        placeholder="Search buildings"
        aria-label="Search buildings"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="groups">
        {land.length > 0 && (
          <details open={words.length > 0 || undefined}>
            <summary>Mountains, lakes and deposits</summary>
            <section>
              {land.map(({ name, color, tool }) => (
                <button
                  key={name}
                  aria-pressed={landing?.kind === tool.kind && (tool.kind !== 'deposit' || (landing.kind === 'deposit' && landing.type === tool.type))}
                  onClick={(e) => {
                    e.currentTarget.blur()
                    startLanding(tool)
                  }}
                >
                  <i style={{ background: color }} />
                  <span>{name}</span>
                  <small>{tool.kind === 'deposit' ? '' : 'drag'}</small>
                </button>
              ))}
            </section>
          </details>
        )}
        {groups.map((g) => (
          <section key={g.title}>
            <h2>{g.title}</h2>
            {isFloor(g.types[0]!) && (
              <select aria-label="Foundation finish" value={finish} onChange={(e) => changeFinish(e.target.value)}>
                {finishes.map((f) => <option key={f}>{f}</option>)}
              </select>
            )}
            {g.types.map((type) => {
              const { width, depth } = footprint(type, 0)
              return (
                <button
                  key={type}
                  aria-pressed={placing === type}
                  onClick={(e) => {
                    e.currentTarget.blur() // so shortcut keys go to the scene, not the button
                    startPlacing(type)
                  }}
                >
                  <i style={{ background: colorOf(type) }} />
                  <span>{nameOf(type)}</span>
                  <small>{`${round(width)} × ${round(depth)} m`}</small>
                </button>
              )
            })}
          </section>
        ))}
        {!groups.length && !land.length && <p className="empty">No buildings match “{query}”.</p>}
      </div>
    </aside>
  )
}

const round = (n: number) => Math.round(n * 10) / 10
