import { describe, expect, test } from 'vitest'
import { className, parseUnreal, rotate, toScene, toSceneQuat } from '../scripts/unreal.ts'

describe('parseUnreal', () => {
  test('reads nested groups', () => {
    expect(parseUnreal('((Type=CT_Soft,Box=(Min=(X=-1.5,Y=2))),(Box=(Min=(X=0,Y=0))))')).toEqual([
      { Type: 'CT_Soft', Box: { Min: { X: '-1.5', Y: '2' } } },
      { Box: { Min: { X: '0', Y: '0' } } },
    ])
  })
  test('reads quoted paths and empty groups', () => {
    expect(parseUnreal('("/Game/A.A_C","/Game/B.B_C")')).toEqual(['/Game/A.A_C', '/Game/B.B_C'])
    expect(parseUnreal('()')).toEqual([])
  })
  test('rejects broken text instead of guessing', () => {
    for (const bad of ['((X=1)', '(X=1))', '("a)', '(X=1,b)']) expect(() => parseUnreal(bad), bad).toThrow()
  })
})

test('className strips path and quotes', () => {
  expect(className(`"/Script/Engine.BlueprintGeneratedClass'/Game/X/Desc_Wire.Desc_Wire_C'"`)).toBe('Desc_Wire_C')
})

test('converting then rotating matches rotating then converting', () => {
  const h = Math.PI / 6
  const axis = [1 / 3, 2 / 3, 2 / 3].map((a) => a * Math.sin(h))
  const q = [axis[0]!, axis[1]!, axis[2]!, Math.cos(h)] as const
  const point = [120, -340, 560] as const
  const before = toScene(...rotate([...point], [...q]))
  const after = rotate(toScene(...point), toSceneQuat(...q))
  after.forEach((v, i) => expect(v).toBeCloseTo(before[i]!, 2))
})
