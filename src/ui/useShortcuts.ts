import { useEffect } from 'react'
import type { Tier } from '../model/factory.ts'
import { usePlanner } from '../model/store.ts'
import { library } from './session.ts'

export function useShortcuts() {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
      const p = usePlanner.getState()
      const key = e.key.toLowerCase()
      const run = (action: () => void) => {
        e.preventDefault()
        action()
      }
      if (e.ctrlKey || e.metaKey) {
        if (key === 'z') run(e.shiftKey ? p.redo : p.undo)
        else if (key === 'y') run(p.redo)
        else if (key === 'd') run(p.startCopying)
        else if (key === 'a') run(p.selectAll)
        else if (key === 's') run(library.save)
        return
      }
      if (e.altKey) return
      if (key === 'r') run(p.rotate)
      else if (key === 'm') run(p.startMoving)
      else if (key === 'w') run(p.startWiring)
      else if (key === 'b') run(() => p.startBelting())
      else if (key === 'p') run(() => p.startBelting(true))
      else if (p.belting && /^[1-6]$/.test(key)) run(() => p.setBeltTier(Number(key) as Tier))
      else if (key === 'g') run(p.toggleFineSnap)
      else if (key === 'delete' || key === 'backspace') run(p.remove)
      else if (key === 'pageup') run(() => p.stepLevel(1))
      else if (key === 'pagedown') run(() => p.stepLevel(-1))
      else if (key === 'escape') run(p.cancel)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
