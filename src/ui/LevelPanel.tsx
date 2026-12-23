import { useMemo } from 'react'
import { type Level, topDown } from '../model/factory.ts'
import { type OtherLevels, usePlanner } from '../model/store.ts'
import { Field } from './Field.tsx'

const MODES: [OtherLevels, string][] = [['show', 'Show'], ['fade', 'Fade'], ['hide', 'Hide']]

export function LevelPanel() {
  const levels = usePlanner((s) => s.factory.levels)
  const buildings = usePlanner((s) => s.factory.buildings)
  const activeLevel = usePlanner((s) => s.activeLevel)
  const otherLevels = usePlanner((s) => s.otherLevels)
  const { addLevel, setActiveLevel, setOtherLevels } = usePlanner.getState()

  const order = useMemo(() => topDown(levels), [levels])
  const count = (id: string) => buildings.filter((b) => b.levelId === id).length

  return (
    <section className="panel levels" aria-label="Levels">
      <header>
        <h2>Levels</h2>
        <button onClick={addLevel}>Add level</button>
      </header>
      <ol>
        {order.map((level, i) => (
          <li key={level.id}>
            <button aria-pressed={level.id === activeLevel} onClick={() => setActiveLevel(level.id)}>
              <span className="name">{level.name}</span>
              <small>{level.elevation} m</small>
            </button>
            {level.id === activeLevel && (
              <LevelEditor level={level} buildings={count(level.id)} top={i === 0} bottom={i === order.length - 1} />
            )}
          </li>
        ))}
      </ol>
      {levels.length > 1 && (
        <fieldset className="others" title="How the other levels are drawn">
          <legend>Others</legend>
          {MODES.map(([mode, title]) => (
            <button key={mode} aria-pressed={otherLevels === mode} onClick={() => setOtherLevels(mode)}>{title}</button>
          ))}
        </fieldset>
      )}
    </section>
  )
}

type EditorProps = { level: Level; buildings: number; top: boolean; bottom: boolean }

function LevelEditor({ level, buildings, top, bottom }: EditorProps) {
  const { renameLevel, setElevation, swapLevel, removeLevel } = usePlanner.getState()
  return (
    <div className="level-edit">
      <label htmlFor="level-name">Name</label>
      <Field id="level-name" value={level.name} onSave={(v) => renameLevel(level.id, v)} />
      <label htmlFor="level-height">Height (m)</label>
      <Field
        id="level-height"
        type="number"
        value={`${level.elevation}`}
        onSave={(v) => v.trim() && setElevation(level.id, Number(v))}
      />
      <div className="row">
        <button disabled={top} onClick={() => swapLevel(level.id, 1)} title="Swap with the level above">Up</button>
        <button disabled={bottom} onClick={() => swapLevel(level.id, -1)} title="Swap with the level below">Down</button>
        <button
          className="danger"
          disabled={top && bottom}
          onClick={() => removeLevel(level.id)}
          title={buildings ? `Also deletes its ${buildings} buildings. Ctrl+Z brings them back.` : undefined}
        >
          Delete
        </button>
      </div>
    </div>
  )
}
