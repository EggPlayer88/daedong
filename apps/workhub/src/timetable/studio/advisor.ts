import type { WorkspaceProps } from '../designer-model'
import hoursBudget from '../../../../main/api/workhub-ai/_assets/hours-budget.json'
import { activeAt } from '../../domain'
import { recoveryScope } from '../../services/recovery-scope'
import { object, exact } from '../../services/service-values'
import { AssistantError, ASSISTANT_ROUTING, askResult, assistantEnvelope, ASSISTANT_LIMITS } from '../../assistant/contracts'
import { createAssistantHttp, type AssistantHttpPort } from '../../assistant/http'
import { iso } from '../../neis/contracts'
import type { HoursReport } from './analysis'
import { keyOf } from './register'
import { simulateMakeup, type MakeupPick } from './makeup-plan'
import type { OptimizerOptions, OptimizerResult } from './optimizer'

export type HoursAccess = Pick<WorkspaceProps,'member'|'connection'>
export type AdvisorBudget = { month:string; limitMicroUsd:number; usedMicroUsd:number; reservedMicroUsd:number }
export type Turn = {question:string; answer:string; conditions?:string}
export const model = ASSISTANT_ROUTING.models.review
export const krwPerUsd = hoursBudget.krwPerUsd
const maxMicroUsd = Math.floor(hoursBudget.maxKrw*1000000/krwPerUsd)
export const invalid = ():never => { throw new AssistantError('INVALID_RESPONSE') }
export const reservation = Math.ceil((ASSISTANT_ROUTING.reserveInputTokens * model.inputMicroUsdPerMtok +
  ASSISTANT_ROUTING.maxOutputTokens * model.outputMicroUsdPerMtok)/1000000)

// 대상은 학급·교과 집계와 조건이 확인된 표본뿐이다. 교사·교실 이름, 원문, 식별자는 담지 않는다.
export function buildQuestion(report:HoursReport, plan:MakeupPick[], preview:OptimizerResult|null|'weekly', custom:boolean,
                              question:string, previous:Turn[], weekly:MakeupPick[]=[]) {
  const sim=simulateMakeup(report,plan)
  // 기본표만 비교한 경우 예시만 보내며 변경 가능 수와 남은 부족 시수는 조정하지 않는다.
  const result=preview&&preview!=='weekly'&&!preview.blocked?preview:null
  const ready=!!result||preview==='weekly'&&!plan.length&&weekly.length>0
  const rows=report.items.map(i=>[i.className,i.subject,i.completed,i.projected,i.target,
    sim.totals.get(keyOf(i.className,i.subject))?.after??i.projected])
  const snapshot={
    today:report.today,cutoff:report.cutoff,coverageEnd:report.coverageEnd,custom,rows,
    preview:{ready,added:result?.added.length??0,remaining:result?.remaining??sim.remaining,
      weeklySamples:ready&&!result?.added.length&&!plan.length
        ?weekly.slice(0,40).map(i=>[i.className,i.date,i.period,i.from,i.to]):[],
      slots:result?result.added.slice(0,40).map(i=>[i.className,i.date,i.period,i.from,i.to]):[]},
    previous:previous.slice(-2).map(t=>[Array.from(t.question).slice(0,800).join(''),
      Array.from([t.answer,t.conditions].filter(Boolean).join('\n')).slice(0,800).join('')]),
  }
  return {requestKey:'hours-v1-'+crypto.randomUUID(),question:question.trim(),snapshot}
}
export type HoursQuestion = ReturnType<typeof buildQuestion>

