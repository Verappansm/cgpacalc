import { describe, expect, it } from 'vitest'
import { computeGradeBands, estimateSigma, fallbackSigma, getD2, gradeForMark } from './distribution'

describe('computeGradeBands', () => {
  it('places boundaries at μ ± kσ and never sets S below 90', () => {
    const bands = computeGradeBands(60, 10)
    const min = Object.fromEntries(bands.map(b => [b.grade, b.min]))
    expect(min).toEqual({ S: 90, A: 65, B: 55, C: 50, D: 45, E: 40, F: 0 })
  })

  it('uses μ + 1.5σ for S when that is above 90', () => {
    const s = computeGradeBands(85, 6).find(b => b.grade === 'S')!
    expect(s.min).toBe(94)
  })
})

describe('gradeForMark', () => {
  const bands = computeGradeBands(70, 10) // S ≥ 90, A 75–89, B 65–74 …

  it('maps marks to their band', () => {
    expect(gradeForMark(95, bands)).toBe('S')
    expect(gradeForMark(80, bands)).toBe('A')
    expect(gradeForMark(70, bands)).toBe('B')
    expect(gradeForMark(10, bands)).toBe('F')
  })

  it('handles fractional marks between integer band edges (regression: 89.5 used to return F)', () => {
    expect(gradeForMark(89.5, bands)).toBe('A')
    expect(gradeForMark(74.5, bands)).toBe('B')
  })

  it('skips bands that collapse when σ is tiny', () => {
    const tight = computeGradeBands(70.5, 1) // C band is empty (70–69)
    expect(gradeForMark(70, tight)).toBe('B')
    expect(gradeForMark(69, tight)).toBe('D')
  })
})

describe('sigma estimation', () => {
  it('interpolates d2 between table entries', () => {
    expect(getD2(10)).toBeCloseTo(3.078)
    expect(getD2(12)).toBeCloseTo(3.078 + (3.472 - 3.078) * 0.4)
    expect(getD2(1000)).toBeCloseTo(5.492)
  })

  it('never returns σ below 1', () => {
    expect(estimateSigma(30, 30)).toBe(1)
    expect(fallbackSigma(2)).toBe(1)
    expect(fallbackSigma(60)).toBeCloseTo(10.8)
  })
})
