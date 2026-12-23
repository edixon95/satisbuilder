import { createLibrary } from '../model/library.ts'

export const library = createLibrary(browserStorage())

/** Opens the last factory and makes sure nothing is lost when the page closes. */
export function startSession() {
  library.start()
  window.addEventListener('storage', (e) => library.onOtherTab(e.key, e.newValue))
  window.addEventListener('pagehide', () => library.save())
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') library.save()
  })
  window.addEventListener('beforeunload', (e) => {
    if (!library.save()) e.preventDefault() // the browser asks before leaving
  })
}

/** Some privacy settings block storage entirely. The planner still works, and says it cannot save. */
function browserStorage(): Storage {
  try {
    return window.localStorage
  } catch {
    const blocked = () => {
      throw new Error('Storage is blocked')
    }
    return { length: 0, key: () => null, getItem: () => null, setItem: blocked, removeItem: () => {}, clear: () => {} }
  }
}
