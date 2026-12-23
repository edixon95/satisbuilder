import type { Quat, Vec3 } from '../src/data/types.ts'

export type UnrealValue = string | UnrealValue[] | { [key: string]: UnrealValue }

/**
 * Parses Unreal's text format, e.g. `((A=(X=1.0,Y=2.0)),(A=None))`.
 * A group whose entries are `key=value` becomes an object, otherwise an array.
 */
export function parseUnreal(text: string): UnrealValue {
  let i = 0

  const fail = (why: string): never => {
    throw new Error(`Unreal text: ${why} at ${i} in ${text.slice(0, 80)}`)
  }

  function token(): string {
    if (text[i] === '"') {
      const end = text.indexOf('"', i + 1)
      if (end < 0) fail('unclosed quote')
      const value = text.slice(i + 1, end)
      i = end + 1
      return value
    }
    const start = i
    while (i < text.length && !'(),='.includes(text[i]!)) i++
    return text.slice(start, i).trim()
  }

  function group(): UnrealValue {
    i++ // (
    const list: UnrealValue[] = []
    const object: { [key: string]: UnrealValue } = {}
    while (text[i] !== ')') {
      if (i >= text.length) fail('unclosed group')
      if (text[i] === '(') list.push(group())
      else {
        const name = token()
        if (text[i] === '=') {
          i++
          object[name] = text[i] === '(' ? group() : token()
        } else list.push(name)
      }
      if (text[i] === ',') i++
      else if (text[i] !== ')') fail('expected , or )')
    }
    i++ // )
    const keyed = Object.keys(object).length > 0
    if (keyed && list.length > 0) fail('mixed keyed and plain entries')
    return keyed ? object : list
  }

  const value = text[0] === '(' ? group() : token()
  if (i !== text.length) fail('trailing text')
  return value
}

/** `/Game/X/Desc_Wire.Desc_Wire_C`, with or without quotes and prefix -> `Desc_Wire_C` */
export const className = (path: string): string => path.replace(/['"]/g, '').split('.').pop()!

const round = (n: number) => Math.round(n * 1e4) / 1e4 + 0

/** Game centimetres, Z up -> scene metres, Y up. */
export const toScene = (x: number, y: number, z: number): Vec3 => [round(x / 100), round(z / 100), round(y / 100)]

/** Swapping two axes mirrors space, so the rotation reverses as well. */
export const toSceneQuat = (x: number, y: number, z: number, w: number): Quat => [
  round(-x), round(-z), round(-y), round(w),
]

export function rotate([x, y, z]: Vec3, [qx, qy, qz, qw]: Quat): Vec3 {
  const tx = 2 * (qy * z - qz * y)
  const ty = 2 * (qz * x - qx * z)
  const tz = 2 * (qx * y - qy * x)
  return [
    x + qw * tx + qy * tz - qz * ty,
    y + qw * ty + qz * tx - qx * tz,
    z + qw * tz + qx * ty - qy * tx,
  ]
}
