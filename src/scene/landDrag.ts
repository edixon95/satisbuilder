import type { ThreeEvent } from '@react-three/fiber'
import { useThree } from '@react-three/fiber'
import { MathUtils, type PerspectiveCamera, Plane, type Ray, Raycaster, Vector2, Vector3 } from 'three'
import { type Lake, type Land, type Mountain, newId } from '../model/factory.ts'
import { MAX_SIZE, MIN_SIZE } from '../model/land.ts'
import { usePlanner } from '../model/store.ts'
import type { Handle } from './LandShapes.tsx'

const UP = new Vector3(0, 1, 0)
/** Size of a shape that was clicked instead of dragged. */
const DEFAULT = { width: 40, depth: 40, height: 15 }
const DRAG_PIXELS = 4

/** The click that ends a drag also reaches the scene, where it must not select or deselect anything. */
let dragged = false
export const endsDrag = () => {
  const was = dragged
  dragged = false
  return was
}

type Drag = { ray: Ray; pixels: { x: number; y: number }; far: boolean }

/** Starts drawing a shape or pulling a handle. Does nothing for other presses, which move the camera. */
export function useLandDrag() {
  const get = useThree((s) => s.get)

  function follow(e: ThreeEvent<PointerEvent>, onMove: (d: Drag) => void) {
    const { gl, camera, controls } = get()
    const orbit = controls as { enabled: boolean } | null
    if (orbit) orbit.enabled = false
    const { pointerId, clientX, clientY } = e.nativeEvent
    const raycaster = new Raycaster()
    let far = false
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      const box = gl.domElement.getBoundingClientRect()
      const at = new Vector2(((ev.clientX - box.left) / box.width) * 2 - 1, 1 - ((ev.clientY - box.top) / box.height) * 2)
      raycaster.setFromCamera(at, camera)
      const pixels = { x: ev.clientX - clientX, y: ev.clientY - clientY }
      far ||= Math.hypot(pixels.x, pixels.y) > DRAG_PIXELS
      onMove({ ray: raycaster.ray, pixels, far })
    }
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      if (orbit) orbit.enabled = true
      dragged = ev.type === 'pointerup'
      if (ev.type === 'pointerup') usePlanner.getState().keepDraft()
      else usePlanner.getState().setDraft(null)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }

  /** Metres per pixel at a point, and how much a vertical line there is foreshortened. */
  function scaleAt(point: Vector3) {
    const { camera, size } = get()
    const toPoint = point.clone().sub(camera.position)
    const metres = (2 * toPoint.length() * Math.tan(MathUtils.degToRad((camera as PerspectiveCamera).fov) / 2)) / size.height
    const level = Math.hypot(toPoint.x, toPoint.z) / toPoint.length()
    return metres / Math.max(0.3, level)
  }

  return function onPointerDown(e: ThreeEvent<PointerEvent>, surface: { x: number; y: number; z: number } | null) {
    dragged = false
    if (e.button !== 0) return
    const { landing, factory, setDraft, draft: busy } = usePlanner.getState()
    if (busy) return // a second finger

    if (landing && landing.kind !== 'deposit') {
      if (!surface) return
      e.stopPropagation()
      const start = { x: Math.round(surface.x), z: Math.round(surface.z) }
      const shape = (width: number, depth: number, x: number, z: number): Mountain | Lake => {
        const spot = { id, x, y: surface.y, z, width, depth }
        return landing.kind === 'lake' ? { ...spot, kind: 'lake' } : { ...spot, kind: 'mountain', height: DEFAULT.height }
      }
      const id = newId()
      setDraft(shape(DEFAULT.width, DEFAULT.depth, start.x, start.z))
      const plane = new Plane(UP, -surface.y)
      follow(e, ({ ray, far }) => {
        const p = far && ray.intersectPlane(plane, new Vector3())
        if (p) setDraft(between(shape(0, 0, 0, 0), start, p))
      })
      return
    }

    const grip = e.intersections.find((i) => i.object.userData.handle)?.object.userData as
      | { handle: Handle; land: string; corner?: [number, number] }
      | undefined
    const land = grip && factory.land.find((l) => l.id === grip.land)
    if (!grip || !land) return
    e.stopPropagation()

    if (grip.handle === 'height' && land.kind === 'mountain') {
      const perPixel = scaleAt(new Vector3(land.x, land.y + land.height, land.z))
      follow(e, ({ pixels }) =>
        setDraft({ ...land, height: MathUtils.clamp(Math.round(land.height - pixels.y * perPixel), 1, MAX_SIZE) }))
    } else if (grip.handle === 'corner' && land.kind !== 'deposit') {
      const [sx, sz] = grip.corner!
      const fixed = { x: land.x - (sx * land.width) / 2, z: land.z - (sz * land.depth) / 2 }
      const plane = new Plane(UP, -land.y)
      follow(e, ({ ray, far }) => {
        const p = far && ray.intersectPlane(plane, new Vector3())
        if (p) setDraft(between(land, fixed, p))
      })
    } else if (grip.handle === 'move') {
      const plane = new Plane(UP, -(land.y + (land.kind === 'mountain' ? land.height : 0)))
      const from = e.ray.intersectPlane(plane, new Vector3())
      follow(e, ({ ray, far }) => {
        const p = far && from && ray.intersectPlane(plane, new Vector3())
        if (p) setDraft({ ...land, x: land.x + Math.round(p.x - from.x), z: land.z + Math.round(p.z - from.z) } as Land)
      })
    }
  }
}

/** The shape stretched between a fixed corner and a point, in whole metres. */
function between<T extends Mountain | Lake>(shape: T, a: { x: number; z: number }, b: { x: number; z: number }): T {
  const reach = (from: number, to: number) => {
    const size = MathUtils.clamp(Math.round(Math.abs(to - from)), MIN_SIZE, MAX_SIZE)
    return { size, center: from + (to < from ? -size : size) / 2 }
  }
  const [x, z] = [reach(a.x, b.x), reach(a.z, b.z)]
  return { ...shape, x: x.center, z: z.center, width: x.size, depth: z.size }
}
