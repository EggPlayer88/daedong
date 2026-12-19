import { isTimetableInternalId } from '../display-labels'
import { timetableWeekStart } from '../operations-calendar'
import type { HoursReport } from './analysis'
import { dailyLoad, weeklyCounts } from './agent-swap'
import { replacementInput, type AvailabilityCheck } from './availability'
import type { AvailabilitySource } from './availability-source'
import { editPlan, keyAt, termFor, type Correction, type Desk, type DeskIntent } from './desk'
import { editImpact, rawSubject } from './edit-impact'
import type { MakeupPick } from './makeup-plan'
import type { Register } from './register'
import { subjectKey } from './subject-aliases'
import { maxWeekSteps, type WeekState } from './weekly-edits'

const stale = '시간표가 달라졌습니다. 편집할 수업을 다시 확인해 주세요.'
type Proposal = {plan:Correction; picks:MakeupPick[]; handoff:DeskIntent; makeup:boolean}

// 대화에서 넘어온 과목명과 교시만 사용한다. 공개·삭제·교환을 과목 변경으로 대체하지 않는다.
export function prepareAgentEdit(intents:DeskIntent[], register:Register, report:HoursReport, subjects?:string[]):Proposal|string {
  if (!Array.isArray(intents)||!intents.length||intents.length>maxWeekSteps) return '편집할 교시 수를 확인해 주세요.'
  const {rows,year,internal}=register
  if (!Array.isArray(rows)||year!==report.year||internal&&!internal.canConfirm) return stale
  const allowed=subjects??[...new Set(report.items.map(i=>i.subject))]
  const periods=rows.reduce((max,r)=>Math.max(max,r[3]),1), term=termFor(year)
  const group=intents[0]?.group
  const plan:Correction={decisions:[],edits:[],rows:[]}
  const seen=new Set<string>()
  for(const intent of intents){
    if(intent?.tab!=='edit'||intent.action!=='change'&&intent.action!=='makeup'||!intent.subject||
      !rawSubject.get(intent.subject)||intent.otherDate||intent.otherPeriod||intent.agentEdits)return '변경할 교시와 새 과목을 확인해 주세요.'
    if(intent.group!==group)return '한 학급씩 편집해 주세요.'
    const part=editPlan(rows,allowed,intent,term,periods)
    if(typeof part==='string')return part
    const key=keyAt(part.edits[0])
    if(register.beforeApproval?.has(key))return '이미 승인한 교과 변경이 있습니다. 원본과 먼저 대조하세요.'
    if(seen.has(key))return '같은 교시가 여러 번 나옵니다. 바꿀 과목을 하나만 지정해 주세요.'
    seen.add(key)
    plan.edits.push(...part.edits)
    plan.rows.push(...part.rows)
  }
  const impact=editImpact(report,rows,plan)
  if(impact.error||!impact.picks||impact.matched)return impact.error||stale
  const [date,which,period,subject]=plan.edits[0]
  const handoff:DeskIntent={tab:'edit',action:intents[0].action,date,group:which,period,subject}
  if(intents.length>1){
    if(!internal)return stale
    return {plan,picks:impact.picks,makeup:intents.every(i=>i.action==='makeup'),
      handoff:{tab:'week',group:which,date,agentEdits:{version:internal.version,edits:plan.edits}}}
  }
  return {plan,picks:impact.picks,makeup:intents[0].action==='makeup',handoff}
}

// 관리실은 새로 조회한 판·과목 목록으로 전부 재검사한다. 일부만 올리거나 첫 교시로 축소하지 않는다.
export function agentWeek(initial:DeskIntent,register:Register,report:HoursReport,desk:Desk):WeekState|string {
  const {agentEdits:batch,group, date}=initial
  if(initial.tab!=='week'||!group||!date||!batch||desk.version!==batch.version||batch.version!==register.internal?.version||
    !Array.isArray(batch.edits)||batch.edits.length<2||batch.edits.length>maxWeekSteps||
    batch.edits.some(row=>!Array.isArray(row)||row.length!==4||row[1]!==group)||batch.edits[0][0]!==date)return stale
  const intents=batch.edits.map(([date,group,period,subject]):DeskIntent=>({tab:'edit',action:'change',date,group,period,subject}))
  const verified=prepareAgentEdit(intents,register,report,desk.subjects)
  if(typeof verified==='string')return verified
  if(batch.chain){
    // 각 칸은 직전 칸의 원과목을 받아야 한다. 중간에 바뀐 칸을 다른 과목 변경으로 처리하지 않는다.
    const {rows,edits}=verified.plan
    const week=timetableWeekStart(date)
    const terms=new Map(register.rows.map(r=>[keyAt([r[0],r[2],r[3]]),r[1]]))
    if((rows.length!==3&&rows.length!==4)||verified.picks.length!==rows.length||
      rows.some(([day,,,old],i)=>!old||day<report.today||timetableWeekStart(day)!==week||
        terms.get(keyAt(rows[i]))!==terms.get(keyAt(rows[0]))||old!==rows[(i+1)%rows.length][4]))return stale
    // 서버의 교시별 검증 단위는 유지하고, 화면에서는 연쇄 교환 전체를 함께 되돌린다.
    return {group,day:date,cursor:1,history:[{steps:edits.map(edit=>[edit]),note:'교환'}]}
  }
  return {group,day:date,cursor:intents.length,
    history:verified.plan.edits.map((edit,i)=>({steps:[[edit]],note:verified.plan.rows[i][3]?'과목 변경':'배정'}))}
}

