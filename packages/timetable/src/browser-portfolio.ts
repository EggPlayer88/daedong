import policy from '../_assets/balanced-policy.json'
import { actualTimetableCells, balancedContext, evaluateBalancedQuality, type BalancedQuality } from './balanced'
import { teacherLoad, teachingGrid } from './browser-spread'
import { withinBrowserQualityBudget } from './solver'
import { timetablePolicy, validatePlacements } from './validate'
import type { Placement, TimetableBasis, TimetableSlot } from './types'

// 화면 전달·재검증·렌더링 여유를 남긴다. 부족한 후보 탐색이 개인 부담 보완보다 우선이다.
export const searchMs = 7_000
export const polishMs = 3_000
export const reliefMs = 950
export const portfolioTimeoutMs = 11_450

export interface BrowserCandidate {
  placements: Placement[]
  quality: BalancedQuality
  gaps: number
  longest: number
  runs: number
  morningRuns: number
  maxRuns: number
  frequentTeachers: number
  teacherRuns: { id: string; runs: number; morningRuns: number }[]
  triples: number
  maxGaps: number
}

type Load = NonNullable<ReturnType<typeof teacherLoad>>
export interface Reviewed {
  candidate: BrowserCandidate
  teachers: Map<string, Load>
  daily: Map<string, number>
  groups: Map<string, Map<number, string>>
  occupied: Map<string, number>
  minutes: number
  periods: number
}

// 기초판은 교과 대신 강좌를 식별한다. 같은 반의 동일 표시명도 한 교과로 보수적으로 합친다.
// 주제선택 내부 순환은 학생의 과목 이동이 아니다. 명시한 주제 표기 외의 괄호는 그대로 둔다.
export function courseKeys(basis: TimetableBasis) {
  const byLabel = new Map<string, string>()
  const students = new Set(basis.resources.filter(r => ['class', 'student_group'].includes(r.kind)).map(r => r.id))
  const keys = new Map(basis.lessons.map(l => [l.id, l.resourceIds.find(id => students.has(id)) + '/' + l.courseId]))
  const parent = new Map<string, string>()
  function root(id: string) {
    let key = id
    while (parent.has(key)) key = parent.get(key)!
    if (id !== key) parent.set(id, key)
    return key
  }
  for (const l of basis.lessons) {
    const name = l.label.normalize('NFC').trim().replace(/\s+\d+회$/, '').replace(/\s+/g, ' ')
    const subject = /(?:\(\s*주제\s*\)|㈜)$/.test(name) ? '주제선택' : name
    const label = JSON.stringify([l.resourceIds.find(id => students.has(id)), subject])
    const prior = byLabel.get(label), course = keys.get(l.id)!
    if (!prior) byLabel.set(label, course)
    else if (root(prior) !== root(course)) parent.set(root(course), root(prior))
  }
  return new Map(basis.lessons.map(l => [l.id, root(keys.get(l.id)!)]))
}

