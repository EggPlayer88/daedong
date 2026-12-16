import type { SupabaseConnection } from '../../connection/supabase-connection'
import { createScopedRpc, exact, ServiceError, text } from '../../services/scoped-rpc'
import { iso, range } from '../../neis/contracts'
import { INTERVENTIONS_CONTRACT } from '../interventions-contracts'
import type { HoursRow } from './analysis'
import type { MakeupPick } from './makeup-plan'
import type { Register } from './register'

const slot = (group:string, date:string, period:number) => [group,date,period].join('/')
const invalid = (): never => { throw new ServiceError('INVALID_RESPONSE') }
function subject(raw:unknown) {
  const value = text(raw, 200, true)
  if (value.trim() !== value || /[\u0000-\u001f\u007f]/u.test(value)) invalid()
  return value
}

// 연간 운영표 전체를 내려받지 않는다. TA1에서 승인 판과 대조한 날짜·교과만 읽는다.
export function parseReplacements(raw:unknown, year:number) {
  exact(raw,['year','conflicts','rows'])
  const conflicts = raw.conflicts
  if (raw.year !== year || typeof conflicts !== 'number' || !Number.isSafeInteger(conflicts) || conflicts < 0 ||
      !Array.isArray(raw.rows) || raw.rows.length > 100000) return invalid()
  const {from,to} = range('classes',year+'-03-01',year)
  const rows:MakeupPick[] = raw.rows.map((item:unknown) => {
    exact(item,['className','date','period','from','to'])
    const date=iso(item.date), className=text(item.className,5,true), period=item.period
    const before=subject(item.from), after=subject(item.to)
    if (date < from || date > to || !/^[1-9]\d?-[1-9]\d?$/.test(className) || before === after ||
        typeof period !== 'number' || !Number.isInteger(period) || period<1 || period>20) return invalid()
    return {className,date,period,from:before,to:after}
  })
  return { year, conflicts, rows }
}

export function loadReplacements(connection:SupabaseConnection, memberId:string, year:number) {
  return createScopedRpc(connection, INTERVENTIONS_CONTRACT).call(
    memberId, 'workhub_timetable_course_hours', {p_year:year}, raw => parseReplacements(raw,year))
}

// 나이스 원본과 주간 대조 화면을 유지한다. 같은 교시에 승인 두 건이 겹치면 어느 쪽도 추정하지 않는다.
export function mergeReplacements(register: Pick<Register,'rows'|'year'>, result:ReturnType<typeof parseReplacements>) {
  if (result.year !== register.year) return invalid()
  const pending = new Map<string,MakeupPick|null>()
  for (const pick of result.rows) {
    const key=slot(pick.className,pick.date,pick.period)
    pending.set(key,pending.has(key) ? null : pick)
  }
  let applied=0, conflicts=result.conflicts
  const original=register.rows
  if (!pending.size) return {rows:original, applied, conflicts}
  const rows:HoursRow[] = original.map(row => {
    const [date,term,group,period,source,current,kind]=row
    const key=slot(group,date,period)
    const pick=pending.get(key)
    if (!pick) return row
    pending.delete(key)
    // 나이스가 같은 변경을 먼저 반영했거나, 같은 승인을 재조회한 때는 재차 더하지 않는다.
    if (current === pick.to) return row
    if (current !== pick.from || kind !== '수업·활동') {
      conflicts++
      return row
    }
    applied++
    return [date,term,group,period,source,pick.to,kind]
  })
  return {rows:applied ? rows : original, applied, conflicts:conflicts+pending.size}
}
