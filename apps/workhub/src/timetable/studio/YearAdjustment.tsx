import { useMemo, useState } from 'react'
import type { HoursReport } from './analysis'
import type { MakeupPick } from './makeup-plan'
import type { ResourceReview } from './useAvailability'
import { reviewAgentEdit } from './agent-edit'
import { makeupScope, type AgentMakeupIntent } from './agent-makeup'
import { download } from './register'
import { yearAdjustment } from './year-adjustment'
import styles from './year-adjustment.css?inline'

type Props={
  intent:AgentMakeupIntent; report:HoursReport; resources?:ResourceReview; plan:MakeupPick[]
  allow:boolean; referenceOnly:boolean; canApprove:boolean; onReview:(next:MakeupPick[])=>void
}

function Proposal({intent:{options},report,resources,plan,allow,referenceOnly,canApprove,onReview}:Props){
  const mode=referenceOnly?'reference':allow?'live':'blocked'
  const check=resources?.check
  const [selection,choose]=useState('')
  const result=useMemo(()=>yearAdjustment(report,plan,check,mode,options),[report,plan,check,mode,options])
  const {before,remaining,teacherPeak,classPeak,added,classes,courses,unresolved,next,reference}=result
  const burden=useMemo(()=>resources?.source&&added.length?
    reviewAgentEdit(report.today,next??added,resources.source,check,report):undefined,
    [resources?.source,check,report,next,added])
  if(result.blocked)return <p role="status">{result.blocked}</p>
  if(!report.items.some(i=>i.target!==null))return <p role="status">학교 목표 시수를 먼저 설정해 주세요.</p>
  if(!before)return <p role="status">{plan.length?'기존 검토안 기준으로 ':''}목표를 정한 모든 교과의 시수가 충족됩니다.</p>
  const groups=[...new Set(courses.map(c=>c.className))].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}))
  const group=groups.includes(selection)?selection:''
  const inGroup=(p:{className:string})=>!group||p.className===group
  const changes=added.filter(inGroup)
  const left=unresolved.filter(inGroup)
  const reduced=before-remaining
  // 필터는 표시 범위만 제한한다. 일부 교시를 떼어 전체 학교의 승인안으로 보내지 않는다.
  const ready=!!next&&canApprove&&allow&&!referenceOnly&&!reference&&burden?.eligible
  return <>
    <div className="ya-head" role="status">
      <div><small>학교 전체 부족 시수{plan.length?' · 기존 '+plan.length+'교시 포함':''}</small>
        <h3>{before}시간 <span>→</span> <strong>{remaining}시간</strong></h3>
      </div>
      <b>{reference?'기본표 참고안':classes+'학급'} · {added.length}교시 조정</b>
    </div>
    <div className="ya-track" aria-hidden="true"><div style={{width:100*reduced/before+'%'}}/></div>
    <div className="hr-line">
      <small>{makeupScope(options)}</small>
      {added.length>0&&<small>하루 보강 최대 · 교사 {teacherPeak??'미확인'} · 학급 {classPeak}교시</small>}
    </div>
    {added.length>0&&<>
      {reference?<small>기본표 기준 · 운영 수업과 교실 확인 후 요청할 수 있어요.</small>
        :ready?<div className="hr-controls">
          <button type="button" className="hr-primary" onClick={()=>onReview(next)}>전체 {added.length}교시 승인 검토</button>
          <small>교시별 동의·승인 필요</small>
        </div>:<small>학교 목표와 교사·교실 배정을 확인한 뒤 승인 검토가 가능해요.</small>}
      <details><summary>교사별 하루 수업 {reference?'· 기본표 참고':''}</summary>
        {burden?.loads.map(({date,name,before,after},i)=><div className="hr-line ya-load" key={i}>
          <span>{date.slice(5).replace('-','/')} · {name}</span><b>{before} → {after}교시</b>
        </div>)}
        {(!burden||burden.incomplete)&&<small>배정을 확인하지 못한 날짜는 제외했습니다.</small>}
      </details>
    </>}
    <div className="hr-line ya-filter">
      <select aria-label="조정안 조회 학급" value={group} onChange={e=>choose(e.target.value)}>
        <option value="">전체 학급</option>{groups.map(g=><option key={g}>{g}</option>)}
      </select>
      {!!changes.length&&<button type="button" onClick={()=>download(report.year+'_'+(group||'전체')+(reference?'_참고안':'_시수조정안'),[
        ['검토 기준','학급','날짜','교시','기존 교과','변경 교과'],
        ...changes.map(p=>[reference?'기본표 참고':'승인 전 검토',p.className,p.date,p.period,p.from,p.to])
      ])}>조정안 CSV</button>}
    </div>
    {!!left.length&&<div className="ya-left">
      <b>남은 부족 시수 · {left.reduce((n,c)=>n+c.hours,0)}시간</b>
      <ul>{left.map(c=><li key={c.className+c.subject}>
        <b>{c.className} {c.subject} · {c.hours}시간</b><span>{c.reason}</span>
      </li>)}</ul>
    </div>}
    {!!changes.length&&<div className="hr-scroll"><table aria-label="학년 말 조정 교시">
      <thead><tr><th>학급</th><th>날짜</th><th>교시</th><th>기존</th><th>변경</th></tr></thead>
      <tbody>{changes.map(p=><tr key={[p.date,p.className,p.period].join('/')}>
        <th scope="row">{p.className}</th><td>{p.date.slice(5).replace('-','/')}</td><td>{p.period}</td><td>{p.from}</td><td><b>{p.to}</b></td>
      </tr>)}</tbody></table></div>}
    <details><summary>교과별 예상 시수와 목표</summary>
      <div className="hr-scroll"><table aria-label="학년 말 교과별 시수">
        <thead><tr><th>학급 · 과목</th><th>조정 전</th><th>조정 후</th><th>목표</th></tr></thead>
        <tbody>{courses.filter(inGroup).map(c=><tr key={c.className+c.subject}>
          <th scope="row">{c.className} {c.subject}</th><td>{c.before}</td>
          <td className={c.after<c.target?'hr-short':'hr-met'}>{c.after}</td><td>{c.target}</td>
        </tr>)}</tbody></table></div>
    </details>
  </>
}

export function YearAdjustment(props:Props){
  const {resources,report,plan,intent}=props
  return <section className="hr-card ya-plan" aria-label="학년 말 조정안">
    <style>{styles}</style>
    {!intent?.options||!Array.isArray(plan)||!Array.isArray(report?.items)||!Array.isArray(report?.rows)?
      <p role="alert">목표와 시간표를 확인해 주세요.</p>:
      resources?.busy?<p role="status">학급별 부족 시수와 담당 교사·교실을 확인하고 있어요.</p>:
      resources?.failed?<div role="status">교사·교실 정보를 확인하지 못했어요.
        <button type="button" onClick={resources.refresh}>다시 확인</button></div>:<Proposal {...props}/>}
  </section>
}
