import { iso } from '../../neis/contracts'
import type { HoursReport } from './analysis'
import type { Availability, AvailabilityCheck } from './availability'
import { simulateMakeup, type MakeupChange, type MakeupPick } from './makeup-plan'
import { proposals, type Proposal } from './makeup-alternatives'
import { keyOf } from './register'

export type OptimizerOptions = {
  grade?: number; className?: string; subject?: string; fromDate?: string; untilDate?: string
  excludeDates?: string[]; excludePeriods?: number[]; excludeWeekdays?: number[]; limit?: number
}
type Unresolved = { className: string; subject: string; hours: number; reason: string }
export type OptimizerResult = {
  plan: MakeupPick[]; added: MakeupPick[]; deficit: number; remaining: number
  unresolved: Unresolved[]; blocked: string
}

type Simulation = ReturnType<typeof simulateMakeup>
type Fits = (pick: MakeupPick, peers: MakeupPick[]) => boolean
type Need = { item: MakeupChange; count: number; choices: MakeupPick[]; reason: string }
type Edge = { from: string; to: string; capacity: number; reverse: Edge }
const available = (a?: Availability) =>
  a?.status === 'available' && a.teacherStatus === 'available' && a.roomStatus === 'available'
const course = (p: MakeupPick) => keyOf(p.className, p.to)
const issue = (a?: Availability) => a?.status === 'conflict' ? '제약 충돌' : '자료 부족'
const explain = (a?: Availability) => issue(a)+' · '+(a?.reason || '담당 교사와 교실 확인이 필요합니다.')

function validOptions(o: OptimizerOptions) {
  try {
    const { fromDate, untilDate, excludeDates = [], excludePeriods = [], limit = 0 } = o
    const { grade, className, excludeWeekdays = [] } = o
    return (grade === undefined || className === undefined && Number.isInteger(grade) && grade >= 1 && grade <= 99) &&
      Array.isArray(excludeWeekdays) && excludeWeekdays.every(d => Number.isInteger(d) && d >= 1 && d <= 5) &&
      (fromDate === undefined || iso(fromDate)) && (untilDate === undefined || iso(untilDate)) &&
      (!fromDate || !untilDate || fromDate <= untilDate) && Number.isSafeInteger(limit) && limit >= 0 &&
      Array.isArray(excludeDates) && excludeDates.every(date => iso(date)) &&
      Array.isArray(excludePeriods) && excludePeriods.every(p => Number.isInteger(p) && p >= 1 && p <= 20)
  } catch { return false }
}

// 지정한 기간과 제외 교시는 새로 추가할 교시에만 적용한다. 이미 선택한 수업은 그대로 둔다.
function candidates(state: Simulation, item: MakeupChange, options: OptimizerOptions, weekly?: Fits): Need {
  const { fromDate, untilDate, excludeDates, excludePeriods, excludeWeekdays } = options
  const choices: MakeupPick[] = []
  // 한 종류의 사유가 많아도 다른 종류(제약 충돌·자료 부족)가 가려지지 않게 한다.
  const reasons = new Map<string,string>()
  for (const {pick, sameDay, reserved, donor, condition} of state.candidates(item).choices) {
    if (reserved || donor.after <= donor.target) continue
    if (fromDate && pick.date < fromDate || untilDate && pick.date > untilDate ||
        excludeDates?.includes(pick.date) || excludePeriods?.includes(pick.period) ||
        excludeWeekdays?.includes(new Date(pick.date + 'T00:00:00Z').getUTCDay())) {
      reasons.set('scope','기간·제외 조건에 해당합니다.')
    } else if (sameDay) reasons.set('duplicate','같은 날 이미 해당 과목이 있습니다.')
    else if (weekly ? !weekly(pick, []) : !available(condition)) {
      if (weekly) reasons.set('weekly','기본표로 배정을 확인한 교시만 검토합니다.')
      else if (!reasons.has(issue(condition))) reasons.set(issue(condition), explain(condition))
    } else choices.push(pick)
  }
  const reason = [...reasons.values()].join(' ') || '같은 반에 사용할 수 있는 초과 교시가 없습니다.'
  return { item, count: item.target - item.after, choices, reason }
}

