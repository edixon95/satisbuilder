import { useMemo, useRef, useState } from 'react'
import { FileError, toFile } from '../model/file.ts'
import { usePlanner } from '../model/store.ts'
import { Field } from './Field.tsx'
import { library } from './session.ts'

export function FactoryMenu() {
  const [open, setOpen] = useState(false)
  const id = usePlanner((s) => s.factory.id)
  const name = usePlanner((s) => s.factory.name)
  return (
    <section className="panel factory" aria-label="Factory">
      <button className="current" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="name">{name}</span>
        <span aria-hidden>{open ? '▴' : '▾'}</span>
      </button>
      {/* Starts afresh for each factory, so a delete prompt can never carry over to another one. */}
      {open && <Menu key={id} />}
    </section>
  )
}

function Menu() {
  const { id, name, buildings } = usePlanner((s) => s.factory)
  const renameFactory = usePlanner((s) => s.renameFactory)
  const [confirming, setConfirming] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  // The open factory is shown from memory, so storage only needs reading again when it is swapped.
  const others = useMemo(() => library.list().filter((e) => e.id !== id), [id])

  async function importFile(file: File) {
    try {
      library.importText(await file.text())
    } catch (error) {
      if (!(error instanceof FileError)) throw error
      usePlanner.setState({ notice: `Could not import ${file.name}. ${error.message}` })
    }
  }

  return (
    <div className="factory-menu">
      <label htmlFor="factory-name">Name</label>
      <Field id="factory-name" value={name} onSave={renameFactory} />
      <div className="row">
        <button onClick={() => library.create()}>New</button>
        <button onClick={() => library.duplicate()}>Duplicate</button>
        <button className="danger" onClick={() => setConfirming(true)}>Delete</button>
      </div>
      {confirming && (
        <div className="confirm" role="alertdialog" aria-label="Delete factory">
          <p>Delete “{name}” ({count(buildings.length)})? This cannot be undone.</p>
          <div className="row">
            <button className="danger" onClick={() => { library.remove(id); setConfirming(false) }}>Delete it</button>
            <button onClick={() => setConfirming(false)}>Keep it</button>
          </div>
        </div>
      )}
      <div className="row">
        <button onClick={() => download(`${name}.json`, toFile(usePlanner.getState().factory))}>Export file</button>
        <button onClick={() => fileInput.current!.click()}>Import file</button>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = '' // so the same file can be chosen again
          if (file) void importFile(file)
        }}
      />
      {others.length > 0 && (
        <>
          <h2>Other factories</h2>
          <ol>
            {others.map((e) => (
              <li key={e.id}>
                <button onClick={() => library.open(e.id)}>
                  <span className="name">{e.name}</span>
                  <small>{count(e.buildings)}</small>
                </button>
              </li>
            ))}
          </ol>
        </>
      )}
      <p className="hint">Saved automatically in this browser. Export a file to back up or share.</p>
    </div>
  )
}

const count = (n: number) => `${n} building${n === 1 ? '' : 's'}`

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name.replace(/[<>:"/\\|?*]/g, '-') // characters Windows does not allow
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