/** 단일 교시로 복원할 수 없는 자료는 공강과 연속 수업을 추정하지 않는다. */
export function browserReviewer(basis: TimetableBasis) {
  if (!withinBrowserQualityBudget(basis) || basis.resources.some(r => r.capacity !== 1 && basis.lessons.some(l => l.resourceIds.includes(r.id)))
    || basis.lessons.reduce((n, l) => n + l.resourceIds.length * l.allowedSlotIds.length, 0) > timetablePolicy.maxDomainEntries) return null
  const grid = teachingGrid(basis.slots)
  if ([...grid.values()].some(day => !day.length || day.length > 10)) return null
  const kinds = new Map(basis.resources.map(r => [r.id, r.kind]))
  const lessons = new Map(basis.lessons.map(l => [l.id, l]))
  const slots = new Map(basis.slots.map(s => [s.id, s]))
  const groups = new Map<string, string>()
  for (const l of basis.lessons) {
    const students = l.resourceIds.filter(id => ['class', 'student_group'].includes(kinds.get(id)!))
    if (students.length !== 1) return null
    groups.set(l.id, students[0])
  }
  const context = balancedContext(basis), courses = courseKeys(basis)
  return (placements: Placement[]): Reviewed | null => {
    if (!validatePlacements(basis, placements).valid) return null
    const days = new Map<string, number>(), cells = new Map<string, Map<number, string>>()
    const rows = new Map<string, TimetableSlot[]>(), teachers = new Map<string, Load>()
    let periods = 0, triples = 0, gaps = 0, longest = 0, runs = 0, maxGaps = 0
    for (const p of placements) {
      const l = lessons.get(p.lessonId)!, s = slots.get(p.slotId)!, group = groups.get(l.id)!
      const course = courses.get(l.id)!
      const key = JSON.stringify([group, course, s.day])
      const count = days.get(key) ?? 0
      if (count < 3 && count + s.periods >= 3) triples++
      days.set(key, count + s.periods)
      periods += s.periods
      const day = grid.get(s.day)!, first = day.findIndex(t => t.startMinute === s.startMinute)
      const row = cells.get(group) ?? new Map<number, string>()
      for (let j = 0; j < s.periods; j++) row.set(s.day * 1440 + day[first + j].startMinute, course)
      cells.set(group, row)
      for (const id of l.resourceIds) if (kinds.get(id) === 'teacher') {
        const times = rows.get(id) ?? []
        times.push(s)
        rows.set(id, times)
      }
    }
    const teacherRuns: BrowserCandidate['teacherRuns'] = []
    let morningRuns = 0, maxRuns = 0, frequentTeachers = 0
    for (const [id, times] of rows) {
      const load = teacherLoad(id, times, grid, context)
      if (!load) return null
      teachers.set(id, load)
      gaps += load.gaps
      longest = Math.max(longest, load.peak)
      runs += load.runs
      morningRuns += load.morningRuns
      maxRuns = Math.max(maxRuns, load.runs)
      if (load.runs >= 3) frequentTeachers++
      if (load.runs) teacherRuns.push({ id, runs: load.runs, morningRuns: load.morningRuns })
      maxGaps = Math.max(maxGaps, load.gaps)
    }
    const quality = evaluateBalancedQuality(basis, placements)
    const occupied = actualTimetableCells(basis, placements)
    return {
      candidate: { placements, quality, gaps, longest, runs, triples, maxGaps, morningRuns, maxRuns, frequentTeachers, teacherRuns },
      teachers, daily: days, groups: cells, occupied, periods,
      minutes: [...occupied.values()].reduce((a, b) => a + b, 0),
    }
  }
}

export const penalty = (r: Reviewed) => r.candidate.quality.totalPenalty
export const ceiling = (best: number) => best + Math.max(policy.absoluteQualityTolerance, Math.floor(best * policy.relativeQualityTolerance))

/** 동일 강좌의 카드 교체나 교사·교실 변경만으로는 서로 다른 안이 되지 않는다. */
export function distinctWeeks(a: Reviewed, b: Reviewed) {
  let changed = 0, moved = 0
  for (const [group, row] of a.groups) {
    const other = b.groups.get(group)!
    let n = 0
    for (const [cell, course] of row) if (other.get(cell) !== course) n++
    if (n < Math.ceil(row.size / 8)) return false
    changed += n
  }
  if (changed < Math.ceil(a.periods * .2)) return false
  for (const [key, count] of a.daily) moved += Math.max(0, count - (b.daily.get(key) ?? 0))
  if (moved < Math.ceil(a.periods * .1)) return false
  let common = 0
  for (const [cell, minutes] of a.occupied) if (b.occupied.has(cell)) common += minutes
  const max = Math.max(a.minutes, b.minutes)
  return max - common >= Math.ceil(max * policy.minimumDifferenceFraction)
}

export function validSet(rows: Reviewed[]) {
  if (!rows.length || rows.length > policy.defaultCandidates) return false
  const min = Math.min(...rows.map(penalty))
  return rows.every((r, i) => penalty(r) <= ceiling(min) && rows.slice(0, i).every(prev => distinctWeeks(r, prev)))
}

/** 작업자에서 점수를 전달받지 않고 원본 기초 자료로 모든 후보를 다시 채점한다. */
export function readBrowserCandidates(basis: TimetableBasis, first: Placement[], alternatives: unknown): BrowserCandidate[] | null {
  if (!Array.isArray(alternatives) || alternatives.length >= policy.defaultCandidates) return null
  const review = browserReviewer(basis)
  if (!review) return null
  const checked: Reviewed[] = []
  for (const placements of [first, ...alternatives]) {
    const r = review(placements)
    if (!r || (checked.length && penalty(r) < penalty(checked[0]))) return null
    checked.push(r)
  }
  return validSet(checked) ? checked.map(r => r.candidate) : null
}
