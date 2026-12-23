import { Grid, MapControls } from '@react-three/drei'
import { Canvas, type ThreeEvent, useThree } from '@react-three/fiber'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { DoubleSide, Plane, Vector3 } from 'three'
import { buildingOf, isFloor, nameOf } from '../model/catalog.ts'
import { type Level, type Placed, type PortRef, positionOf } from '../model/factory.ts'
import { flowsOf } from '../calc/flow.ts'
import { wiringOf } from '../calc/grids.ts'
import { beltAt, pathOf, pathsOf, previewBelt, viaPoint } from '../model/belts.ts'
import { arrowAt, beltPorts, type NamedPort, pipePorts, portNamed } from '../model/ports.ts'
import { depositColor } from '../model/land.ts'
import { type Cursor, laidBelts, usePlanner } from '../model/store.ts'
import { isPole, wireBetween, wirePoint, wireProblem } from '../model/wiring.ts'
import { Buildings } from './Buildings.tsx'
import { COLORS, fluidColor } from './colors.ts'
import { endsDrag, useLandDrag } from './landDrag.ts'
import { Handles, LandShapes } from './LandShapes.tsx'
import { Belts, type DrawnBelt } from './Belts.tsx'
import { type Flag, Markers } from './Markers.tsx'
import { type Span, Wires } from './Wires.tsx'

/** Moving further than this between press and release means the camera was dragged. */
const CLICK_PIXELS = 4
/** Poles are thin, so pointing this close (in metres) counts as pointing at one. */
const POLE_REACH = 1.2
/** The same for the arrow of a belt port. */
const PORT_REACH = 1.3

type Props = { hovered: string | null; onHover: (id: string | null) => void }

export function Scene({ hovered, onHover }: Props) {
  return (
    <Canvas frameloop="demand" camera={{ position: [30, 32, 42], fov: 45, near: 0.5, far: 3000 }}>
      <color attach="background" args={[COLORS.background]} />
      <hemisphereLight args={['#ffffff', '#59606e', 2]} />
      <directionalLight position={[40, 80, 25]} intensity={1.8} />
      <MapControls makeDefault target={[12, 0, 8]} maxPolarAngle={Math.PI / 2 - 0.02} minDistance={5} maxDistance={600} zoomSpeed={2.5} />
      <World hovered={hovered} onHover={onHover} />
    </Canvas>
  )
}

