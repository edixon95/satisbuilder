import { game } from '../data/index.ts'
import { capacityOf } from '../model/belts.ts'
import type { Tier } from '../model/factory.ts'

const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })

export const megawatts = (p: number | { min: number; max: number }) =>
  typeof p === 'number' ? `${number.format(p)} MW` : `${number.format(p.min)}–${number.format(p.max)} MW`

const rate = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })

/** For text fields: at most 4 decimals, no thousands separators. */
export const trimmed = (n: number) => `${Math.round(n * 1e4) / 1e4}`

export const itemName = (id: string) => game.items[id]?.name ?? id

/** What a belt or pipe of some tier can carry. */
export const tierName = (tier: Tier, pipe = false) => `Mk.${tier}, ${capacityOf(tier, pipe)}${pipe ? ' m³' : ''}/min`

export const perMinute = (item: string, n: number) =>
  `${rate.format(n)}${game.items[item]?.form === 'solid' ? '' : ' m³'}/min`
