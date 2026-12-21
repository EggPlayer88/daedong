import { fail, iso, range, record } from '../../neis/contracts'
import { internalState, timestamp } from './internal'
import type { Diff } from './desk'

export const decisionLabels={pending:'검토 대기',kept:'기존 유지',adopted:'API 반영',edited:'편집 일치'}
type Decision=keyof typeof decisionLabels
export type SourceRow=[day:string,group:string,period:number,excel:string,api:string,working:string,status:Decision]
export type SourceComparison={
  confirmedAt:string|null
  received:Record<string,string>
  rows:SourceRow[]
}
const clean=(s:unknown):s is string=>typeof s==='string'&&s.length<=200&&s.trim()===s&&!/[\x00-\x1f\x7f]/.test(s)

// 원본의 차이와 적용 대기 건은 다른 집합이다. 엑셀·API·관리실 중 하나가 빈칸이어도 그대로 둔다.
export function readSourceComparison(value:unknown,year:number,changes:Diff[]):SourceComparison {
  const source=record(value), term=range('schedule',year+'-03-01',year)
  const {confirmedAt,ranges}=internalState({...source,version:0,canConfirm:false},year)
  const received:Record<string,string>={}
  for(const [date,time] of Object.entries(record(source.received))){
    if(iso(date)<term.from||date>term.to)return fail()
    received[date]=timestamp(time)
  }
  const pending=new Map(changes.map(row=>[row.slice(0,3).join('/'),row]))
  if(!Array.isArray(source.rows)||source.rows.length>100000)return fail()
  const seen=new Set<string>()
  const rows:SourceRow[]=source.rows.map((row:unknown)=>{
    if(!Array.isArray(row)||row.length!==7)return fail()
    const [day,group,p,excel,api,working,status]=row
    const d=iso(day)
    if(!ranges.some(r=>r.from<=d&&d<=r.to)||typeof group!=='string'||!/^[1-9]\d?-[1-9]\d?$/.test(group)||
      !Number.isSafeInteger(p)||p<1||p>20||!clean(excel)||!clean(api)||!clean(working)||excel===api||
      typeof status!=='string'||!Object.hasOwn(decisionLabels,status))return fail()
    const key=[d,group,p].join('/'), change=pending.get(key)
    if(seen.has(key)||!!change!==(status==='pending')||change&&(change[3]!==working||change[4]!==api)||
      (status==='adopted'||status==='edited')!==(working===api))return fail()
    seen.add(key)
    return [d,group,p,excel,api,working,status as Decision]
  })
  return {confirmedAt,received,rows}
}
