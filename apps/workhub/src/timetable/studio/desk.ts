import type { Membership } from '../../contracts'
import { addDays, fail, iso, range, record } from '../../neis/contracts'
import type { HoursRow } from './analysis'
import { classes as classNames } from '../../../../main/api/neis/_assets/class-hours-profile.json'
import { readSourceComparison, type SourceComparison } from './source-comparison'

export type DeskIntent = {
  tab:'sync'|'edit'|'week'|'publish'
  date?:string; to?:string; group?:string; period?:number; subject?:string
  otherDate?:string; otherPeriod?:number; action?:'swap'|'change'|'makeup'
  agentEdits?:{version:number; edits:Edit[]; chain?:true}
  refresh?:boolean
  syncYear?:boolean
}
export type Span = { from:string; to:string }
export const contains = (span:Span, date:string)=>span.from<=date&&date<=span.to
export function validDate(date:unknown,span:Span):date is string {
  try{return contains(span,iso(date))}catch{return false}
}
export const termFor = (year:number):Span=>{
  const {from,to}=range('schedule',year+'-03-01',year)
  return {from,to}
}

export function validSpan(span:Span, term:Span, maxDays=366){
  return validDate(span.from,term)&&validDate(span.to,term)&&span.from<=span.to&&span.to<=addDays(span.from,maxDays-1)
}

export function syncSpan(day:string,term:Span):Span {
  const window=range('timetable',day)
  return {from:window.from<term.from?term.from:window.from,to:window.to>term.to?term.to:window.to}
}

export function publishSpans(today:string,term:Span) {
  const before=addDays(today,-1), after=addDays(today,1)
  return [
    {title:'지난 수업',from:term.from,to:before>term.to?term.to:before},
    {title:'오늘',from:today,to:today},
    {title:'내일부터',from:after<term.from?term.from:after,to:term.to},
    {title:'학년도 전체',...term},
  ].filter(item=>validSpan(item,term))
}

type Scope = Pick<Membership,'id'|'schoolId'>
type Refresh = 'none'|'updated'|'recent'|'kept'|'empty'
export const refreshDays = 14
export type AnnualReport = Record<string,'updated'|'recent'|'empty'|'kept'|'exam'|'failed'>

export function readReceiptDays(raw:unknown,span:Span):AnnualReport {
  const input=record(raw), result:AnnualReport={}
  for(let d=span.from;d<=span.to;d=addDays(d,1)){
    const status=input[d]
    if(status!=='updated'&&status!=='recent'&&status!=='empty'&&status!=='kept'&&status!=='exam'&&status!=='failed')return fail()
    result[d]=status
  }
  if(Object.keys(input).length!==Object.keys(result).length)return fail()
  return result
}

export function completeReceipt(day:AnnualReport[string]|undefined) {
  return day==='updated'||day==='recent'||day==='exam'
}
type Position = [date:string,group:string,period:number]
export type Diff = [...Position,current:string,api:string,source:'excel'|'manual'|'exam',selectable:boolean]
export type Decision = [...Position,choice:'keep'|'api']
export type Edit = [...Position,subject:string]
export type PublicationChange = [...Position,before:string,after:string]
export type HeldDays = Record<string, 'empty'|'kept'|'failed'>
export type Desk = {
  version:number; token:string; fetchedAt:string|null; refreshStatus:Refresh
  publishedAt:string|null; published:Span[]; approvedCount:number; subjects:string[]; changes:Diff[]
  publicationChanges?:PublicationChange[]
  sourceComparison?:SourceComparison
  restorable?:Edit[]
  unknownSlots?:Position[]
  olderSources?:[...Position,previous:string,incoming:string|null][]
  apiSlots?:Edit[]
  receiptDays?:AnnualReport
  heldDays?:HeldDays
}

// 누락일은 이전 원본을 볼 수 있지만, 이번 선택과 시수 변동 가정에는 함께 섞지 않는다.
export function reviewableDesk(desk:Desk,annual?:AnnualReport):Desk {
  const held={...desk.heldDays}
  for(const [day,state] of Object.entries(desk.receiptDays??annual??{})){
    if(state==='empty'||state==='kept'||state==='failed')held[day]=state
  }
  const changes=desk.changes.map((row):Diff=>{
    if(!row[6]||(!held[row[0]]&&row[4]))return row
    return [row[0],row[1],row[2],row[3],row[4],row[5],false]
  })
  return {...desk,changes,heldDays:held}
}

