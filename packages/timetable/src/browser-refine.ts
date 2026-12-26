import { balancedContext, evaluateBalancedQuality, type BalancedQuality } from './balanced'
import { coursePattern, dayMask, teacherLoad, teachingGrid } from './browser-spread'
import { overlaps, validatePlacements } from './validate'
import type { TimetableBasis, TimetableLesson, TimetableSlot, Placement } from './types'

type Entry = {
  lesson: TimetableLesson; slot: TimetableSlot; group: string; teachers: string[]; course: string
  allowed: Set<TimetableSlot>
}
type Moves = Map<Entry, TimetableSlot>
type Proposal = { moves: Moves; rank: number[] }
type Pattern = ReturnType<typeof coursePattern>
type Budget = { take(): boolean; exhausted(): boolean; late(): boolean }
const earlier = (a: number[], b: number[]) => {
  const index = a.findIndex((n, i) => n !== b[i])
  return index >= 0 && a[index] < b[index]
}
const add = (map: Map<string, Entry[]>, key: string, entry: Entry) => {
  const list = map.get(key) ?? []
  list.push(entry)
  map.set(key, list)
}

/** 수업을 덜 만나는 것으로 이웃 요일을 줄이지 않는다. 강좌별로 쏠림과 긴 연속일도 비교한다. */
function improvesCourse(old: Pattern, next: Pattern) {
  if (next.distinct < old.distinct || next.peak > old.peak || next.repeats > old.repeats || next.heavy > old.heavy) return false
  return next.distinct > old.distinct || next.longRuns <= old.longRuns && next.spacing <= old.spacing
}

/**
 * 기존 계산기가 선택한 완성안에서만 시작한다. 같은 학급·수강 집단끼리 교시를 순환해
 * 요일별 학급 시수를 유지한다. 원본, 고정, 허용 시간, 개별 선호와 탐색 한도는 그대로 둔다.
 */