function World({ hovered, onHover }: Props) {
  const factory = usePlanner((s) => s.factory)
  const selection = usePlanner((s) => s.selection)
  const moving = usePlanner((s) => s.carry?.moving)
  const ghost = usePlanner((s) => s.ghost)
  const carriedWires = usePlanner((s) => s.carry?.wires)
  const elevation = usePlanner((s) => s.factory.levels.find((l) => l.id === s.activeLevel)!.elevation)

  const activeLevel = usePlanner((s) => s.activeLevel)
  const otherLevels = usePlanner((s) => s.otherLevels)

  // Buildings in the first group can be clicked; the faded ones are only there for reference.
  const { solid, faded } = useMemo(() => {
    const inHand = new Set(moving)
    const visible = factory.buildings.filter((b) => !inHand.has(b.id))
    if (otherLevels === 'show') return { solid: visible, faded: [] }
    return {
      solid: visible.filter((b) => b.levelId === activeLevel),
      faded: otherLevels === 'fade' ? visible.filter((b) => b.levelId !== activeLevel) : [],
    }
  }, [factory.buildings, moving, activeLevel, otherLevels])

  useCameraFollowsLevel(elevation)

  const wiring = usePlanner((s) => s.wiring)
  const wires = useMemo(() => {
    const { grids, tooLong } = wiringOf(factory)
    const colorAt = new Map<string, string>()
    for (const grid of grids) {
      const color = grid.state === 'short' ? COLORS.powerShort : grid.power.generated > 0 ? COLORS.wireOn : COLORS.wireIdle
      for (const b of grid.buildings) colorAt.set(b.id, color)
    }
    // Buildings being moved are drawn at the preview, so their wires follow.
    const byId = new Map(factory.buildings.map((b) => [b.id, b]))
    for (const id of moving ?? []) byId.delete(id)
    for (const b of ghost?.buildings ?? []) byId.set(b.id, b)

    const near: Span[] = []
    const far: Span[] = []
    for (const w of factory.wires) {
      const [a, b] = [byId.get(w.a), byId.get(w.b)]
      if (!a || !b) continue
      const here = a.levelId === activeLevel || b.levelId === activeLevel
      const span = { a, b, color: tooLong.has(w.id) ? COLORS.powerOff : (colorAt.get(w.a) ?? COLORS.wireIdle) }
      if (here || otherLevels === 'show') near.push(span)
      else if (otherLevels === 'fade') far.push(span)
    }
    for (const [a, b] of carriedWires ?? []) {
      const [p, q] = [byId.get(a), byId.get(b)]
      if (p && q) near.push({ a: p, b: q, color: COLORS.ghost })
    }
    return { near, far }
  }, [factory, moving, ghost, activeLevel, otherLevels, carriedWires])

  /** The wire that a click would add or remove. */
  const preview = useMemo((): Span[] => {
    const from = factory.buildings.find((b) => b.id === wiring?.from)
    const to = factory.buildings.find((b) => b.id === hovered)
    if (!from || !to || from === to) return []
    const allowed = !wireBetween(factory.wires, from.id, to.id) && !wireProblem(factory, from, to)
    return [{ a: from, b: to, color: allowed ? '#ffffff' : COLORS.clash }]
  }, [factory, wiring, hovered])

  const selectedBelts = usePlanner((s) => s.selectedBelts)
  const belting = usePlanner((s) => s.belting)
  const carry = usePlanner((s) => s.carry)
  const belts = useMemo(() => {
    const flows = flowsOf(factory)
    const byId = new Map(factory.buildings.map((b) => [b.id, b]))
    for (const id of moving ?? []) byId.delete(id)
    for (const b of ghost?.buildings ?? []) byId.set(b.id, b)
    const held = carry && ghost ? laidBelts(carry, ghost.buildings[0]!) : []
    const heldById = new Map(held.map((b) => [b.id, b]))
    const settled = carry?.source === 'move' ? null : pathsOf(factory)
    const chosen = new Set(selectedBelts)

    const near: DrawnBelt[] = []
    const far: DrawnBelt[] = []
    const inHand: DrawnBelt[] = []
    for (const stored of factory.belts) {
      const belt = carry?.source === 'move' ? (heldById.get(stored.id) ?? stored) : stored
      const path = settled ? settled.get(belt.id) : pathOf(belt, (id) => byId.get(id), factory.levels)
      if (!path) continue
      const flow = flows.belts.get(belt.id)
      const fluid = flows.pipes.get(belt.id)
      const color = chosen.has(belt.id) ? COLORS.selected
        : path.problem || fluid?.tooHigh ? COLORS.clash
        : fluid?.wrong ? COLORS.beltJammed
        : fluid?.full ? COLORS.beltSlow
        : belt.pipe ? fluidColor(fluid?.fluid ?? null)
        : flow?.jammed.length ? COLORS.beltJammed
        : flow?.wanted ? COLORS.beltSlow
        : COLORS.belt
      const running = fluid && fluid.rate > 0.01 ? (fluid.reverse ? 'back' as const : 'forward' as const) : null
      const drawn = { id: belt.id, path, corners: belt.via.map((v) => viaPoint(v, factory.levels)), color, ...(belt.pipe && { pipe: { flow: running } }) }
      const here = [belt.from, belt.to].some((end) => byId.get(end.building)?.levelId === activeLevel)
      if (here || otherLevels === 'show') near.push(drawn)
      else if (otherLevels === 'fade') far.push(drawn)
    }
    if (carry?.source === 'copy')
      for (const belt of held) {
        const path = pathOf(belt, (id) => byId.get(id), factory.levels)
        if (path) inHand.push({ id: null, path, corners: belt.via.map((v) => viaPoint(v, factory.levels)), color: COLORS.ghost, ...(belt.pipe && { pipe: { flow: null } }) })
      }
    return { near, far, inHand }
  }, [factory, moving, ghost, carry, activeLevel, otherLevels, selectedBelts])

  const taken = useMemo(
    () => new Set(factory.belts.flatMap((b) => [`${b.from.building} ${b.from.port}`, `${b.to.building} ${b.to.port}`])),
    [factory.belts],
  )

  const drawing = useMemo((): DrawnBelt[] => {
    const preview = belting && previewBelt(factory, belting)
    if (!preview) return []
    const bad = preview.plan ? 'problem' in preview.plan : preview.path.problem !== null
    const corners = belting.via.map((v) => viaPoint(v, factory.levels))
    return [{ id: null, path: preview.path, corners, color: bad ? COLORS.clash : COLORS.ghost, ...(belting.pipe && { pipe: { flow: null } }) }]
  }, [factory, belting])

  /** Ports to light up while drawing a belt: its start, and the one under the pointer. */
  const lit = [belting?.from, belting?.hover].flatMap((ref) => {
    const b = ref && factory.buildings.find((x) => x.id === ref.building)
    const port = b && portNamed(b.type, ref.port)
    return port ? [arrowAt(b, port, factory.levels)] : []
  })

  const draft = usePlanner((s) => s.draft)
  const selectedLand = usePlanner((s) => s.selectedLand)
  const landing = usePlanner((s) => s.landing)
  const spot = usePlanner((s) => (s.landing?.kind === 'deposit' ? s.cursor : null))
  const land = draft ? [...factory.land.filter((l) => l.id !== draft.id), draft] : factory.land
  const gripped = land.find((l) => l.id === (draft?.id ?? selectedLand))
  const startLandDrag = useLandDrag()

  function onPointerDown(e: ThreeEvent<PointerEvent>) {
    const at = cursorFrom(e, false, elevation)
    startLandDrag(e, at && { x: at.x, y: at.surface, z: at.z })
  }

  const highlighted = useMemo(() => (wiring?.from ? [wiring.from] : selection), [wiring, selection])
  const flags = useMemo((): Flag[] => {
    const power = wiringOf(factory)
    const flows = flowsOf(factory)
    const [starved, backed] = [new Set(flows.starved), new Set(flows.backed)]
    return solid.flatMap((building): Flag[] => {
      const state = power.started ? power.states.get(building.id) : undefined
      return [
        ...(state === 'off' ? [{ building, color: COLORS.powerOff }] : state === 'short' ? [{ building, color: COLORS.powerShort }] : []),
        ...(starved.has(building.id) ? [{ building, color: COLORS.starved }] : []),
        ...(backed.has(building.id) ? [{ building, color: COLORS.backed }] : []),
      ]
    })
  }, [factory, solid])

  function onPointerMove(e: ThreeEvent<PointerEvent>) {
    e.stopPropagation() // the event repeats for every object under the pointer; once is enough
    if (e.buttons) return // dragging the camera
    const { carry, belting, landing, setCursor, aimBelt } = usePlanner.getState()
    if (landing) setCursor(cursorFrom(e, false, elevation))
    if (carry) setCursor(cursorFrom(e, isFloor(carry.items[0]!.type), elevation))
    if (belting) {
      const port = portUnder(e, solid, factory.levels)
      aimBelt(port, port ? null : cursorFrom(e, false, elevation))
    }
    onHover(carry || belting || landing ? null : (landInFront(e) ?? beltUnder(e) ?? pick(e)?.id ?? null))
  }

  function onClick(e: ThreeEvent<MouseEvent>) {
    e.stopPropagation()
    if (endsDrag() || e.delta > CLICK_PIXELS) return
    const { landing, placeDeposit, selectLand, carry, wiring: wiringNow, belting, setCursor, aimBelt, drop, select, selectBelt, wireTo, beltTo, addCorner } = usePlanner.getState()
    // Aim again first: a tap on a touchscreen comes without the pointer moving there.
    if (carry) {
      setCursor(cursorFrom(e, isFloor(carry.items[0]!.type), elevation))
      drop()
    }
    else if (landing) {
      setCursor(cursorFrom(e, false, elevation))
      placeDeposit()
    }
    else if (belting) {
      const port = portUnder(e, solid, factory.levels)
      const target = pick(e)
      if (port) beltTo(port)
      else if (target && !isFloor(target.type)) usePlanner.setState({ notice: `No free ${belting.pipe ? 'pipe' : 'belt'} port to use on the ${nameOf(target.type)}` })
      else {
        aimBelt(null, cursorFrom(e, false, elevation))
        addCorner()
      }
    }
    else if (wiringNow) {
      const target = pick(e)
      if (target) wireTo(target.id)
    } else {
      const [shape, belt] = [landInFront(e), beltUnder(e)]
      if (shape) selectLand(shape)
      else if (belt) selectBelt(belt, e.shiftKey)
      else select(pick(e)?.id ?? null, e.shiftKey)
    }
  }

  function onContextMenu(e: ThreeEvent<MouseEvent>) {
    e.stopPropagation()
    const { carry, wiring: wiringNow, belting, landing, cancel } = usePlanner.getState()
    if (e.delta <= CLICK_PIXELS && (carry || wiringNow || belting || landing)) cancel()
  }

  const pick = (e: ThreeEvent<MouseEvent>) => buildingUnder(e, solid, factory.levels)

  return (
    <>
      <group onPointerDown={onPointerDown} onPointerMove={onPointerMove} onClick={onClick} onContextMenu={onContextMenu}>
        <mesh position={[0, elevation, 0]} rotation={[-Math.PI / 2, 0, 0]} userData={{ ground: true }}>
          <planeGeometry args={[4000, 4000]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} side={DoubleSide} />
        </mesh>
        <Buildings buildings={solid} levels={factory.levels} selection={highlighted} hovered={hovered} taken={taken} />
        <Belts belts={belts.near} pickable />
        <LandShapes land={land} selected={gripped?.id ?? null} hovered={hovered} />
        {gripped && !carry && <Handles land={gripped} />}
      </group>
      {spot && landing?.kind === 'deposit' && (
        <mesh position={[Math.round(spot.x), spot.surface + 0.3, Math.round(spot.z)]} rotation={[-Math.PI / 2, 0, 0]} raycast={() => null}>
          <circleGeometry args={[4, 24]} />
          <meshBasicMaterial color={depositColor(landing.type)} transparent opacity={0.6} />
        </mesh>
      )}
      <Belts belts={belts.far} opacity={0.16} />
      <Belts belts={belts.inHand} opacity={0.6} />
      <Belts belts={drawing} opacity={0.75} />
      {lit.map((position) => (
        <mesh key={position.join()} position={position} raycast={() => null}>
          <sphereGeometry args={[0.9, 16, 12]} />
          <meshBasicMaterial color={COLORS.selected} transparent opacity={0.7} />
        </mesh>
      ))}
      <Wires spans={wires.near} levels={factory.levels} />
      {preview.length > 0 && <Wires spans={preview} levels={factory.levels} />}
      <Markers flags={flags} levels={factory.levels} />
      {wires.far.length > 0 && <Wires spans={wires.far} levels={factory.levels} opacity={0.3} />}
      {faded.length > 0 && (
        <Buildings buildings={faded} levels={factory.levels} opacity={0.16} showPorts={false} />
      )}
      {ghost && (
        <Buildings
          buildings={ghost.buildings}
          levels={factory.levels}
          tint={ghost.clashes.length ? COLORS.clash : COLORS.ghost}
          opacity={0.45}
        />
      )}
      <Grid
        position={[0, elevation - 0.02, 0]}
        infiniteGrid
        cellSize={1}
        sectionSize={8}
        cellThickness={0.6}
        sectionThickness={1.1}
        cellColor={COLORS.gridCell}
        sectionColor={COLORS.gridSection}
        fadeDistance={260}
        fadeStrength={1.5}
      />
    </>
  )
}

