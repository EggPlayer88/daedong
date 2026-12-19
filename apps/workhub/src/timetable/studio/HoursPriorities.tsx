import { useMemo } from 'react'
import type { HoursItem } from './analysis'

type Props = {
  items:HoursItem[]; disabled:boolean; custom:boolean
  basis:'school'|'original'|'loading'
  onInspect:(group:string,subject:string)=>void
  onShort:()=>void; onCloseout?:()=>void
}

// 화면의 학급 필터와 별개로 학교 전체에서 부족이 큰 교과를 먼저 보여 준다.
// 확인 전에는 승인 교과가 빠진 잠정치로 우선 교과를 정하지 않는다.
export function HoursPriorities({items,basis,custom,disabled,onInspect,onShort,onCloseout}:Props){
  const short=useMemo(()=>items.filter(i=>i.status==='short'&&i.delta!==null&&i.delta<0)
    .sort((a,b)=>a.delta!-b.delta! || a.className.localeCompare(b.className,'ko',{numeric:true}) ||
      a.subject.localeCompare(b.subject,'ko')),[items])
  const ready=basis!=='loading'&&!disabled
  if(!onCloseout&&(!short.length||!ready))return null
  return <div className="hr-priority" role="group" aria-label="시수 바로가기">
    {ready&&short.length>0&&<>
      <span>{basis==='original'?'원본 기준 부족':custom?'내 기준 부족':'부족 상위'}</span>
      {short.slice(0,3).map(i=><button key={i.className+'/'+i.subject} type="button"
        aria-label={i.className+' '+i.subject+' '+(-i.delta!)+'시간 부족 상세'}
        onClick={()=>onInspect(i.className,i.subject)}>
        {i.className} {i.subject} <b>{i.delta}시간</b>
      </button>)}
      <button type="button" className="hr-all-short" onClick={onShort}>부족 전체 {short.length}건 <span aria-hidden="true">›</span></button>
    </>}
    {onCloseout&&<button type="button" className="hr-closeout" disabled={!ready||basis!=='school'} onClick={onCloseout}>
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8"
        strokeLinecap="round" strokeLinejoin="round"><path d="M4 4h16v16H4zM8 9h8M8 14l3 3 5-5"/></svg>
      시수 마감
    </button>}
  </div>
}