// 별도 조건 문단은 서버가 구조화 응답을 검증해 생성한다. 자유 답변의 숫자나 명령을 해석해 실행하지 않는다.
export function parseOptions(note:string, report:HoursReport):OptimizerOptions|undefined {
  const [header,...lines]=note.split('\n')
  if (header!=='변경안 조건' || !lines.length) return
  if (lines.length===1 && lines[0]==='전체 학급·교과') return {}
  const result:OptimizerOptions={}, seen=new Set<string>()
  const date=(v:string)=>{
    if(iso(v)<report.today || v>report.coverageEnd) throw Error()
    return v
  }
  const num=(v:string,max:number)=>{
    if(!/^[1-9]\d*$/.test(v)||Number(v)>max) throw Error()
    return Number(v)
  }
  try {
    for(const line of lines){
      const parts=line.split(' · '), [key,v]=parts
      if(parts.length!==2 || seen.has(key) || !v)return
      seen.add(key)
      switch(key){
        case '학급':result.className=v;break
        case '학년':result.grade=num(v,99);break
        case '교과':result.subject=v;break
        case '시작일':result.fromDate=date(v);break
        case '종료일':result.untilDate=date(v);break
        case '제외일':result.excludeDates=v.split(', ').map(date);break
        case '제외 요일':result.excludeWeekdays=v.split(', ').map(s=>num(s,5));break
        case '제외 교시':result.excludePeriods=v.split(', ').map(s=>num(s,20));break
        case '최대 시수':result.limit=num(v,500);break
        default:return
      }
    }
  }catch{return}
  const {className,grade,subject,fromDate,untilDate}=result
  if(className&&grade || fromDate&&untilDate&&fromDate>untilDate)return
  if(!report.items.some(i=>(!className||i.className===className)&&(!grade||i.className.startsWith(grade+'-'))&&
       (!subject||i.subject===subject)))return
  return result
}

export function readBudget(v:unknown):AdvisorBudget {
  if (!object(v))return invalid()
  exact(v,['month','limitMicroUsd','usedMicroUsd','reservedMicroUsd'])
  const b=v as AdvisorBudget
  if(typeof b.month!=='string'||!/^\d{4}-(0[1-9]|1[012])$/.test(b.month)||
     [b.limitMicroUsd,b.usedMicroUsd,b.reservedMicroUsd].some(n=>!Number.isSafeInteger(n)||n<0)||
     !b.limitMicroUsd || b.limitMicroUsd>maxMicroUsd || b.limitMicroUsd<b.usedMicroUsd+b.reservedMicroUsd) return invalid()
  return b
}

export function advisorService({member,connection}:HoursAccess, http:AssistantHttpPort=createAssistantHttp({
  getSession:async()=>(await import('../../connection/legacy-client')).legacyServices.getSession(),
})){
  async function access(){
    const id=await connection.getIdentity()
    const ctx=connection.info(), live=ctx.memberships.find(m=>m.id===member.id)
    if(!id?.approved || id.userId!==member.userId || !live || recoveryScope(live)!==recoveryScope(member) ||
      !activeAt(live,ctx.basisDate)||!ctx.schools.some(s=>s.id===member.schoolId))throw new AssistantError('CANCELLED')
    return JSON.stringify([id.profile?.role,id.profile?.is_active,id.profile?.department_id,[...(id.profile?.extra_permissions??[])].sort()])
  }
  async function send(data:object,writing:boolean){
    const before=await access()
    const req={...data,memberId:member.id}
    if(new TextEncoder().encode(JSON.stringify(req)).byteLength>ASSISTANT_LIMITS.requestBytes)throw new AssistantError('INPUT_TOO_LARGE')
    try {
      const raw=await http.send(req,member.userId,writing)
      return assistantEnvelope(raw,{schoolId:member.schoolId,memberId:member.id})
    }finally{
      if(before!==await access())throw new AssistantError('CANCELLED')
    }
  }
  return {
    budget:async()=>readBudget(await send({action:'hoursBudget'},false)),
    async run(input:HoursQuestion,recover:boolean):Promise<Turn|null>{
      const raw=await send({...input,action:recover?'hoursRecover':'hoursAsk'},!recover)
      const result=askResult(raw,input.requestKey)
      if(result.state==='pending')return null
      if(result.state==='rejected')throw new Rejected(result.code)
      const {thread}=result, [row]=thread.exchanges
      if(thread.mode!=='school'||thread.version!==1||thread.exchanges.length!==1||row.intent!=='school_advice'||
         row.prompt!=='[시수 도우미] '+input.question||row.execution?.model!==model.id||row.execution.quality!=='review'||
         row.execution.reviewOf!==null||row.proposal!==null||row.studentContext!==null||row.segments.length>2||
         row.segments.some(s=>s.citations.length))return invalid()
      return {question:input.question,answer:row.segments[0].text,conditions:row.segments[1]?.text}
    },
  }
}
export class Rejected extends Error {}
