import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const APP_ID = '526870'

/** Finds the Satisfactory folder: SATISFACTORY_DIR first, then every Steam library. */
export function findGame(): { dir: string; buildId: string } {
  const override = process.env.SATISFACTORY_DIR
  if (override) return { dir: override, buildId: 'unknown' }

  for (const library of steamLibraries()) {
    const manifest = join(library, 'steamapps', `appmanifest_${APP_ID}.acf`)
    const dir = join(library, 'steamapps', 'common', 'Satisfactory')
    if (existsSync(manifest) && existsSync(dir)) {
      const buildId = /"buildid"\s+"(\d+)"/.exec(readFileSync(manifest, 'utf8'))?.[1] ?? 'unknown'
      return { dir, buildId }
    }
  }
  throw new Error('Satisfactory not found. Set SATISFACTORY_DIR to its install folder.')
}

function steamLibraries(): string[] {
  if (process.platform !== 'win32') return []
  let steam: string | undefined
  try {
    const out = execFileSync('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { encoding: 'utf8' })
    steam = /SteamPath\s+REG_SZ\s+(.+)/.exec(out)?.[1]?.trim()
  } catch {
    return []
  }
  if (!steam) return []
  const index = join(steam, 'steamapps', 'libraryfolders.vdf')
  if (!existsSync(index)) return [steam]
  return [...readFileSync(index, 'utf8').matchAll(/"path"\s+"(.+?)"/g)].map((m) => m[1]!.replaceAll('\\\\', '\\'))
}
