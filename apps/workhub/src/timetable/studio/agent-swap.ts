import { timetableDateOffset, timetableWeekStart } from '../operations-calendar'
import type { HoursReport, HoursRow } from './analysis'
import type { AvailabilitySource } from './availability-source'
import type { Register } from './register'
import type { SwapCheck } from './swap-check'
import { subjectKey } from './subject-aliases'

export type AgentSwapRequest = {date:string;group:string;period:number;otherDate?:string;otherPeriod?:number}
type Pairing = {first:HoursRow; others:HoursRow[]; dates:string[]; exact:boolean} | {error:string}
const slot = (r:HoursRow)=>[r[0],r[2],r[3]].join('/')

// 운영 교환은 같은 주에만 가능하다. 지정한 상대 교시가 없으면 다른 교시로 자동 대체하지 않는다.
export function swapPairing(register:Register, report:HoursReport, request:AgentSwapRequest, mode:'pair'|'chain'='pair'):Pairing {
  try {
    const {date,group,period,otherDate,otherPeriod}=request
    const week=timetableWeekStart(date), end=timetableDateOffset(week,6)
    if(otherDate!==undefined&&timetableWeekStart(otherDate)!==week)return {error:'교환할 두 수업은 같은 주에 있어야 해요.'}
    if(date<report.today||otherDate&&otherDate<report.today)return {error:'지난 수업은 교환할 수 없어요.'}
    const rows=register.rows.filter(r=>r[2]===group&&r[0]>=week&&r[0]<=end)
    const closed=new Set(rows.filter(r=>r[6]==='휴업·방학').map(r=>r[0]))
    const blocked=(r?:HoursRow)=>{
      if(!r)return '해당 교시에 교환할 수업이 없어요.'
      if(closed.has(r[0])||!r[5]||r[6]!=='수업·활동')return '고사·행사·휴업 교시는 교환할 수 없어요.'
      if(register.beforeApproval?.has(slot(r)))return '이미 교과 변경을 승인한 교시예요. 원본을 먼저 확인해 주세요.'
    }
    const first=rows.find(r=>r[0]===date&&r[3]===period)
    const error=blocked(first)
    if(!first||error)return {error:error||'첫 수업을 확인해 주세요.'}
    const exact=otherPeriod!==undefined
    const candidates=rows.filter(r=>exact?r[0]===(otherDate??date)&&r[3]===otherPeriod:!otherDate||r[0]===otherDate)
    if(exact){
      const issue=blocked(candidates[0])
      if(issue)return {error:issue}
      if(slot(first)===slot(candidates[0]))return {error:'서로 다른 두 교시를 지정해 주세요.'}
      if(subjectKey(first[5])===subjectKey(candidates[0][5]))return {error:'다른 과목의 수업을 지정해 주세요.'}
    }
    // 네 교시 순환에서 첫째와 셋째는 같은 과목을 분담할 수 있다. 각 이동의 교과와 전원 중복은 순환 탐색 때 검사한다.
    const others=candidates.filter(r=>!blocked(r)&&r[0]>=report.today&&r[1]===first[1]&&slot(r)!==slot(first)&&
      (mode==='chain'||subjectKey(r[5])!==subjectKey(first[5])))
    if(!others.length)return {error:mode==='chain'?'같은 주에 연쇄 교환할 수업이 없어요.':'같은 주에 맞바꿀 수 있는 다른 과목이 없어요.'}
    const dates=Array.from(new Set([date,...others.map(r=>r[0])])).sort()
    return {first,others,dates,exact}
  } catch {return {error:'교환할 학급과 두 수업의 날짜를 확인해 주세요.'}}
}

// 소속 번호로만 대조한다. 합반은 운영표 1건으로 세며 취소 수업은 제외한다.
export function dailyLoad(source:AvailabilitySource,date:string,memberId:string):number|undefined {
  const day=source.get(date)
  if(!memberId||!day?.complete||day.roster.date!==date||!day.lessons?.length||day.references?.length!==day.lessons.length)return
  const refs=new Map(day.references.map(r=>[r.lessonId,r.version]))
  if(refs.size!==day.lessons.length||day.lessons.some(l=>refs.get(l.id)!==l.version||!l.teachers?.length))return
  return day.lessons.filter(l=>l.state!=='cancelled'&&l.teachers.some(t=>t.id===memberId)).length
}

