import { useFrame } from '@react-three/fiber'
import { useRef } from 'react'
import { BufferGeometry, CircleGeometry, CylinderGeometry, EdgesGeometry, type Group } from 'three'
import type { Land } from '../model/factory.ts'
import { depositColor, isWell, TOP } from '../model/land.ts'
import { COLORS } from './colors.ts'

/** A square frustum, 1 m wide at the bottom and 1 m high, standing on its origin. */
const mountain = (() => {
  const side = Math.SQRT1_2
  const shape = new CylinderGeometry(side * TOP, side, 1, 4, 1).rotateY(Math.PI / 4).translate(0, 0.5, 0)
  const flat = shape.toNonIndexed()
  flat.computeVertexNormals()
  return flat as BufferGeometry
})()
const mountainEdges = new EdgesGeometry(mountain)
const lake = new CircleGeometry(0.5, 48).rotateX(-Math.PI / 2)
const disc = new CylinderGeometry(4, 4.6, 0.3, 24).translate(0, 0.15, 0)
/** Resource wells have corners, so they do not look like a node of the same thing. */
const well = new CylinderGeometry(3.4, 4, 0.3, 6).translate(0, 0.15, 0)

const PURITY_SIZE = { impure: 0.8, normal: 1, pure: 1.25 }

export type Handle = 'height' | 'move' | 'corner'

/** `userData.land` holds the shape's id, for picking. */
export function LandShapes({ land, selected, hovered }: { land: Land[]; selected: string | null; hovered: string | null }) {
  return land.map((l) => <Shape key={l.id} land={l} light={l.id === selected ? 'selected' : l.id === hovered ? 'hovered' : null} />)
}

function Shape({ land: l, light }: { land: Land; light: 'selected' | 'hovered' | null }) {
  const outline = light ? COLORS[light] : null
  if (l.kind === 'mountain')
    return (
      <group position={[l.x, l.y, l.z]} scale={[l.width, l.height, l.depth]}>
        <mesh geometry={mountain} userData={{ land: l.id, top: l.y + l.height }}>
          <meshLambertMaterial color={COLORS.mountain} />
        </mesh>
        <lineSegments geometry={mountainEdges} raycast={() => null}>
          <lineBasicMaterial color={outline ?? COLORS.edge} />
        </lineSegments>
      </group>
    )
  if (l.kind === 'lake')
    return (
      <mesh geometry={lake} position={[l.x, l.y + 0.04, l.z]} scale={[l.width, 1, l.depth]} userData={{ land: l.id }}>
        <meshBasicMaterial color={outline ? COLORS.lakeLit : COLORS.lake} transparent opacity={0.75} depthWrite={false} />
      </mesh>
    )
  const size = PURITY_SIZE[l.purity ?? 'normal']
  return (
    <group position={[l.x, l.y, l.z]} scale={[size, 1, size]}>
      <mesh geometry={isWell(l.type) ? well : disc} userData={{ land: l.id }}>
        <meshLambertMaterial color={depositColor(l.type)} emissive={outline ?? '#000000'} emissiveIntensity={outline ? 0.35 : 0} />
      </mesh>
    </group>
  )
}

/** Grips on the selected shape. They keep their size on screen and show through whatever is in front. */
export function Handles({ land: l }: { land: Land }) {
  const top = l.kind === 'mountain' ? l.y + l.height : l.y
  return (
    <>
      <Grip at={[l.x, top, l.z]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={10} userData={{ handle: 'move', land: l.id }}>
          <ringGeometry args={[1.1, 1.7, 32]} />
          <meshBasicMaterial color={COLORS.handle} depthTest={false} transparent side={2} />
        </mesh>
        {l.kind === 'mountain' && (
          <>
            <mesh position={[0, 1.6, 0]} renderOrder={10} userData={{ handle: 'height', land: l.id }}>
              <cylinderGeometry args={[0.14, 0.14, 3.2, 8]} />
              <meshBasicMaterial color={COLORS.handle} depthTest={false} transparent />
            </mesh>
            <mesh position={[0, 3.8, 0]} renderOrder={10} userData={{ handle: 'height', land: l.id }}>
              <coneGeometry args={[0.65, 1.5, 16]} />
              <meshBasicMaterial color={COLORS.handle} depthTest={false} transparent />
            </mesh>
          </>
        )}
      </Grip>
      {l.kind !== 'deposit' && [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sz]) => (
        <Grip key={`${sx}${sz}`} at={[l.x + (sx! * l.width) / 2, l.y, l.z + (sz! * l.depth) / 2]}>
          <mesh renderOrder={10} userData={{ handle: 'corner', land: l.id, corner: [sx, sz] }}>
            <boxGeometry args={[1, 1, 1]} />
            <meshBasicMaterial color={COLORS.handle} depthTest={false} transparent />
          </mesh>
        </Grip>
      ))}
    </>
  )
}

function Grip({ at, children }: { at: [number, number, number]; children: React.ReactNode }) {
  const group = useRef<Group>(null)
  useFrame(({ camera }) => {
    const g = group.current!
    g.scale.setScalar(Math.max(0.3, camera.position.distanceTo(g.position) * 0.018))
  })
  return <group ref={group} position={at}>{children}</group>
}
