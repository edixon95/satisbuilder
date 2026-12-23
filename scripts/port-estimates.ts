/**
 * Stand-in ports for machines that no save has shown us yet.
 * Port COUNTS come from the recipes where possible. POSITIONS are guesses based on the pattern of
 * measured machines: inputs at the back, outputs at the front, about 2 m inside the box, 4 m apart.
 */
import type { GameData, Port, PowerPointData, Vec3 } from '../src/data/types.ts'

type Count = { belt?: number; pipe?: number }
type Layout = { in?: Count; out?: Count }

/** Fluid can enter and leave these by either connector. */
const TANKS = ['Build_PipeStorageTank_C', 'Build_IndustrialTank_C']

// Counts from general knowledge of the game, for machines that have no recipes to count from.
const COUNTS: Record<string, Layout> = {
  Build_GeneratorBiomass_Automated_C: { in: { belt: 1 } },
  Build_GeneratorCoal_C: { in: { belt: 1, pipe: 1 } },
  Build_GeneratorFuel_C: { in: { pipe: 1 } },
  Build_GeneratorNuclear_C: { in: { belt: 1, pipe: 1 }, out: { belt: 1 } },
  Build_ResourceSink_C: { in: { belt: 1 } },
  Build_CentralStorage_C: { in: { belt: 1 } },
  Build_StorageContainerMk1_C: { in: { belt: 1 }, out: { belt: 1 } },
  Build_StorageContainerMk2_C: { in: { belt: 2 }, out: { belt: 2 } },
  Build_MinerMk1_C: { out: { belt: 1 } },
  Build_MinerMk2_C: { out: { belt: 1 } },
  Build_MinerMk3_C: { out: { belt: 1 } },
  ...Object.fromEntries(TANKS.map((id) => [id, { in: { pipe: 1 }, out: { pipe: 1 } }])),
  Build_OilPump_C: { out: { pipe: 1 } },
  Build_WaterPump_C: { out: { pipe: 1 } },
  Build_FrackingExtractor_C: { out: { pipe: 1 } },
}

// Small fittings have ports on their sides. Measured splitters take input on -x and pass straight through to +x.
const SIDES: Vec3[] = [[-1, 0, 0], [1, 0, 0], [0, 0, 1], [0, 0, -1]]
const FITTINGS: Record<string, { kind: Port['kind']; dirs: Port['dir'][] }> = {
  Build_ConveyorAttachmentSplitter_C: { kind: 'belt', dirs: ['in', 'out', 'out', 'out'] },
  Build_ConveyorAttachmentSplitterSmart_C: { kind: 'belt', dirs: ['in', 'out', 'out', 'out'] },
  Build_ConveyorAttachmentSplitterProgrammable_C: { kind: 'belt', dirs: ['in', 'out', 'out', 'out'] },
  Build_ConveyorAttachmentMerger_C: { kind: 'belt', dirs: ['in', 'out', 'in', 'in'] },
  Build_ConveyorAttachmentMergerPriority_C: { kind: 'belt', dirs: ['in', 'out', 'in', 'in'] },
  Build_PipelineJunction_Cross_C: { kind: 'pipe', dirs: ['any', 'any', 'any', 'any'] },
  Build_PipelineJunction_T_C: { kind: 'pipe', dirs: ['any', 'any', 'any'] },
  Build_PipelinePump_C: { kind: 'pipe', dirs: ['in', 'out'] },
  Build_PipelinePumpMk2_C: { kind: 'pipe', dirs: ['in', 'out'] },
  Build_Valve_C: { kind: 'pipe', dirs: ['in', 'out'] },
}

