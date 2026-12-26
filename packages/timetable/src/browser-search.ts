import policy from '../_assets/balanced-policy.json'
import { solveInOrder, solveTimetable } from './solver'
import { prepareExchange, exchangeWeek } from './browser-exchange'
import { browserReviewer, ceiling, distinctWeeks, penalty, polishMs, searchMs, validSet, type Reviewed } from './browser-portfolio'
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

/** 추가 3초는 이미 검증된 안을 개별적으로 보완한다. 다른 교사에게 부담을 떠넘긴 변경은 버린다. */
export function improvesWeek(prev: Reviewed, next: Reviewed) {
  const a = prev.candidate, b = next.candidate
  if (penalty(next) >= penalty(prev) || b.triples > a.triples) return false
  for (const k of Object.keys(a.quality) as (keyof typeof a.quality)[]) if (b.quality[k] > a.quality[k]) return false
  for (const [teacher, old] of prev.teachers) {
    const load = next.teachers.get(teacher)
    if (!load || load.gaps > old.gaps || load.runs > old.runs || load.excess > old.excess || load.peak > old.peak
      || load.minutes > old.minutes || load.max > old.max || load.range > old.range) return false
  }
  return true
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
  const pool = original ? [original] : []
  let chosen = pool.slice()
  const work = Math.max(2500, Math.floor(300000 * size * size))
  const priority = new Map<string, number>()
  const limit = large ? 120 : Math.ceil(6 + size * 30)
  for (let attempt = 0; attempt < limit; attempt++) {
    const missing = chosen.length < policy.defaultCandidates
    const until = missing ? stop : initial
    if (performance.now() >= until - 12) break
    // 새 출발안과 상위 여러 안의 재탐색을 번갈아 한 가지 배치에 수렴하는 것을 피한다.
    const refine = pool.length >= 5 && attempt % 3 !== 0
    let input: Placement[]
    if (!attempt && original) input = original.candidate.placements
    else if (refine) {
      const leaders: Reviewed[] = []
      for (const r of [...pool].sort(ranked)) {
        if (leaders.every(l => distinctWeeks(l, r))) leaders.push(r)
        if (leaders.length === policy.defaultCandidates + 1) break
      }
      const focusBest = missing && attempt % 3 === 1
      input = leaders[focusBest ? 0 : attempt % leaders.length].candidate.placements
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
    const improved = exchangeWeek(ctx, input, random, refine ? Math.ceil(work / 4) : work, until, false, true,
      refine ? 20 + random() * 24 : 130, missing && refine)
    const row = review(improved)
    if (!row) continue
    pool.push(row)
    const next = select(pool, original)
    // 즉시 쓸 수 있는 세 안을 먼저 보존한다. 새 최저점이 등장해도 이미 확보한 세 안을 잃지 않는다.
    if (preferable(next, chosen)) chosen = next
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
  return pack(chosen)
}
