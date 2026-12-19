import { canReviewPeriod, type HoursReport } from './analysis'
import type { Availability, AvailabilityCheck } from './availability'
import { keyOf } from './register'

export type MakeupPick = { className: string; date: string; period: number; from: string; to: string }
export type MakeupChange = {
  className: string; subject: string; target: number; before: number; after: number
}
type Source = Omit<MakeupPick, 'to'>
const slot = (row: Source) => [row.className, row.date, row.period].join('/')
const missing = (row: MakeupChange) => Math.max(0, row.target - row.after)
const byDate = (a: Source, b: Source) =>
  a.date.localeCompare(b.date) || a.period - b.period || a.className.localeCompare(b.className, 'ko', {numeric:true})

// 각 선택을 원자료에 다시 대조한다. 목표나 기준일이 달라진 선택은 계산에서 제외하고 직접 해제할 수 있게 남긴다.
export function simulateMakeup(report: HoursReport, plan: MakeupPick[], check?: AvailabilityCheck) {
  const totals = new Map<string, MakeupChange>()
  for (const { className, subject, projected, target } of report.items) {
    if (target !== null) totals.set(keyOf(className, subject), { className, subject, target, before: projected, after: projected })
  }
  const sources = new Map<string, Source>()
  for (const [date,,className,period,,from,kind] of report.rows) {
    // 고사는 교과 누계에만 포함한다. 수동 선택·자동 최적화·기본표 참고안 모두 같은 기준으로 보호한다.
    if (kind !== '수업·활동') continue
    const subject = totals.get(keyOf(className, from))
    if (!subject || subject.before <= subject.target || !canReviewPeriod(report, date)) continue
    const source = { className, date, period, from }
    sources.set(slot(source), source)
  }
  const selected = new Map<string, MakeupPick>()
  const conditions = new Map<MakeupPick, Availability>()
  const errors = new Map<number, string>()
  plan.forEach((pick, index) => {
    const problem = (reason:string) => { errors.set(index, reason) }
    if (!pick || typeof pick.className !== 'string' || typeof pick.from !== 'string' || typeof pick.to !== 'string' ||
        typeof pick.date !== 'string' || !Number.isSafeInteger(pick.period)) return problem('선택 정보 오류')
    const id = slot(pick)
    if (selected.has(id)) return problem('중복 선택')
    if (sources.get(id)?.from !== pick.from) return problem('날짜·교시 또는 초과 시수 변경')
    const donor = totals.get(keyOf(pick.className, pick.from))
    const recipient = totals.get(keyOf(pick.className, pick.to))
    if (!recipient || recipient.after >= recipient.target) return problem('보강 대상 변경 또는 목표 충족')
    if (!donor || donor.after <= donor.target) return problem('초과분 소진')
    if (check) {
      const condition = check(pick, selected.values())
      conditions.set(pick, condition)
      if (condition.status === 'conflict') return problem(condition.reason)
    }
    donor.after--
    recipient.after++
    selected.set(id, pick)
  })
  // 나중에 담은 선택 때문에 앞선 선택도 확인이 필요해질 수 있다.
  if (check) for (const pick of selected.values()) {
    const condition = check(pick, [...selected.values()].filter(other => other !== pick))
    conditions.set(pick, condition)
  }
  const changes = [...totals.values()].filter(i => i.before !== i.after)
  const priorities = [...totals.values()].filter(i => i.before < i.target)
    .sort((a,b) => (b.target - b.before) - (a.target - a.before))
  const deficit = priorities.reduce((sum,i) => sum + i.target - i.before, 0)
  const timetable = new Set<string>()
  for (const [date,,group,period,,subject] of report.rows) {
    const final = selected.get(slot({date,className:group,period,from:subject}))?.to ?? subject
    timetable.add(date+'/'+keyOf(group,final))
  }

  // 시수 하나를 대체할 날짜 후보가 여러 개라도, 서로 다른 시수처럼 중복 계산하지 않는다.
  function candidates(recipient: MakeupChange) {
    const choices = [...sources.values()].filter(s => s.className === recipient.className).map(source => {
      const donor = totals.get(keyOf(source.className, source.from))!
      const reserved = selected.get(slot(source))
      const active = reserved?.to === recipient.subject
      const pick = { ...source, to: recipient.subject }
      const condition = active ? conditions.get(reserved!) : check?.(pick, selected.values())
      const blocked = active ? '' : reserved ? reserved.to + '에 선택됨'
        : !missing(recipient) ? '목표 충족' : donor.after <= donor.target ? '초과분 소진' : condition?.status === 'conflict' || condition?.waiting ? condition.reason : ''
      const sameDay = timetable.has(source.date+'/'+keyOf(recipient.className,recipient.subject))
      return { pick, donor, active, blocked, reserved, sameDay, condition }
    })
    const usable = new Map<string, number>()
    for (const { donor, active, blocked } of choices) {
      if (!active && !blocked) usable.set(donor.subject, Math.min((usable.get(donor.subject) ?? 0) + 1, donor.after - donor.target))
    }
    const capacity = Math.min(missing(recipient), [...usable.values()].reduce((sum,n) => sum+n, 0))
    // 과목이 이미 편성된 날은 직접 검토할 수만 있게 둔다. 추천안은 한 날짜당 한 번으로 제한한다.
    const spread: MakeupPick[] = []
    const dates=new Set<string>()
    const used=new Map<string,number>()
    for(const {pick, active, blocked, sameDay, donor} of choices) {
      if(spread.length>=capacity) break
      const count=used.get(pick.from)??0
      if(active||blocked||sameDay||dates.has(pick.date)||count>=donor.after-donor.target) continue
      if (check && check(pick, [...selected.values(), ...spread]).status !== 'available') continue
      spread.push(pick)
      dates.add(pick.date)
      used.set(pick.from,count+1)
    }
    return { choices, capacity, spread }
  }
  const deficitClasses = new Set(priorities.map(item=>item.className))
  const dates = [...new Set([...sources.values()].filter(row=>deficitClasses.has(row.className)).map(row=>row.date))]
  return { priorities, deficit, changes, candidates, totals, selected, conditions, dates, errors, remaining: deficit - selected.size }
}

export function makeupRows(report: HoursReport, plan: MakeupPick[], check?: AvailabilityCheck): (string | number)[][] {
  const result = simulateMakeup(report, plan, check)
  if (result.errors.size || !result.selected.size) throw new Error('보강 검토안의 선택을 다시 확인해 주세요.')
  return [
    ['구분','학년도','누계 기준일','자료 종료일','학년','반','날짜','교시','기존 과목','기존 과목 목표','기존 과목 변경 전','기존 과목 변경 후',
      '보강 과목','보강 과목 목표','보강 과목 변경 전','보강 과목 변경 후','보강 후 남은 부족',...(check ? ['담당 교사','교실','판정','검토 사유'] : [])],
    ...[...result.selected.values()].sort(byDate).map(pick => {
      const {className,date,period,from,to} = pick
      const condition = result.conditions.get(pick)
      const donor = result.totals.get(keyOf(className, from))!
      const recipient = result.totals.get(keyOf(className, to))!
      return ['미확정 검토안',report.year,report.cutoff,report.coverageEnd,...className.split('-'),date,period,from,donor.target,donor.before,donor.after,
        to,recipient.target,recipient.before,recipient.after,missing(recipient),
        ...(condition ? [condition.teacher, condition.room, condition.status==='available'?'배정 가능':'확인 필요', condition.reason] : [])]
    }),
  ]
}
