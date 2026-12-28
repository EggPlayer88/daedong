import { aliases, exclusions, subjects, year } from '../../../../main/api/neis/_assets/class-hours-profile.json'
import internalEvents from '../../../../main/api/neis/_assets/internal-events.json'
import type { HoursReport, HoursRow } from './analysis'
import { slotKey } from './comparison'
import { contains, keyAt, type Correction, type Span } from './desk'
import type { MakeupPick } from './makeup-plan'
import { keyOf } from './register'
import { subjectKey } from './subject-aliases'

export const rawSubject = new Map([
  ...subjects.map(s => [s, s] as const), ...Object.entries(aliases),
  ...[...Object.values(exclusions).flat(), ...internalEvents, ''].map(s => [s, ''] as const),
])
type Change = {
  group:string; subject:string; before:number; after:number; completed:number; current:number; target:number|null
}

// 학급표 편집·공개는 원본을 사용한다. 시수에 반영된 승인과 다른 교시를 먼저 알려 준다.
export function approvedDifferences(rows: HoursRow[], report:HoursReport) {
  const original = new Map(rows.map(r => [slotKey(r[0], r[2], r[3]), r[5]]))
  return report.rows.flatMap(([date,,group,period,,subject]) => {
    const before = original.get(slotKey(date, group, period))
    return before === subject ? [] : [{date,group,period,before,subject}]
  })
}

export function publishedDifferences(differences:ReturnType<typeof approvedDifferences>, span:Span) {
  return differences.filter(row => contains(span, row.date))
}

// 승인 교과를 이미 센 경우 같은 교과로 학급표를 맞춰도 시수는 늘지 않는다.
// 별칭은 나이스 서버와 같은 분류를 쓰고, 날짜·학급·교시별로 한 번만 계산한다.
export function editImpact(report:HoursReport, rows:HoursRow[], plan:Correction) {
  const source = new Map(rows.map(r => [slotKey(r[0], r[2], r[3]), r]))
  const actual = new Map(report.rows.map(r => [slotKey(r[0], r[2], r[3]), r[5]]))
  const totals = new Map(report.items.map(i => [keyOf(i.className, i.subject), i]))
  const touched = new Set<string>()
  const changed = new Map<string, Change>()
  const picks:MakeupPick[] = []
  let matched = 0
  function add(group:string, subject:string, date:string, delta:number) {
    if (!subject) return
    const key = keyOf(group, subject)
    const item = totals.get(key)
    const change = changed.get(key) ?? {
      group, subject, before:item?.projected ?? 0, after:item?.projected ?? 0,
      completed:item?.completed ?? 0, current:item?.completed ?? 0, target:item?.target ?? null,
    }
    change.after += delta
    if (date <= report.cutoff) change.current += delta
    changed.set(key, change)
  }
  for (const row of plan.rows) {
    const [date, className, period, old, next] = row
    if (old === next) continue
    const key = keyAt(row)
    const before = source.get(key)
    const to = rawSubject.get(next)
    if (year !== report.year || to === undefined || touched.has(key) || (before?.[4] ?? '') !== old ||
        before?.[6] === '고사') return {error:'학급표와 집계 교과를 다시 확인해 주세요.'} as const
    touched.add(key)
    // 원문과 승인 교과가 이미 같은 칸도 다시 동기화하면 승인값이 적용된다.
    // 원복이나 제3과목 채택을 시수 개선으로 표시하지 않는다.
    const approved = report.approvedCourses?.get(key)
    const position = date+' '+className+'반 '+period+'교시'
    if (approved === null) return {error:position+'에 승인이 중복됩니다. 승인 내역을 확인해 주세요.'} as const
    if (approved !== undefined && (!to || subjectKey(to) !== subjectKey(approved)))
      return {error:position+'는 승인한 교과와 다릅니다. 승인된 '+approved+' 수업을 확인해 주세요.'} as const
    const from = actual.get(key) ?? ''
    if (from !== (before?.[5] ?? '')) {
      if (to !== from && !(approved && subjectKey(to) === subjectKey(from)))
        return {error:'승인한 교과와 다릅니다. 교환·변경 내역을 확인해 주세요.'} as const
      matched++
      continue
    }
    if (from === to) continue
    add(className, from, date, -1)
    add(className, to, date, 1)
    if (plan.edits.length) picks.push({date,className,period,from,to})
  }
  return {matched, picks, changes:[...changed.values()].filter(c => c.before !== c.after || c.completed !== c.current)}
}