// 따로는 가능했던 교시도 다른 반 보강과 함께 넣으면 충돌할 수 있다.
// 확정된 판정 한 사례만 설명하고, 다른 조합까지 불가능하다고 추정하지 않는다.
export function unresolvedReason(n: Need, final: Simulation, capped: boolean, check?: AvailabilityCheck, limited=false) {
  if (!n.choices.length) return n.reason
  if (capped) return '추가 시수 한도에 도달했습니다.'
  const remaining = n.choices.filter(p => {
    const source = final.totals.get(keyOf(p.className,p.from))!
    return source.after > source.target
  })
  if (!remaining.length) return '같은 반에서 사용할 수 있는 초과분을 모두 배정했습니다.'
  if (limited) return '탐색 한도 도달 · 범위를 좁혀 다시 계산해 주세요.'
  const selected = [...final.selected.values()]
  const p = remaining.find(p=>!selected.some(q=>q.date===p.date && q.className===p.className &&
    (q.period===p.period || q.to===p.to)))
  if (!p) return '다른 보강과 교시가 겹치거나 같은 날 이미 해당 과목이 있습니다.'
  if (check) {
    const peers = selected.filter(q=>q.date===p.date)
    let failure: Availability | undefined
    compatible(p,peers,(row,others)=>{
      const value = check(row,others)
      if (available(value)) return true
      failure = value
      return false
    })
    if (failure) return '현재 안의 '+p.period+'교시 '+explain(failure)
  }
  return '현재 안에서 조건을 함께 충족하는 추가 교시를 찾지 못했습니다.'
}

// 부족 교과 → 교과별 날짜 → 학급별 교시 → 초과 교과 순서로 시수를 배분한다.
// 이미 배정된 교시도 역방향 경로로 재배치해, 후보가 하나뿐인 다른 과목이 밀리지 않게 한다.
function allocate(needs: Need[], state: Simulation, skip: Set<MakeupPick>, limit: number) {
  const graph = new Map<string, Edge[]>()
  const links = new Map<MakeupPick, Edge>()
  function connect(from: string, to: string, capacity = 1) {
    const edge = { from, to, capacity } as Edge
    edge.reverse = { from: to, to: from, capacity: 0, reverse: edge }
    if (!graph.has(from)) graph.set(from, [])
    if (!graph.has(to)) graph.set(to, [])
    graph.get(from)!.push(edge)
    graph.get(to)!.push(edge.reverse)
    return edge
  }
  const requests = []
  for (const { item, choices, count } of needs) {
    const id = 'need/' + keyOf(item.className, item.subject)
    for (const pick of choices) {
      if (skip.has(pick)) continue
      const day = pick.date + '/' + id
      const slot = [pick.date, pick.className, pick.period].join('/')
      const donor = keyOf(pick.className, pick.from)
      if (!graph.has(day)) connect(id, day)
      if (!graph.has(donor)) {
        const source = state.totals.get(donor)!
        connect(donor, 'end', source.after - source.target)
      }
      if (!graph.has(slot)) connect(slot, donor)
      links.set(pick, connect(day, slot))
    }
    if (graph.has(id)) requests.push({ id, count, days: graph.get(id)!.length })
  }

  function augment(start: string) {
    const queue = [start]
    const path = new Map<string, Edge>()
    for (let cursor = 0; cursor < queue.length; cursor++) {
      for (const edge of graph.get(queue[cursor])!) {
        if (!edge.capacity || edge.to === start || path.has(edge.to)) continue
        path.set(edge.to, edge)
        if (edge.to === 'end') {
          for (let node = 'end'; node !== start;) {
            const step = path.get(node)!
            step.capacity--
            step.reverse.capacity++
            node = step.from
          }
          return true
        }
        queue.push(edge.to)
      }
    }
    return false
  }

  let size = 0
  while (requests.length && size < limit) {
    requests.sort((a,b) => b.count - a.count || a.days - b.days)
    const first = requests[0]
    if (!augment(first.id)) requests.shift()
    else {
      size++
      if (!--first.count) requests.shift()
    }
  }
  return [...links].filter(([,edge]) => !edge.capacity).map(([pick]) => pick)
}

