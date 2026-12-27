import { browserReviewer, courseKeys } from '../../../../packages/timetable/src/browser-portfolio'
import { teachingGrid } from '../../../../packages/timetable/src/browser-spread'
import { validatePlacements } from '../../../../packages/timetable/src/validate'
import type { TimetableBasis, Placement } from './contracts'
import { days } from './designer-model'
import { timetableLabels, timetablePeriods } from './display-labels'

type Slot = TimetableBasis['slots'][number]
type Entry = { lesson: TimetableBasis['lessons'][number]; slot: Slot; index: number }
type Focus = { reason: string; entries: Entry[] }
const hours = (rows: Entry[]) => rows.reduce((sum, e) => sum + e.slot.periods, 0)

// 연속 일수와 공강은 생성기의 판정을 쓰고 여기서는 조정할 실제 교시를 찾는다.
// 블록은 통째로 선택한다. 점심이 있어도 중간에 빈 교시가 없으면 같은 묶음이다.
function teacherFocus(entries: Entry[], grid: ReturnType<typeof teachingGrid>): Focus[] {
  const groups: Entry[][] = []
  for (const e of entries) {
    const last = groups.at(-1)?.at(-1)
    if (!last || last.slot.day !== e.slot.day || last.index + last.slot.periods !== e.index) groups.push([])
    groups.at(-1)!.push(e)
  }
  const focus: Focus[] = []
  for (const row of groups.filter(row => hours(row) >= 4).sort((a, b) => hours(b) - hours(a))) {
    // 4교시보다 긴 수업은 한 번 옮겨 양쪽을 짧게 나눌 수 있는 쪽부터 보여 준다.
    const middle = row[0].index + hours(row) / 2
    const distance = (e: Entry) => Math.abs(e.index + e.slot.periods / 2 - middle)
    focus.push({ reason: days[row[0].slot.day - 1] + ' ' + hours(row) + '교시 연속',
      entries: [...row].sort((a, b) => distance(a) - distance(b)) })
  }
  for (const day of grid.keys()) {
    const row = entries.filter(e => e.slot.day === day)
    if (!row.length) continue
    const end = row.at(-1)!
    const gaps = end.index + end.slot.periods - row[0].index - hours(row)
    if (gaps) focus.push({ reason: days[day - 1] + ' 중간 공강 ' + gaps + '교시', entries: [row[0], end] })
  }
  return focus
}

function classSpread(entries: Entry[], keys: Map<string, string>) {
  const subjects = new Map<string, Map<number, Entry[]>>()
  for (const entry of entries) {
    const key = keys.get(entry.lesson.id)!, day = entry.slot.day
    const week = subjects.get(key) ?? new Map<number, Entry[]>()
    week.set(day, [...(week.get(day) ?? []), entry])
    subjects.set(key, week)
  }
  const triples: Focus[] = [], repeats: Focus[] = [], adjacent: Focus[] = []
  for (const week of subjects.values()) for (const [day, row] of week) {
    const reason = days[day - 1] + ' 같은 과목 ' + hours(row) + '차시'
    if (hours(row) >= 3) triples.push({ reason, entries: row })
    if (row.length > 1) repeats.push({ reason, entries: row })
    const next = week.get(day + 1)
    if (next) adjacent.push({ reason: days[day - 1] + '·' + days[day] + ' 같은 과목', entries: [...row, ...next] })
  }
  return { triples: triples.length, repeats: repeats.length, adjacent: adjacent.length,
    focus: [...triples.filter(row => row.entries.length > 1), ...repeats, ...adjacent] }
}

/** 미배정이나 교시를 복원할 수 없는 표를 저부담으로 보이지 않게 한다. */
export function draftFairness(basis: TimetableBasis, placements: Placement[], locks: string[] = []) {
  if (!validatePlacements(basis, placements).valid || !Array.isArray(locks)) return null
  const review = browserReviewer(basis)?.(placements)
  if (!review) return null
  const grid = teachingGrid(basis.slots), keys = courseKeys(basis)
  const locked = new Set([...locks, ...basis.fixed.map(p => p.lessonId)])
  const labels = timetableLabels(basis.resources), periods = timetablePeriods(basis.slots)
  const slots = new Map(basis.slots.map(s => [s.id, s]))
  const lessons = new Map(basis.lessons.map(l => [l.id, l]))
  const groups = new Map<string, Entry[]>()
  for (const p of placements) {
    const lesson = lessons.get(p.lessonId)!, slot = slots.get(p.slotId)!
    const index = grid.get(slot.day)!.findIndex(s => s.startMinute === slot.startMinute)
    for (const id of lesson.resourceIds) {
      const entries = groups.get(id) ?? []
      entries.push({ lesson, slot, index })
      groups.set(id, entries)
    }
  }
  function recommend(focus: Focus[], changeDay = false) {
    for (const { reason, entries } of focus) {
      const target = entries.find(({ lesson, slot }) => !locked.has(lesson.id) && lesson.allowedSlotIds.some(id => {
        const other = slots.get(id)!
        return other.day !== slot.day || !changeDay && (other.startMinute !== slot.startMinute || other.endMinute !== slot.endMinute)
      }))
      if (target) return { reason, lessonId: target.lesson.id,
        label: days[target.slot.day - 1] + ' ' + periods.get(target.slot.id) + ' ' + target.lesson.label }
    }
    return null
  }
  const teachers = [], classes = []
  for (const { id, kind } of basis.resources) {
    const entries = groups.get(id)?.sort((a, b) => a.slot.day - b.slot.day || a.index - b.index)
    if (!entries || kind !== 'teacher' && kind !== 'class' && kind !== 'student_group') continue
    const daily = [...grid.keys()].map(day => ({ day, periods: hours(entries.filter(e => e.slot.day === day)) }))
    const common = { id, label: labels.get(id)!, daily, hours: hours(entries) }
    if (kind === 'teacher') {
      const { peak, runs, morningRuns, gaps, range } = review.teachers.get(id)!
      teachers.push({ ...common, peak, runs, morningRuns, gaps, range, pick: recommend(teacherFocus(entries, grid)) })
    } else {
      const { focus, ...counts } = classSpread(entries, keys)
      classes.push({ ...common, ...counts, pick: recommend(focus, true) })
    }
  }
  teachers.sort((a, b) => b.runs - a.runs || b.morningRuns - a.morningRuns || b.peak - a.peak || b.gaps - a.gaps || b.range - a.range)
  classes.sort((a, b) => b.triples - a.triples || b.repeats - a.repeats || b.adjacent - a.adjacent)
  return { teachers, classes, candidate: review.candidate }
}
