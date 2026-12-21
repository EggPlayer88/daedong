import { annualSummary, refreshDays, yearWindows, type AnnualProgress, type AnnualReport } from './annual-refresh'
import { termFor } from './desk'

export function RefreshProgress({progress,stop}:{progress:AnnualProgress;stop:()=>void}){
  const {step,total,window,stopping}=progress
  return <div className="hd-progress">
    <div className="hr-line">
      <strong role="status">{stopping?'현재 구간에서 중단합니다':'나이스 학년도 갱신 중'} · {step} / {total}구간</strong>
      <span>{window.from} ~ {window.to}</span>
      <button type="button" onClick={stop} disabled={stopping}>현재 구간 후 중단</button>
    </div>
    <progress aria-label="학년도 갱신 완료 구간" max={total} value={step-1}/>
  </div>
}

export function AnnualRefresh({year,report,disabled,start,through}:{
  year:number;report?:AnnualReport;disabled:boolean;start:(retry:boolean)=>void;through?:string
}){
  const term={...termFor(year),...(through&&{to:through})}
  const summary=report&&annualSummary(year,report,through)
  return <section className="hd-annual" aria-label="나이스 학년도 갱신">
    <div className="hr-line">
      <details>
        <summary>{year}학년도{through?' · '+through+'까지':''} · {yearWindows(year,through).length}구간</summary>
        <small>{term.from} ~ {term.to} · 최대 {refreshDays}일씩</small>
      </details>
      {summary?.retry.length
        ?<button type="button" disabled={disabled} onClick={()=>start(true)}>남은 {summary.retry.length}구간 다시 조회</button>
        :<button type="button" disabled={disabled} onClick={()=>start(false)}>{through?'나이스 다시 연동':'나이스 학년도 전체 갱신'}</button>}
    </div>
    {summary&&<div role="status">
      <p><strong>{summary.retry.length?'일부 구간을 다시 확인해 주세요.':through?'졸업식까지 조회 완료':'학년도 전체 조회 완료'}</strong>{' '}
        갱신 {summary.updated}일 · 기존 조회분 {summary.recent}일 · 자료 없음 {summary.empty}일
        {!!summary.exam&&' · 고사 보호 '+summary.exam+'일'}</p>
      {!!summary.retry.length&&<details className="hd-retry">
        <summary>필요한 구간 보기 · 누락 {summary.kept}일 · 확인 실패 {summary.failed}일 · 미조회 {summary.pending}일</summary>
        <p>{summary.retry.map(({from,to})=>from+' ~ '+to).join(' / ')}</p>
        <p>나이스 조회 제한으로 같은 기간의 새 자료는 최대 30분 뒤에 받을 수 있습니다.</p>
      </details>}
    </div>}
    <small>누락일은 기존 표 유지 · 엑셀, 직접 편집, 선택한 값과 교사 공개본 보호</small>
  </section>
}
