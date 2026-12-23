import gameJson from './game.json'
import portsJson from './ports.json'
import powerPointsJson from './power-points.json'
import type { GameData, PortData, PowerPointData } from './types.ts'

export const game = gameJson as unknown as GameData
export const ports = portsJson as unknown as PortData
export const powerPoints = powerPointsJson as unknown as PowerPointData
