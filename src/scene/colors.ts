import { game } from '../data/index.ts'

const BY_GROUP: Record<string, string> = {
  Floors: '#6b7280',
  Smelters: '#c2553a',
  Manufacturers: '#e08a3c',
  ConveyorAttachments: '#b9a7e0',
  Storage: '#4f86c6',
  Miners: '#3f9c8f',
  OilProduction: '#6a5fae',
  Generators: '#d6b73d',
  PowerPoles: '#9fb4c7',
  AWESOME: '#cf6a9b',
}

export const colorOf = (type: string) => BY_GROUP[game.buildings[type]?.subcategory ?? ''] ?? '#8b8f98'

const FLUIDS: Record<string, string> = {
  Desc_Water_C: '#3d8fc9',
  Desc_LiquidOil_C: '#6b4a80',
  Desc_HeavyOilResidue_C: '#8a3f7a',
  Desc_LiquidFuel_C: '#d98b34',
  Desc_LiquidTurboFuel_C: '#c9573a',
  Desc_LiquidBiofuel_C: '#6fa845',
  Desc_AluminaSolution_C: '#c9ced6',
  Desc_SulfuricAcid_C: '#d4cc45',
  Desc_NitricAcid_C: '#c2c78a',
  Desc_NitrogenGas_C: '#a9b8c6',
}
export const fluidColor = (item: string | null) => (item ? (FLUIDS[item] ?? '#b88a5a') : '#7d8593')

export const COLORS = {
  background: '#15181d',
  gridCell: '#343b47',
  gridSection: '#4a5160',
  edge: '#0c0e11',
  fadedEdge: '#aab2c0',
  selected: '#ffffff',
  hovered: '#ffd9a0',
  ghost: '#5fb4ff',
  clash: '#ff4d4d',
  portIn: '#f59a3c',
  portOut: '#4fd07a',
  portEstimated: '#8d939e',
  powerOff: '#ff4d4d',
  powerShort: '#ffd23d',
  starved: '#c77dff',
  backed: '#ff6fb5',
  mountain: '#6b665c',
  lake: '#2f6fa8',
  lakeLit: '#4f9ad8',
  handle: '#ffb45c',
  belt: '#4a5568',
  beltSlow: '#ffb020',
  beltJammed: '#c77dff',
  wireOn: '#8fd3ff',
  wireIdle: '#8d939e',
}
