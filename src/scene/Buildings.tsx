import { useThree } from '@react-three/fiber'
import { useLayoutEffect, useMemo, useRef } from 'react'
import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, type InstancedMesh, Matrix4, Quaternion, Vector3,
} from 'three'
import { ports } from '../data/index.ts'
import type { Port } from '../data/types.ts'
import { buildingOf } from '../model/catalog.ts'
import { type Level, type Placed, positionOf } from '../model/factory.ts'
import { portsOf } from '../model/ports.ts'
import { COLORS, colorOf } from './colors.ts'

const UP = new Vector3(0, 1, 0)
const cube = new BoxGeometry(1, 1, 1)
const cone = new ConeGeometry(0.45, 1.1, 12)

/** The 12 edges of a unit cube, as pairs of corners. */
const CUBE_EDGES: Vector3[] = [0, 1, 2].flatMap((axis) =>
  [[-0.5, -0.5], [-0.5, 0.5], [0.5, -0.5], [0.5, 0.5]].flatMap(([a, b]) =>
    [-0.5, 0.5].map((end) => {
      const p = [0, 0, 0]
      p[axis] = end
      p[(axis + 1) % 3] = a!
      p[(axis + 2) % 3] = b!
      return new Vector3(...p)
    }),
  ),
)

type Props = {
  buildings: Placed[]
  levels: Level[]
  selection?: string[]
  hovered?: string | null
  /** Draws everything in one colour, for previews. */
  tint?: string
  /** Below 1 is see-through. Set it once per use; it is not meant to change. */
  opacity?: number
  showPorts?: boolean
  /** Ports with a belt, as "building port"; their arrows give way to the belt. */
  taken?: Set<string>
}

/**
 * Draws every building in three draw calls (boxes, edges, port arrows), however many there are.
 * The box mesh carries `userData.owners`, which maps an instance to its building for picking.
 */
export function Buildings({ buildings, levels, selection, hovered, tint, opacity = 1, showPorts = true, taken }: Props) {
  const invalidate = useThree((s) => s.invalidate)
  const boxMesh = useRef<InstancedMesh>(null)
  const portMesh = useRef<InstancedMesh>(null)

  const parts = useMemo(() => {
    const boxes: { owner: Placed; matrix: Matrix4 }[] = []
    const arrows: { port: Port; matrix: Matrix4 }[] = []
    for (const b of buildings) {
      const base = new Matrix4().compose(new Vector3(...positionOf(b, levels)), turn(b), new Vector3(1, 1, 1))
      for (const box of buildingOf(b.type).boxes) {
        const local = new Matrix4().compose(
          new Vector3(...box.center),
          box.rotation ? new Quaternion(...box.rotation) : new Quaternion(),
          new Vector3(...box.size),
        )
        boxes.push({ owner: b, matrix: base.clone().multiply(local) })
      }
      if (!showPorts) continue
      const keys = new Map(portsOf(b.type).map((p) => [p.id, p.key]))
      for (const port of ports[b.type] ?? [])
        if (!taken?.has(`${b.id} ${keys.get(port.id)}`)) arrows.push({ port, matrix: base.clone().multiply(arrowMatrix(b, port)) })
    }
    return { boxes, arrows }
  }, [buildings, levels, showPorts, taken])

  const edges = useMemo(() => {
    const points = new Float32Array(parts.boxes.length * CUBE_EDGES.length * 3)
    const v = new Vector3()
    parts.boxes.forEach(({ matrix }, i) =>
      CUBE_EDGES.forEach((corner, k) => v.copy(corner).applyMatrix4(matrix).toArray(points, (i * CUBE_EDGES.length + k) * 3)),
    )
    return new BufferGeometry().setAttribute('position', new BufferAttribute(points, 3))
  }, [parts])
  useLayoutEffect(() => () => edges.dispose(), [edges])

  // Instanced meshes cannot grow, so make room in powers of two and remount when it runs out.
  const boxRoom = roomFor(parts.boxes.length)
  const portRoom = roomFor(parts.arrows.length)

  useLayoutEffect(() => {
    const mesh = boxMesh.current!
    parts.boxes.forEach(({ matrix }, i) => mesh.setMatrixAt(i, matrix))
    mesh.count = parts.boxes.length
    mesh.instanceMatrix.needsUpdate = true
    mesh.userData.owners = parts.boxes.map((b) => b.owner)
    mesh.computeBoundingSphere() // picking and culling rely on it

    const arrows = portMesh.current!
    const color = new Color()
    parts.arrows.forEach(({ port, matrix }, i) => {
      arrows.setMatrixAt(i, matrix)
      color.set(port.dir === 'out' ? COLORS.portOut : COLORS.portIn)
      if (!port.verified) color.lerp(new Color(COLORS.portEstimated), 0.65)
      arrows.setColorAt(i, color)
    })
    arrows.count = parts.arrows.length
    arrows.instanceMatrix.needsUpdate = true
    if (arrows.instanceColor) arrows.instanceColor.needsUpdate = true
    arrows.computeBoundingSphere()
    invalidate()
  }, [parts, boxRoom, portRoom, invalidate])

  useLayoutEffect(() => {
    const mesh = boxMesh.current!
    const chosen = new Set(selection)
    const color = new Color()
    parts.boxes.forEach(({ owner }, i) => {
      color.set(tint ?? colorOf(owner.type))
      if (chosen.has(owner.id)) color.lerp(new Color(COLORS.selected), 0.55)
      else if (owner.id === hovered) color.lerp(new Color(COLORS.hovered), 0.25)
      mesh.setColorAt(i, color)
    })
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    invalidate()
  }, [parts, selection, hovered, tint, boxRoom, invalidate])

  return (
    <>
      <instancedMesh key={`boxes-${boxRoom}`} ref={boxMesh} args={[cube, undefined, boxRoom]} dispose={null}>
        <meshLambertMaterial
          transparent={opacity < 1}
          opacity={opacity}
          depthWrite={opacity === 1}
          polygonOffset
          polygonOffsetFactor={1}
          polygonOffsetUnits={1}
        />
      </instancedMesh>
      <lineSegments geometry={edges} raycast={() => null}>
        <lineBasicMaterial
          color={tint ?? (opacity < 1 ? COLORS.fadedEdge : COLORS.edge)}
          transparent={opacity < 1}
          opacity={tint ? 1 : opacity}
          depthWrite={opacity === 1}
        />
      </lineSegments>
      <instancedMesh
        key={`ports-${portRoom}`}
        ref={portMesh}
        args={[cone, undefined, portRoom]}
        raycast={() => null}
        dispose={null}
      >
        <meshBasicMaterial />
      </instancedMesh>
    </>
  )
}

const roomFor = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(n, 16)))

/** Building rotation is clockwise from above; three.js turns the other way. */
const turn = (b: Placed) => new Quaternion().setFromAxisAngle(UP, (-b.rot * Math.PI) / 180)

/** Ports are inside the machine, so the arrow sits just outside, pointing the way items flow. */
function arrowMatrix(b: Placed, port: Port): Matrix4 {
  const { min, max } = buildingOf(b.type).bounds
  const axis = port.facing.findIndex((v) => v !== 0)
  const side = port.facing[axis]!
  const at = [...port.position]
  at[axis] = (side > 0 ? max[axis]! : min[axis]!) + side * 0.7
  const flow = new Vector3(...port.facing).multiplyScalar(port.dir === 'in' ? -1 : 1)
  return new Matrix4().compose(
    new Vector3(...at),
    new Quaternion().setFromUnitVectors(UP, flow),
    new Vector3(1, 1, 1),
  )
}
