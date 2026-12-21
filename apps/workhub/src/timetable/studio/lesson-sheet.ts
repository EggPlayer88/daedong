import type { Snapshot, Teacher } from '../../teacher-roster/contracts'
import type { OperationTime, OperationsView } from '../operations-contracts'
import { addDays, fail, iso, record } from '../../neis/contracts'
import { slotKey } from './comparison'
import { schoolClock, type Span, type Ledger } from './operation-ledger'
import { timestamp, type StaffPreview } from './internal'
import type { Register } from './register'
import { subjectKey } from './subject-aliases'

export type SheetRow = [date:string, group:string, period:number, subject:string, teacherIds:string[]]
export type Basis = { deskVersion:number; sharedVersion:number; rosterRevision:number }
export type Sheet = Basis & { month:string; version:number; savedAt:string|null; rows:SheetRow[] }
type Person = Pick<Teacher,'id'|'name'>
type Place = { key:string; date:string; group:string; period:number; subject:string }
type Source = '엑셀'|'기본표'|'직접'|'저장안'
type Candidate = Place & { ids:string[]; source:Source; reason:string; original:string[] }
export type Assignment = Candidate & { names:string[]; temporary:string[]; conflict:boolean }
export type Inputs = { roster:Snapshot; ledger:Ledger; blocked:Map<string,string>; saved:Sheet }
const valid=(t:{from:string;until:string|null},date:string)=>t.from<=date&&(!t.until||date<t.until)
const compact=(s:string)=>s.normalize('NFC').replace(/\s/g,'')
const natural=(x:unknown):x is number=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0
const rowKey=([d,g,p]:SheetRow)=>slotKey(d,g,p)

export function readSheet(input:unknown,member:{id:string;schoolId:string},year:number,month:string):Sheet {
  const v=record(input)
  if(v.contract!=='desk.lessons.v1'||v.memberId!==member.id||v.schoolId!==member.schoolId||
    v.year!==year||v.month!==month||!natural(v.version)||!natural(v.deskVersion)||!natural(v.sharedVersion)||
    !natural(v.rosterRevision)||!Array.isArray(v.rows)||v.rows.length>100000||
    (!v.version)!==(v.rows.length===0)||(!v.version)!==(v.savedAt===null))return fail()
  const keys=new Set<string>(), busy=new Set<string>()
  const rows=v.rows.map((r):SheetRow=>{
    if(!Array.isArray(r)||r.length!==5)return fail()
    const [d,g,p,s,ids]=r
    if(iso(d).slice(0,7)!==month||typeof g!=='string'||!/^[1-9]\d?-[1-9]\d?$/.test(g)||!natural(p)||!p||p>20||
      typeof s!=='string'||!s||s.trim()!==s||s.length>200||!Array.isArray(ids)||ids.length>8)return fail()
    const key=slotKey(d,g,p)
    if(keys.has(key))return fail()
    keys.add(key)
    for(const id of ids){
      const slot=slotKey(d,id,p)
      if(typeof id!=='string'||!id||id.length>80||busy.has(slot))return fail()
      busy.add(slot)
    }
    return [d,g,p,s,ids]
  })
  return {month,version:v.version,deskVersion:v.deskVersion,sharedVersion:v.sharedVersion,rosterRevision:v.rosterRevision,
    savedAt:v.savedAt===null?null:timestamp(v.savedAt),rows}
}

export function sameBasis(a:Basis,b:Basis){
  return a.deskVersion===b.deskVersion&&a.rosterRevision===b.rosterRevision&&a.sharedVersion===b.sharedVersion
}

