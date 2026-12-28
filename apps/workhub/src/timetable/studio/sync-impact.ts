import { computeHours, hoursTotals, type HoursReport, type HoursRow } from './analysis'
import { currentRegister } from './curriculum'
import { keyAt, type ChangeView, type Choice, type Diff } from './desk'
import { editImpact } from './edit-impact'
import type { Register } from './register'
import { mergeReplacements, withApprovedCourses } from './replacements'
import type { SourceRow } from './source-comparison'

export type SyncBasis = {report: HoursReport; rows: HoursRow[]}

// 확정 후 유지한 차이도 한 칸씩 가정할 수 있다. 원본 엑셀이 아니라 현재 관리실 값에서 출발한다.
export function singleHourImpact(basis:SyncBasis, original?:SourceRow, pending?:Diff) {
  if (pending) return syncHourImpact(basis,[pending])
  if (!original || original[6]==='pending') return {error:'최신 차이 목록을 다시 확인해 주세요.'}
  const [day,group,period,,api,working] = original
  if (working===api) return syncHourImpact(basis,[])
  const exam = basis.rows.some(r=>r[0]===day && r[2]===group && r[3]===period && r[6]==='고사')
  return syncHourImpact(basis,[[day,group,period,working,api,exam?'exam':'excel',!exam]])
}

// 최신 조회로 판이 올라가면 원본 전체와 승인 보강을 다시 합친다.
// 검토 목록에 없는 날도 갱신될 수 있어 이전 보고서에 차이만 더하면 안 된다.
export function refreshedBasis(register: Register, previous: HoursReport,
  approved: Parameters<typeof mergeReplacements>[1]): SyncBasis | undefined {
  const effective = mergeReplacements(register, approved)
  if (effective.conflicts || register.year !== previous.year) return
  const targets = previous.items.flatMap(item => item.target === null ? []
    : [{className:item.className,subject:item.subject,hours:item.target}])
  const {cutoff} = currentRegister(register, previous.today)
  return {
    rows: register.rows,
    report: withApprovedCourses(computeHours(effective.rows, targets, cutoff, previous.today, register.year), approved.rows),
  }
}

// 대기 전체는 비교용 가정이다. 확정 절차의 선택 목록과 전송 한도에는 관여하지 않는다.
export function syncHourImpact({report,rows}: SyncBasis, changes: Diff[], choices?: ReadonlyMap<string,Choice>) {
  const proposal: ChangeView[] = []
  let protectedCount = 0, kept = 0
  for (const row of changes) {
    const [date,group,period,before,after,source,selectable] = row
    const choice = choices?.get(keyAt(row))
    if (choices && !choice) continue
    if (!selectable || source === 'exam') protectedCount++
    else if (choice === 'keep') kept++
    else proposal.push([date,group,period,before,after,'나이스 반영'])
  }
  const impact = editImpact(report, rows, {rows:proposal, decisions:[], edits:[]})
  if (!impact.changes) return {error:impact.error}
  const totals = hoursTotals(report.items)
  // 같은 반의 다른 과목, 다른 반의 같은 과목에 남는 시수는 부족분과 상계하지 않는다.
  const delta = impact.changes.reduce((sum, {before,after,target}) => target === null ? sum
    : sum + Math.max(0,target-after) - Math.max(0,target-before), 0)
  const sorted = impact.changes.sort((a,b) => a.group.localeCompare(b.group,'ko',{numeric:true})
    || a.subject.localeCompare(b.subject,'ko'))
  return {
    count:proposal.length, protectedCount, kept, matched:impact.matched, changes:sorted,
    missing:totals.count ? {before:totals.missing,after:totals.missing+delta} : null,
  }
}
