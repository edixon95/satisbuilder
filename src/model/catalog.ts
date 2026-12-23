import { game } from '../data/index.ts'
import type { Building } from '../data/types.ts'

/** Build-menu groups offered in the palette, in display order. */
const GROUPS: [category: string, subcategory: string, title: string][] = [
  ['Organisation', 'Floors', 'Foundations'],
  ['Production', 'Smelters', 'Smelting'],
  ['Production', 'Manufacturers', 'Manufacturing'],
  ['Transport', 'ConveyorAttachments', 'Splitters and mergers'],
  ['Transport', 'Pipes', 'Pipe junctions and pumps'],
  ['Organisation', 'Storage', 'Storage'],
  ['Production', 'Miners', 'Miners'],
  ['Production', 'OilProduction', 'Fluid extraction'],
  ['Power', 'Generators', 'Generators'],
  ['Power', 'PowerPoles', 'Power poles'],
  ['Special', 'AWESOME', 'AWESOME'],
]

const FINISHES: [pattern: RegExp, label: string][] = [
  [/Polished/, 'Polished concrete'],
  [/Concrete/, 'Concrete'],
  [/Asphalt/, 'Asphalt'],
  [/Metal|Grip/, 'Grip metal'],
  [/./, 'FICSIT'],
]

type Placeable = Building & { bounds: NonNullable<Building['bounds']> }

/** Stands in for a building the current game data does not have, so old factories still open. */
const UNKNOWN: Placeable = {
  name: 'Unknown building',
  description: '',
  category: 'Other',
  subcategory: 'Other',
  boxes: [{ center: [0, 2, 0], size: [4, 4, 4] }],
  bounds: { min: [-2, 0, -2], max: [2, 4, 2] },
  cost: null,
}

export function buildingOf(type: string): Placeable {
  const building = game.buildings[type]
  return building?.bounds ? (building as Placeable) : UNKNOWN
}

export const isFloor = (type: string) => game.buildings[type]?.subcategory === 'Floors'
/** Junctions, pumps and valves, which sit in a line of pipes. */
export const isFitting = (type: string) => game.buildings[type]?.subcategory === 'Pipes'
export const isAttachment = (type: string) => game.buildings[type]?.subcategory === 'ConveyorAttachments'

export const finishes = FINISHES.map(([, label]) => label).reverse()
export const finishOf = (type: string) => FINISHES.find(([pattern]) => pattern.test(type))![1]
export const nameOf = (type: string) => game.buildings[type]?.name ?? `Unknown building (${type})`

/** The game gives every foundation finish the same name, so add the finish. */
export const labelOf = (type: string) => (isFloor(type) ? `${nameOf(type)}, ${finishOf(type)}` : nameOf(type))

/** Height of a building's origin above the surface it stands on. */
export function restHeight(type: string): number {
  if (isFloor(type)) return -buildingOf(type).bounds.min[1]
  if (isAttachment(type)) return 1 // level with the belt ports of machines on the same floor
  if (isFitting(type)) return 1.75 // level with the pipe ports of machines
  return 0
}

export type PaletteGroup = { title: string; types: string[] }

export const palette: PaletteGroup[] = GROUPS.map(([category, subcategory, title]) => ({
  title,
  types: Object.entries(game.buildings)
    .filter(([, b]) => b.category === category && b.subcategory === subcategory && b.bounds && b.cost)
    // Towers, switches and storage share this menu but do not work in the planner yet.
    .filter(([, b]) => subcategory !== 'PowerPoles' || b.maxWires)
    .map(([id]) => id)
    .sort((a, b) => labelOf(a).localeCompare(labelOf(b), 'en', { numeric: true })),
}))