export const keyAt=([date,group,p]:[...Position,...unknown[]])=>[date,group,p].join('/')
const natural=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0
const label=(v:unknown):v is string=>typeof v==='string'&&v.length<=200&&v.trim()===v&&!/[\x00-\x1f\x7f]/u.test(v)
function stamp(v:unknown) {
  if(v===null)return null
  if(typeof v!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(v)||!Number.isFinite(Date.parse(v)))return fail()
  iso(v.slice(0,10))
  return v
}
function scoped(raw:unknown,member:Scope,year:number) {
  const data=record(raw)
  if(data.schoolId!==member.schoolId||data.memberId!==member.id||data.year!==year||!natural(data.version))return fail()
  return data as Record<string,unknown>&{version:number}
}

// 요청한 기간은 최신 조회에만 적용한다. 검토할 차이는 학년도 전체를 돌려받는다.
export function readDesk(raw:unknown,member:Scope,year:number,span:Span):Desk {
  const r=scoped(raw,member,year), term=termFor(year)
  const status=r.refreshStatus
  if(r.contract!=='desk.v1'||r.from!==span.from||r.to!==span.to||!validSpan(span,term)||
    typeof r.token!=='string'||!/^[a-f0-9]{64}$/.test(r.token)||
    typeof status!=='string'||!['none','updated','recent','empty','kept'].includes(status)||
    !natural(r.approvedCount)||!Array.isArray(r.published)||r.published.length>366||
    !Array.isArray(r.changes)||r.changes.length>100000||
    !Array.isArray(r.subjects)||!r.subjects.length||r.subjects.length>1000)return fail()
  const subjects=r.subjects.map((s:unknown)=>label(s)&&s?s:fail())
  if(new Set(subjects).size!==subjects.length)return fail()
  const published=r.published.map((item:unknown)=>{
    if(!Array.isArray(item)||item.length!==2)return fail()
    const period={from:iso(item[0]),to:iso(item[1])}
    if(!validSpan(period,term))return fail()
    return period
  })
  const seen=new Set<string>()
  const changes:Diff[]=r.changes.map((row:unknown)=>{
    if(!Array.isArray(row)||row.length!==7)return fail()
    const [day,group,p,current,api,source,selectable]=row
    if(!validDate(day,term)||typeof group!=='string'||!/^[1-9]\d?-[1-9]\d?$/.test(group)||
      !natural(p)||p<1||p>20||!label(current)||!label(api)||current===api||
      (source!=='manual'&&source!=='excel'&&source!=='exam')||typeof selectable!=='boolean'||
      source==='exam'&&selectable)return fail()
    const key=keyAt([day,group,p])
    if(seen.has(key))return fail()
    seen.add(key)
    return [day,group,p,current,api,source,selectable]
  })
  let publicationChanges:PublicationChange[]|undefined
  if(r.publicationChanges!==undefined){
    if(!Array.isArray(r.publicationChanges)||r.publicationChanges.length>100000)return fail()
    const released=new Set<string>()
    publicationChanges=r.publicationChanges.map((row:unknown)=>{
      if(!Array.isArray(row)||row.length!==5)return fail()
      const [day,c,p,before,after]=row
      if(!validDate(day,term)||!published.some(period=>contains(period,day))||
         typeof c!=='string'||!/^[1-9]\d?-[1-9]\d?$/.test(c)||!natural(p)||p<1||p>20||
         !label(before)||!label(after)||before===after)return fail()
      const key=keyAt([day,c,p])
      if(released.has(key))return fail()
      released.add(key)
      return [day,c,p,before,after]
    })
  }
  const comparison=r.sourceComparison===undefined?undefined:readSourceComparison(r.sourceComparison,year,changes)
  // 일부 반만 온 날, 실패한 날의 수업을 기존 수신본으로 채워 최신 자료처럼 비교하지 않는다.
  let receiptDays:AnnualReport|undefined,apiSlots:Edit[]|undefined
  if(r.receiptDays!==undefined||r.apiSlots!==undefined){
    if(status==='none'||!validSpan(span,term,refreshDays)||!Array.isArray(r.apiSlots)||r.apiSlots.length>100000)return fail()
    const days=readReceiptDays(r.receiptDays,span), keys=new Set<string>(), received=new Set<string>()
    apiSlots=r.apiSlots.map((row:unknown)=>{
      if(!Array.isArray(row)||row.length!==4)return fail()
      const [d,c,p,subject]=row
      if(!validDate(d,span)||!completeReceipt(days[d])||!comparison?.received[d]||
        typeof c!=='string'||!/^[1-9]\d?-[1-9]\d?$/.test(c)||!natural(p)||p<1||p>20||!label(subject)||!subject)return fail()
      const id=keyAt([d,c,p])
      if(keys.has(id))return fail()
      keys.add(id);received.add(d)
      return [d,c,p,subject]
    })
    if(Object.keys(days).some(d=>completeReceipt(days[d])&&!received.has(d)))return fail()
    receiptDays=days
  }
  const heldDays:HeldDays={}
  if(r.heldDays!==undefined){
    for(const [day,reason] of Object.entries(record(r.heldDays))){
      if(!validDate(day,term)||completeReceipt(receiptDays?.[day])||
        (reason!=='kept'&&reason!=='failed'&&reason!=='empty'))return fail()
      heldDays[day]=reason
    }
  }
  function checkedSlots(value:unknown, restore:boolean) {
    if(value===undefined)return []
    if(!Array.isArray(value)||value.length>366*classNames.length*20)return fail()
    const unique=new Set<string>()
    return value.map((item:unknown)=>{
      if(!Array.isArray(item)||item.length!==(restore?4:3))return fail()
      const [d,c,p,s]=item
      if(!validDate(d,restore?term:span)||!classNames.includes(c)||!natural(p)||!p||p>20||
        (restore?!subjects.includes(s):receiptDays?.[d]!=='failed'))return fail()
      const key=keyAt([d,c,p])
      if(unique.has(key))return fail()
      unique.add(key)
      return item
    })
  }
  const restorable=checkedSlots(r.restorable,true) as Edit[]
  const unknownSlots=checkedSlots(r.unknownSlots,false) as Position[]
  const olderSources:NonNullable<Desk['olderSources']>=[]
  if(r.olderSources!==undefined){
    if(!Array.isArray(r.olderSources)||r.olderSources.length>366*classNames.length*20)return fail()
    const unique=new Set<string>()
    for(const item of r.olderSources){
      if(!Array.isArray(item)||item.length!==5)return fail()
      const [d,c,p,previous,incoming]=item
      if(!validDate(d,term)||!heldDays[d]||!classNames.includes(c)||!natural(p)||p<1||p>20||
        iso(previous)!==previous||incoming!==null&&(iso(incoming)!==incoming||incoming>=previous))return fail()
      const key=keyAt([d,c,p])
      if(unique.has(key))return fail()
      unique.add(key)
      olderSources.push([d,c,p,previous,incoming])
    }
  }
  return {...(olderSources.length&&{olderSources}),...(restorable.length&&{restorable}),...(unknownSlots.length&&{unknownSlots}),
    token:r.token,version:r.version,fetchedAt:stamp(r.fetchedAt),refreshStatus:status as Refresh,
    ...(r.heldDays!==undefined&&{heldDays}),
    ...(receiptDays&&{receiptDays,apiSlots}),
    ...(comparison&&{sourceComparison:comparison}),
    publishedAt:stamp(r.publishedAt),approvedCount:r.approvedCount,published,subjects,changes,publicationChanges}
}