type Load={date:string; name:string; before:number; after:number; weekly?:true}
type Review={lines:string[]; loads:Load[]; blocked:boolean; eligible:boolean; incomplete:boolean}
const label=(date:string,period:number)=>date.slice(5).replace('-','/')+' '+period+'교시'
const teacherName=(name:string|undefined,id:string)=>name&&!isTimetableInternalId(name)&&name!==id?name:'담당 교사'

// 확정 기본표만 있는 날은 그 주의 수업 수를 참고로만 비교한다. 담당이 여러 명이면 합산하지 않는다.
function weeklyPair(report:HoursReport, source:AvailabilitySource, pick:MakeupPick){
  const {date,period,className,from,to}=pick
  const row=report.rows.find(r=>r[0]===date&&r[2]===className&&r[3]===period&&r[5]===from)
  const plan=source.get(date)?.roster.plans[0]
  const info=row&&weeklyCounts(source,row)
  if(!info||!plan||plan.id!==info.plan)return
  const group=plan.classes.find(g=>g.grade+'-'+g.number===className)
  const target=plan.courses.filter(c=>c.classId===group?.id&&subjectKey(c.subject)===subjectKey(to))
  if(target.length!==1)return
  const prior=plan.teachers.find(t=>t.id===info.id)
  const next=plan.teachers.find(t=>t.id===target[0].teacherId)
  if(prior&&next)return {prior,next,counts:info.counts}
}

// 같은 날 한 교사가 주고받는 여러 교시를 합산한다. 동명이인은 이름으로 합치지 않고,
// 확인되지 않은 교시가 끼어 있는 날은 일부만으로 하루 부담을 계산하지 않는다.
export function reviewAgentEdit(today:string,picks:MakeupPick[],source?:AvailabilitySource,check?:AvailabilityCheck,report?:HoursReport):Review {
  const changes=new Map<string,Load>(), incomplete=new Set<string>()
  const lines:string[]=[]
  let blocked=false
  for(const pick of picks){
    const {date,period,from,to}=pick
    const display=label(date,period)
    function unknown(reason:string){
      incomplete.add(date)
      lines.push(display+' · '+reason)
    }
    function count(id:string,name:string,n:number,change:number,weekly?:true){
      const key=date+'/'+id
      const load=changes.get(key)??{date,name:teacherName(name,id),before:n,after:n,...(weekly&&{weekly})}
      load.after+=change
      changes.set(key,load)
    }
    if(date<today||!from||!to){
      unknown(date<today?'지난 수업 정정':'신규 배정 필요')
      continue
    }
    const peers=picks.filter(p=>p!==pick)
    const result=check?.(pick,peers)
    if(result?.status==='conflict'){
      blocked=true
      unknown(result.reason)
      continue
    }
    const day=source?.get(date)
    const input=day&&result?.status==='available'&&replacementInput(day,pick)
    if(!source||!day||!input||!result){
      const weekly=check?.weekly?.(pick,peers)
      const pair=weekly&&source&&report&&weeklyPair(report,source,pick)
      if(pair){
        count(pair.prior.id,pair.prior.name,pair.counts.get(pair.prior.id)!, -1,true)
        count(pair.next.id,pair.next.name,pair.counts.get(pair.next.id)??0,1,true)
        lines.push(display+' · 기본표상 공강 · 운영표 미확인')
      }else unknown(weekly?'기본표상 공강 · 운영표 미확인':result?.reason||'교사·교실 미확인')
      continue
    }
    const before=day.lessons.find(l=>l.id===input.lessonId)?.teachers[0]
    const after=day.basis?.resources.find(r=>r.kind==='teacher'&&r.id===input.teacherId)
    if(!before||!after){unknown('교사 배정 미확인');continue}
    const original=dailyLoad(source,date,before.id), target=dailyLoad(source,date,after.id)
    if(original===undefined||target===undefined){unknown('하루 수업 수 미확인');continue}
    count(before.id,before.name,original,-1)
    count(after.id,after.label,target,1)
    lines.push(display+' · '+result.teacher+' · '+result.room)
  }
  const loads=[...changes.values()].filter(l=>!incomplete.has(l.date))
  return {lines,loads,blocked,incomplete:!!incomplete.size,eligible:!!picks.length&&!incomplete.size&&!blocked&&!loads.some(l=>l.weekly)}
}
