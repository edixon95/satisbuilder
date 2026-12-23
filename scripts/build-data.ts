/** Reads the game's own data file and writes src/data/game.json. */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Amounts, Box, Building, GameData, Item, Recipe, Vec3 } from '../src/data/types.ts'
import { findGame } from './locate.ts'
import { className, parseUnreal, rotate, toScene, toSceneQuat, type UnrealValue } from './unreal.ts'

type Raw = Record<string, any> & { ClassName: string; native: string }

const game = findGame()
const raw = readClasses(join(game.dir, 'CommunityResources', 'Docs', 'en-US.json'))
const byClass = new Map(raw.map((c) => [c.ClassName, c]))

const FORMS: Record<string, Item['form']> = { RF_SOLID: 'solid', RF_LIQUID: 'liquid', RF_GAS: 'gas' }
const isFluid = (id: string) => ['RF_LIQUID', 'RF_GAS'].includes(byClass.get(id)?.mForm)

// Build recipes name a descriptor (Desc_X_C), sizes belong to a buildable (Build_X_C).
// Most differ only by prefix, case or word order; these are spelled differently.
const RENAMED: Record<string, string> = {
  Desc_WalkwayTurn_C: 'Build_WalkwayTrun_C',
  Desc_CatwalkTurn_C: 'Build_CatwalkCorner_C',
  Desc_xmassLights_C: 'Build_XmassLightsLine_C',
  Foundation_ConcretePolished_8x2_C: 'Build_Foundation_ConcretePolished_8x2_2_C',
  Desc_QuarterPipeMiddle_Ficsit_4x1_C: 'Build_QuarterPipeMiddle_Ficsit_8x1_C',
  Desc_QuarterPipeMiddle_Ficsit_4x2_C: 'Build_QuarterPipeMiddle_Ficsit_8x2_C',
  Desc_QuarterPipeMiddle_Ficsit_4x4_C: 'Build_QuarterPipeMiddle_Ficsit_8x4_C',
}

const buildables = raw.filter((c) => 'mClearanceData' in c && c.ClassName.startsWith('Build_'))
const byWords = new Map<string, string>()
for (const b of buildables) {
  const key = words(b.ClassName)
  if (byWords.has(key)) throw new Error(`${b.ClassName} and ${byWords.get(key)} cannot be told apart`)
  byWords.set(key, b.ClassName)
}

const items: Record<string, Item> = {}
const recipes: Record<string, Recipe> = {}
const costs = new Map<string, { cost: Amounts; descriptor: Raw | undefined }>()
const notBuildings: string[] = []

for (const r of raw.filter((c) => c.native === 'FGRecipe')) {
  const madeIn = r.mProducedIn ? (parseUnreal(r.mProducedIn) as string[]).map(className) : []
  if (!madeIn.length) continue // leftovers the game can no longer make
  const ingredients = amounts(r.mIngredients)
  const products = amounts(r.mProduct)

  if (madeIn.some((m) => /BuildGun/.test(m))) {
    const descriptor = Object.keys(products)[0]!
    const id = RENAMED[descriptor] ?? byWords.get(words(descriptor))
    if (!id) {
      notBuildings.push(descriptor)
      continue
    }
    costs.set(id, { cost: ingredients, descriptor: byClass.get(descriptor) })
  } else {
    const machine = madeIn.find((m) => m.startsWith('Build_') && m !== 'Build_AutomatedWorkBench_C') ?? null
    const variable = machine && byClass.get(machine)?.native === 'FGBuildableManufacturerVariablePower'
    const base = num(r.mVariablePowerConsumptionConstant)
    recipes[r.ClassName] = {
      name: r.mDisplayName,
      alternate: /^Alternate/.test(r.mDisplayName) || /Alternate/.test(r.ClassName),
      machine,
      seconds: num(r.mManufactoringDuration),
      ingredients,
      products,
      ...(variable && { power: { min: base, max: base + num(r.mVariablePowerConsumptionFactor) } }),
    }
    Object.keys(products).forEach(addItem)
  }
  Object.keys(ingredients).forEach(addItem)
}

const ores = raw.filter((c) => c.native === 'FGResourceDescriptor' && c.mForm === 'RF_SOLID').map((c) => c.ClassName)

const buildings: Record<string, Building> = {}
for (const b of buildables) {
  const boxes = b.mClearanceData ? (parseUnreal(b.mClearanceData) as any[]).map(toBox) : []
  const built = costs.get(b.ClassName)
  const menu = /BuildCategories\/Sub_(\w+)\/SC_(\w+)\./.exec(built?.descriptor?.mSubCategories ?? '')
  buildings[b.ClassName] = {
    name: b.mDisplayName,
    description: b.mDescription ?? '',
    category: menu?.[1] ?? 'Other',
    subcategory: menu?.[2] ?? 'Other',
    boxes,
    bounds: boundsOf(boxes),
    cost: built?.cost ?? null,
    ...stats(b),
  }
}