// 기존 운영 단위는 하루 전체다. 승인 대기 중에는 원래 날짜와 이동할 날짜를 모두 보호한다.
export function protectDays(view:OperationsView,blocked:Map<string,string>){
  const clock=schoolClock(view.timeZone)
  function protect(time:OperationTime,reason:string){
    const end=clock(time.endsAt,true).date
    for(let date=clock(time.startsAt).date;date<=end;date=addDays(date,1))blocked.set(date,reason)
  }
  for(const lesson of view.lessons)protect(lesson.time,'기존 운영')
  for(const request of view.requests)if(request.state==='awaiting_approval'||request.state==='awaiting_consent'){
    for(const change of request.changes){
      if(change.before)protect(change.before.time,'교환 대기')
      protect(change.after.time,'교환 대기')
    }
  }
}

export function peopleIn(roster:Snapshot){
  return roster.teachers.filter(t=>t.kind==='person').sort((a,b)=>a.name.localeCompare(b.name,'ko'))
}

function weekly({date,group,period,subject}:Place,roster:Snapshot){
  const plans=roster.plans.filter(({plan,state})=>state==='published'&&valid(plan,date)&&
    roster.terms.some(t=>t.id===plan.termId&&valid(t,date)))
  if(plans.length!==1)return []
  const {plan}=plans[0], day=new Date(date+'T00:00:00Z').getUTCDay()||7
  const slots=plan.slots.filter(s=>s.day===day&&s.period===period)
  const groups=plan.classes.filter(c=>c.grade+'-'+c.number===group)
  if(groups.length!==1||slots.length!==1)return []
  const courses=plan.courses.filter(c=>c.classId===groups[0].id&&
    plan.lessons.some(l=>l.slotId===slots[0].id&&l.courseId===c.id))
  return courses.length===1&&subjectKey(courses[0].subject)===subjectKey(subject)?[courses[0].teacherId]:[]
}

function namesIndex(people:Person[]){
  const byName=new Map<string,string|null>()
  for(const p of people){
    const name=compact(p.name)
    byName.set(name,byName.has(name)?null:p.id)
  }
  return byName
}

// 명부 ID만 배정한다. 소속 연결은 해당 날짜에 실제로 유효한지를 표시할 때만 쓴다.
export function prepareSheet(span:Span,register:Register,inputs:Inputs,staff?:StaffPreview){
  const {roster,ledger,saved}=inputs, {internal}=register
  if(!internal?.canConfirm||!internal.confirmedAt||!register.desk)return fail()
  const basis:Basis={deskVersion:internal.version,sharedVersion:register.desk.sharedVersion??0,rosterRevision:roster.revision}
  if(!saved.version&&!sameBasis(basis,saved))return fail()
  const people=peopleIn(roster), byName=namesIndex(people)
  const ids=new Set(people.map(t=>t.id))
  const blocked=new Map(inputs.blocked)
  for(const gap of ledger.gaps)blocked.set(gap.date,'운영 확인')
  const available=new Set<string>()
  for(const r of ledger.slots){
    if(r.state==='운영 미확인')available.add(slotKey(r.date,r.group,r.period))
    else if(!['집계 제외','고사 인정','고사 과목 미확인'].includes(r.state)&&!blocked.has(r.date))blocked.set(r.date,'기존 운영')
  }
  const bySlot=new Map(staff?.rows.map(r=>[slotKey(r[0],r[1],r[2]),r]))
  const protectedRows:{date:string;reason:string}[]=[], candidates:Candidate[]=[]
  let exams=0
  for(const [date,semester,group,period,,subject,kind] of register.rows){
    if(date<span.from||date>span.to||!internal.ranges.some(r=>r.semester===semester&&r.from<=date&&date<=r.to))continue
    if(kind==='고사')exams++
    if(kind!=='수업·활동'||!subject)continue
    const key=slotKey(date,group,period)
    const reason=blocked.get(date)||(register.beforeApproval?.has(key)?'승인 보강':!available.has(key)?'운영 확인':'')
    if(reason){protectedRows.push({date,reason});continue}
    const place={key,date,group,period,subject}
    if(staff?.ranges.some(r=>r.from<=date&&date<=r.to)){
      const r=bySlot.get(key)
      const names=r?.[4]??[], matched=names.map(n=>byName.get(compact(n)))
      const issue=staff.version!==internal.version||!r||r[3]!==subject?'담당 자료 재확인':!names.length?'담당 미표기':
        matched.includes(null)?'동명이인':matched.some(id=>!id)||new Set(matched).size!==names.length?'명부 확인':''
      candidates.push({...place,source:'엑셀',original:names,ids:issue?[]:matched as string[],reason:issue})
    }else{
      const assigned=weekly(place,roster).filter(id=>ids.has(id))
      candidates.push({...place,source:'기본표',original:[],ids:assigned,reason:assigned.length?'':'담당 확인'})
    }
  }
  const savedSlots=new Map(saved.rows.map(r=>[rowKey(r),r]))
  // 판이 달라져도 수업과 명부가 같은 칸의 수동 배정은 선택해서 이어 쓸 수 있다.
  const reusable=new Map<string,SheetRow>()
  for(const c of candidates){
    const r=savedSlots.get(c.key)
    if(r&&r[3]===c.subject&&r[4].every(id=>ids.has(id)))reusable.set(c.key,r)
  }
  const stale=!!saved.version&&(!sameBasis(basis,saved)||candidates.length!==savedSlots.size||reusable.size!==savedSlots.size)
  const retained=[...reusable.values()].filter(r=>r[4].length).length
  const dropped=saved.rows.filter(r=>r[4].length).length-retained
  return {basis,people,candidates,protectedRows,exams,reusable,retained,dropped,stale}
}

