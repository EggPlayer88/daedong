import type { Snapshot, SavedPlan } from '../../teacher-roster/contracts'
import type { Register } from './register'
import type { StaffPreview } from './internal'
import type { Ledger, Span } from './operation-ledger'
import type { RosterOperatingInput } from '../roster-bridge-contracts'
import { addDays } from '../../neis/contracts'
import { termFor } from './desk'
import { subjectKey } from './subject-aliases'
import { slotKey } from './comparison'

export function monthsIn(register:Register) {
  const result:Span[]=[]
  let from=termFor(register.year).from
  while(from<=register.coverageEnd){
    const last=new Date(Date.UTC(+from.slice(0,4),+from.slice(5,7),0)).toISOString().slice(0,10)
    result.push({from,to:last<register.coverageEnd?last:register.coverageEnd})
    from=addDays(last,1)
  }
  return result
}
export function daysIn(span:Span){
  const days:string[]=[]
  for(let d=span.from;d<=span.to;d=addDays(d,1))days.push(d)
  return days
}
export type Readiness={
  date:string; lessons:number; linked:number; notes:string[]
  input?:RosterOperatingInput; title?:string; staffChecked:number; saved?:boolean
}
const covers=(span:{from:string;until:string|null},d:string)=>span.from<=d&&(!span.until||d<span.until)
const compact=(s:string)=>s.normalize('NFC').replace(/\s/g,'')

// TR2는 하루에도 기본표 전체를 연결한다. 다른 반·교시의 충돌까지 모두 대조하고 부분 연결은 제안하지 않는다.
function checkPlan(date:string,saved:SavedPlan,roster:Snapshot,rows:Register['rows'],staff:Map<string,StaffPreview['rows'][number]>,out:Readiness){
  const {plan,version}=saved, {notes}=out
  const people=new Map(roster.members.map(m=>[m.id,m]))
  const linked=new Set<string>()
  const missing=plan.teachers.filter(t=>{
    const links=roster.links.filter(l=>l.teacherId===t.id&&covers(l,date))
    const member=links.length===1?people.get(links[0].memberId):undefined
    if(t.kind!=='person'||!member||!covers(member,date)||linked.has(member.id))return true
    linked.add(member.id)
    return false
  })
  if(missing.length)notes.push('담당 연결 확인 '+missing.length+'명 · '+missing.map(t=>t.name).join(', '))
  const day=new Date(date+'T00:00:00Z').getUTCDay()||7
  const courses=new Map(plan.courses.map(c=>[c.id,c]))
  const classes=new Map(plan.classes.map(c=>[c.id,c.grade+'-'+c.number]))
  const teachers=new Map(plan.teachers.map(t=>[t.id,t.name]))
  const slots=new Map(plan.slots.filter(s=>s.day===day).map(s=>[s.id,s.period]))
  const expected=new Map(rows.map(row=>[slotKey(date,row[2],row[3]),row]))
  for(const lesson of plan.lessons){
    const period=slots.get(lesson.slotId)
    if(period===undefined)continue
    const course=courses.get(lesson.courseId)!, group=classes.get(course.classId)!
    const key=slotKey(date,group,period), r=expected.get(key), prefix=group+'반 '+period+'교시 · '
    if(!r||r[6]!=='수업·활동'||!r[5]||subjectKey(r[5])!==subjectKey(course.subject)){
      notes.push(prefix+'기본표 '+course.subject+' / 학급표 '+(r?.[5]||r?.[4]||'빈칸'))
    }else{
      const assignment=staff.get(key)
      if(assignment){
        const [, , ,subject,names]=assignment
        const teacher=compact(teachers.get(course.teacherId)!)
        if(subject!==r[5]||names.length!==1||compact(names[0])!==teacher||
           plan.teachers.filter(t=>compact(t.name)===teacher).length!==1)notes.push(prefix+'엑셀 담당 확인')
        else out.staffChecked++
      }
    }
    expected.delete(key)
  }
  for(const [, ,group,p, ,name,kind] of expected.values()){
    if(name||kind==='고사')notes.push(group+'반 '+p+'교시 · 기본표 없음 / 학급표 '+(name||kind))
  }
  if(!notes.length){
    out.input={planId:plan.id,planVersion:version,from:date,until:addDays(date,1)}
    out.title=plan.title
  }
}

export function checkMonth(span:Span,today:string,register:Register,roster:Snapshot,ledger:Ledger,staff?:StaffPreview,savedDays?:ReadonlySet<string>) {
  const schedule=new Map<string,Register['rows']>()
  for(const r of register.rows){
    if(r[0]<span.from||r[0]>span.to||r[6]==='학기 경계')continue
    const rows=schedule.get(r[0])??[]
    rows.push(r);schedule.set(r[0],rows)
  }
  const allocations=new Map((staff?.version===register.internal?.version?staff?.rows??[]:[])
    .map(r=>[slotKey(r[0],r[1],r[2]),r] as const))
  return daysIn(span).map(date=>{
    const rows=schedule.get(date)??[]
    const slots=ledger.slots.filter(r=>r.date===date)
    const linked=slots.filter(r=>r.state==='일치').length
    const lessons=rows.filter(r=>r[6]==='수업·활동').length
    const notes:string[]=[], out:Readiness={date,lessons,linked,notes,staffChecked:0}
    if(ledger.gaps.some(r=>r.date===date))notes.push('운영 학급·교시 확인')
    for(const r of slots){
      if(!['일치','운영 미확인','고사 인정'].includes(r.state))notes.push(r.group+'반 '+r.period+'교시 · '+r.state)
    }
    if(linked&&linked<lessons)notes.push('운영 수업 일부 연결')
    if(!linked&&date>=today&&savedDays?.has(date)){
      out.saved=true
      notes.unshift('저장한 날짜별 수업안에서 담당을 확인하세요.')
    }
    if(date<today||notes.length||!lessons||linked)return out
    if(rows.some(r=>r[6]!=='수업·활동'))notes.push('고사·행사·휴업 포함')
    const plans=roster.plans.filter(({state,plan})=>state==='published'&&covers(plan,date)&&
      roster.terms.some(t=>t.id===plan.termId&&covers(t,date)))
    if(plans.length!==1)notes.push(plans.length?'확정 기본표 중복':'확정 기본표 기간 밖')
    else checkPlan(date,plans[0],roster,rows,allocations,out)
    return out
  })
}