/**
 * Lifts the camera by the same amount as the active level. The view stays put relative to the floor, so
 * whatever is under the pointer (or in hand) keeps its place on the grid.
 */
function useCameraFollowsLevel(elevation: number) {
  const camera = useThree((s) => s.camera)
  const controls = useThree((s) => s.controls) as { target: Vector3; update(): void } | null
  const invalidate = useThree((s) => s.invalidate)
  const last = useRef(elevation)
  useLayoutEffect(() => {
    if (!controls || last.current === elevation) return
    const rise = elevation - last.current
    last.current = elevation
    camera.position.y += rise
    controls.target.y += rise
    controls.update()
    invalidate()
  }, [camera, controls, elevation, invalidate])
}

/** The nearest building under the pointer, looking through the active level's empty ground to levels below. */
function buildingUnder(e: ThreeEvent<MouseEvent>, buildings: Placed[], levels: Level[]): Placed | undefined {
  const hit = e.intersections.find((i) => i.object.userData.owners)
  const direct: Placed | undefined = hit?.object.userData.owners?.[hit.instanceId ?? -1]
  if (direct && !isFloor(direct.type)) return direct
  let nearest: Placed | undefined
  let best = POLE_REACH ** 2
  for (const b of buildings) {
    if (!isPole(b.type)) continue
    const away = e.ray.distanceSqToSegment(new Vector3(...positionOf(b, levels)), new Vector3(...wirePoint(b, levels)))
    if (away < best) [nearest, best] = [b, away]
  }
  return nearest ?? direct
}