// 미공개 날짜는 주간표상 같은 명부·슬롯으로 확인된 담당만 참고치로 제시한다.
export function weeklyCounts(source:AvailabilitySource,row:HoursRow){
  return weeklyAssignment(source,row[0],row[2],row[3],row[5])
}

export function weeklyAssignment(source:AvailabilitySource,date:string,className:string,slot:number,subject:string){
  const day=source.get(date)
  if(!day?.weeklyOnly||day.complete||day.lessons.length||day.roster.plans.length!==1)return
  const plan=day.roster.plans[0], weekday=new Date(date+'T00:00:00Z').getUTCDay()||7
  const periods=new Map(plan.slots.filter(s=>s.day===weekday).map(s=>[s.id,s.period]))
  const courses=new Map(plan.courses.map(c=>[c.id,c]))
  const counts=new Map<string,number>()
  const group=plan.classes.find(c=>c.grade+'-'+c.number===className)
  const ids:string[]=[]
  for(const l of plan.lessons){
    const period=periods.get(l.slotId)
    if(!period)continue
    const course=courses.get(l.courseId)
    if(!course)return
    counts.set(course.teacherId,(counts.get(course.teacherId)??0)+1)
    if(period===slot&&course.classId===group?.id&&subjectKey(course.subject)===subjectKey(subject))ids.push(course.teacherId)
  }
  if(ids.length===1)return {id:ids[0],plan:plan.id,counts}
}

function burden(source:AvailabilitySource,rows:HoursRow[],check:SwapCheck){
  const days=[...new Set(rows.map(r=>r[0]))].sort()
  const weekly=rows.map(r=>weeklyCounts(source,r))
  const reference=weekly.every(w=>w&&w.plan===weekly[0]?.plan)
  const ids=rows.map((row,i)=>{
    if(reference)return weekly[i]?.id
    const side=check.sides[i]
    const lesson=source.get(row[0])?.lessons.find(l=>l.id===side?.lessonId&&l.version===side?.version)
    if(lesson?.teachers.length===1)return lesson.teachers[0].id
  })
  const teachers=[]
  for(const id of new Set(ids)){
    if(!id)return
    const values=[]
    for(const date of days){
      const before=reference?weekly[rows.findIndex(r=>r[0]===date)]!.counts.get(id)??0:dailyLoad(source,date,id)
      if(before===undefined)return
      let after=before
      rows.forEach((r,i)=>{
        if(ids[i]===id)after+=Number(rows[1-i][0]===date)-Number(r[0]===date)
      })
      if(after<0)return
      values.push({date,before,after})
    }
    teachers.push({name:check.sides[ids.indexOf(id)].teacher,values})
  }
  const all=teachers.flatMap(t=>t.values)
  return {reference,teachers,before:Math.max(...all.map(v=>v.before)),after:Math.max(...all.map(v=>v.after))}
}

// 교환 가능 여부는 편집기와 동일한 판정을 쓴다. 확인된 후보 안에서만 관련 교사의 하루 최대 수업 수를 비교한다.
export function rankSwaps(pair:Extract<Pairing,{first:HoursRow}>,source:AvailabilitySource,
                          swap:(a:HoursRow,b:HoursRow)=>SwapCheck){
  const choices=pair.others.map(other=>{
    const check=swap(pair.first,other)
    let load:ReturnType<typeof burden>
    if(check.status==='confirmed'||check.status==='reference'){
      try {load=burden(source,[pair.first,other],check)} catch {load=undefined}
    }
    return {other,check,load}
  })
  const order={confirmed:0,reference:1,unknown:2,blocked:3}
  return choices.sort((a,b)=>order[a.check.status]-order[b.check.status]||
    (a.load?.after??Infinity)-(b.load?.after??Infinity)||
    (b.load?.before??0)-(a.load?.before??0)||a.other[0].localeCompare(b.other[0])||a.other[3]-b.other[3])
}
