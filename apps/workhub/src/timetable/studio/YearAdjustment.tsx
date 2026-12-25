import { useMemo, useState } from 'react'
import type { HoursReport } from './analysis'
import type { MakeupPick } from './makeup-plan'
import type { ResourceReview } from './useAvailability'
import { reviewAgentEdit } from './agent-edit'
import { makeupScope, priorityLabels, type AgentMakeupIntent } from './agent-makeup'
import { download } from './register'
import { yearAdjustment, type YearAdjustment as Adjustment } from './year-adjustment'
import styles from './year-adjustment.css?inline'

type Props={
  intent:AgentMakeupIntent; report:HoursReport; resources?:ResourceReview; plan:MakeupPick[]
  allow:boolean; referenceOnly:boolean; canApprove:boolean; onReview:(next:MakeupPick[])=>void
  onIntent?:(intent:AgentMakeupIntent)=>void
}

function Comparison({comparison,before}:Pick<Adjustment,'comparison'|'before'>){
  if(!comparison)return null
  const count=comparison.shortage.different.length
  return <div className="ya-comparison" role="group" aria-label="같은 조건의 보강안 비교">
    <b>같은 조건에서 보강안 비교</b>
    <small>{count?`서로 다른 ${count}교시를 확인하세요.`:'부족 시수 우선과 교사 부담 최소가 같은 교시를 골랐습니다.'}</small>
    <div className="ya-options">
      {(count?['shortage','teacher'] as const:['shortage'] as const).map(key=>{
        const {remaining,teacherPeak,dailyPeak,different}=comparison[key]
        return <div key={key}>
          {count>0&&<b>{priorityLabels[key]}</b>}
          <span>부족 {before-remaining}시간 해소 · {remaining}시간 남음</span>
          <small>교사별 하루 보강 최대 {teacherPeak===undefined?'미확인':teacherPeak+'교시'}</small>
          <small>{dailyPeak===undefined?'하루 총 수업 수 미확인':dailyPeak?
            '수업이 늘어난 교사 하루 최대 '+dailyPeak+'교시':'하루 수업이 늘어난 교사 없음'}</small>
          {!!different.length&&<details open={different.length===1}>
            <summary>이 안에서만 바뀌는 교시</summary>
            {different.map(p=><span key={[p.date,p.className,p.period].join('/')}>
              {p.className} · {p.date.slice(5).replace('-','/')} {p.period}교시 · {p.from} → {p.to}
            </span>)}
          </details>}
        </div>
      })}
    </div>
  </div>
}

function Proposal({intent,report,resources,plan,allow,referenceOnly,canApprove,onReview,onIntent}:Props){
  const {options,priority,preferredClass}=intent
  const mode=referenceOnly?'reference':allow?'live':'blocked'
  const check=resources?.check
  const [selection,choose]=useState('')
  const result=useMemo(()=>yearAdjustment(report,plan,check,mode,options,intent),[report,plan,check,mode,intent])
  const {before,remaining,teacherPeak,classPeak,added,classes,courses,unresolved,next,reference}=result
  const burden=useMemo(()=>resources?.source&&added.length?
    reviewAgentEdit(report.today,next??added,resources.source,check,report):undefined,
    [resources?.source,check,report,next,added])
  if(result.blocked)return <p role="status">{result.blocked}</p>
  if(!report.items.some(i=>i.target!==null))return <p role="status">학교 목표 시수를 먼저 설정해 주세요.</p>
  if(!before)return <p role="status">{plan.length?'검토안 반영 시':'편성 기준'} 목표를 정한 교과의 부족 시수는 0시간입니다.</p>
  const groups=[...new Set(courses.map(c=>c.className))].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}))
  const priorityGroups=[...new Set(report.items.filter(i=>(!options.grade||i.className.startsWith(options.grade+'-'))&&
    (!options.subject||i.subject===options.subject)).map(i=>i.className))].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true}))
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
    {onIntent?<div className="hr-line ya-priority">
      <select aria-label="학년 말 조정 기준" value={priority} onChange={e=>onIntent({...intent,priority:e.target.value as AgentMakeupIntent['priority']})}>
        {Object.entries(priorityLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
      {!options.className&&priorityGroups.length>1&&<select aria-label="학년 말 우선 학급" value={preferredClass??''}
        onChange={e=>onIntent({...intent,preferredClass:e.target.value||undefined})}>
        <option value="">우선 학급 없음</option>
        {priorityGroups.map(c=><option key={c} value={c}>{c} 우선</option>)}
      </select>}
    </div>:<small>{priorityLabels[priority]}{preferredClass&&' · '+preferredClass+' 우선'}</small>}
    <div className="hr-line">
      <small>{makeupScope(options)}</small>
      {added.length>0&&<small>하루 보강 최대 · 교사 {teacherPeak??'미확인'} · 학급 {classPeak}교시</small>}
    </div>
    {result.limited&&<small role="status">탐색 한도 도달 · 지금까지 확인한 결과입니다. 기간이나 학급을 좁혀 다시 비교할 수 있어요.</small>}
    <Comparison comparison={result.comparison} before={before}/>
    {added.length>0&&<>
      {priority==='preserve'&&<small>변경할 반·날짜 묶음 {result.classDays}개 · 가까운 일정부터 유지</small>}
      {result.dailyPeak===undefined?<small>하루 수업 수 미확인 · 보강 횟수만 비교</small>:
        result.dailyPeak>0?<small>수업이 늘어난 교사 · {reference?'기본표상 ':''}하루 최대 {result.dailyPeak}교시</small>:<small>하루 수업이 늘어나는 교사 없음</small>}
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
