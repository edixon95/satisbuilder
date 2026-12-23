import { game } from '../data/index.ts'
import { nameOf } from './catalog.ts'
import { type Deposit, type Factory, type Land, type Placed, positionOf, type Purity, type Settings } from './factory.ts'

/** Extractors within this distance of a deposit snap onto it, in metres. */
const SNAP = 6
export const MIN_SIZE = 4
export const MAX_SIZE = 3000
/** How much of a mountain's width is left at its flat top. */
export const TOP = 0.45

export const GEYSER = 'geyser'
const WELL = 'well:'
const itemOf = (type: string) => (type === GEYSER ? null : type.replace(WELL, ''))

const COLORS: Record<string, string> = {
  Desc_OreIron_C: '#8c6f73',
  Desc_OreCopper_C: '#c8743f',
  Desc_Stone_C: '#c9bda0',
  Desc_Coal_C: '#3b3d42',
  Desc_OreGold_C: '#d9b44a',
  Desc_RawQuartz_C: '#e29ac4',
  Desc_Sulfur_C: '#e6e04f',
  Desc_OreBauxite_C: '#b5603f',
  Desc_OreUranium_C: '#66c26a',
  Desc_SAM_C: '#8a5bd1',
  Desc_LiquidOil_C: '#5a3f6b',
  Desc_NitrogenGas_C: '#a9b8c6',
  Desc_Water_C: '#4d9fd6',
  [GEYSER]: '#e8ecf0',
}

export const isWell = (type: string) => type.startsWith(WELL)
export const depositColor = (type: string) => COLORS[itemOf(type) ?? GEYSER] ?? '#8b8f98'
export function depositName(type: string): string {
  if (type === GEYSER) return 'Geyser'
  const name = game.items[itemOf(type)!]?.name ?? 'Unknown resource'
  return isWell(type) ? `${name} well` : name
}

const extractors = (id: RegExp) => Object.entries(game.buildings).filter(([type]) => id.test(type)).flatMap(([, b]) => b.resources ?? [])
const byName = (list: string[]) => [...new Set(list)].sort((a, b) => depositName(a).localeCompare(depositName(b)))

/** Every kind of deposit: ores, crude oil, resource wells and geysers. */
export const depositTypes: string[] = [
  ...byName(extractors(/^Build_MinerMk/)),
  ...byName(extractors(/^Build_OilPump/)),
  ...byName(extractors(/^Build_FrackingExtractor/).map((item) => WELL + item)),
  GEYSER,
]

const PURITIES: Record<Purity, string> = { impure: 'Impure', normal: 'Normal', pure: 'Pure' }
export function landName(land: Land): string {
  if (land.kind !== 'deposit') return land.kind === 'mountain' ? 'Mountain' : 'Lake'
  return `${depositName(land.type)}, ${PURITIES[land.purity ?? 'normal'].toLowerCase()}`
}

/** Whether a machine works this kind of deposit. */
export function fits(machine: string, deposit: string): boolean {
  if (deposit === GEYSER) return machine === 'Build_GeneratorGeoThermal_C'
  if ((machine === 'Build_FrackingExtractor_C') !== isWell(deposit) || machine === 'Build_WaterPump_C') return false
  return game.buildings[machine]?.resources?.includes(itemOf(deposit)!) ?? false
}

/** Whether a machine has to stand on some deposit at all. */
export const needsDeposit = (machine: string) => depositTypes.some((d) => fits(machine, d))

/** What a machine takes over from the deposit under it. Undefined clears a setting. */
export function settingsFrom(machine: string, deposit: Deposit): Settings {
  const many = (game.buildings[machine]?.resources?.length ?? 0) > 1
  return {
    ...(many && { resource: itemOf(deposit.type)! }),
    purity: deposit.purity,
  }
}

const deposits = (land: Land[]) => land.filter((l): l is Deposit => l.kind === 'deposit')

/** The deposit a machine would snap to when held at this point. */
export function depositNear(land: Land[], machine: string, at: { x: number; y: number; z: number }): Deposit | undefined {
  const away = (d: Deposit) => Math.hypot(d.x - at.x, d.z - at.z)
  return deposits(land)
    .filter((d) => fits(machine, d.type) && away(d) <= SNAP && Math.abs(d.y - at.y) < 1.5)
    .sort((a, b) => away(a) - away(b))[0]
}

const together = (d: Deposit, [x, y, z]: readonly number[]) =>
  Math.abs(d.x - x!) < 0.05 && Math.abs(d.y - y!) < 0.05 && Math.abs(d.z - z!) < 0.05

/** The deposit a placed machine is working. */
export const depositUnder = (b: Placed, factory: Factory) =>
  deposits(factory.land).find((d) => fits(b.type, d.type) && together(d, positionOf(b, factory.levels)))

/** The machine working a deposit. */
export const machineOn = (d: Deposit, factory: Factory) =>
  factory.buildings.find((b) => fits(b.type, d.type) && together(d, positionOf(b, factory.levels)))

/** A machine standing free near a point that a new deposit could go under. */
export function machineWaiting(factory: Factory, type: string, at: { x: number; y: number; z: number }): Placed | undefined {
  return factory.buildings.find((b) => {
    if (!fits(b.type, type) || depositUnder(b, factory)) return false
    const [x, y, z] = positionOf(b, factory.levels)
    return Math.hypot(x - at.x, z - at.z) <= SNAP && Math.abs(y - at.y) < 1.5
  })
}

/** Whether a point is on a lake. */
export const onLake = (land: Land[], x: number, z: number) =>
  land.some((l) => l.kind === 'lake' && ((x - l.x) / (l.width / 2)) ** 2 + ((z - l.z) / (l.depth / 2)) ** 2 <= 1)

/** Says so when a machine is held somewhere the game would not allow it. Never stops it from being placed. */
export function siteHint(machine: string, b: Placed, factory: Factory): string | null {
  if (machine === 'Build_WaterPump_C') return onLake(factory.land, b.x, b.z) ? null : 'needs water under it in the game'
  if (!needsDeposit(machine) || depositUnder(b, factory)) return null
  return machine === 'Build_GeneratorGeoThermal_C' ? 'needs a geyser under it in the game' : `needs a deposit under it in the game`
}

export const describeDeposit = (d: Deposit, factory: Factory) => {
  const machine = machineOn(d, factory)
  return `${landName(d)}${machine ? `, used by ${nameOf(machine.type)}` : ''}`
}