/** The deposit, mountain or lake in front, unless something else is closer. */
function landInFront(e: ThreeEvent<MouseEvent>): string | null {
  return e.intersections.find((i) => !i.object.userData.ground)?.object.userData.land ?? null
}

/** The belt in front, unless something else is closer. */
function beltUnder(e: ThreeEvent<MouseEvent>): string | null {
  const hit = e.intersections.find((i) => !i.object.userData.ground)
  return hit?.object.userData.belts?.[hit.faceIndex ?? -1] ?? null
}

/**
 * The free belt port being pointed at: the arrow under the pointer, or else the nearest port that fits on
 * the machine under it. Once a belt has a start, only ports it could end at count.
 */
function portUnder(e: ThreeEvent<MouseEvent>, buildings: Placed[], levels: Level[]): PortRef | null {
  const { belting, factory } = usePlanner.getState()
  const start = belting?.from && factory.buildings.find((b) => b.id === belting.from!.building)
  const startDir = start && portNamed(start.type, belting!.from!.port)?.dir
  const portsHere = belting?.pipe ? pipePorts : beltPorts
  const free = (b: Placed) =>
    b.id === start?.id ? [] : portsHere(b.type).filter((p) => (p.dir !== startDir || p.dir === 'any') && !beltAt(factory.belts, { building: b.id, port: p.key }))

  let found: PortRef | null = null
  let best = PORT_REACH ** 2
  for (const b of buildings)
    for (const port of free(b)) {
      const away = e.ray.distanceSqToPoint(new Vector3(...arrowAt(b, port, levels)))
      if (away < best) [found, best] = [{ building: b.id, port: port.key }, away]
    }
  if (found) return found

  const hit = e.intersections.find((i) => i.object.userData.owners)
  const machine: Placed | undefined = hit?.object.userData.owners[hit.instanceId ?? -1]
  if (!machine || !hit) return null
  const distance = (p: NamedPort) => hit.point.distanceTo(new Vector3(...arrowAt(machine, p, levels)))
  const [nearest] = free(machine).sort((a, b) =>
    // Starting a belt, an output is the likelier choice.
    (startDir ? 0 : Number(a.dir === 'in') - Number(b.dir === 'in')) || distance(a) - distance(b))
  return nearest ? { building: machine.id, port: nearest.key } : null
}

