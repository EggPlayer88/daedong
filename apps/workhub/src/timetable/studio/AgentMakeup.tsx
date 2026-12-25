import { useMemo, useState } from 'react'
import type { HoursReport } from './analysis'
import type { ResourceReview } from './useAvailability'
import { simulateMakeup, type MakeupPick } from './makeup-plan'
import { makeupProposals, weeklyProposals } from './optimizer'
import { makeupScope, type AgentMakeupIntent } from './agent-makeup'
import { reviewAgentEdit } from './agent-edit'
import { keyOf } from './register'
import comparisonStyle from './makeup-alternatives.css?inline'

type Props={
  intent:AgentMakeupIntent; report:HoursReport; resources?:ResourceReview; plan:MakeupPick[]
  allow:boolean; referenceOnly:boolean; canApprove:boolean; onReview:(next:MakeupPick[])=>void
}
type Candidate={
  title:string; teacherPeak?:number; classPeak:number; added:MakeupPick[]; next?:MakeupPick[]
  dailyPeak?:number; limited?:boolean
}

// 추천에 사용한 조건과 검토할 교시를 묶는다. 기본표의 공강은 참고만 가능하다.
function compare({intent:{options},report,plan,allow,referenceOnly,resources}:Props) {
  const choices:Candidate[]=[]
  if(!allow&&!referenceOnly)return {choices,message:'승인 내역을 먼저 확인해 주세요.'}
  if(referenceOnly&&plan.length)return {choices,message:'기존 검토안을 유지합니다. 승인 담당자를 확인해 주세요.'}
  const initial=simulateMakeup(report,plan)
  if(initial.errors.size)return {choices,message:'기존 검토안에서 변경된 교시를 먼저 확인해 주세요.'}
  const scope=report.items.filter(i=>(!options.className||i.className===options.className)&&
    (!options.grade||i.className.startsWith(options.grade+'-'))&&(!options.subject||i.subject===options.subject))
  if(!scope.some(i=>i.target!==null))return {choices,message:'해당 과목의 목표 시수가 필요합니다.'}
  if(!scope.some(i=>{const t=initial.totals.get(keyOf(i.className,i.subject));return t&&t.target>t.after}))
    return {choices,message:'목표를 설정한 과목 중 남은 부족 시수가 없습니다.'}
  if(!resources)return {choices,message:initial.dates.length?'자료 부족 · 교사와 교실 정보를 먼저 확인해 주세요.':'남은 기간에 활용할 초과 시수가 없습니다.'}
  if(resources.busy)return {choices,message:'교사 공강과 교실을 확인하고 있어요.'}
  if(resources.failed)return {choices,message:'교사·교실 정보를 불러오지 못했어요.'}
  const {check}=resources
  const live=allow&&!referenceOnly?makeupProposals(report,plan,check,options):[]
  const base=live[0]?.result
  if(base?.blocked)return {choices,message:base.blocked}
  for(const {result,...metrics} of live){
    if(result.added.length)choices.push({...metrics,added:result.added,next:result.plan})
  }
  if(!choices.length&&!plan.length){
    for(const {result,...metrics} of weeklyProposals(report,check,options))
      choices.push({...metrics,added:result})
  }
  return {choices,initial,message:live[0]?.limited?'탐색 한도 도달 · 기간이나 학급을 좁혀 다시 확인해 주세요.':
    base?.unresolved[0]?.reason||'현재 자료와 조건에서 확인된 교시를 찾지 못했습니다.'}
}

