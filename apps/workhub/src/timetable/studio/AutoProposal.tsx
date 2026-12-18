import { useMemo, useState } from 'react'
import type { HoursReport } from './analysis'
import type { MakeupPick } from './makeup-plan'
import type { ResourceReview } from './useAvailability'
import { optimizeMakeup, simulateWeekly, type OptimizerOptions } from './optimizer'

function scope(o:OptimizerOptions){
  return [o.className|| (o.grade?o.grade+'학년':'모든 학급'),o.subject||'모든 교과',
    o.fromDate&&o.fromDate+'부터',o.untilDate&&o.untilDate+'까지',
    o.excludeDates?.length&&o.excludeDates.join(', ')+' 제외',
    o.excludeWeekdays?.length&&o.excludeWeekdays.map(d=>'일월화수목금토'[d]).join('·')+'요일 제외',
    o.excludePeriods?.length&&o.excludePeriods.join('·')+'교시 제외',
    o.limit&&'최대 '+o.limit+'시간'].filter(Boolean).join(' · ')
}
type Props={report:HoursReport;resources?:ResourceReview;plan:MakeupPick[];onChange:(p:MakeupPick[])=>void;
  options?:OptimizerOptions; onOptions:(o?:OptimizerOptions)=>void; allow:boolean; referenceOnly:boolean; staff?:boolean}

export function AutoProposal({report,resources,plan,onChange,options,onOptions,allow,referenceOnly,staff}:Props){
  const [batch,mark]=useState<MakeupPick[]>([])
  const result=useMemo(()=>options&&allow&&!resources?.busy&&!resources?.failed?
    optimizeMakeup(report,plan,resources?.check,options):undefined,[report,resources?.check,resources?.busy,resources?.failed,plan,options,allow])
  // 기본표만으로 검토한 교시는 검토안·승인 경로에 전달하지 않는다.
  const canCompare=referenceOnly&&!plan.length&&!!resources&&!resources.busy&&!resources.failed
  const weekly=useMemo(()=>options&&resources&&!plan.length&&(canCompare||result&&!result.blocked&&!result.added.length)
    ?simulateWeekly(report,resources.check,options):[],[report,result,resources?.check,options,plan.length,canCompare])
  const undo=batch.length>0&&batch.every(p=>plan.includes(p))
  return <section className="ha-proposal hr-card" aria-label="보강 변경안 자동 생성">
    <div className="hr-line">
      <div><strong>시간표 변경안</strong><small>{options?scope(options):staff?'엑셀 담당 · 기본표 · 공강 대조':referenceOnly?'기본표에서 담당 교사의 공강을 찾습니다.':'공강 · 교실 · 초과 시수를 함께 확인합니다.'}</small></div>
      <div className="hr-controls">
        {undo&&<button type="button" onClick={()=>{onChange(plan.filter(p=>!batch.includes(p)));mark([])}}>자동 추가 취소</button>}
        {options?<button type="button" onClick={()=>onOptions(undefined)}>미리보기 닫기</button>:
          <button type="button" className="hr-primary" disabled={(!allow&&!canCompare)||!!resources?.busy||!!resources?.failed}
            onClick={()=>onOptions({})}>{referenceOnly?(staff?'보강 참고안 만들기':'기본표 참고안 만들기'):'전체 보강안 만들기'}</button>}
      </div>
    </div>
    {options&&resources?.busy&&<small role="status">교사와 교실을 다시 확인하고 있습니다.</small>}
    {referenceOnly&&!!plan.length&&<small role="status">기존 검토안은 유지됩니다. 선택을 모두 해제하면 기본표를 따로 비교할 수 있습니다.</small>}
    {referenceOnly&&!plan.length&&!resources&&<small role="status">비교할 예정 수업이 없습니다.</small>}
    {options&&canCompare&&!weekly.length&&<small role="status">조건에 맞는 기본표 공강이 없습니다. 날짜별 운영 수업이 있는 날은 제외합니다.</small>}
    {result&&(result.blocked?<small role="status">{result.blocked}</small>:<>
      <div className="hr-line">
        <div>{result.added.length?<><b>추가 {result.added.length}시간</b> · 학교 전체 부족 {result.remaining+result.added.length} → {result.remaining}시간</>:
          <><b>바로 배정할 교시 없음</b> · 전체 부족 {result.remaining}시간</>}</div>
        {!!result.added.length&&<button type="button" className="hr-primary" onClick={()=>{
          mark(result.added);onChange(result.plan);onOptions(undefined)
        }}>검토안에 {result.added.length}시간 추가</button>}
      </div>
      {!!result.added.length&&<div className="ha-slots" aria-label="자동 생성한 교시">
        {result.added.map(p=><div key={[p.date,p.period,p.className].join('/')}>
          <b>{p.className}</b><span>{p.date.slice(5)} · {p.period}교시</span><span>{p.from} → <b>{p.to}</b></span>
        </div>)}
      </div>}
    </>)}
      {!!weekly.length&&<section className="ha-weekly" aria-label="기본표 참고안">
        <strong>{staff?'보강':'기본표'} 참고안 · {weekly.length}교시</strong>
        <small>승인 요청 전 날짜별 수업과 교실 확인이 필요합니다.</small>
        <div className="ha-slots">{weekly.map(p=>{
          const teachers=resources?.check.excel?.(p)
          return <div key={[p.date,p.period,p.className].join('/')}>
            <b>{p.className}</b><span>{p.date.slice(5)} · {p.period}교시</span>
            <span>{p.from} → <b>{p.to}</b>
              {teachers?<small>엑셀 · {teachers.from} → {teachers.to}</small>:staff&&<small>기본표 기준</small>}
            </span>
          </div>
        })}</div>
      </section>}
    {result&&!result.blocked&&<>
      {result.unresolved.length?<details open={!result.added.length&&!weekly.length}><summary>남은 부족과 사유 · {result.unresolved.length}건</summary>
        <div className="ha-causes">{result.unresolved.map((row,i)=><div key={i}>
          <b>{row.className} {row.subject} · {row.hours}시간</b><small>{row.reason}</small>
        </div>)}</div></details>:<small>지정한 범위에서 남은 부족이 없습니다.</small>}
      <small>현재 선택은 유지합니다. 검토안만으로 실제 수업이 바뀌지 않습니다.</small>
    </>}
    {!options&&undo&&<small role="status">자동으로 추가한 {batch.length}시간을 아래 검토안에서 확인하세요.</small>}
  </section>
}