/**
 * Where a carried building would stand. Machines in the way are ignored, so pointing past one still
 * finds the floor behind it. Foundations always go on the level itself.
 */
function cursorFrom(e: ThreeEvent<MouseEvent>, carryingFloor: boolean, elevation: number): Cursor | null {
  if (carryingFloor) {
    const point = e.ray.intersectPlane(new Plane(new Vector3(0, 1, 0), -elevation), new Vector3())
    return point && { x: point.x, z: point.z, surface: elevation }
  }
  for (const hit of e.intersections) {
    // Mountains can be built on: level on top, and in whole metres up the sides.
    const { top } = hit.object.userData
    if (top !== undefined) return { x: hit.point.x, z: hit.point.z, surface: top - hit.point.y < 0.05 ? top : Math.round(hit.point.y) }
    if (hit.object.userData.ground) return { x: hit.point.x, z: hit.point.z, surface: elevation }
    const owner: Placed | undefined = hit.object.userData.owners?.[hit.instanceId ?? -1]
    const { factory: { levels }, activeLevel } = usePlanner.getState()
    if (owner && isFloor(owner.type) && owner.levelId === activeLevel) {
      const top = positionOf(owner, levels)[1] + buildingOf(owner.type).bounds.max[1]
      return { x: hit.point.x, z: hit.point.z, surface: top }
    }
  }
  return null
}
