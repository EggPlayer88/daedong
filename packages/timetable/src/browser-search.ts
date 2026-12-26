import policy from '../_assets/balanced-policy.json'
import { solveInOrder, solveTimetable } from './solver'
import { prepareExchange, exchangeWeek, type ExchangeContext } from './browser-exchange'
import { browserReviewer, ceiling, distinctWeeks, penalty, polishMs, reliefMs, searchMs, validSet, type Reviewed } from './browser-portfolio'
import { relieveWeek } from './browser-relief'
import { timetablePolicy } from './validate'
import type { Placement, SolveResult, TimetableBasis } from './types'

export interface BrowserSelection { result: SolveResult; alternatives?: Placement[][] }

function ranked(a: Reviewed, b: Reviewed) { return penalty(a) - penalty(b) }

const cleanWeek = (r: Reviewed) => !r.candidate.triples && !r.candidate.quality.courseDailyPairs
  && [...r.teachers.values()].every(t => t.max <= 4)

function preferable(rows: Reviewed[], previous: Reviewed[]) {
  if (rows.length !== previous.length) return rows.length > previous.length
  const rank = (list: Reviewed[]) => [
    list.reduce((n, r) => n + r.candidate.triples, 0),
    list.filter(r => !cleanWeek(r)).length,
    list.reduce((n, r) => n + penalty(r), 0),
  ]
  const a = rank(rows), b = rank(previous)
  const i = a.findIndex((v, j) => v !== b[j])
  return i >= 0 && a[i] < b[i]
}

function select(pool: Reviewed[], original?: Reviewed): Reviewed[] {
  // 교사 과부하·수업 몰림을 줄이되, 불가피한 중복을 편성 불가능으로 오인하지 않는다.
  const sorted = pool.filter(r => !original || r === original ||
    (penalty(r) <= penalty(original) && r.candidate.quality.preferencePenalty <= original.candidate.quality.preferencePenalty
      && r.candidate.triples <= original.candidate.triples && r.candidate.quality.courseDailyPairs <= original.candidate.quality.courseDailyPairs
      && r.candidate.gaps <= original.candidate.gaps && r.candidate.longest <= original.candidate.longest)).sort(ranked)
  if (!sorted.length) return []
  const clean = sorted.filter(cleanWeek)
  const choices = clean.length ? clean : sorted
  const first = choices[0], max = ceiling(penalty(first))
  const next = choices.slice(1).filter(r => penalty(r) <= max && distinctWeeks(first, r))
  const burden = (r: Reviewed) => r.candidate.runs * 3 + r.candidate.maxGaps
  const byBurden = [...next].sort((a, b) => burden(a) - burden(b) || ranked(a, b))
  const bySpacing = [...next].sort((a, b) => a.candidate.quality.courseAdjacency - b.candidate.quality.courseAdjacency || ranked(a, b))
  for (const b of byBurden) {
    const c = bySpacing.find(r => r !== b && distinctWeeks(b, r))
    if (c) return [first, b, c]
  }
  return byBurden.length ? [first, byBurden[0]] : [first]
}

/** 기존 벌점이 같아도 연속 수업 부담을 줄이면 허용한다. 다른 교사에게 부담을 넘긴 변경은 버린다. */
export function improvesWeek(prev: Reviewed, next: Reviewed) {
  const a = prev.candidate, b = next.candidate
  if (b.triples > a.triples || (penalty(next) === penalty(prev) && b.runs >= a.runs && b.morningRuns >= a.morningRuns)) return false
  for (const k of Object.keys(a.quality) as (keyof typeof a.quality)[]) if (b.quality[k] > a.quality[k]) return false
  for (const [teacher, old] of prev.teachers) {
    const load = next.teachers.get(teacher)
    if (!load || load.gaps > old.gaps || load.runs > old.runs || load.excess > old.excess || load.peak > old.peak
      || load.morningRuns > old.morningRuns || load.heavyDays > old.heavyDays
      || load.minutes > old.minutes || load.max > old.max || load.range > old.range) return false
  }
  return true
}