export function estimatePorts(game: GameData): Record<string, Port[]> {
  const result: Record<string, Port[]> = {}
  for (const [id, layout] of Object.entries({ ...countsFromRecipes(game), ...COUNTS })) {
    const bounds = game.buildings[id]?.bounds
    if (!bounds) throw new Error(`Port estimate for ${id}, which has no size`)
    result[id] = [
      ...row('in', layout.in ?? {}, bounds.min[2] + 2, -1, bounds),
      ...row('out', layout.out ?? {}, bounds.max[2] - 2, 1, bounds),
    ]
  }
  for (const id of TANKS) result[id] = result[id]!.map((p) => ({ ...p, dir: 'any' }))
  for (const [id, { kind, dirs }] of Object.entries(FITTINGS)) {
    const bounds = game.buildings[id]?.bounds
    if (!bounds) throw new Error(`Port estimate for ${id}, which has no size`)
    result[id] = dirs.map((dir, i) => ({
      id: `est-${dir}${i}`,
      kind,
      dir,
      position: SIDES[i]!.map((v, a) => Math.min(Math.max(v, bounds.min[a]!), bounds.max[a]!)) as Vec3,
      facing: SIDES[i]!,
      verified: false,
    }))
  }
  return result
}

function row(dir: 'in' | 'out', count: Count, z: number, side: 1 | -1, bounds: { min: Vec3; max: Vec3 }): Port[] {
  const kinds: Port['kind'][] = [
    ...Array<Port['kind']>(count.belt ?? 0).fill('belt'),
    ...Array<Port['kind']>(count.pipe ?? 0).fill('pipe'),
  ]
  // Too narrow for ports side by side (Industrial Storage Container): stack them, one per 4 m of height.
  const stacked = kinds.length > 1 && bounds.max[0] - bounds.min[0] < 8
  const spacing = stacked ? 0 : Math.min(4, (bounds.max[0] - bounds.min[0]) / kinds.length)
  const middle = (bounds.max[0] + bounds.min[0]) / 2
  return kinds.map((kind, i) => ({
    id: `est-${dir}${i}`,
    kind,
    dir,
    position: [middle + (i - (kinds.length - 1) / 2) * spacing, (kind === 'belt' ? 1 : 1.75) + (stacked ? i * 4 : 0), side * Math.round(Math.abs(z))],
    facing: [0, 0, side],
    verified: false,
  }))
}

/** A machine needs at least as many ports as its most demanding recipe. */
export function countsFromRecipes(game: GameData): Record<string, { in: Required<Count>; out: Required<Count> }> {
  const result: Record<string, { in: Required<Count>; out: Required<Count> }> = {}
  for (const recipe of Object.values(game.recipes)) {
    if (!recipe.machine) continue
    const counts = (result[recipe.machine] ??= { in: { belt: 0, pipe: 0 }, out: { belt: 0, pipe: 0 } })
    for (const [dir, amounts] of [['in', recipe.ingredients], ['out', recipe.products]] as const) {
      const fluids = Object.keys(amounts).filter((i) => game.items[i]!.form !== 'solid').length
      counts[dir].pipe = Math.max(counts[dir].pipe, fluids)
      counts[dir].belt = Math.max(counts[dir].belt, Object.keys(amounts).length - fluids)
    }
  }
  return result
}

/**
 * Where a power line probably attaches. On measured machines the socket has its own small box, a little
 * thicker than the thin one around the status light. Without such a box, use the top of the building.
 */
export function estimatePowerPoints(game: GameData): PowerPointData {
  const result: PowerPointData = {}
  for (const [id, b] of Object.entries(game.buildings)) {
    if (!b.bounds || !(b.power || b.generates || b.maxWires)) continue
    const thick = (n: number) => n >= 0.5 && n <= 1
    const socket = b.maxWires ? undefined : b.boxes.find((x) => x.soft && thick(x.size[0]) && thick(x.size[2]))
    const { min, max } = b.bounds
    const position: Vec3 = socket?.center ?? [(min[0] + max[0]) / 2, max[1], (min[2] + max[2]) / 2]
    result[id] = { position, verified: false }
  }
  return result
}