function Results(props:Props) {
  const {report,resources,plan,intent,allow,referenceOnly,canApprove,onReview}=props
  const {choices,initial,message}=useMemo(()=>compare(props),
    [intent,report,resources?.check,resources?.failed,resources?.busy,plan,allow,referenceOnly])
  const [selected,select]=useState<Candidate>()
  // 다른 조건으로 다시 질문하거나 배정 상태가 바뀌면 이전 답변을 넘기지 않는다.
  const preferred={shortage:'부족 우선',teacher:'교사 분산',class:'학급 분산',preserve:'부족 우선'}[intent.priority]
  const choice=choices.find(c=>c===selected)??choices.find(c=>c.title===preferred)??choices[0]
  const result=useMemo(()=>choice?simulateMakeup(report,choice.next??choice.added):undefined,[choice,report])
  // 이름과 운영 수업은 이 화면에서만 대조한다. 검토안에는 교시와 교과만 넘긴다.
  const load=useMemo(()=>choice&&resources?.source?
    reviewAgentEdit(report.today,choice.next??choice.added,resources.source,resources.check,report):undefined,
    [choice,report,resources?.source,resources?.check])
  const scope=<small>{makeupScope(intent.options)}</small>
  if(!choice||!initial||!result)return <>{scope}<p role="status">{message}</p>
    {resources?.failed&&<button type="button" onClick={resources.refresh}>공강 다시 확인</button>}</>
  const {added,next}=choice
  const increased=load?.loads.filter(row=>row.after>row.before)
  const changes=result.changes.filter(item=>initial.totals.get(keyOf(item.className,item.subject))?.after!==item.after)
  const teacher=(c:Candidate)=>c.teacherPeak===undefined?'담당 미확인':'교사별 하루 최대 '+c.teacherPeak+'교시'
  return <>
    {scope}
    <div className="hr-line">
      <b>{next?'보강안':'기본표 참고안'} · {added.length}교시{plan.length?' 추가':''}</b>
      <b>학교 전체 부족 {initial.remaining} → {result.remaining}시간</b>
    </div>
    {choice.limited&&<small role="status">탐색 한도 도달 · 현재까지 검증한 보강안입니다.</small>}
    {choices.length>1?<div className="ha-compare" role="group" aria-label="보강안 비교">
      <style>{comparisonStyle}</style>
      {choices.map(c=><button key={c.title} type="button" aria-pressed={c===choice} onClick={()=>select(c)}>
        <span>{c.title}<small>부족 {c.added.length}시간 해소</small></span>
        <small>보강 · {teacher(c)}</small><small>반별 하루 최대 {c.classPeak}교시</small>
        <small>{c.dailyPeak===undefined?'하루 수업 수 미확인':c.dailyPeak?
          '수업이 늘어난 교사 하루 최대 '+c.dailyPeak+'교시':'하루 수업이 늘어난 교사 없음'}</small>
      </button>)}
    </div>:<small>보강 부담 · {teacher(choice)} · 반별 하루 최대 {choice.classPeak}교시</small>}
    {!!plan.length&&<small>기존 검토안 {plan.length}교시를 유지하고 보강 부담에 포함했어요.</small>}
    <div className="ha-slots" aria-label="추가할 보강 교시">
      {added.map(p=><div key={[p.className,p.date,p.period].join('/')}>
        <b>{p.className}</b><span>{p.date.slice(5).replace('-','/')} · {p.period}교시</span>
        <span>{p.from} → <b>{p.to}</b></span>
      </div>)}
    </div>
    <details>
      <summary>학년 말 예상 시수 · {changes.length}개 교과</summary>
      <div className="ha-slots">
        {changes.map(item=>{
          const id=keyOf(item.className,item.subject)
          return <div key={id}>
            <b>{item.className} {item.subject}</b>
            <span>{initial.totals.get(id)?.after} → {item.after}시간</span><span>목표 {item.target}시간</span>
          </div>
        })}
      </div>
    </details>
    {!!increased?.length&&!load?.incomplete&&<small>수업이 늘어난 교사 · {next?'':'기본표상 '}하루 최대 {Math.max(...increased.map(row=>row.after))}교시</small>}
    {!!load?.loads.length&&<details>
      <summary>교사별 하루 수업 · {next?'운영표와 비교':'기본표 참고'}</summary>
      <div className="ha-slots">
        {load.loads.map(({date,name,before,after},i)=><div key={i}>
          <span>{date.slice(5).replace('-','/')} · {name}</span><b>{before} → {after}교시</b>
        </div>)}
      </div>
    </details>}
    {load?.incomplete&&<small>배정 미확인 · 일부 날짜의 하루 수업은 비교에서 제외했어요.</small>}
    {!next?<small>기본표 기준입니다. 운영 수업과 교실을 확인한 뒤 승인 요청이 가능합니다.</small>:
      canApprove&&allow&&!referenceOnly&&!resources?.failed&&!resources?.busy&&(!load||load.eligible)?
        <div className="hr-controls">
          <button type="button" className="hr-primary" onClick={()=>onReview(next)}>보강 승인 화면 열기</button>
          <small>검토안만 추가합니다.</small>
        </div>:<small>학교 기준과 승인 조건을 확인해 주세요.</small>}
  </>
}

export function AgentMakeup(props:Props){
  return <section aria-label="보강안 검토" className="ha-proposal hr-card">
    {props.intent?.options&&Array.isArray(props.plan)&&Array.isArray(props.report?.items)&&Array.isArray(props.report?.rows)
      ?<Results {...props}/>:<p role="alert">보강 조건과 시간표를 확인해 주세요.</p>}
  </section>
}
