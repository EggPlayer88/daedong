import type { MakeupPick } from './makeup-plan'
import type { DailyWorkload } from './availability'
import { keyOf } from './register'

type Goal = '학급 분산' | '교사 분산' | '다른 교시'
type Input = {
  needs: {count:number; choices:MakeupPick[]}[]
  surplus: (p:MakeupPick) => number
  fits: (p:MakeupPick, peers:MakeupPick[]) => boolean
  teacher?: (p:MakeupPick) => number | undefined
  workload?: (p:MakeupPick) => DailyWorkload | undefined
  fixed: MakeupPick[]
}
export type Proposal<T> = {
  title: '부족 우선' | Goal
  classes: number
  classPeak: number
  teacherPeak?: number
  dailyPeak?: number
  limited?: boolean
  result: T
}
const target = (p:MakeupPick) => keyOf(p.className,p.to)
const donor = (p:MakeupPick) => keyOf(p.className,p.from)
const classDay = (p:MakeupPick) => p.date + '/' + p.className
const increment = (m:Map<string,number>, key:string, amount:number) => m.set(key,(m.get(key) ?? 0) + amount)

// 교사별로 같은 날 넘긴 교시와 받은 교시를 상계한다. 한 건이라도 빠지면 0으로 추정하지 않는다.
export function dailyBurden(rows:MakeupPick[], workload:Input['workload']) {
  const net = new Map<string,number>(), baseline = new Map<string,number>()
  for (const p of rows) {
    const shift = workload?.(p)
    if (!shift) return
    const to = p.date + '/' + shift.to
    baseline.set(to,shift.hours)
    increment(net,p.date + '/' + shift.from,-1)
    increment(net,to,1)
  }
  let peak = 0, increase = 0
  for (const [id, before] of baseline) {
    const extra = net.get(id)!
    if (extra <= 0) continue
    peak = Math.max(peak,before+extra)
    increase += extra * (2*before + extra)
  }
  return {peak,increase}
}

// 이미 담아 둔 보강도 당일 부담에는 포함한다. 담당 교사가 확인되지 않으면 분산 수치를 추정하지 않는다.
function loads(rows:MakeupPick[], teacher:Input['teacher'], workload?:Input['workload']) {
  const group = new Map<string,number>(), daily = new Map<string,number>(), staff = new Map<string,number>()
  const net = new Map<string,number>()
  const teacherDay = (p:MakeupPick) => {
    const id = teacher?.(p)
    return id === undefined ? undefined : p.date + '/' + id
  }
  let known = !!teacher
  function change(p:MakeupPick, amount:number) {
    increment(group,p.className,amount)
    increment(daily,classDay(p),amount)
    const id = teacherDay(p)
    if (id === undefined) known = false
    else increment(staff,id,amount)
    const shift = workload?.(p)
    if (shift) {
      increment(net, p.date + '/' + shift.from, -amount)
      increment(net, p.date + '/' + shift.to, amount)
    }
  }
  for (const p of rows) change(p,1)
  return {group,daily,staff,teacherDay,change,known,net}
}

