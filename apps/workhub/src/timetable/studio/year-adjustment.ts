import type { HoursReport } from './analysis'
import type { AgentMakeupIntent } from './agent-makeup'
import type { AvailabilityCheck, DailyWorkload } from './availability'
import { dailyBurden } from './makeup-alternatives'
import { simulateMakeup, type MakeupChange, type MakeupPick } from './makeup-plan'
import {
  available, candidates, compatible, inScope, preferConsecutive, searchPlans, unresolvedReason, validOptions,
  type Need, type OptimizerOptions, type OptimizerResult,
} from './optimizer'
import { keyOf } from './register'

type Mode = 'live' | 'reference' | 'blocked'
type Simulation = ReturnType<typeof simulateMakeup>
type Preference = Pick<AgentMakeupIntent, 'priority' | 'preferredClass'>
type ComparisonRow = { remaining:number; teacherPeak?:number; dailyPeak?:number; different:MakeupPick[] }
export type YearAdjustment = {
  blocked: string; reference: boolean
  before: number; remaining: number; courses: MakeupChange[]
  added: MakeupPick[]; next?: MakeupPick[]
  teacherPeak?: number; classPeak: number; classes: number
  dailyPeak?: number; classDays: number
  unresolved: OptimizerResult['unresolved']
  limited?: boolean
  comparison?: { shortage:ComparisonRow; teacher:ComparisonRow }
}

const course = (i: MakeupChange) => keyOf(i.className, i.subject)
const donor = (p: MakeupPick) => keyOf(p.className, p.from)
const squares = (m: Map<string, number>) => [...m.values()].reduce((sum, n) => sum + n * n, 0)
const increment = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1)
const sharedLimit = 500 // 공동 검토안의 저장 상한

// 같은 교사가 하루에 여러 반의 수업을 주고받아도 기존 수업은 한 번만 센다.
// 자료가 없는 날은 0교시로 대체하지 않는다. 교사 번호는 계산 안에서만 사용한다.
function measure(state: Simulation, fixed: MakeupPick[], added: MakeupPick[], check: AvailabilityCheck, weekly: boolean,
  shifts: Map<MakeupPick, DailyWorkload | undefined>, {priority, preferredClass}: Preference) {
  const classes = new Map<string, number>(), teachers = new Map<string, number>()
  const plan = [...fixed,...added]
  const byGroup = new Map<string, number>()
  const remaining = new Map(state.priorities.map(i => [course(i), i.target - i.after]))
  const byClass = new Map<string, number>()
  let known = true
  for (const p of plan) {
    increment(classes, p.date + '/' + p.className)
    increment(byGroup, p.className)
    const id = check.assignee?.(p, weekly)
    if (id === undefined) known = false
    else increment(teachers, p.date + '/' + id)
  }
  for (const p of added) {
    const id = keyOf(p.className, p.to)
    remaining.set(id, remaining.get(id)! - 1)
  }
  for (const item of state.priorities) {
    byClass.set(item.className, (byClass.get(item.className) ?? 0) + remaining.get(course(item))!)
  }
  const teacherPeak = known ? Math.max(0, ...teachers.values()) : undefined
  const classPeak = Math.max(0, ...classes.values())
  const daily = dailyBurden(plan,p=>shifts.get(p))
  const dailyPeak = daily?.peak
  const deficit = [squares(remaining), squares(byClass)]
  const burden = [dailyPeak ?? Infinity, daily?.increase ?? Infinity,
    teacherPeak ?? Infinity, known ? squares(teachers) : Infinity]
  const spread = [squares(byGroup), classPeak, squares(classes)]
  // 한 교시로 부족 한 시간을 채우므로 같은 총량에서는 바꿀 반·날짜 묶음이 적은 안을 우선한다.
  const preserve = priority==='preserve' ? [classes.size, -added.reduce((sum,p)=>sum+Date.parse(p.date),0)] : []
  const common = [-added.length, preferredClass ? byClass.get(preferredClass) ?? 0 : 0]
  const shortage = [...common, ...deficit, ...burden, ...spread]
  const teacher = [...common, ...burden, ...deficit, ...spread]
  const score = priority==='teacher' ? teacher : priority==='shortage' ? shortage :
    priority==='class' ? [...common, ...spread, ...deficit, ...burden] :
      [...common, ...preserve, ...deficit, ...burden, ...spread]
  return { score, shortage, teacher, teacherPeak, classPeak, dailyPeak, classDays: classes.size }
}