// 기존 공개일의 모든 반에 명시적 휴업이 있어야 하루만 정정할 수 있다.
export function holidayCorrection(rows:HoursRow[],published:Span[],span:Span) {
  if(span.from!==span.to||!published.some(item=>contains(item,span.from)))return false
  const selected=rows.filter(r=>r[0]===span.from&&r[6]!=='학기 경계')
  const groups=new Set(selected.map(r=>r[2]))
  return groups.size===classNames.length&&classNames.every(c=>groups.has(c))&&
    selected.every(r=>r[6]==='휴업·방학'&&!!r[4]&&!r[5])
}

// 빈칸 복구·삭제를 과목 변경과 분리한다. 구버전의 미제공은 차이 없음으로 간주하지 않는다.
export function publicationDelta(changes:PublicationChange[]|undefined,span:Span) {
  if(!changes)return
  const rows=changes.filter(([day])=>contains(span,day))
  let added=0, cleared=0
  for(const row of rows){
    if(!row[3])added++
    if(!row[4])cleared++
  }
  return {rows,added,cleared,changed:rows.length-added-cleared}
}

const reasons = ['승인 보강','운영표','취소','이동 전','이동 범위','중복 배치','교과 미확인','중복 승인'] as const
export type PublicationConflict = [...Position, current:string, actual:string, reason:typeof reasons[number]]
const examReasons=['고사 과목 미확인','운영 취소','중복 배치','교과 미확인','교과 차이'] as const
const releaseReasons=['첫 공개 누락','하루 누락','휴업 혼재','휴업 정정','운영 미확인','전교 휴업 미확인'] as const
type ExamIssue=[...Position,exam:string,actual:string,reason:typeof examReasons[number]]
type ReleaseDay=[date:string,group:string,previous:number,reason:typeof releaseReasons[number]]
export function readPublicationCheck(raw:unknown,member:Scope,year:number,version:number,span:Span) {
  const r=scoped(raw,member,year)
  if(r.contract!=='desk.publication-check.v1'||r.version!==version||r.from!==span.from||r.to!==span.to||
    !validSpan(span,termFor(year))||!natural(r.matched)||!natural(r.unlinked)||!natural(r.unmatched)||!natural(r.superseded)||
    !Array.isArray(r.conflicts)||r.conflicts.length>100000||!Array.isArray(r.exams)||r.exams.length>100000||
    !Array.isArray(r.releaseDays)||r.releaseDays.length>366*classNames.length)return fail()
  const seen=new Set<string>()
  const conflicts:PublicationConflict[]=r.conflicts.map((row:unknown)=>{
    if(!Array.isArray(row)||row.length!==6||!validDate(row[0],span)||!label(row[1])||!/^[1-9]\d?-[1-9]\d?$/.test(row[1])||
      !natural(row[2])||!row[2]||row[2]>20||!label(row[3])||!label(row[4])||!reasons.includes(row[5]))return fail()
    if(row[5]==='이동 범위'&&(!validDate(row[4],termFor(year))||validDate(row[4],span)))return fail()
    if(row[5]==='이동 전'&&(!row[3]||row[4]!==''))return fail()
    const key=keyAt([row[0],row[1],row[2]])
    if(seen.has(key))return fail()
    seen.add(key)
    return row as PublicationConflict
  })
  // 고사와 보강 충돌이 한 칸에 함께 있을 수도 있다. 항목별 중복만 차단한다.
  seen.clear()
  const exams:ExamIssue[]=r.exams.map((row:unknown)=>{
    if(!Array.isArray(row)||row.length!==6||!validDate(row[0],span)||!classNames.includes(row[1])||
      !natural(row[2])||!row[2]||row[2]>20||!label(row[3])||!row[3]||!label(row[4])||
      !examReasons.includes(row[5])||!!row[4] !== (row[5]==='교과 차이'))return fail()
    const key=keyAt([row[0],row[1],row[2]])
    if(seen.has(key))return fail()
    seen.add(key)
    return row as ExamIssue
  })
  seen.clear()
  const releaseDays:ReleaseDay[]=r.releaseDays.map((row:unknown)=>{
    if(!Array.isArray(row)||row.length!==4||!validDate(row[0],span)||!classNames.includes(row[1])||
      !natural(row[2])||row[2]>20||(row[3]==='첫 공개 누락'?row[2]!==0:!row[2]&&row[3]!=='휴업 혼재')||!releaseReasons.includes(row[3]))return fail()
    const key=row[0]+'/'+row[1]
    if(seen.has(key))return fail()
    seen.add(key)
    return row as ReleaseDay
  })
  const reduced=r.shortDays===undefined?[]:r.shortDays
  if(!Array.isArray(reduced)||reduced.length>366*classNames.length)return fail()
  const shortDays:[string,string,number[]][]=reduced.map((item:unknown)=>{
    if(!Array.isArray(item)||item.length!==3||!validDate(item[0],span)||!classNames.includes(item[1]))return fail()
    const [d,c,periods]=item
    if(!Array.isArray(periods)||!periods.length||periods.length>20||
      periods.some((n,i)=>!natural(n)||n<1||n>20||(i>0&&periods[i-1]>=n)))return fail()
    const key=d+'/'+c
    if(seen.has(key))return fail()
    seen.add(key)
    return [d,c,periods]
  })
  const blockedDays=releaseDays.filter(row=>row[3]!=='휴업 정정').length
  const token=r.reviewToken
  if(conflicts.length||blockedDays?token!==null:typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token))return fail()
  return {conflicts,exams,releaseDays,shortDays,blockedDays,token:typeof token==='string'?token:null,matched:r.matched,unlinked:r.unlinked,unmatched:r.unmatched,
    superseded:r.superseded,gaps:!!(r.unlinked||r.unmatched||r.superseded)}
}
export type PublicationCheck=ReturnType<typeof readPublicationCheck>

