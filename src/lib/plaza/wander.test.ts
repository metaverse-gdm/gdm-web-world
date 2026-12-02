import { describe, expect, it } from 'vitest'
import { createWander, plazaSlots, PLAZA_CAP, SLOT_SPACING, WANDER_RADIUS } from './wander'

describe('plaza wandering', () => {
  it('is seeded and seek-order independent, with gentle movement and pauses', () => {
    const anchor = { x: 2, z: -3 }
    const a = createWander('sakura', anchor), b = createWander('sakura', anchor), other = createWander('momo', anchor)
    for (const time of [0, 50000, 4000, 120000, 0]) expect(a(time)).toEqual(b(time))
    expect(a(5123)).not.toEqual(other(5123))
    let previous = a(0), moves = 0, pauses = 0
    for (let time = 50; time < 120000; time += 50) {
      const pose = a(time)
      const distance = Math.hypot(pose.x - previous.x, pose.z - previous.z)
      expect(distance).toBeLessThan(.025)
      expect(Math.hypot(pose.x - anchor.x, pose.z - anchor.z)).toBeLessThanOrEqual(WANDER_RADIUS + 1e-8)
      if (distance > .00001) moves++
      else pauses++
      previous = pose
    }
    expect(moves).toBeGreaterThan(100)
    expect(pauses).toBeGreaterThan(100)
  })

  it('allocates bounded, distinct cells whose wandering regions cannot overlap', () => {
    expect(plazaSlots).toHaveLength(PLAZA_CAP)
    for (const [i, a] of plazaSlots.entries()) {
      expect(Math.hypot(a.x, a.z) + WANDER_RADIUS).toBeLessThan(15)
      for (const b of plazaSlots.slice(i + 1)) {
        expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(SLOT_SPACING - 1e-8)
        expect(Math.hypot(a.x - b.x, a.z - b.z) - 2 * WANDER_RADIUS).toBeGreaterThan(1.55)
      }
    }
  })
})