const data: GameData = {
  source: { buildId: game.buildId },
  items: sorted(items),
  buildings: sorted(buildings),
  recipes: sorted(recipes),
}
const target = new URL('../src/data/game.json', import.meta.url)
const text = JSON.stringify(data, null, 1)
writeFileSync(target, text + '\n')

const list = Object.entries(buildings)
const named = (test: (b: Building) => boolean) => list.filter(([, b]) => test(b)).map(([id]) => id)
console.log(`Game build ${game.buildId} -> src/data/game.json (${Math.round(text.length / 1024)} KB)`)
console.log(`${list.length} buildings, ${Object.keys(items).length} items, ${Object.keys(recipes).length} recipes`)
report('Build recipes that are not buildings (vehicles)', notBuildings)
report('Buildings with no build cost', named((b) => b.cost === null))
report('Buildings with no size', named((b) => b.bounds === null))

function readClasses(path: string): Raw[] {
  const groups = JSON.parse(readFileSync(path, 'utf16le').replace(/^\uFEFF/, ''))
  return groups.flatMap((g: any) => {
    const native = /\.(\w+)'?$/.exec(g.NativeClass)?.[1]
    if (!native) throw new Error(`Unexpected NativeClass ${g.NativeClass}`)
    return g.Classes.map((c: any) => ({ ...c, native }))
  })
}

/** Name without its prefix, split into words and sorted, so word order and case do not matter. */
function words(id: string): string {
  return id
    .replace(/^(Desc|Build|BP)_|_C$/g, '')
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split('_')
    .sort()
    .join('_')
}

function num(value: string | undefined): number {
  const n = Number(value)
  if (value === undefined || value === '' || !Number.isFinite(n)) throw new Error(`Expected a number, got "${value}"`)
  return n
}

function amounts(text: string): Amounts {
  const result: Amounts = {}
  if (!text) return result
  for (const entry of parseUnreal(text) as any[]) {
    const id = className(entry.ItemClass)
    // Fluids are stored in litres.
    result[id] = num(entry.Amount) / (isFluid(id) ? 1000 : 1)
  }
  return result
}

function addItem(id: string) {
  if (items[id]) return
  const c = byClass.get(id)
  if (!c) throw new Error(`Recipe uses unknown item ${id}`)
  const energy = Number(c.mEnergyValue) * (isFluid(id) ? 1000 : 1)
  const sinkPoints = Number(c.mResourceSinkPoints)
  items[id] = {
    name: c.mDisplayName,
    form: FORMS[c.mForm] ?? 'solid',
    stackSize: Number(c.mCachedStackSize) || 1,
    ...(energy > 0 && { energy }),
    ...(sinkPoints > 0 && { sinkPoints }),
  }
}

function toBox(entry: any): Box {
  const xyz = (v: UnrealValue | undefined, fallback: number): Vec3 => {
    const o = (v ?? {}) as Record<string, string>
    return [num(o.X ?? `${fallback}`), num(o.Y ?? `${fallback}`), num(o.Z ?? `${fallback}`)]
  }
  const min = xyz(entry.ClearanceBox.Min, 0)
  const max = xyz(entry.ClearanceBox.Max, 0)
  const t = entry.RelativeTransform ?? {}
  // One box in the game has a scale of 0, which would flatten it; treat that as unset.
  const scale = xyz(t.Scale3D, 1).map((s) => s || 1)
  const move = xyz(t.Translation, 0)
  const q = t.Rotation && toSceneQuat(num(t.Rotation.X), num(t.Rotation.Y), num(t.Rotation.Z), num(t.Rotation.W))

  const mid = toScene(...([0, 1, 2].map((i) => ((min[i]! + max[i]!) / 2) * scale[i]!) as Vec3))
  const size = toScene(...([0, 1, 2].map((i) => (max[i]! - min[i]!) * scale[i]!) as Vec3))
  const turned = q ? rotate(mid, q) : mid
  const offset = toScene(...move)
  return {
    center: turned.map((v, i) => round(v + offset[i]!)) as Vec3,
    size,
    ...(q && { rotation: q }),
    ...(entry.Type === 'CT_Soft' && { soft: true as const }),
  }
}

