import { useEffect, useMemo, useRef, useState } from 'react'
import { AssistantError, definiteFailure } from '../../assistant/contracts'
import type { HoursReport } from './analysis'
import type { MakeupPick } from './makeup-plan'
import { advisorService, buildQuestion, model, parseOptions, reservation, krwPerUsd, Rejected, type AdvisorBudget,
  type HoursAccess, type HoursQuestion, type Turn } from './advisor'
import { optimizeMakeup, simulateWeekly, type OptimizerOptions } from './optimizer'
import type { ResourceReview } from './useAvailability'
import type { AgentSource } from './agent'
import type { AgentTurn } from './TimetableAgent'
import { advisorDraft } from './agent-plans'

type Props = HoursAccess & {
  report:HoursReport; resources?:ResourceReview; plan:MakeupPick[]; custom:boolean
  question:string; setQuestion:(v:string)=>void; active:boolean; allowPlan:boolean; referenceOnly:boolean
  onDraft:(options:OptimizerOptions)=>void; onLock:(locked:boolean)=>void; onAccessLost:()=>void
  source?:AgentSource; onCompare?:(turn:AgentTurn)=>void
}
const samples=[
  ['부족 원인','부족 시수가 가장 큰 반과 원인을 검토해 줘.'],
  ['보강안 만들기','교사 공강과 교실 사용 조건을 고려해 부족 시수를 최대한 채울 보강안을 제안해 줘.'],
  ['우선순위','남은 기간에 보강이 어려운 학급과 교과를 우선순위별로 알려 줘.'],
]
const won=(v:number)=>Math.ceil(v*krwPerUsd/1000000).toLocaleString('ko-KR')+'원'
const accessLost=(e:unknown)=>e instanceof AssistantError && ['CANCELLED','FORBIDDEN','INACTIVE_MEMBERSHIP'].includes(e.code)
const statusError=(e:unknown)=> e instanceof AssistantError && e.code==='BUDGET_EXCEEDED'
  ?'학교 또는 시수 도우미의 이용 한도에 도달했습니다. 무료 계산은 계속 쓸 수 있습니다.'
  :e instanceof AssistantError?e.message:'답변 상태를 확인하지 못했습니다.'