function better(a: number[], b: number[]) {
  const i = a.findIndex((n, index) => n !== b[index])
  return i !== -1 && a[i] < b[i]
}

// 일반 보강의 시수 우선·교사 분산·학급 분산안을 출발점으로 둔다. 두 반 이상이 같은
// 교사나 교실을 두고 경쟁하면 먼저 채운 과목들의 날짜를 동시에 바꿔 보는 탐색도 한다.
function arrange(report: HoursReport, state: Simulation, fixed: MakeupPick[], check: AvailabilityCheck,
  options: OptimizerOptions, limit: number, weekly: boolean, preference: Preference) {
  const fits = (p: MakeupPick, peers: MakeupPick[]) => weekly
    ? p.date > report.today && check.weekly?.(p, peers) === true
    : available(check(p, peers))
  const needs = inScope(state, options).map(item => candidates(state, item, options, weekly ? fits : undefined))
  if (weekly && check.excel && limit > 1) preferConsecutive(needs, state, check.excel, fits)
  const shifts = new Map<MakeupPick, DailyWorkload | undefined>()
  const estimate = (rows: MakeupPick[]) => {
    for (const p of [...fixed,...rows]) if (!shifts.has(p)) shifts.set(p,check.dailyWorkload?.(p,weekly))
    return measure(state,fixed,rows,check,weekly,shifts,preference)
  }
  if (preference.preferredClass) needs.sort((a,b)=>Number(b.item.className===preference.preferredClass) -
    Number(a.item.className===preference.preferredClass))
  if (preference.priority==='preserve') {
    const used = new Set(fixed.map(p=>p.date+'/'+p.className))
    for (const task of needs) task.choices.sort((a,b)=>Number(used.has(b.date+'/'+b.className)) -
      Number(used.has(a.date+'/'+a.className)) || b.date.localeCompare(a.date))
  }
  let best = { added: [] as MakeupPick[], ...estimate([]) }
  // 선택한 기준과 두 비교 기준 모두 똑같은 후보 묶음과 기존 선택을 한 번에 평가한다.
  let shortage = best, teacher = best
  function consider(rows: MakeupPick[]) {
    if (rows.length < best.added.length) return
    const load = estimate(rows)
    const replace = better(load.score, best.score)
    const reduce = better(load.shortage, shortage.shortage)
    const balance = better(load.teacher, teacher.teacher)
    if (!replace && !reduce && !balance) return
    const option = { added: [...rows], ...load }
    if (replace) best = option
    if (reduce) shortage = option
    if (balance) teacher = option
  }
  const seeds = searchPlans(needs, state, fixed, check, fits, limit, weekly, true, rows => rows)
  for (const seed of seeds) consider(seed.result)

  const tasks = needs.filter(n => n.choices.length).map(n => ({
    choices: n.choices, count: Math.min(n.count, new Set(n.choices.map(p => p.date)).size),
  })).sort((a,b) => Number(b.choices[0].className===preference.preferredClass) -
    Number(a.choices[0].className===preference.preferredClass) || a.choices.length / a.count - b.choices.length / b.count)
  const tail = new Array<number>(tasks.length + 1).fill(0)
  for (let i = tasks.length - 1; i >= 0; i--) tail[i] = tasks[i].count + tail[i + 1]
  const surplus = new Map([...state.totals].map(([id,i]) => [id, i.after - i.target]))
  const chosen: MakeupPick[] = []
  const days = new Map<string, MakeupPick[]>()
  function day(p: MakeupPick) {
    if (!days.has(p.date)) days.set(p.date, [])
    return days.get(p.date)!
  }
  for (const p of fixed) day(p).push(p)

  // 탐색 깊이와 동시 검증 수를 함께 제한한다. 큰 학교에서도 앞서 만든 유효한 안을 잃지 않는다.
  let budget = 16000
  function visit(i: number, start = 0, count = tasks[i]?.count) {
    if (--budget < 0) return
    if (i === tasks.length || chosen.length === limit) return consider(chosen)
    const { choices } = tasks[i]
    if (chosen.length + Math.min(count, choices.length - start) + tail[i + 1] < best.added.length) return
    for (let k = start; k < choices.length && --budget >= 0; k++) {
      const p = choices[k], id = donor(p), left = surplus.get(id)!
      if (left <= 0) continue
      const peers = day(p)
      if (peers.some(q => q.className === p.className && (q.to === p.to || q.period === p.period))) continue
      budget -= (peers.length + 1) ** 2
      if (!compatible(p, peers, fits)) continue
      peers.push(p)
      chosen.push(p)
      surplus.set(id, left - 1)
      if (count === 1) visit(i + 1)
      else visit(i, k + 1, count - 1)
      peers.pop()
      chosen.pop()
      surplus.set(id, left)
    }
    visit(i + 1)
  }
  const explore = limit > 0 && (best.added.length < state.remaining || (best.teacherPeak ?? 0) > 1 ||
    best.classPeak > 1 || preference.priority==='preserve' || !!check.dailyWorkload)
  const tooDeep = explore && tasks.length + Math.min(tail[0], limit) > 160
  if (explore && !tooDeep) visit(0)
  return { best, shortage, teacher, needs, weekly, fits, limited:tooDeep || budget < 0 }
}