// 개별 공강이 서로 충돌할 수 있다. 실제 시작·종료 시각과 동시 사용 한도는 기존 판정기를 따른다.
// 한 교시씩 추가하면서 같은 날의 앞선 선택도 역검증해 기존안을 무효화하지 않는다.
function compatible(pick: MakeupPick, peers: MakeupPick[], check: Fits) {
  return check(pick, peers) &&
    peers.every(row => check(row, [...peers.filter(x => x !== row), pick]))
}

function pack(proposed: MakeupPick[], plan: MakeupPick[], check: Fits) {
  const added: MakeupPick[] = [], refused: MakeupPick[] = [], alternatives: MakeupPick[] = []
  for (const pick of proposed) {
    const peers = [...plan, ...added].filter(row => row.date === pick.date)
    if (compatible(pick, peers, check)) added.push(pick)
    else {
      if (!refused.length) {
        // 첫 충돌에서 상대 교시를 옮겼을 때도 확인한다. 수동 선택은 절대 옮기지 않는다.
        for (const other of peers) {
          if (added.includes(other) && compatible(pick, peers.filter(p => p !== other), check)) alternatives.push(other)
        }
      }
      refused.push(pick)
    }
  }
  return { added, refused, alternatives }
}

// 여러 학급이 같은 순서로 공강을 선택하면 충돌하는 교시가 한꺼번에 많아진다.
// 남은 실제 공강을 하나씩 채워 보고, 수동 선택과 다른 반에서 먼저 잡은 보강을 보존한다.
function fill(needs: Need[], state: Simulation, seed: MakeupPick[], check: Fits, limit: number) {
  const byDate = new Map<string, MakeupPick[]>()
  const remaining = new Map(needs.map(n => [keyOf(n.item.className,n.item.subject), n.count]))
  const surplus = new Map([...state.totals].map(([k,n]) => [k,n.after-n.target]))
  const added: MakeupPick[] = []
  function reserve(p: MakeupPick) {
    const day = byDate.get(p.date) ?? []
    day.push(p)
    byDate.set(p.date, day)
  }
  function take(p: MakeupPick) {
    const donor = keyOf(p.className,p.from)
    surplus.set(donor,surplus.get(donor)!-1)
    remaining.set(course(p),remaining.get(course(p))!-1)
    added.push(p)
    reserve(p)
  }
  for (const p of state.selected.values()) reserve(p)
  seed.forEach(take)
  const pending = needs.map(n => ({id:keyOf(n.item.className,n.item.subject), choices:n.choices, cursor:0}))
  while (pending.length && added.length<limit) {
    pending.sort((a,b) => remaining.get(b.id)!-remaining.get(a.id)! || a.choices.length-b.choices.length)
    const target = pending[0]
    if (!remaining.get(target.id)) break
    while (target.cursor < target.choices.length) {
      const p = target.choices[target.cursor++]
      if (surplus.get(keyOf(p.className,p.from))! <= 0) continue
      const peers = byDate.get(p.date) ?? []
      if (peers.some(x => x.className === p.className && (x.period === p.period || x.to === p.to))) continue
      if (!compatible(p, peers, check)) continue
      take(p)
      break
    }
    if (target.cursor === target.choices.length) pending.shift()
  }
  return added
}

function rank(needs: Need[], added: MakeupPick[]) {
  const remaining = new Map(needs.map(n => [keyOf(n.item.className,n.item.subject), n.count]))
  for (const p of added) remaining.set(course(p), remaining.get(course(p))! - 1)
  return [...remaining.values()].reduce((sum, missing) => sum + missing * missing, 0)
}

