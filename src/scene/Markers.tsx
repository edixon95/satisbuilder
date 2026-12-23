import { useThree } from '@react-three/fiber'
import { useLayoutEffect, useRef } from 'react'
import { Color, type InstancedMesh, Matrix4, OctahedronGeometry } from 'three'
import { buildingOf } from '../model/catalog.ts'
import { type Level, type Placed, positionOf } from '../model/factory.ts'

const gem = new OctahedronGeometry(1)

export type Flag = { building: Placed; color: string }

/** Floats a marker over machines that would not run properly. Several on one machine stack up. */
export function Markers({ flags, levels }: { flags: Flag[]; levels: Level[] }) {
  const invalidate = useThree((s) => s.invalidate)
  const mesh = useRef<InstancedMesh>(null)
  const room = 2 ** Math.ceil(Math.log2(Math.max(flags.length, 16)))

  useLayoutEffect(() => {
    const m = mesh.current!
    const stacked = new Map<string, number>()
    flags.forEach(({ building, color }, i) => {
      const below = stacked.get(building.id) ?? 0
      stacked.set(building.id, below + 1)
      const [x, y, z] = positionOf(building, levels)
      m.setMatrixAt(i, new Matrix4().makeTranslation(x, y + buildingOf(building.type).bounds.max[1] + 2 + below * 2.4, z))
      m.setColorAt(i, new Color(color))
    })
    m.count = flags.length
    m.instanceMatrix.needsUpdate = true
    if (m.instanceColor) m.instanceColor.needsUpdate = true
    m.computeBoundingSphere()
    invalidate()
  })

  return (
    <instancedMesh key={room} ref={mesh} args={[gem, undefined, room]} raycast={() => null} dispose={null}>
      <meshBasicMaterial toneMapped={false} />
    </instancedMesh>
  )
}
