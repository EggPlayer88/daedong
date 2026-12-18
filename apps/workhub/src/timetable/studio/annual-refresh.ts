import type { Membership } from '../../contracts'
import { addDays, fail, record } from '../../neis/contracts'
import { termFor, validSpan, type Span } from './desk'

export const refreshDays = 14
type DayStatus = 'updated'|'recent'|'empty'|'kept'|'exam'|'failed'
export type AnnualReport = Record<string,DayStatus>
export type AnnualProgress = {step:number; total:number; window:Span; stopping:boolean}

export function yearWindows(year:number) {
  const term=termFor(year), spans:Span[]=[]
  for(let from=term.from;from<=term.to;from=addDays(from,refreshDays)){
    const end=addDays(from,refreshDays-1)
    spans.push({from,to:end>term.to?term.to:end})
  }
  return spans
}

function dates(span:Span){
  const days:string[]=[]
  for(let d=span.from;d<=span.to;d=addDays(d,1))days.push(d)
  return days
}

export function readWindow(raw:unknown,member:Pick<Membership,'schoolId'|'id'>,year:number,span:Span):AnnualReport {
  const r=record(raw)
  if(r.contract!=='desk.window.v1'||r.memberId!==member.id||r.schoolId!==member.schoolId||
    r.year!==year||r.from!==span.from||r.to!==span.to||!validSpan(span,termFor(year),refreshDays))return fail()
  const input=record(r.days), expected=dates(span), result:AnnualReport={}
  if(Object.keys(input).length!==expected.length)return fail()
  for(const day of expected){
    const status=input[day]
    if(status!=='updated'&&status!=='recent'&&status!=='empty'&&status!=='kept'&&status!=='exam'&&status!=='failed')return fail()
    result[day]=status
  }
  return result
}

export function failedWindow(span:Span):AnnualReport {
  return Object.fromEntries(dates(span).map(day=>[day,'failed']))
}

// 구간을 더 작게 나눠 재요청하면 N1의 같은 기간 조회 제한을 우회하게 된다.
// 중단한 구간과 실패·누락이 있는 원래 구간만 관리자가 다시 요청한다.
export function pendingWindows(year:number,report:AnnualReport){
  return yearWindows(year).filter(span=>dates(span).some(day=>
    !report[day]||report[day]==='failed'||report[day]==='kept'))
}

export function annualSummary(year:number,report:AnnualReport){
  const counts={updated:0,recent:0,empty:0,kept:0,exam:0,failed:0,pending:0}
  for(const day of dates(termFor(year)))counts[report[day]??'pending']++
  return {...counts, retry:pendingWindows(year,report)}
}
