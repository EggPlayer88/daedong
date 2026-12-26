import policy from '../_assets/browser-policy.json'
import { evaluateBalancedQuality, type BalancedQuality } from './balanced'
import { refineWeek } from './browser-refine'
import type { Placement, SolveOptions, SolveResult, TimetableBasis, TimetableIssue, TimetableLesson, TimetableSlot } from './types'
import { validateBasis, validatePlacements } from './validate'
export type { Placement, SolveOptions, SolveResult, TimetableBasis } from './types'

const clock = () => typeof performance !== 'undefined' ? performance.now() : Date.now()
const order = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0

/** 고정 수업도 원래 허용 시간을 전부 사용하는 품질 평가의 비용을 제한한다. */
export function withinBrowserQualityBudget(basis: TimetableBasis) {
  const teachers = new Set(basis.resources.filter(r => r.kind === 'teacher').map(r => r.id))
  let calendars = 0, comparisons = 0
  for (const lesson of basis.lessons) {
    calendars += lesson.allowedSlotIds.length * lesson.resourceIds.filter(id => teachers.has(id)).length
    comparisons += lesson.allowedSlotIds.length * basis.unavailable.length * lesson.resourceIds.length
    if (Math.max(calendars, comparisons) > policy.maxDomainEntries) return false
  }
  return true
}

/** 첫 유효안을 보존하고 남은 한도에서 분산 배치를 비교한다. 최적성은 주장하지 않는다. */
export function solveTimetable(value: unknown, options: SolveOptions = {}): SolveResult {
  return solveInOrder(value, options)
}