// 추가 시수를 줄이지 않고 한 자리씩 교체한다. 교사 분산과 대체 교시는 기존 수혜 학급·과목도 보존한다.
function adjust(goal:Goal, base:MakeupPick[], {needs,fixed,surplus,fits,teacher,workload}:Input, onLimit:()=>void) {
  const next = [...base]
  const load = loads([...fixed,...base],teacher,goal==='교사 분산' ? workload : undefined)
  if (goal === '교사 분산' && !load.known) return next
  const used = new Map<string,number>(), open = new Map<string,number>()
  const choices = new Map<string,MakeupPick[]>()
  for (const n of needs) if (n.choices.length) {
    const k = target(n.choices[0])
    open.set(k,n.count)
    choices.set(k,n.choices)
  }
  const all = [...choices.values()].flat()
  const days = new Map<string,Set<MakeupPick>>()
  function reserve(p:MakeupPick) {
    if (!days.has(p.date)) days.set(p.date,new Set())
    days.get(p.date)!.add(p)
  }
  for (const p of fixed) reserve(p)
  for (const p of base) {
    reserve(p)
    increment(used,donor(p),1)
    increment(open,target(p),-1)
  }
  const cost = (p:MakeupPick) => {
    if (goal === '교사 분산') {
      const name = load.teacherDay(p)
      if (name === undefined) return Infinity
      const extra = load.staff.get(name) ?? 0
      if (!workload) return extra
      const shift = workload(p)
      if (!shift) return Infinity
      // 먼저 보강 후의 하루 총 수업 수를 낮추고, 같으면 추가 보강을 분산한다.
      const after = shift.from===shift.to ? 0 : shift.hours + (load.net.get(p.date + '/' + shift.to) ?? 0) + 1
      return after * (base.length + fixed.length + 1) + extra
    }
    // 한 학급에 몰리기 전 다른 반을 먼저 살피고, 동률이면 같은 반의 다른 날짜를 우선한다.
    return (load.group.get(p.className) ?? 0) * (base.length + fixed.length + 1) + (load.daily.get(classDay(p)) ?? 0)
  }
  // 대규모 학기 자료에서도 대안 탐색량을 제한한다. 기본안의 시수는 항상 유지한다.
  let comparisons = 120000, checks = 2000
  for (let i=0;i<base.length;i++) {
    if (comparisons<=0 || checks<=0) { onLimit(); break }
    const old = base[i]
    load.change(old,-1)
    days.get(old.date)!.delete(old)
    increment(used,donor(old),-1)
    increment(open,target(old),1)
    let best = old, score = cost(old)
    const pool = goal === '학급 분산' ? all : choices.get(target(old))!
    for (const p of pool) {
      if (score === 0 && goal !== '다른 교시') break
      if (--comparisons < 0) { onLimit(); break }
      if (p===old || !open.get(target(p)) || (used.get(donor(p)) ?? 0) >= surplus(p)) continue
      const value = cost(p)
      if (goal !== '다른 교시' && value >= score) continue
      const peers = [...(days.get(p.date) ?? [])]
      if (peers.some(q=>q.className === p.className && (q.period===p.period || q.to===p.to))) continue
      if (--checks < 0) { onLimit(); break }
      if (!fits(p,peers)) continue
      best=p
      score=value
      if (goal === '다른 교시') break
    }
    next[i] = best
    if (goal === '다른 교시' && best!==old) break
    reserve(best)
    load.change(best,1)
    increment(used,donor(best),1)
    increment(open,target(best),-1)
  }
  return next
}

export function proposals<T>(base:MakeupPick[], input:Input, verify:(rows:MakeupPick[])=>T | undefined,
  compare:boolean, limited=false): Proposal<T>[] {
  const results:Proposal<T>[] = []
  const seen:Set<MakeupPick>[] = []
  function add(title:Proposal<T>['title'], rows:MakeupPick[]) {
    // 같은 후보 객체의 순서만 바뀐 안은 한 번만 표시한다.
    if (seen.some(set=>rows.every(p=>set.has(p)))) return
    const result = verify(rows)
    if (!result) return
    const plan = [...input.fixed,...rows]
    const {group,daily,staff,known} = loads(plan, compare ? input.teacher : undefined)
    results.push({title, result, classes:group.size, classPeak:Math.max(0,...daily.values()),
      dailyPeak:compare ? dailyBurden(plan,input.workload)?.peak : undefined,
      teacherPeak:known?Math.max(0,...staff.values()):undefined})
    seen.push(new Set(rows))
  }
  add('부족 우선',base)
  if (compare && base.length && results.length) {
    const onLimit = () => { limited = true }
    for (const goal of ['교사 분산','학급 분산'] as const) add(goal,adjust(goal,base,input,onLimit))
    if (results.length===1) add('다른 교시',adjust('다른 교시',base,input,onLimit))
  }
  if (limited) for (const row of results) row.limited = true
  return results
}