// 자원 충돌은 학급별 배정이 끝나야 드러난다. 대체 경로를 제한 횟수 탐색하고
// 해결한 시수가 많고, 동률이면 큰 부족이 덜 남는 안을 고른다. 전역 최적을 단정하지 않는다.
function search(needs: Need[], state: Simulation, plan: MakeupPick[], check: Fits, limit: number) {
  const queue: Set<MakeupPick>[] = [new Set()]
  let best: MakeupPick[] = []
  const candidates = needs.flatMap(n => n.choices)
  const ids = new Map(candidates.map((pick, i) => [pick,i]))
  const visited = new Set<string>()
  const attempts = candidates.length > 4000 ? 6 : 24
  let upper = limit
  while (queue.length && visited.size < attempts) {
    const skip = queue.shift()!
    const signature = [...skip].map(p => ids.get(p)).sort().join('/')
    if (visited.has(signature)) continue
    visited.add(signature)
    const proposed = allocate(needs, state, skip, limit)
    if (!skip.size) upper = proposed.length
    if (proposed.length < best.length) continue
    const { added, refused, alternatives } = pack(proposed, plan, check)
    const candidate = refused.length && !skip.size ? fill(needs,state,added,check,upper) : added
    if (candidate.length > best.length || candidate.length === best.length && rank(needs,candidate) < rank(needs,best)) best = candidate
    if (best.length === upper) break
    if (!refused.length) continue
    queue.push(new Set([...skip, ...refused]))
    for (const p of alternatives) queue.push(new Set([...skip, p]))
    if (refused.length > 1) queue.push(new Set([...skip, refused[0]]))
  }
  const rows = best.length < upper ? fill(needs,state,best,check,upper) : best
  return { rows, limited:rows.length < upper && queue.length > 0 && visited.size >= attempts }
}

function inScope(state: Simulation, options: OptimizerOptions) {
  return state.priorities.filter(item => item.after < item.target &&
    (options.grade === undefined || item.className.startsWith(options.grade+'-')) &&
    (options.className === undefined || item.className === options.className) &&
    (options.subject === undefined || item.subject === options.subject))
}

// 같은 두 교사가 여러 반을 조정할 수 있으면 하루에 연달아 진행할 수 있는 교시를 먼저 본다.
// 후보 순서만 바꾼다. 시수·교사·교실 제약과 배정 후 재검증은 그대로 적용한다.
function preferConsecutive(needs: Need[], state: Simulation, teachers: NonNullable<AvailabilityCheck['excel']>, fits: Fits) {
  const slots = new Map<string, MakeupPick>()
  const pairs = new Map<MakeupPick, number>()
  const surplus = (p: MakeupPick) => {
    const donor = state.totals.get(keyOf(p.className, p.from))!
    return donor.after - donor.target
  }
  for (const { choices } of needs) for (const pick of choices) {
    const staff = teachers(pick)
    if (!staff) continue
    const key = JSON.stringify([pick.date, pick.from, pick.to, staff.from, staff.to])
    for (const period of [pick.period - 1, pick.period + 1]) {
      const other = slots.get(key + period)
      if (other && other.className !== pick.className && compatible(pick, [other], fits)) {
        // 한쪽 반의 초과분이 적은 조합에 두 반의 순위가 엇갈리지 않도록 작은 쪽으로 맞춘다.
        const score = Math.min(surplus(pick), surplus(other))
        for (const row of [pick, other]) pairs.set(row, Math.max(pairs.get(row) ?? 0, score))
      }
    }
    slots.set(key + pick.period, pick)
  }
  for (const { choices } of needs) choices.sort((a, b) =>
    (pairs.get(b) ?? 0) - (pairs.get(a) ?? 0) || (pairs.has(a) ? 0 : surplus(b) - surplus(a)))
}

function searchPlans<T>(needs:Need[], state:Simulation, fixed:MakeupPick[], check:AvailabilityCheck, fits:Fits,
  limit:number, weekly:boolean, compare:boolean, verify:(p:MakeupPick[])=>T | undefined) {
  const { rows:base, limited } = search(needs,state,fixed,fits,limit)
  return proposals(base, {
    needs, fixed, fits:(p,peers)=>compatible(p,peers,fits),
    teacher:check.assignee ? p=>check.assignee!(p,weekly) : undefined,
    workload:check.dailyWorkload ? p=>check.dailyWorkload!(p,weekly) : undefined,
    surplus:p=>{
      const donor = state.totals.get(keyOf(p.className,p.from))!
      return donor.after - donor.target
    },
  },verify,compare,limited)
}

