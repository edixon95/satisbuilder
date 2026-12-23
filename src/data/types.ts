/** Metres, in scene axes: x = right, y = up, z = the game's Y. */
export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number]

/** Item class name -> amount. Fluids are in m³. */
export type Amounts = Record<string, number>

export type Item = {
  name: string
  form: 'solid' | 'liquid' | 'gas'
  stackSize: number
  /** MJ per item (per m³ for fluids). Absent when it cannot be burned. */
  energy?: number
  sinkPoints?: number
}

export type Box = {
  center: Vec3
  size: Vec3
  rotation?: Quat
  /** The game lets other buildings overlap this box. */
  soft?: true
}

export type Building = {
  name: string
  description: string
  /** Game build-menu tab and group, e.g. "Production" / "Manufacturers". */
  category: string
  subcategory: string
  boxes: Box[]
  /** Extent of the solid boxes (of the soft ones if there are none). Null for belts, wires, etc. */
  bounds: { min: Vec3; max: Vec3 } | null
  /** Null when the game has no build recipe for it (unobtainable or legacy parts). */
  cost: Amounts | null
  /** When set, `cost` is per this many metres of belt, lift or pipe. */
  costPerMetres?: number
  /** Items per minute for belts and lifts, m³ per minute for pipes. */
  throughput?: number
  /** MW used. A range for machines whose draw varies by recipe. */
  power?: number | { min: number; max: number }
  /** MW produced. */
  generates?: number | { min: number; max: number }
  /** Share by which each of these raises the whole grid's output, e.g. 0.1 for 10%. */
  gridBoost?: number
  /** Power lines a pole can hold. Other buildings follow the general rule for machines. */
  maxWires?: number
  /** Longest single span in metres, for power lines. */
  maxLength?: number
  fuels?: { item: string; supplement?: string; supplementPerMinute?: number; byproduct?: string; byproductAmount?: number }[]
  /** Items (or m³) per minute at 100% on a normal node. */
  extractsPerMinute?: number
  /** What an extractor can be set to collect. */
  resources?: string[]
  /** Output depends on whether the node or geyser is impure, normal or pure. */
  purity?: true
  /** Speed can be changed. Machines draw `power * speed ^ powerExponent`; generators scale evenly. */
  overclock?: true
  powerExponent?: number
}

export type Recipe = {
  name: string
  alternate: boolean
  /** Null when it can only be crafted by hand. */
  machine: string | null
  seconds: number
  ingredients: Amounts
  products: Amounts
  /** MW range, only on variable-power machines. */
  power?: { min: number; max: number }
}

export type GameData = {
  source: { buildId: string }
  items: Record<string, Item>
  buildings: Record<string, Building>
  recipes: Record<string, Recipe>
}

export type Port = {
  id: string
  kind: 'belt' | 'pipe'
  dir: 'in' | 'out' | 'any'
  position: Vec3
  /** Unit vector pointing out of the machine. */
  facing: Vec3
  /** True when read from a real save; false when estimated. */
  verified: boolean
}
export type PortData = Record<string, Port[]>

/** Where the power line attaches, for every building that can have one. */
export type PowerPointData = Record<string, { position: Vec3; verified: boolean }>
