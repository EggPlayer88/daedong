import type { Membership } from '../../contracts'
import { fail, iso, record } from '../../neis/contracts'
import { type Curriculum, type CurriculumRow } from './curriculum'
import { coverage, matchesRegister, readAssignments, timestamp, type StaffPreview } from './internal'
import { keyOf, type Register } from './register'
import { termFor } from './desk'
import type { MakeupPick } from './makeup-plan'

export type SharedTarget = [group:string, subject:string, first:number, second:number]
export type SharedChange = {section:'targets';value:SharedTarget[]} | {section:'staff';value:string[]} | {section:'plan';value:MakeupPick[]}
export type SharedState = {
  version:number; deskVersion:number; targets:SharedTarget[]; plan:MakeupPick[]; staff:StaffPreview|null
  planCurrent:boolean; staffCurrent:boolean
  history:{version:number;section:SharedChange['section'];count:number;at:string;mine:boolean}[]
}
export function emptyShared(deskVersion:number):SharedState {
  return {version:0,deskVersion,targets:[],plan:[],staff:null,planCurrent:true,staffCurrent:true,history:[]}
}
const natural=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>=0
const weekly=(n:unknown):n is number=>natural(n)&&n<=40
const label=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=200&&s.trim()===s&&!/[\x00-\x1f\x7f]/u.test(s)

export function sharedCurriculum(c:Curriculum|undefined,targets?:SharedTarget[]): Curriculum|undefined {
  if(!c||!targets?.length)return c
  if(!c.termWeeks)return fail()
  const classTargets=new Map<string,CurriculumRow>()
  for(const [group,subject,firstWeekly,weekly] of targets){
    const grade=Number(group.split('-')[0]),key=keyOf(group,subject)
    if(!c.rows.some(row=>row.grade===grade&&row.subject===subject)||classTargets.has(key)||
        !Number.isSafeInteger(firstWeekly)||!Number.isSafeInteger(weekly))return fail()
    classTargets.set(key,{grade,subject,firstWeekly,weekly,annual:(firstWeekly+weekly)*c.termWeeks})
  }
  return {...c,classTargets}
}

// 학교·학년도·시간표 판을 전부 확인한 경우에만 공동 자료를 계산에 사용한다.
export function readShared(input:unknown,member:Pick<Membership,'schoolId'|'id'>,register:Register): SharedState {
  const raw=record(input)
  if(!register.internal?.canConfirm||!register.desk||raw.contract!=='desk.shared.v1'||raw.schoolId!==member.schoolId||
    raw.memberId!==member.id||raw.year!==register.year||raw.deskVersion!==register.internal.version||
    !natural(raw.version)||!Array.isArray(raw.targets)||raw.targets.length>10000||
    !Array.isArray(raw.plan)||raw.plan.length>500||!Array.isArray(raw.history)||raw.history.length>20||
    typeof raw.staffCurrent!=='boolean'||typeof raw.planCurrent!=='boolean')return fail()
  const groups=new Set(register.rows.map(r=>r[2]))
  const targets=raw.targets.map((t):SharedTarget=>{
    if(!Array.isArray(t)||t.length!==4||!groups.has(t[0])||!label(t[1])||!weekly(t[2])||!weekly(t[3]))return fail()
    return [t[0],t[1],t[2],t[3]]
  })
  sharedCurriculum(register.curriculum,targets)
  const period=termFor(register.year), seen=new Set<string>()
  const plan=raw.plan.map((x):MakeupPick=>{
    const p=record(x),date=iso(p.date),group=p.className
    if(typeof group!=='string'||!groups.has(group)||date<period.from||date>period.to||
      !natural(p.period)||p.period<1||p.period>20||!label(p.from)||!label(p.to)||p.from===p.to)return fail()
    const key=[group,date,p.period].join('/')
    if(seen.has(key))return fail()
    seen.add(key)
    return {date,className:group,period:p.period,from:p.from,to:p.to}
  })
  const history=raw.history.map((v,i):SharedState['history'][number]=>{
    const h=record(v)
    if(!natural(h.version)||h.version!==(raw.version as number)-i||!h.version||!natural(h.count)||
      typeof h.section!=='string'||!['staff','targets','plan'].includes(h.section)||typeof h.mine!=='boolean')return fail()
    return {version:h.version,section:h.section as SharedChange['section'],count:h.count,at:timestamp(h.at),mine:h.mine}
  })
  if(!raw.version&&(targets.length||plan.length||raw.staff!==null||history.length)||raw.version&&!history.length)return fail()
  let staff:StaffPreview|null=null
  if(raw.staff!==null){
    const s=record(raw.staff),ranges=coverage(s.ranges,register.year)
    if(!raw.staffCurrent||s.version!==raw.deskVersion)return fail()
    staff={version:s.version,ranges,rows:readAssignments(s.rows,ranges)}
    if(!matchesRegister(staff,register.rows,register.internal))return fail()
  }
  return {version:raw.version,deskVersion:raw.deskVersion,plan,targets,staff,history,staffCurrent:raw.staffCurrent,planCurrent:raw.planCurrent}
}