function boundsOf(boxes: Box[]): Building['bounds'] {
  const solid = boxes.filter((b) => !b.soft)
  const used = solid.length ? solid : boxes
  if (!used.length) return null
  const min: Vec3 = [Infinity, Infinity, Infinity]
  const max: Vec3 = [-Infinity, -Infinity, -Infinity]
  for (const box of used)
    for (const sx of [-0.5, 0.5])
      for (const sy of [-0.5, 0.5])
        for (const sz of [-0.5, 0.5]) {
          const corner: Vec3 = [sx * box.size[0], sy * box.size[1], sz * box.size[2]]
          const p = box.rotation ? rotate(corner, box.rotation) : corner
          for (let i = 0; i < 3; i++) {
            min[i] = Math.min(min[i]!, round(p[i]! + box.center[i]!))
            max[i] = Math.max(max[i]!, round(p[i]! + box.center[i]!))
          }
        }
  return { min, max }
}

function stats(b: Raw): Partial<Building> {
  const out: Partial<Building> = {}

  if (/ConveyorBelt|ConveyorLift/.test(b.native)) {
    out.throughput = num(b.mSpeed) / 2
    out.costPerMetres = num(b.mMeshLength ?? b.mMeshHeight) / 100
  } else if (b.native === 'FGBuildablePipeline') {
    out.throughput = num(b.mFlowLimit) * 60
    out.costPerMetres = num(b.mMeshLength) / 100
  }

  if (b.native === 'FGBuildableWire') {
    out.maxLength = num(b.mMaxLength) / 100
    out.costPerMetres = num(b.mLengthPerCost) / 100
  } else if (b.native === 'FGBuildablePowerPole' && b.mPowerPoleType === 'PPT_POLE') {
    // The limit is only stored on a component the file leaves out, but the description states it
    // (with non-breaking spaces, hence \s).
    out.maxWires = num(/up\s+to\s+(\d+)\s+Power\s+Line/.exec(b.mDescription)?.[1])
  }

  if (b.native === 'FGBuildableManufacturerVariablePower')
    out.power = { min: num(b.mEstimatedMininumPowerConsumption), max: num(b.mEstimatedMaximumPowerConsumption) }
  else if (Number(b.mPowerConsumption) > 0) out.power = num(b.mPowerConsumption)

  if (b.native === 'FGBuildableGeneratorGeoThermal') {
    // The factor is the average on a normal geyser; output swings from half to one and a half times that.
    const average = num(b.mVariablePowerProductionFactor)
    out.generates = { min: average * 0.5, max: average * 1.5 }
  } else if (b.native === 'FGBuildablePowerBooster') {
    out.generates = num(b.mBasePowerProduction)
    out.gridBoost = num(b.mBaseBoostPercentage)
  } else if (Number(b.mPowerProduction) > 0) out.generates = num(b.mPowerProduction)

  if (Array.isArray(b.mFuel)) {
    out.fuels = b.mFuel.map((f: any) => ({
      item: f.mFuelClass,
      ...(f.mSupplementalResourceClass && {
        supplement: f.mSupplementalResourceClass,
        supplementPerMinute: round((num(b.mSupplementalToPowerRatio) * num(b.mPowerProduction) * 60) / 1000),
      }),
      ...(f.mByproduct && { byproduct: f.mByproduct, byproductAmount: num(f.mByproductAmount) }),
    }))
    for (const f of out.fuels!) [f.item, f.supplement, f.byproduct].forEach((id) => id && addItem(id))
  }

  if (Number(b.mItemsPerCycle) > 0) {
    const fluid = /LIQUID|GAS/.test(b.mAllowedResourceForms)
    out.extractsPerMinute = ((60 / num(b.mExtractCycleTime)) * num(b.mItemsPerCycle)) / (fluid ? 1000 : 1)
    const listed = b.mAllowedResources ? (parseUnreal(b.mAllowedResources) as string[]).map(className) : []
    out.resources = listed.length ? [...new Set(listed)] : ores
    out.resources.forEach(addItem)
  }
  // Water has no nodes; everything else collected depends on one.
  if ((out.extractsPerMinute && b.native !== 'FGBuildableWaterPump') || b.native === 'FGBuildableGeneratorGeoThermal')
    out.purity = true

  // The augmenter is marked adjustable in the file, but its output is fixed.
  if (b.mCanChangePotential === 'True' && b.native !== 'FGBuildablePowerBooster') {
    out.overclock = true
    if (out.power) out.powerExponent = num(b.mPowerConsumptionExponent)
  }
  return out
}

function round(n: number) {
  return Math.round(n * 1e4) / 1e4 + 0
}

function sorted<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)))
}

function report(title: string, ids: string[]) {
  console.log(`\n${title}: ${ids.length}`)
  if (ids.length) console.log('  ' + ids.join(', '))
}