export function refineWeek(
  basis: TimetableBasis, initial: Placement[], original: BalancedQuality,
  domains: Map<string, TimetableSlot[]>, penalty: (id: string, slot: string) => number,
  budget: Budget,
): Placement[] {
  const slots = new Map(basis.slots.map(s => [s.id, s])), lessons = new Map(basis.lessons.map(l => [l.id, l]))
  const resources = new Map(basis.resources.map(r => [r.id, r]))
  const groups = new Map<string, Entry[]>(), courses = new Map<string, Entry[]>(), users = new Map<string, Entry[]>()
  const entries = initial.map(({ lessonId, slotId }) => {
    const lesson = lessons.get(lessonId)!, slot = slots.get(slotId)!
    const students = lesson.resourceIds.filter(id => ['class', 'student_group'].includes(resources.get(id)!.kind)).sort()
    const teachers = lesson.resourceIds.filter(id => resources.get(id)!.kind === 'teacher').sort()
    const allowed = new Set(domains.get(lessonId)!.filter(s => penalty(lessonId, s.id) <= penalty(lessonId, slotId)))
    const entry = { lesson, slot, group: JSON.stringify(students), teachers, course: JSON.stringify([lesson.courseId, students]), allowed }
    add(groups, entry.group, entry)
    add(courses, entry.course, entry)
    for (const id of lesson.resourceIds) add(users, id, entry)
    return entry
  })
  const patterns = new Map<string, Pattern>(), possible = new Map<string, number>()
  for (const [id, rows] of courses) {
    const mask = dayMask(rows.flatMap(r => [...r.allowed]))
    possible.set(id, mask)
    patterns.set(id, coursePattern(rows.map(r => r.slot), mask))
  }
  // 몰림이 심한 반부터 방문한다. 3회 이상 집중이 남은 반의 재검토는 다른 반의 첫 검토 뒤에 둔다.
  const queue = [...groups.values()].map(group => {
    const stats = [...new Set(group.map(r => r.course))].map(id => patterns.get(id)!)
    const criteria: (keyof Pattern)[] = ['heavy', 'repeats', 'spacing', 'longRuns']
    return { group, priority: criteria.map(key => -stats.reduce((sum, s) => sum + s[key], 0)) }
  }).filter(({ priority }) => priority.some(Boolean)).sort((a, b) => {
    const i = a.priority.findIndex((n, j) => n !== b.priority[j])
    return i < 0 ? 0 : a.priority[i] - b.priority[i]
  })
  if (!queue.length || budget.exhausted()) return initial
  const grid = teachingGrid(basis.slots), context = balancedContext(basis)
  let changed = false
  const firstRound = queue.length
  for (const [indexInQueue, { group }] of queue.entries()) {
    if (budget.exhausted()) break
    const before = new Map<string, ReturnType<typeof teacherLoad>>()
    const load = (id: string, moves?: Moves) => teacherLoad(id, users.get(id)!.map(r => moves?.get(r) ?? r.slot), grid, context)
    const baseline = (id: string) => {
      if (!before.has(id)) before.set(id, load(id))
      return before.get(id)
    }
    const single = new Map<Entry, Map<TimetableSlot, Map<string, ReturnType<typeof teacherLoad>>>>()
    const one = (row: Entry, slot: TimetableSlot, id: string) => {
      if (!single.has(row)) single.set(row, new Map())
      const slots = single.get(row)!
      if (!slots.has(slot)) slots.set(slot, new Map())
      const values = slots.get(slot)!
      if (!values.has(id)) values.set(id, load(id, new Map([[row, slot]])))
      return values.get(id)
    }

    // 같은 집단의 모든 시간대는 이미 서로 겹치지 않는다. 집단 밖의 점유는 순환 중에도 변하지 않는다.
    const external = new Map<string, Entry[]>()
    const legal = (a: Entry, slot: TimetableSlot, pending?: Moves) => a.allowed.has(slot) && a.lesson.resourceIds.every(id => {
      // 보완 교환은 다른 반의 시간과도 대조해야 한다.
      if (!external.has(id)) external.set(id, users.get(id)!.filter(r => r.group !== group[0].group))
      const others = a.group === group[0].group ? external.get(id)! : users.get(id)!
      let free = resources.get(id)!.capacity
      for (const r of others) {
        if (r.group !== a.group && overlaps(pending?.get(r) ?? r.slot, slot) && --free === 0) return false
      }
      return true
    })
    const edges = new Map<Entry, Map<Entry, Pattern>>()
    for (const a of group) {
      if (budget.exhausted()) return initial
      const out = new Map<Entry, Pattern>()
      edges.set(a, out)
      if (a.allowed.size < 2) continue
      const current = patterns.get(a.course)!
      const targets = new Map<number, Pattern>([[a.slot.day, current]])
      const teachers = a.teachers.filter(id => !users.get(id)!.some(row => row.group === a.group && row.course !== a.course))
      for (const b of group) {
        if (budget.late()) return initial
        if (a.course === b.course || !legal(a, b.slot)) continue
        if (!targets.has(b.slot.day)) targets.set(b.slot.day, coursePattern(courses.get(a.course)!.map(r => r === a ? b.slot : r.slot), possible.get(a.course)!))
        const next = targets.get(b.slot.day)!
        if (!improvesCourse(current, next)) continue
        // 이 집단에서 한 강좌만 맡은 교사의 요일별 시수는 다른 두 이동으로 상쇄되지 않는다.
        if (a.slot.day !== b.slot.day && teachers.some(id => {
          const start = baseline(id), end = one(a, b.slot, id)
          return !start || !end || end.max > start.max || end.range > start.range || end.excess > start.excess
        })) continue
        out.set(b, next)
      }
    }

    // 수업을 주고받은 교사 모두를 최종 위치에서 함께 센다. 동시 수업은 교사별로 확인한다.
    function burden(moves: Moves) {
      const repair = new Set<string>()
      let excess = 0, minutes = 0
      for (const id of new Set([...moves.keys()].flatMap(r => r.teachers))) {
        const own = [...moves.keys()].filter(r => r.teachers.includes(id))
        const start = baseline(id), end = own.length === 1 ? one(own[0], moves.get(own[0])!, id) : load(id, moves)
        if (!start || !end || end.range > start.range || end.max > start.max || end.excess > start.excess) return null
        if (end.gaps > start.gaps || end.peak > start.peak || end.minutes > start.minutes) repair.add(id)
        excess += end.excess - start.excess
        minutes += end.minutes - start.minutes
      }
      return { repair, excess, minutes }
    }

    // 요일 배치는 좋아져도 한 교사에게 공강이 생길 수 있다. 같은 날 한 번 더 맞바꿔
    // 모두 원래 부담 이내로 돌아오는 경우만 보관한다.
    function restoreLoad(moves: Moves, ids: Set<string>) {
      const at = (row: Entry) => moves.get(row) ?? row.slot
      // 한 교환으로 복구하려면 첫 번째 초과 교사의 수업 중 하나는 반드시 옮겨야 한다.
      const first = [...ids].sort()[0]
      for (const a of users.get(first)!) {
        if (budget.exhausted()) return null
        for (const b of groups.get(a.group)!) {
          if (budget.late()) return null
          if (a === b || at(a).day !== at(b).day || b.teachers.includes(first)
            || !legal(a, at(b), moves) || !legal(b, at(a), moves)) continue
          if (!budget.take()) return null
          const trial = new Map(moves).set(a, at(b)).set(b, at(a))
          const load = burden(trial)
          if (load && !load.repair.size) return { moves: trial, load }
        }
      }
      return null
    }

    let best: Proposal | undefined
    const consider = (path: Entry[]) => {
      if (!budget.take()) return
      let heavy = 0, repeats = 0, spacing = 0, runs = 0, adjacent = 0
      const moves: Moves = new Map()
      for (let i = 0; i < path.length; i++) {
        const row = path[i], dest = path[(i + 1) % path.length]
        const old = patterns.get(row.course)!, next = edges.get(row)!.get(dest)!
        heavy += next.heavy - old.heavy
        repeats += next.repeats - old.repeats
        spacing += next.spacing - old.spacing
        runs += next.longRuns - old.longRuns
        adjacent += next.adjacent - old.adjacent
        moves.set(row, dest.slot)
      }
      if (heavy >= 0 && repeats >= 0 && spacing >= 0 && runs >= 0) return
      if (heavy >= 0 && (adjacent > 0 || spacing > 0)) return
      const priority = [heavy, repeats, spacing, runs, adjacent]
      if (best && earlier(best.rank.slice(0, priority.length), priority)) return
      const load = burden(moves)
      if (!load) return
      const option = load.repair.size ? restoreLoad(moves, load.repair) : { moves, load }
      if (!option) return
      const rank = [...priority, option.load.excess, option.load.minutes, option.moves.size]
      if (!best || earlier(rank, best.rank)) best = { moves: option.moves, rank }
    }
    const indices = new Map(group.map((row, i) => [row, i]))
    for (const [index, a] of group.entries()) {
      if (budget.exhausted()) break
      const current = patterns.get(a.course)!
      for (const b of edges.get(a)!.keys()) {
        if (budget.exhausted()) break
        if (indices.get(b)! <= index) continue
        const other = patterns.get(b.course)!
        if (edges.get(b)!.has(a) && (current.repeats || current.spacing || current.longRuns || other.repeats || other.spacing || other.longRuns)) consider([a, b])
        for (const c of edges.get(b)!.keys()) {
          if (budget.exhausted()) break
          if (indices.get(c)! > index && edges.get(c)!.has(a)) consider([a, b, c])
        }
      }
    }
    if (best) {
      for (const [row, slot] of best.moves) row.slot = slot
      if (indexInQueue < firstRound && best.rank[0] < 0) {
        const ids = [...new Set(group.map(r => r.course))]
        for (const id of ids) patterns.set(id, coursePattern(courses.get(id)!.map(r => r.slot), possible.get(id)!))
        if (ids.some(id => patterns.get(id)!.heavy > 0)) queue.push(queue[indexInQueue])
      }
      changed = true
    }
  }
  if (!changed || budget.late()) return initial
  const result = entries.map(row => ({ lessonId: row.lesson.id, slotId: row.slot.id }))
  if (!validatePlacements(basis, result).valid || budget.late()) return initial
  const quality = evaluateBalancedQuality(basis, result)
  if (budget.late() || quality.totalPenalty >= original.totalPenalty || quality.preferencePenalty > original.preferencePenalty
    || quality.courseDailyPairs > original.courseDailyPairs || quality.teacherGapMinutes > original.teacherGapMinutes
    || quality.teacherDailyExcess > original.teacherDailyExcess || quality.teacherWorstExcess > original.teacherWorstExcess) return initial
  return result
}
