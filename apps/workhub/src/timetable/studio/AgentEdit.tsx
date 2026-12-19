import { useMemo } from 'react'
import { useEditImpact, type EditContext } from './EditImpact'
import { prepareAgentEdit, reviewAgentEdit } from './agent-edit'
import type { DeskIntent } from './desk'
import { simulateMakeup, type MakeupPick } from './makeup-plan'
import type { Register } from './register'
import { useWeekChecks } from './useWeekChecks'

type Props={
  context:EditContext; register:Register; intents:DeskIntent[]; onDesk:(intent:DeskIntent)=>void
  plan?:MakeupPick[]; onPlan?:(next:MakeupPick[])=>void
}

export function AgentEdit({context,register,intents,onDesk,plan=[],onPlan}:Props){
  const {report,current,hoursStatus}=context
  const draft=useMemo(()=>report&&current&&hoursStatus!=='pending'?
    prepareAgentEdit(intents,register,report):'승인 내역을 확인한 뒤 다시 요청해 주세요.',
  [intents,report,register,current,hoursStatus])
  const proposal=typeof draft!=='string'?draft:undefined
  const impact=useEditImpact(register.rows,proposal?.plan,context,true)
  const prior=onPlan&&proposal?.makeup?plan:[]
  const dates=[...new Set([...(proposal?.picks??[]),...prior]
    .filter(p=>p.from&&p.to&&report&&p.date>=report.today).map(p=>p.date))].sort()
  const checks=useWeekChecks(context,dates)
  const review=useMemo(()=>report&&proposal&&!checks.busy?
    reviewAgentEdit(report.today,proposal.picks,checks.source,checks.replace,report):undefined,
  [report,proposal,checks.busy,checks.source,checks.replace])
  if(!proposal||!report)return <small role="status">{typeof draft==='string'?draft:'시수 확인 필요'}</small>
  const {picks,handoff,makeup}=proposal
  const next=[...prior,...picks]
  const result=onPlan&&makeup&&review?.eligible&&hoursStatus==='school'&&checks.ready&&checks.replace?
    simulateMakeup(report,next,checks.replace):undefined
  const approve=result&&!result.errors.size&&next.every(p=>result.conditions.get(p)?.status==='available')
  return <>
    {impact}
    {checks.busy&&<small role="status">교사·교실 확인 중…</small>}
    {review&&<div className="hr-detail" aria-label="배정 검토">
      {review.lines.map((line,i)=><small key={i} className={review.blocked?'hr-attention':''}>{line}</small>)}
      {review.loads.length>0&&<>
        <b>교사별 하루 수업 · 이번 제안 기준</b>
        {review.loads.map(({date,name,before,after,weekly},i)=><div key={i} className="hr-line">
          <span>{date.slice(5).replace('-','/')} · {name}{weekly?' · 기본표 참고':''}</span>
          <b>{before} → {after}교시</b>
        </div>)}
      </>}
      {review.incomplete&&!!dates.length&&!review.blocked&&<small>배정이 불분명한 날은 교사 부담 계산에서 제외합니다.</small>}
      {checks.retry&&<button type="button" onClick={checks.retry}>배정 다시 확인</button>}
    </div>}
    {review&&!review.blocked&&<>
      <small>{approve?(prior.length?'기존 검토안 '+prior.length+'교시 유지 · ':'')+'교사 동의 후 별도 승인':'학급표만 검토 · 교사 배정 유지'}</small>
      <div className="hr-controls">
        {approve&&onPlan&&<button type="button" className="hr-primary" onClick={()=>onPlan(next)}>보강 승인 검토</button>}
        <button type="button" className={approve?'':'hr-primary'} onClick={()=>onDesk(handoff)}>
          {handoff.tab==='week'?'주간 편집기에서 검토':approve?'학급표만 검토':'변경안 검토'}
        </button>
      </div>
    </>}
  </>
}