// 유료 분석은 명시적으로 요청한 경우만 한 번 보낸다. 실패 후에는 같은 번호의 결과만 조회한다.
export function AdvisorPanel(props:Props){
  const {connection,member,report,resources,plan,question,custom,active,setQuestion,onLock}=props
  const service=useMemo(()=>advisorService({connection,member}),[connection,member.id,member.userId,member.schoolId])
  const [budget,setBudget]=useState<AdvisorBudget>()
  const [failure,setFailure]=useState('')
  const [notice,say]=useState('')
  const [turns,history]=useState<Turn[]>([])
  const [pending,hold]=useState<HoursQuestion>()
  const [busy,setBusy]=useState(false)
  const running=useRef(false), sequence=useRef(0), live=useRef(true)
  useEffect(()=>{live.current=true;return()=>{live.current=false;sequence.current++}},[])
  async function refresh(){
    const n=++sequence.current
    setFailure('');setBudget(undefined)
    try{
      const value=await service.budget()
      if(n===sequence.current)setBudget(value)
    }catch(e){
      if(n===sequence.current)setFailure(accessLost(e)?'현재 계정에는 시수 AI 이용 권한이 없습니다.':'시수 AI 예산을 확인할 수 없습니다. 무료 계산을 이용해 주세요.')
    }
  }
  useEffect(()=>{if(active)void refresh();return()=>{sequence.current++}},[service,active,report.today])
  const room=budget?budget.limitMicroUsd-budget.usedMicroUsd-budget.reservedMicroUsd:0
  const ready=room>=reservation
  const canCompare=props.referenceOnly&&!plan.length&&!!resources&&!resources.busy&&!resources.failed
  async function request(){
    if(running.current || !pending && (!ready || !question.trim()))return
    running.current=true
    setBusy(true);onLock(true);say('')
    let input=pending
    try{
      if(!input){
        const solution=props.allowPlan && resources && !resources.busy && !resources.failed?
          optimizeMakeup(report,plan,resources.check):null
        const weekly=resources&&!plan.length&&(canCompare||solution&&!solution.blocked&&!solution.added.length)
          ?simulateWeekly(report,resources.check):[]
        input=buildQuestion(report,plan,canCompare?'weekly':solution,custom,question,turns,weekly)
      }
      const turn=await service.run(input,!!pending)
      if(!live.current)return
      if(!turn){
        hold(input);say('답변을 아직 확인하지 못했습니다. 이전 요청의 결과만 조회할 수 있습니다.')
      }else{
        hold(undefined);history(prior=>[...prior.slice(-3),turn]);setQuestion('')
      }
    }catch(e){
      if(!live.current)return
      if(accessLost(e)){props.onAccessLost();return}
      if(e instanceof Rejected || definiteFailure(e) && !(pending && e instanceof AssistantError && e.code==='NOT_FOUND')){
        hold(undefined);say(e instanceof Rejected?'답변 생성이 끝나지 않았습니다. 질문을 줄여 다시 시도해 주세요.':statusError(e))
      }else{
        hold(input);say('결과를 확인하지 못했습니다. 같은 번호로 확인해 주세요. 새로 비용을 쓰지 않습니다.')
      }
    }finally{
      running.current=false
      if(live.current){setBusy(false);onLock(false);void refresh()}
    }
  }
  if(!active)return null
  const last=turns.at(-1)
  const options=last?.conditions && parseOptions(last.conditions,report)
  const source=props.source
  const draft=last?.conditions&&source?.canConfirm&&source.current?advisorDraft(source,last.conditions):undefined
  const compare=draft??(options&&source?.canConfirm&&source.current?{
    title:'보강안 비교',text:'',plan:{kind:'makeup' as const,intent:{options,priority:'shortage' as const}},
  }:undefined)
  const waiting=!!resources?.busy
  return <div className="hr-advisor">
    <div className="hr-line">
      <strong>시수 분석 · {model.label} <small>유료</small></strong>
      {budget?<small>{budget.month} · 사용 {won(budget.usedMicroUsd)}{budget.reservedMicroUsd?' · 예약 '+won(budget.reservedMicroUsd):''} / {won(budget.limitMicroUsd)}</small>
       :failure?<button type="button" disabled={busy} onClick={()=>void refresh()}>예산 다시 확인</button>:<small>예산 확인 중…</small>}
    </div>
    {failure&&<small role="alert">{failure}</small>}
    {budget&&!ready&&<small role="status">남은 예산이 요청 1회 최대 예약액보다 적습니다. 무료 계산을 이용해 주세요.</small>}
    {turns.length>1&&<details><summary>앞선 대화 {turns.length-1}건</summary>
      {turns.slice(0,-1).map((t,i)=><div className="ha-turn" key={i}><b>{t.question}</b><p>{t.answer}</p></div>)}</details>}
    {last&&<div className="ha-turn" aria-live="polite">
      <b>{last.question}</b><p>{last.answer}</p>
      {last.conditions&&<div className="hr-line"><p>{last.conditions.replace(/제외 요일 · ([\d, ]+)/g,(_,s:string)=>'제외 요일 · '+s.split(', ').map(d=>' 일월화수목금토'[Number(d)+1]).join(' · '))}</p>
        {options&&<button type="button" className="hr-primary" disabled={(!props.allowPlan&&!canCompare)||busy||!!pending} onClick={()=>props.onDraft(options)}>{props.referenceOnly?'조건대로 참고안 보기':'조건대로 변경안 보기'}</button>}
        {compare&&props.onCompare&&<button type="button" disabled={(!props.allowPlan&&!(options&&canCompare))||busy||!!pending}
          onClick={()=>props.onCompare?.({question:last.question,reply:compare})}>시수·교사 부담 비교</button>}
        {source?.canConfirm&&source.current&&!draft&&last.conditions.startsWith('시간표 초안\n')&&<small>현재 시간표와 초안이 맞지 않습니다. 수업을 다시 확인해 주세요.</small>}
      </div>}
    </div>}
    <form onSubmit={e=>{e.preventDefault();void request()}}>
      <textarea rows={2} aria-label="시수 AI 질문" disabled={busy||!!pending} maxLength={1200} value={question}
        placeholder={last?'추가 조건을 알려 주세요':'예) 2학년 수학은 금요일과 1교시를 피해 보강할 수 있어?'}
        onChange={e=>setQuestion(e.target.value)}/>
      <button type="submit" className="hr-primary" disabled={busy||!pending&&(!ready||!question.trim()||waiting)}>
        {busy?'확인 중…':pending?'이전 답변 확인':model.label+' 분석 요청'}</button>
    </form>
    {notice&&<small role="status">{notice}</small>}
    {waiting&&<small role="status">교사 공강과 교실 사용 조건을 확인하고 있습니다.</small>}
    {!turns.length&&!pending&&!question.trim()&&<div className="hr-examples">{samples.map(([label,text])=>
      <button type="button" key={label} disabled={busy} onClick={()=>setQuestion(text)}>{label}</button>)}</div>}
    <div className="hr-line">
      <small>질문·학급별 시수·변경안 예시·최근 대화 2건 전송 · 개인정보 제외</small>
      {!!turns.length&&!pending&&<button type="button" disabled={busy} onClick={()=>{history([]);setQuestion('');say('')}}>새 분석</button>}
    </div>
    <details><summary>이용 기준</summary>
      <small>학교 전체 AI 예산 안에서 매월 별도로 관리합니다. 예산 계산은 1달러당 {krwPerUsd.toLocaleString('ko-KR')}원이며 실제 환율과 수수료는 다를 수 있습니다. 요청당 최대 {won(reservation)}을 예약하고 사용액을 정산합니다. 질문과 답변은 학교 비서의 내 대화에 남습니다. AI가 제시한 조건은 편성 계산기가 다시 확인합니다.</small>
    </details>
  </div>
}
