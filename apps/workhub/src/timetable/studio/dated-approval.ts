import { fail, iso, record } from '../../neis/contracts'
import { timestamp } from './internal'

export type Approval={number:number; version:number; key:string; dates:string[]; approvedAt:string; count:number}
export type Selection={month:string; version:number; dates:string[]}
export type Review={approval:Approval|null; approved:boolean; ready:boolean; token:string; checks:Check[]}
type Check={date:string; count:number; canApprove:boolean; reasons:string[]}
type Scope={id:string; schoolId:string}

const positive=(value:unknown):number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>0?value:fail()
const hash=(value:unknown)=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)?value:fail()
const bool=(value:unknown)=>typeof value==='boolean'?value:fail()

export function readLatest(value:unknown,member:Scope,month:string):Approval|null{
  const v=record(value)
  if(v.contract!=='desk.approval.v1'||v.month!==month||v.memberId!==member.id||v.schoolId!==member.schoolId)return fail()
  if(v.approval===null)return null
  const a=record(v.approval)
  if(!Array.isArray(a.dates)||!a.dates.length||a.dates.length>31)return fail()
  const dates=a.dates.map(d=>iso(d))
  if(dates.some((d,i)=>d.slice(0,7)!==month||i>0&&dates[i-1]>=d))return fail()
  return {number:positive(a.number),version:positive(a.version),key:hash(a.key),dates,
    approvedAt:timestamp(a.approvedAt),count:positive(a.count)}
}

export function readReview(value:unknown,member:Scope,pick:Selection,counts:Map<string,number>):Review{
  const approval=readLatest(value,member,pick.month)
  const v=record(value)
  if(!Array.isArray(v.checks)||!pick.dates.length||v.checks.length!==pick.dates.length)return fail()
  const checks=v.checks.map((raw,i):Check=>{
    const item=record(raw),date=pick.dates[i]
    if(item.date!==date||positive(item.count)!==counts.get(date)||!Array.isArray(item.reasons)
        ||item.reasons.some(r=>typeof r!=='string'||r.length>32))return fail()
    return {date,count:positive(item.count),canApprove:bool(item.canApprove),reasons:item.reasons}
  })
  const approved=bool(v.approved), ready=bool(v.ready)
  if(approved&&(!approval||approval.version!==pick.version||approval.dates.join()!==pick.dates.join()
      ||approval.count!==checks.reduce((n,c)=>n+c.count,0)||checks.some(c=>!c.canApprove)))return fail()
  if(ready&&checks.some(c=>!c.canApprove||c.reasons.length))return fail()
  return {approval,approved,ready,checks,token:hash(v.token)}
}

export function readReceipt(value:unknown,member:Scope,month:string,expected:Approval){
  const approval=readLatest(value,member,month)
  if(!approval||approval.number!==expected.number||approval.key!==expected.key||
      approval.dates.join()!==expected.dates.join()||approval.version!==expected.version||approval.count!==expected.count)return fail()
  const v=record(value)
  if(v.receipt===null)return null
  const r=record(v.receipt)
  if(r.days!==expected.dates.length||r.lessons!==expected.count)return fail()
  return timestamp(r.recordedAt)
}