export function assignSheet(prepared:ReturnType<typeof prepareSheet>,roster:Snapshot,useSaved:boolean,edits:Map<string,string[]>,keep=false){
  const index=new Map(prepared.people.map(t=>[t.id,t.name]))
  const members=new Map(roster.members.map(m=>[m.id,m]))
  const occupied=new Map<string,Assignment>()
  const assignments:Assignment[]=prepared.candidates.map(c=>{
    const existing=prepared.reusable.get(c.key)
    const saved=useSaved&&(keep?!!existing?.[4].length:!prepared.stale)?existing:undefined
    const edit=edits.get(c.key), ids=edit??saved?.[4]??c.ids
    const source=edit?'직접':saved?'저장안':c.source
    const reason=!ids.length?(edit?'미배정':c.reason||'담당 확인'):''
    const a:Assignment={...c,source,ids,names:[],temporary:[],conflict:false,reason}
    for(const id of ids){
      const name=index.get(id)
      if(!name){a.reason='명부 확인';continue}
      a.names.push(name)
      const links=roster.links.filter(l=>l.teacherId===id&&valid(l,c.date))
      if(!links.length)a.temporary.push(name)
      else{
        const m=members.get(links[0].memberId)
        if(links.length!==1||!m||!valid(m,c.date)||roster.links.some(l=>l.memberId===m.id&&l.teacherId!==id&&valid(l,c.date)))a.reason='소속 확인'
      }
      const k=slotKey(c.date,id,c.period)
      const other=occupied.get(k)
      if(other){other.reason=a.reason='동시 수업';other.conflict=a.conflict=true}
      occupied.set(k,a)
    }
    return a
  })
  return assignments
}

export const statusOf=(a:Assignment)=>a.reason|| (a.temporary.length?'임시 배정':'소속 연결')
export const serializeSheet=(rows:Assignment[]):SheetRow[]=>rows.map(a=>[a.date,a.group,a.period,a.subject,a.reason?[]:a.ids])
export const sameRows=(a:SheetRow[],b:SheetRow[])=>{
  if(a.length!==b.length)return false
  const map=new Map(a.map(r=>[rowKey(r),JSON.stringify([r[3],r[4].slice().sort()])]))
  return b.every(r=>map.get(rowKey(r))===JSON.stringify([r[3],r[4].slice().sort()]))
}