export function releaseWarning(raw:unknown) {
  const r=record(raw)
  if(r.releaseCheck===undefined)return ''
  if(r.action!=='publish'||(r.releaseCheck!=='changed'&&r.releaseCheck!=='unchecked'))return fail()
  return (r.releaseCheck==='changed'?'공개 직후 운영표나 승인 내역이 달라졌습니다.':'공개 직후 운영표와의 대조를 완료하지 못했습니다.')+
    ' 공개본은 저장됐습니다. 새 시간표에서 ‘교환·공개본 점검’으로 확인하세요.'
}

export function verifyDeskReceipt(raw:unknown,member:Scope,year:number,version:number,action:'apply'|'apply_batch'|'publish'){
  const r=scoped(raw,member,year)
  if(r.contract!=='desk.receipt.v1'||r.action!==action||r.version!==version+1||!natural(r.count))return fail()
  releaseWarning(r)
  return r.count
}

export type Choice = 'keep'|'api'
export type ChangeView = [...Position,before:string,after:string,note:string]
export type Correction = {decisions:Decision[];edits:Edit[];rows:ChangeView[]}
export const maxChoices=1000
export function selectedChanges(diffs:Diff[],selected:Map<string,Choice>):Correction {
  const decisions:Decision[]=[], rows:ChangeView[]=[]
  for(const row of diffs) {
    const choice=selected.get(keyAt(row))
    if(!choice)continue
    const [day,c,p,current,api,source,allowed]=row
    if(choice==='api'&&(!allowed||source==='exam'))return fail()
    decisions.push([day,c,p,choice])
    rows.push([day,c,p,current,choice==='api'?api:current,
      choice==='api'?'나이스 반영':source==='exam'?'고사 보호':source==='excel'?'엑셀 유지':'관리실 유지'])
  }
  if(decisions.length!==selected.size||decisions.length>maxChoices)return fail()
  return {decisions,edits:[],rows}
}