// 후보별로 남은 시간을 나눈다. 앞 후보에서 쓰지 않은 시간은 뒤 후보가 활용한다.
export function relieveCandidates(ctx: ExchangeContext, chosen: Reviewed[], review: (p: Placement[]) => Reviewed | null, stop: number) {
  const rows = chosen.slice()
  for (let i = 0; i < rows.length; i++) {
    const now = performance.now()
    if (now >= stop) break
    const until = now + (stop - now) / (rows.length - i)
    for (let round = 0; round < 3; round++) {
      const prev = rows[i]
      const next = relieveWeek(ctx, prev, until, placements => {
        const r = review(placements)
        if (!r || !improvesWeek(prev, r)) return null
        if (r.candidate.runs >= prev.candidate.runs && r.candidate.morningRuns >= prev.candidate.morningRuns) return null
        return validSet(rows.map((item, index) => index === i ? r : item)) ? r : null
      })
      if (!next) break
      rows[i] = next
    }
  }
  return rows
}

// 시간 제한이나 추가 탐색 실패가 이미 확보한 첫 유효안을 지우지 않도록 단계별로 보관한다.
export function solveBrowserPortfolio(
  basis: TimetableBasis, checkpoint: (selection: BrowserSelection) => void = () => {},
  seed = Math.floor(Math.random() * 4294967296),
): BrowserSelection {
  const start = performance.now(), deadline = start + searchMs
  const base = solveTimetable(basis)
  if (base.status !== 'feasible' && base.status !== 'unknown') return { result: base }
  if (base.status === 'feasible') checkpoint({ result: base })
  const ctx = prepareExchange(basis)
  if (!ctx) return { result: base }
  const review = browserReviewer(basis)
  if (!review) return { result: base }

  const original = base.status === 'feasible' ? review(base.placements) ?? undefined : undefined
  const random = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  let nodes = base.stats.nodes
  const pack = (rows: Reviewed[]): BrowserSelection => {
    if (!rows.length) return { result: base }
    const [first, ...rest] = [...rows].sort(ranked).map(r => r.candidate)
    const result: SolveResult = {
      status: 'feasible', placements: first.placements, issues: [], score: first.quality.preferencePenalty, optimal: false,
      stats: { nodes, elapsedMs: performance.now() - start, exhausted: false },
    }
    return { result, alternatives: rest.map(r => r.placements) }
  }
  const fixed = new Set(basis.fixed.map(f => f.lessonId))
  const free = basis.lessons.filter(l => !fixed.has(l.id) && l.allowedSlotIds.length > 1).length
  if (!free) return pack(original ? [original] : [])
  const size = Math.min(1, free / 180), large = size === 1
  const initial = Math.min(deadline, performance.now() + Math.max(100, searchMs * size))
  const stop = initial + polishMs * size
  const finalDeadline = stop + reliefMs * size
  const pool = original ? [original] : []
  let chosen = pool.slice()
  const work = Math.max(2500, Math.floor(300000 * size * size))
  const priority = new Map<string, number>()
  const limit = large ? 120 : Math.ceil(6 + size * 30)
  for (let attempt = 0; attempt < limit; attempt++) {
    const missing = chosen.length < policy.defaultCandidates
    const until = missing ? finalDeadline : initial
    if (performance.now() >= until - 12) break
    // 새 출발안과 상위 여러 안의 재탐색을 번갈아 한 가지 배치에 수렴하는 것을 피한다.
    // 제약이 많아 새 출발안이 잘 나오지 않아도 유효안 다섯 개가 쌓일 때까지 기다리지 않는다.
    // 두 안이 있으면 서로 다른 세 번째 배치 중 벌점이 가장 가까운 안을 다시 다듬는다.
    // 마감 직전에는 새 기초 배치에 남은 시간을 다 쓰지 않도록 이미 검증한 안에서 출발한다.
    const close = missing && chosen.length === 2 && attempt % 3 === 0
      ? [...pool].sort(ranked).find(r => cleanWeek(r) && chosen.every(c => c !== r && distinctWeeks(c, r)))
      : undefined
    const late = missing && pool.length > 0 && performance.now() >= initial
    const refine = !!close || late || (pool.length > 0 && (pool.length >= 5 || (missing && attempt > 1)) && attempt % 3 !== 0)
    const shuffle = refine && missing && attempt % 3 === 2
    let input: Placement[]
    if (!attempt && original) input = original.candidate.placements
    else if (close) input = close.candidate.placements
    else if (refine) {
      const leaders: Reviewed[] = []
      for (const r of [...pool].sort(ranked)) {
        if (leaders.every(l => distinctWeeks(l, r))) leaders.push(r)
        if (leaders.length === policy.defaultCandidates + 1) break
      }
      let leader = attempt % leaders.length
      if (missing) leader = shuffle && leaders.length > 1 ? 1 + Math.floor(attempt / 3) % (leaders.length - 1) : 0
      input = leaders[leader].candidate.placements
    } else {
      const maxNodes = Math.min(3200, timetablePolicy.maximumMaxNodes - nodes)
      const maxMs = Math.min(900, until - performance.now())
      if (maxNodes < basis.lessons.length || maxMs <= 0) break
      for (const l of basis.lessons) priority.set(l.id, random())
      const retry = solveInOrder(basis, { maxNodes, maxMs }, priority)
      nodes += retry.stats.nodes
      if (retry.status !== 'feasible') continue
      input = retry.placements
      if (!pool.length) {
        const first = review(input)
        if (first) { pool.push(first); chosen = [first]; checkpoint(pack(chosen)) }
      }
    }
    // 최저 벌점 근처의 작은 변경과 다른 요일까지 넓힌 교환을 번갈아 시도한다.
    const iterations = refine ? Math.ceil(work / (shuffle ? 2 : 4)) : work
    const heat = shuffle ? 63 + random() * 32 : refine ? 20 + random() * 24 : 130
    const improved = exchangeWeek(ctx, input, random, iterations, until, false, true, heat, missing && refine && !close)
    const row = review(improved)
    if (!row) continue
    pool.push(row)
    const next = select(pool, original)
    // 즉시 쓸 수 있는 세 안을 먼저 보존한다. 새 최저점이 등장해도 이미 확보한 세 안을 잃지 않는다.
    if (preferable(next, chosen)) {
      if (next.length === policy.defaultCandidates && missing) checkpoint(pack(next))
      chosen = next
    }
    if (pool.length >= policy.poolCapacity) {
      if (chosen.length === policy.defaultCandidates) break
      pool.sort(ranked)
      pool.length = Math.floor(policy.poolCapacity / 2)
    }
  }
  if (!chosen.length) return { result: base }
  checkpoint(pack(chosen))

  const polishUntil = Math.min(stop, performance.now() + polishMs * size)
  for (let i = 0; i < 90 && performance.now() < polishUntil - 25; i++) {
    const index = i % chosen.length, prev = chosen[index]
    const placements = exchangeWeek(ctx, prev.candidate.placements, random, Math.ceil(work * .45), polishUntil - 15, true)
    if (placements === prev.candidate.placements) continue
    const next = review(placements)
    if (!next || !improvesWeek(prev, next)) continue
    const proposal = chosen.slice()
    proposal[index] = next
    if (validSet(proposal)) chosen = proposal
  }
  if (chosen.length === policy.defaultCandidates && performance.now() < finalDeadline - 25 && chosen.some(r => r.candidate.runs)) {
    checkpoint(pack(chosen))
    chosen = relieveCandidates(ctx, chosen, review, Math.min(finalDeadline, performance.now() + reliefMs * size))
  }
  return pack(chosen)
}
