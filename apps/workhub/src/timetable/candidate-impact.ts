import type { TimetableBasis, Placement } from './contracts'
import { timetableLabels, timetablePeriods } from './display-labels'
import { evaluateBalancedQuality } from '../../../../packages/timetable/src/balanced'
import { withinBrowserQualityBudget } from '../../../../packages/timetable/src/solver'

type Slot = TimetableBasis['slots'][number]
type Lesson = TimetableBasis['lessons'][number]
const weekdays = ['월', '화', '수', '목', '금', '토', '일']
const sum = (values: number[]) => values.reduce((total, n) => total + n, 0)
const byTime = (a: Slot, b: Slot) => a.day - b.day || a.startMinute - b.startMinute || a.endMinute - b.endMinute
const sameTime = (a: Slot, b: Slot) => !byTime(a, b)

// 쉬는 시간·점심의 길이로 공강을 추측하지 않는다. 중복 시각은 하나로 보고
// 여러 교시 묶음 사이에 낀 공강을 단일 교시로 구분할 수 없으면 수치를 보류한다.
function runs(lessons: Slot[], calendar: Slot[]) {
  let peak = 0, gaps = 0, consecutive = 0
  for (const [index, current] of lessons.entries()) {
    const prior = lessons[index - 1]
    if (!prior || prior.day !== current.day) consecutive = 0
    else {
      const between = calendar.filter(s => s.day === current.day && prior.endMinute < s.endMinute && s.startMinute < current.startMinute)
      const singles = between.filter(s => s.periods === 1)
      if (singles.some((s, i) => s.startMinute < prior.endMinute || s.endMinute > current.startMinute
        || i > 0 && singles[i - 1].endMinute > s.startMinute)
        || between.some(s => s.periods > 1 && s.startMinute >= prior.endMinute && s.endMinute <= current.startMinute
          && singles.filter(p => p.startMinute >= s.startMinute && p.endMinute <= s.endMinute).length !== s.periods)) {
        return { peak: null, gaps: null }
      }
      if (singles.length) { gaps += singles.length; consecutive = 0 }
    }
    consecutive += current.periods
    peak = Math.max(peak, consecutive)
  }
  return { peak, gaps }
}

/** 2개 배치 모두 같은 원본·조건으로 완전 검증된 뒤에만 호출한다. */
export function candidateImpact(basis: TimetableBasis, before: Placement[], after: Placement[]) {
  const labels = timetableLabels(basis.resources, true), names = timetablePeriods(basis.slots)
  const slots = new Map(basis.slots.map(s => [s.id, s]))
  const calendar = [...new Map(basis.slots.map(s => [JSON.stringify([s.day, s.startMinute, s.endMinute, s.periods]), s])).values()].sort(byTime)
  const days = [...new Set(calendar.map(s => s.day))]
  const index = (rows: Placement[]) => new Map(rows.map(p => [p.lessonId, slots.get(p.slotId)!]))
  const a = index(before), b = index(after)
  const groups = new Map<string, Lesson[]>()
  for (const lesson of basis.lessons) for (const rid of lesson.resourceIds) {
    const group = groups.get(rid) ?? []
    group.push(lesson)
    groups.set(rid, group)
  }
  const describe = (slot: Slot) => weekdays[slot.day - 1] + ' ' + names.get(slot.id)
  const moved = (group: Lesson[]) => group.flatMap(lesson => {
    const from = a.get(lesson.id)!, to = b.get(lesson.id)!
    return sameTime(from, to) ? [] : [{ id: lesson.id, label: lesson.label, from: describe(from), to: describe(to) }]
  })
  const daily = (times: Slot[]) => days.map(day => sum(times.filter(s => s.day === day).map(s => s.periods)))
  const teachers = basis.resources.filter(r => r.kind === 'teacher' && groups.has(r.id)).map(r => {
    const group = groups.get(r.id)!
    const measure = (positions: Map<string, Slot>) => {
      const times = group.map(l => positions.get(l.id)!).sort(byTime), loads = daily(times)
      return { ...runs(times, calendar), loads, range: Math.max(...loads) - Math.min(...loads) }
    }
    return { id: r.id, label: labels.get(r.id)!, before: measure(a), after: measure(b), moves: moved(group) }
  })
  const classes = basis.resources.filter(r => r.kind === 'class' || r.kind === 'student_group').flatMap(r => {
    const courses = new Map<string, Lesson[]>()
    for (const lesson of groups.get(r.id) ?? []) {
      const group = courses.get(lesson.courseId) ?? []
      group.push(lesson)
      courses.set(lesson.courseId, group)
    }
    const courseNames = timetableLabels([...courses].map(([id, group]) => ({ id, label: group[0].label })))
    return [...courses].map(([courseId, group]) => {
      const measure = (positions: Map<string, Slot>) => {
        const times = group.map(l => positions.get(l.id)!)
        const counts = days.map(d => times.filter(s => s.day === d).length)
        const adjacent = counts.filter((n, i) => n && counts[i + 1] && days[i + 1] === days[i] + 1).length
        return { loads: daily(times), pairs: sum(counts.map(n => n * (n - 1) / 2)), adjacent }
      }
      return { id: JSON.stringify([r.id, courseId]), label: labels.get(r.id) + ' · ' + courseNames.get(courseId),
        before: measure(a), after: measure(b), moves: moved(group) }
    })
  })
  const evaluate = withinBrowserQualityBudget(basis)
  const totals = (positions: Map<string, Slot>, rows: Placement[]) => {
    const assigned = new Map<string, number>()
    for (const l of basis.lessons) assigned.set(l.courseId, (assigned.get(l.courseId) ?? 0) + positions.get(l.id)!.periods)
    const missing = sum(basis.courseLoads.map(l => Math.max(0, l.periods - (assigned.get(l.courseId) ?? 0))))
    const quality = evaluate ? evaluateBalancedQuality(basis, rows) : null
    return { missing, quality }
  }
  return { days: days.map(d => weekdays[d - 1]), teachers, classes, before: totals(a, before), after: totals(b, after) }
}

export type CandidateImpactData = ReturnType<typeof candidateImpact>