const protectedSlot=(r?:HoursRow)=>!!r&&r[6]!=='수업·활동'
export function editPlan(rows:HoursRow[],subjects:string[],intent:DeskIntent,term:Span,periods:number,restorable:Edit[]=[]):Correction|string {
  const {date,group,period:p,action,subject,otherDate,otherPeriod:q}=intent
  if(!group||(!rows.some(r=>r[2]===group)&&!restorable.some(r=>r[1]===group))||!validDate(date,term)||!natural(p)||!p||p>periods)
    return '학급과 변경할 교시를 선택해 주세요.'
  const sameDay=(d:string)=>rows.filter(r=>r[0]===d&&r[2]===group)
  const blocked=(d:string)=>sameDay(d).some(r=>r[6]==='휴업·방학')||!sameDay(d).some(r=>r[6]==='수업·활동')
  const find=(d:string,hour:number)=>sameDay(d).find(r=>r[3]===hour)
  if(blocked(date)){
    const original=restorable.find(([d,c,n])=>d===date&&c===group&&n===p)
    if(!original||action!=='change'||find(date,p)||sameDay(date).some(r=>r[6]==='휴업·방학'||r[6]==='학기 경계'))
      return '정규 수업이 있는 날을 선택해 주세요.'
    if(!subject||original[3]!==subject||!subjects.includes(subject))return '비운 마지막 수업은 기존 과목인 '+original[3]+'만 복원할 수 있습니다.'
    return {decisions:[],edits:[[date,group,p,subject]],rows:[[date,group,p,'',subject,'원본 복원']]}
  }
  const first=find(date,p), current=first?.[4]??''
  if(protectedSlot(first))return '고사·휴업·행사 교시는 편집할 수 없습니다.'
  if(action==='swap'){
    if(!current)return '교환할 첫 수업을 선택해 주세요.'
    if(!validDate(otherDate,term)||!natural(q)||!q||q>periods)return '맞바꿀 수업을 선택해 주세요.'
    const second=find(otherDate,q)
    if(blocked(otherDate)||!second||protectedSlot(second))return '맞바꿀 수업은 정규 수업 중에서 선택해 주세요.'
    const next=second[4]
    if(!(subjects.includes(next)&&subjects.includes(current)))return '교환할 수 없는 과목입니다.'
    if(next===current)return '서로 다른 과목을 선택해 주세요.'
    return {decisions:[],edits:[[date,group,p,next],[otherDate,group,q,current]],
      rows:[[date,group,p,current,next,'교환'],[otherDate,group,q,next,current,'교환']]}
  }
  if(subject===undefined||(!subjects.includes(subject)&&subject!==''))return '변경할 과목을 선택해 주세요.'
  if(action==='makeup'&&!subject)return '보강할 과목을 선택해 주세요.'
  if(subject===current)return '다른 과목을 선택해 주세요.'
  return {decisions:[],edits:[[date,group,p,subject]],
    rows:[[date,group,p,current,subject,!subject?'수업 비우기':action==='makeup'?'보강':'과목 변경']]}
}