function describe(initial: Simulation, final: Simulation, needs: Need[], blocked: string, capped: boolean,
  check?: AvailabilityCheck, limited = false) {
  const lookup = new Map(needs.map(n => [course(n.item), n]))
  const courses: MakeupChange[] = []
  const unresolved: YearAdjustment['unresolved'] = []
  for (const [id, item] of initial.totals) {
    const { className, subject, target, after: before } = item
    const after = final.totals.get(id)!.after
    if (before < target || before !== after) courses.push({ className, subject, target, before, after })
    if (after >= target) continue
    const n = lookup.get(id)
    const reason = blocked || (n ? unresolvedReason(n,final,capped,check,limited) : '지정한 학급·과목 밖입니다.')
    unresolved.push({ className, subject, hours: target - after, reason })
  }
  return { courses, unresolved }
}

// 원본과 기존 검토안은 건드리지 않는다. 운영표 전체 재검증을 통과한 경우에만 next를 제공한다.
export function yearAdjustment(report: HoursReport, plan: MakeupPick[], check: AvailabilityCheck | undefined,
  mode: Mode = 'live', options: OptimizerOptions = {}, preference: Preference = {priority:'shortage'}): YearAdjustment {
  if (!Array.isArray(report?.items) || !Array.isArray(report?.rows) || !Array.isArray(plan)) {
    return { blocked: '시간표와 기존 검토안을 다시 확인해 주세요.', reference: false,
      before: 0, remaining: 0, courses: [], unresolved: [], added: [], classes: 0, classPeak: 0, classDays: 0 }
  }
  const initial = simulateMakeup(report, plan)
  const before = initial.remaining
  const stop = (blocked: string, reason = blocked): YearAdjustment => ({
    blocked, reference: mode === 'reference', before, remaining: before,
    added: [], classes: 0, classPeak: 0, classDays: 0, ...describe(initial, initial, [], reason, false),
  })
  if (mode !== 'live' && mode !== 'reference') return stop('먼저 최신 시간표와 승인 내역을 확인해 주세요.')
  if (initial.errors.size) return stop('기존 검토안의 교시와 목표를 다시 확인해 주세요.')
  if (mode === 'reference' && plan.length) return stop('기존 검토안을 유지합니다. 승인 담당자를 확인해 주세요.')
  if (!validOptions(options) || options.className !== undefined && !options.className ||
      options.subject !== undefined && !options.subject) return stop('대상·기간·제외 조건과 추가 시수를 확인해 주세요.')
  if (!preference || !['shortage','teacher','class','preserve'].includes(preference.priority) ||
      preference.preferredClass!==undefined && !report.items.some(i=>i.className===preference.preferredClass&&
        (!options.grade||i.className.startsWith(options.grade+'-'))&&(!options.className||options.className===i.className)&&
        (!options.subject||options.subject===i.subject))) return stop('우선 학급과 조정 기준을 확인해 주세요.')
  if (!initial.totals.size) return stop('학급별 목표 시수를 먼저 설정해 주세요.')
  if (!initial.dates.length) return stop('', '같은 반에 사용할 수 있는 초과 교시가 없습니다.')
  if (!check) return stop('교사 공강과 교실을 먼저 확인해 주세요.')
  const limit = Math.min(before, Math.max(0, sharedLimit - plan.length), options.limit ?? before)
  try {
    const state = mode === 'reference' ? initial : simulateMakeup(report, plan, check)
    if (state.errors.size || [...state.conditions.values()].some(a => !available(a)))
      return stop('기존 검토안의 교사와 교실을 다시 확인해 주세요.')
    if (mode === 'reference' && !check.weekly) return stop('기본표의 배정을 먼저 확인해 주세요.')
    let result = arrange(report, state, plan, check, options, limit, mode === 'reference', preference)
    if (mode === 'live' && limit && !plan.length && !result.best.added.length && check.weekly) {
      const reference = arrange(report, initial, [], check, options, limit, true, preference)
      if (reference.best.added.length) result = reference
    }
    const { best, shortage, teacher, weekly, needs, fits, limited } = result
    const { added, teacherPeak, classPeak, dailyPeak, classDays } = best
    // 비교용 교시도 같은 기준으로 재검증한다. 같은 조합을 고른 기준끼리는 한 번만 검사한다.
    let final = state
    for (const row of new Set([best, shortage, teacher])) {
      row.added.sort((a,b) => a.date.localeCompare(b.date) || a.period - b.period || a.className.localeCompare(b.className,'ko',{numeric:true}))
      const all = [...plan, ...row.added]
      const verified = simulateMakeup(report, all, weekly ? undefined : check)
      if (verified.errors.size || verified.selected.size !== all.length || before - verified.remaining !== row.added.length ||
          !all.every(p => fits(p, all.filter(q => q !== p && q.date === p.date))) ||
          [...verified.conditions.values()].some(a => !available(a)))
        return stop('시수나 배정 조건이 바뀌었습니다. 다시 계산해 주세요.')
      if (row === best) final = verified
    }
    const compare = (row:typeof best, other:typeof best):ComparisonRow => {
      const common = new Set(other.added)
      return { remaining:before-row.added.length, teacherPeak:row.teacherPeak, dailyPeak:row.dailyPeak,
        different:row.added.filter(p=>!common.has(p)) }
    }
    return {
      blocked: '', reference: weekly, before, remaining: final.remaining,
      added, next: !weekly && added.length ? [...plan, ...added] : undefined,
      teacherPeak, classPeak, dailyPeak, classDays, limited,
      comparison: added.length ? { shortage: compare(shortage,teacher), teacher: compare(teacher,shortage) } : undefined,
      classes: new Set(added.map(p => p.className)).size,
      ...describe(state, final, needs, '', added.length >= limit, weekly?undefined:check, limited),
    }
  } catch {
    return stop('교사와 교실 조건을 새로 확인해 주세요.')
  }
}
