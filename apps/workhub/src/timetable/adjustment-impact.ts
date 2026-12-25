import { overlaps } from '../../../../packages/timetable/src/validate'
import type { AdjustmentReview } from './adjustments'
import type { Placement, TimetableBasis } from './contracts'

type Slot = TimetableBasis['slots'][number]
type Lesson = TimetableBasis['lessons'][number]
type Occupant = { lesson: Lesson; slot: Slot; reserved: boolean; fixed: boolean }

// 대상 시간 안에서 동시에 사용 중인 수업만 센다. 교실을 차례로 쓰는 두 수업은 합산하지 않는다.
function conflictingLessons(others: Occupant[], capacity: number) {
  if (others.length < capacity) return []
  if (capacity === 1) return others
  const active = new Set<Occupant>(), conflicts = new Set<Occupant>()
  const starts = [...others].sort((a, b) => a.slot.startMinute - b.slot.startMinute)
  const ends = [...others].sort((a, b) => a.slot.endMinute - b.slot.endMinute)
  let end = 0
  for (const row of starts) {
    while (ends[end]?.slot.endMinute <= row.slot.startMinute) active.delete(ends[end++])
    active.add(row)
    if (active.size === capacity) for (const entry of active) conflicts.add(entry)
    if (active.size > capacity) conflicts.add(row)
  }
  return [...conflicts]
}

// 이동·맞교환 모두 두 수업의 최종 위치로 대조한다. 반영 여부는 전체 필수조건 검사가 결정한다.
export function adjustmentImpact(basis: TimetableBasis, current: Placement[], review: AdjustmentReview, locks: string[]) {
  const lessons = new Map(basis.lessons.map(row => [row.id, row]))
  const slots = new Map(basis.slots.map(row => [row.id, row]))
  const resources = new Map(basis.resources.map(row => [row.id, row]))
  const fixed = new Set([...basis.fixed.map(row => row.lessonId), ...locks])
  const assigned = new Set(review.placements.map(row => row.lessonId))
  const reservations = basis.fixed.filter(row => !assigned.has(row.lessonId))
  const occupied = new Map<string, Occupant[]>()
  for (const row of [...review.placements, ...reservations]) {
    const lesson = lessons.get(row.lessonId), slot = slots.get(row.slotId)
    if (!lesson || !slot) continue
    const occupant = { lesson, slot, reserved: !assigned.has(lesson.id), fixed: fixed.has(lesson.id) }
    for (const id of lesson.resourceIds) {
      const entries = occupied.get(id) ?? []
      entries.push(occupant)
      occupied.set(id, entries)
    }
  }
  const affected = new Map<string, Set<number>>()
  const moves = review.changes.flatMap(change => {
    const lesson = lessons.get(change.lessonId), slot = slots.get(change.afterSlotId)
    if (!lesson || !slot) return []
    const before = change.beforeSlotId && slots.get(change.beforeSlotId)
    const participants = lesson.resourceIds.map(id => {
      const resource = resources.get(id)!
      if (resource.kind === 'class' || resource.kind === 'student_group') {
        const days = affected.get(id) ?? new Set<number>()
        if (before) days.add(before.day)
        days.add(slot.day)
        affected.set(id, days)
      }
      const others = (occupied.get(id) ?? []).filter(row => row.lesson !== lesson && overlaps(row.slot, slot))
      const conflicts = conflictingLessons(others, resource.capacity)
      const unavailable = basis.unavailable.some(row => row.resourceId === id && overlaps(row, slot))
      return { resource, conflicts, unavailable }
    })
    return [{ ...change, lesson, participants, fixed: fixed.has(lesson.id) }]
  })

  const classes = [...affected].map(([id, days]) => {
    const group = resources.get(id)!
    const required = basis.lessons.reduce((sum, row) => sum + (row.resourceIds.includes(id) ? row.periods : 0), 0)
    function count(placements: Placement[], day?: number) {
      return placements.reduce((sum, row) => {
        const lesson = lessons.get(row.lessonId)
        return lesson?.resourceIds.includes(id) && (day === undefined || slots.get(row.slotId)?.day === day)
          ? sum + lesson.periods : sum
      }, 0)
    }
    return {
      group, required, before: count(current), after: count(review.placements),
      days: [...days].sort((a, b) => a - b).map(day => ({ day, before: count(current, day), after: count(review.placements, day) })),
    }
  })
  return { moves, classes }
}