// 운영표가 한 건도 없는 날짜의 기본표만 따로 계산한다. 확정 판정·검토안·승인 입력은 생성하지 않는다.
export function weeklyProposals(report: HoursReport, check: AvailabilityCheck, options: OptimizerOptions = {},
  compare=true): Proposal<MakeupPick[]>[] {
  const weekly = check.weekly
  if (!weekly || !validOptions(options)) return []
  try {
    const state = simulateMakeup(report, [])
    const fits: Fits = (pick, peers) => pick.date > report.today && weekly(pick, peers)
    const needs = inScope(state, options).map(item => candidates(state, item, options, fits))
    if (check.excel && options.limit !== 1) preferConsecutive(needs, state, check.excel, fits)
    return searchPlans(needs,state,[],check,fits,options.limit ?? state.remaining,true,compare,rows=>{
      if (!rows.length) return
      const verified = simulateMakeup(report, rows)
      if (verified.errors.size || verified.selected.size !== rows.length ||
          !rows.every(p => fits(p, rows.filter(r => r !== p && r.date === p.date)))) return
      return rows
    })
  } catch { return [] }
}

export function simulateWeekly(report: HoursReport, check: AvailabilityCheck, options: OptimizerOptions = {}): MakeupPick[] {
  return weeklyProposals(report,check,options,false)[0]?.result ?? []
}

export function makeupProposals(
  report: HoursReport, plan: MakeupPick[], check?: AvailabilityCheck, options: OptimizerOptions = {},
  compare=true,
): Proposal<OptimizerResult>[] {
  const initial = simulateMakeup(report, plan)
  const { deficit } = initial
  const scope = inScope(initial, options)
  const stop = (blocked: string): Proposal<OptimizerResult>[] => [{
    title:'부족 우선', classes:0, classPeak:0, result:{
    plan: [...plan], added: [], deficit, remaining: initial.remaining, blocked,
    unresolved: scope.map(({className, subject, target, after}) => ({className, subject, hours:target-after, reason:blocked})),
  }}]
  if (!validOptions(options)) return stop('학년·반, 기간·제외 요일과 교시, 추가할 시수를 확인해 주세요.')
  if (initial.errors.size) return stop('기존 선택의 교시와 목표를 다시 확인해 주세요.')
  if (!check) return stop('담당 교사와 교실 사용 조건을 먼저 확인해 주세요.')
  try {
    const state = simulateMakeup(report, plan, check)
    if (state.errors.size || [...state.conditions.values()].some(a => !available(a))) {
      return stop('기존 선택의 교사·교실 조건을 다시 확인해 주세요.')
    }
    const needs = scope.map(item => candidates(state, item, options))
    const limit = options.limit ?? state.remaining
    const fits: Fits = (p, peers) => available(check(p, peers))
    const plans = searchPlans(needs,state,plan,check,fits,limit,false,compare,added=>{
      const next = [...plan, ...added]
      const verified = simulateMakeup(report, next, check)
      if (verified.errors.size || verified.selected.size !== next.length ||
          [...verified.conditions.values()].some(a => !available(a))) return
      const unresolved: Unresolved[] = []
      for (const n of needs) {
        const {className, subject} = n.item
        const after = verified.totals.get(keyOf(className,subject))!
        const hours = after.target - after.after
        if (hours > 0) unresolved.push({className, subject, hours,
          reason: unresolvedReason(n,verified,added.length>=limit,check)})
      }
      return { plan:next, added, deficit, remaining:verified.remaining, blocked:'', unresolved }
    })
    return plans.length ? plans : stop('교사·교실 또는 시수 조건이 바뀌었습니다. 다시 확인해 주세요.')
  } catch { return stop('담당 교사와 교실 사용 조건을 다시 조회해 주세요.') }
}

// 시수 도우미의 계산·전달 형식은 유지한다. 선택 가능한 대안은 관리실 안에서만 계산한다.
export function optimizeMakeup(
  report: HoursReport, plan: MakeupPick[], check?: AvailabilityCheck, options: OptimizerOptions = {},
): OptimizerResult {
  return makeupProposals(report,plan,check,options,false)[0].result
}

// 학년 말 조정도 일반 보강과 같은 후보·공강·교실 판정을 쓴다.
export { available, candidates, compatible, inScope, preferConsecutive, searchPlans, validOptions }
export type { Need }