/** 추가 탐색도 같은 제약 검사와 복구 절차를 쓴다. 동률 순서만 바꾸고 수업 식별자는 보존한다. */
export function solveInOrder(value: unknown, options: SolveOptions, priority?: ReadonlyMap<string, number>): SolveResult {
  const started = clock()
  let nodes = 0, cutoff = false
  const result = (status: SolveResult['status'], placements: Placement[] = [], issues: TimetableIssue[] = [], score: number | null = null, exhausted = false): SolveResult => ({
    status, placements, issues, score, stats: { nodes, elapsedMs: Math.max(0, clock() - started), exhausted }, optimal: false,
  })
  const checked = validateBasis(value)
  if (!checked.valid) return result('invalid', [], checked.issues)
  if ((value as TimetableBasis).unsupportedFeatures.length) return result('unsupported', [], (value as TimetableBasis).unsupportedFeatures.map(feature => ({ code: 'UNSUPPORTED_FEATURE', message: `이 편성에서 아직 처리할 수 없는 조건: ${feature}`, path: 'basis.unsupportedFeatures' })))
  const rawOptions: unknown = options
  if (!rawOptions || typeof rawOptions !== 'object' || Array.isArray(rawOptions) || Object.keys(rawOptions).some(k => !['maxNodes', 'maxMs'].includes(k))) {
    return result('invalid', [], [{ code: 'INVALID_OPTIONS', message: '지원하는 탐색 한도만 지정해 주세요.', path: 'options' }])
  }
  const maxNodes = options.maxNodes ?? policy.defaultMaxNodes, maxMs = options.maxMs ?? policy.defaultMaxMs
  if (!Number.isSafeInteger(maxNodes) || maxNodes < 1 || maxNodes > policy.maximumMaxNodes || typeof maxMs !== 'number' || !Number.isFinite(maxMs) || maxMs <= 0 || maxMs > policy.maximumMaxMs) {
    return result('invalid', [], [{ code: 'INVALID_OPTIONS', message: '브라우저 탐색 시간·횟수 한도를 확인해 주세요.', path: 'options' }])
  }
  const basis = value as TimetableBasis, deadline = started + maxMs
  let stopAt = deadline
  const timedOut = () => { if (clock() >= stopAt) cutoff = true; return cutoff }
  const slots = new Map(basis.slots.map(s => [s.id, s])), resources = new Map(basis.resources.map(r => [r.id, r]))
  const fixed = new Map(basis.fixed.map(f => [f.lessonId, f.slotId]))
  const weights = new Map<string, Map<string, number>>()
  for (const preference of basis.preferences) { const row = weights.get(preference.lessonId) ?? new Map<string, number>(); row.set(preference.slotId, preference.weight); weights.set(preference.lessonId, row) }
  const penalty = (lessonId: string, slotId: string) => weights.get(lessonId)?.get(slotId) ?? 0
  const byPriority = (a: TimetableLesson, b: TimetableLesson) =>
    (priority?.get(a.id) ?? 0) - (priority?.get(b.id) ?? 0) || order(a.id, b.id)
  const lessons = [...basis.lessons].sort(byPriority)
  let searchOrder = lessons
  const domains = new Map<string, TimetableSlot[]>()
  const unavailable = new Map<string, TimetableBasis['unavailable']>(), availability = new Map<string, Map<string, boolean>>()
  for (const row of basis.unavailable) { const rows = unavailable.get(row.resourceId) ?? []; rows.push(row); unavailable.set(row.resourceId, rows) }
  for (const lesson of lessons) {
    if (timedOut()) return result('unknown', [], [{ code: 'SEARCH_LIMIT', message: '탐색 시간 안에 결론을 내리지 못했습니다.', path: 'options' }])
    const allowed: TimetableSlot[] = []
    for (const slotId of lesson.allowedSlotIds) {
      if (timedOut()) return result('unknown', [], [{ code: 'SEARCH_LIMIT', message: '탐색 시간 안에 결론을 내리지 못했습니다.', path: 'options' }])
      if (fixed.has(lesson.id) && fixed.get(lesson.id) !== slotId) continue
      const slot = slots.get(slotId)!
      let available = true
      for (const resourceId of lesson.resourceIds) {
        if (timedOut()) return result('unknown', [], [{ code: 'SEARCH_LIMIT', message: '탐색 시간 안에 결론을 내리지 못했습니다.', path: 'options' }])
        const cache = availability.get(resourceId) ?? new Map<string, boolean>()
        if (!cache.has(slotId)) { cache.set(slotId, !(unavailable.get(resourceId) ?? []).some(u => u.day === slot.day && u.startMinute < slot.endMinute && slot.startMinute < u.endMinute)); availability.set(resourceId, cache) }
        if (!cache.get(slotId)) { available = false; break }
      }
      if (available) allowed.push(slot)
    }
    allowed.sort((a, b) => penalty(lesson.id, a.id) - penalty(lesson.id, b.id) || a.day - b.day || a.startMinute - b.startMinute || a.endMinute - b.endMinute || order(a.id, b.id))
    if (!allowed.length) return result('infeasible', [], [{ code: 'NO_LEGAL_SLOT', message: `${lesson.label}: 고정·불가 시간을 지키는 배치가 없습니다.`, path: `lessons.${lesson.id}` }], null, true)
    domains.set(lesson.id, allowed)
  }
  const assigned = new Map<string, TimetableSlot>(), occupied = new Map<string, TimetableSlot[]>()
  const users = new Map<string, TimetableLesson[]>()
  for (const lesson of lessons) for (const id of lesson.resourceIds) {
    const row = users.get(id) ?? []
    row.push(lesson)
    users.set(id, row)
  }
  // 후보 검사에는 탐색용 점유만 사용한다. 최종 검증기는 배치 전체를 별도로 재집계한다.
  const collision = (resourceIds: string[], slot: TimetableSlot): string | undefined => {
    for (const id of resourceIds) {
      const capacity = resources.get(id)!.capacity
      const shared = (occupied.get(id) ?? []).filter(s => s.day === slot.day && s.startMinute < slot.endMinute && slot.startMinute < s.endMinute)
      if (capacity === 1 && shared.length) return id
      if (shared.length >= capacity) {
        const edges = shared.flatMap(s => [{ time: Math.max(slot.startMinute, s.startMinute), delta: 1 }, { time: Math.min(slot.endMinute, s.endMinute), delta: -1 }])
        edges.sort((a, b) => a.time - b.time || a.delta - b.delta)
        let count = 1
        for (const edge of edges) { count += edge.delta; if (count > capacity) return id }
      }
    }
    return undefined
  }
  // 두 번째 탐색에서만 같은 강좌의 같은 날 반복과 교사의 요일 쏠림을 피한다.
  // 동점이면 처음의 선호·시각·ID 순서를 유지한다.
  const spread = (lesson: TimetableLesson, choices: TimetableSlot[]) => {
    const teachers = lesson.resourceIds.filter(id => resources.get(id)!.kind === 'teacher')
    const counts = new Map<number, number>()
    for (const other of lessons) {
      const slot = assigned.get(other.id)
      if (slot && other.courseId === lesson.courseId) counts.set(slot.day, (counts.get(slot.day) ?? 0) + 1)
    }
    const load = new Map<number, number>()
    for (const id of teachers) for (const slot of occupied.get(id) ?? []) {
      load.set(slot.day, (load.get(slot.day) ?? 0) + slot.periods)
    }
    return [...choices].sort((a, b) => penalty(lesson.id, a.id) - penalty(lesson.id, b.id)
      || (counts.get(a.day) ?? 0) - (counts.get(b.day) ?? 0)
      || (load.get(a.day) ?? 0) - (load.get(b.day) ?? 0))
  }
  let improve = false, nodeLimit = maxNodes
  let conflictExample = ''
  const visit = (): boolean => {
    if (assigned.size === lessons.length) return true
    if (timedOut()) return false
    let chosen: TimetableLesson | undefined, choices: TimetableSlot[] = []
    for (const lesson of searchOrder) {
      if (assigned.has(lesson.id)) continue
      const possible = domains.get(lesson.id)!
      if (!possible.length) return false
      if (!chosen || possible.length < choices.length) { chosen = lesson; choices = possible; if (choices.length === 1) break }
    }
    if (!chosen) return false
    const affected = new Set<TimetableLesson>()
    for (const id of chosen.resourceIds) for (const next of users.get(id)!) {
      if (next !== chosen && !assigned.has(next.id)) affected.add(next)
    }
    for (const slot of improve && choices.length > 1 ? spread(chosen, choices) : choices) {
      if (nodes >= nodeLimit || timedOut()) { cutoff = true; return false }
      nodes += 1
      assigned.set(chosen.id, slot)
      for (const id of chosen.resourceIds) { const row = occupied.get(id) ?? []; row.push(slot); occupied.set(id, row) }
      // 이번 배정과 자원·시각이 겹치는 경우만 재검사한다. 다른 가지로 갈 때 원래 순서까지 복원한다.
      const restore = new Map<string, TimetableSlot[]>()
      let viable = true
      for (const next of affected) {
        if (timedOut()) { viable = false; break }
        const previous = domains.get(next.id)!
        const legal = previous.filter(s => s.day !== slot.day || s.endMinute <= slot.startMinute || slot.endMinute <= s.startMinute || !collision(next.resourceIds, s))
        if (!legal.length) {
          // 가지 하나에서 관찰한 충돌은 전체 불가능의 유일한 원인으로 단정하지 않는다.
          if (!conflictExample && !improve) {
            const blocked = previous[0]
            const labels = next.resourceIds.filter(id => collision([id], blocked)).sort().map(id => resources.get(id)!.label)
            const place = (s: TimetableSlot) => '월화수목금토일'[s.day - 1] + ' ' + s.label
            conflictExample = ` 충돌 예시 · ${labels.join('·')} 수용 한도 초과 (${chosen.label} · ${place(slot)}, ${next.label} · ${place(blocked)})`
          }
          viable = false
          break
        }
        if (previous.length !== legal.length) {
          restore.set(next.id, previous)
          domains.set(next.id, legal)
        }
      }
      const solved = viable && visit()
      for (const [id, previous] of restore) domains.set(id, previous)
      if (solved) return true
      for (const id of chosen.resourceIds) occupied.get(id)!.pop()
      assigned.delete(chosen.id)
      if (cutoff) return false
    }
    return false
  }
  // 같은 우선순위를 반복하거나 전체 수업도 놓지 못할 만큼 작은 한도는 쪼개지 않는다.
  // 첫 탐색에서 한도에 걸린 경우만 남은 예산으로 재시도한다. 성공 경로의 동점 순서는 보존한다.
  const reserve = Math.floor(maxNodes / 5)
  const load = new Map(basis.courseLoads.map(row => [row.courseId, row.periods]))
  const retry = reserve >= lessons.length && lessons.some((l, i) => i > 0 && load.get(l.courseId)! > load.get(lessons[i - 1].courseId)!)
  if (retry) {
    nodeLimit -= reserve
    stopAt -= Math.max(0, deadline - clock()) / 5
  }
  let found = visit()
  stopAt = deadline
  nodeLimit = maxNodes
  if (!found && retry && cutoff && clock() < deadline) {
    // 실패한 가지의 점유와 허용 교시는 visit에서 이미 복원했다. 노드 수·전체 시한은 초기화하지 않는다.
    cutoff = false
    searchOrder = [...lessons].sort((a, b) => load.get(b.courseId)! - load.get(a.courseId)! || byPriority(a, b))
    found = visit()
  }
  if (!found) return cutoff
    ? result('unknown', [], [{ code: 'SEARCH_LIMIT', message: '탐색 한도 안에 유효안을 찾지 못했습니다. 편성 불가능으로 확정하지 않습니다.', path: 'options' }])
    : result('infeasible', [], [{ code: 'SEARCH_EXHAUSTED', message: ('입력된 모든 허용 배치를 확인했지만 조건을 함께 만족하는 안이 없습니다.' + conflictExample).slice(0, 2000), path: 'basis' }], null, true)
  const snapshot = () => lessons.map(l => ({ lessonId: l.id, slotId: assigned.get(l.id)!.id }))
  let placements = snapshot(), quality: BalancedQuality | undefined
  const validated = validatePlacements(basis, placements)
  if (!validated.valid) return result('invalid', [], [{ code: 'INTERNAL_VALIDATION_FAILED', message: '계산 결과의 독립 검증에 실패했습니다. 이 후보는 사용할 수 없습니다.', path: 'placements' }, ...validated.issues])
  // 불가시간 대조 비용이 큰 입력은 첫 유효안을 바로 반환한다. 추가 탐색의 실패·한도는 첫 안을 무효화하지 않는다.
  const canImprove = nodes + lessons.length <= maxNodes && !timedOut() && withinBrowserQualityBudget(basis)
    && new Set(basis.slots.map(s => s.day)).size > 1 && lessons.some(l => domains.get(l.id)!.length > 1)
  if (canImprove) {
    // 각 수업의 선호 벌점도 첫 안보다 나빠지지 않는 교시만 남긴다.
    for (const p of placements) domains.set(p.lessonId, domains.get(p.lessonId)!.filter(s => penalty(p.lessonId, s.id) <= penalty(p.lessonId, p.slotId)))
    improve = true
    nodeLimit = Math.min(maxNodes, nodes + 2 * lessons.length)
    assigned.clear()
    occupied.clear()
    if (visit() && !timedOut()) {
      // 같은 학급·요일의 두 교시를 바꿔 교사의 첫 수업~끝 수업 사이를 좁힌다.
      // 시각 폭은 탐색 순서용이다. 최종 선택은 실제 가능 시간 기반의 기존 벌점으로 한다.
      const span = (slots: TimetableSlot[]) => Math.max(...slots.map(s => s.endMinute)) - Math.min(...slots.map(s => s.startMinute))
      let changed = true
      const compact = (a: TimetableLesson, b: TimetableLesson) => {
        const x = assigned.get(a.id)!, y = assigned.get(b.id)!
        if (x.day !== y.day || x === y || !domains.get(a.id)!.includes(y) || !domains.get(b.id)!.includes(x)) return
        nodes++
        const changes = new Map<string, TimetableSlot[]>()
        let gain = 0
        for (const [lesson, other, from, to] of [[a, b, x, y], [b, a, y, x]] as const) {
          for (const id of lesson.resourceIds) {
            if (other.resourceIds.includes(id)) continue
            const row = occupied.get(id)!
            // 여유 용량이 있어도 다른 수업과 겹치는 이동은 이 선택적 개선에서 생략한다.
            if (row.some(s => s !== from && s.day === to.day && s.startMinute < to.endMinute && to.startMinute < s.endMinute)) return
            const updated = [...row]
            updated[updated.indexOf(from)] = to
            if (resources.get(id)!.kind === 'teacher') gain += span(row.filter(s => s.day === x.day)) - span(updated.filter(s => s.day === x.day))
            changes.set(id, updated)
          }
        }
        if (gain <= 0) return
        for (const [id, row] of changes) occupied.set(id, row)
        assigned.set(a.id, y)
        assigned.set(b.id, x)
        changed = true
      }
      const orderedGroups = [...users].filter(([id]) => ['class', 'student_group'].includes(resources.get(id)!.kind))
        .sort(([a], [b]) => order(a, b))
      groups: while (changed) {
        changed = false
        for (const [, group] of orderedGroups) {
          for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
            if (nodes >= maxNodes || timedOut()) break groups
            compact(group[i], group[j])
          }
        }
      }
      const alternate = snapshot()
      if (validatePlacements(basis, alternate).valid && !timedOut()) {
        const first = evaluateBalancedQuality(basis, placements)
        if (!timedOut()) {
          const second = evaluateBalancedQuality(basis, alternate)
          if (second.preferencePenalty <= first.preferencePenalty && second.totalPenalty < first.totalPenalty) {
            placements = alternate
            quality = second
          } else quality = first
        }
      }
    }
  }
  // 기존 선택안의 품질과 검사 시간을 지키고, 여유가 있는 경우만 요일을 넘는 부분 교환을 검토한다.
  // 분산 탐색의 내부 횟수 한도는 전체 시한과 구분한다. 분산안이 없어도 첫 완성안은 부분 교환할 수 있다.
  const late = () => clock() >= deadline
  if (canImprove && !late() && nodes < maxNodes
    && lessons.reduce((n, l) => n + l.allowedSlotIds.length * l.resourceIds.length, 0) <= policy.maxDomainEntries) {
    const exhausted = () => nodes >= maxNodes || late()
    quality ??= evaluateBalancedQuality(basis, placements)
    if (quality.totalPenalty && !late()) placements = refineWeek(basis, placements, quality, domains, penalty, {
      late, exhausted, take() { if (exhausted()) return false; nodes++; return true },
    })
  }
  return result('feasible', placements, [], placements.reduce((sum, p) => sum + penalty(p.lessonId, p.slotId), 0))
}
