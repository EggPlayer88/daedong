import { useMemo, useState } from 'react'
import type { EditContext } from './EditImpact'
import type { Register } from './register'
import type { HoursReport, HoursRow } from './analysis'
import { useWeekChecks } from './useWeekChecks'
import { rankSwaps, swapPairing, type AgentSwapRequest } from './agent-swap'
import styles from './agent-swap.css?inline'

type Props={request:AgentSwapRequest;context:EditContext;register:Register}
type Choice=ReturnType<typeof rankSwaps>[number]
const label={confirmed:'교환 가능',reference:'참고 후보',unknown:'확인 필요',blocked:'교환 불가'}
const short=(day:string)=>day.slice(5).replace('-','/')
const slot=(r:HoursRow)=>short(r[0])+' '+r[3]+'교시 '+r[4]

export function SwapComparison({first,choices,report,onOpenExchange,exact,custom}:{
  first:HoursRow; choices:Choice[]; report:HoursReport; onOpenExchange:EditContext['onOpenExchange']
  exact:boolean;custom:boolean
}){
  const [selected,select]=useState<Choice>()
  const candidates=choices.filter(c=>c.check.status==='confirmed'||c.check.status==='reference')
  const current=selected&&candidates.includes(selected)?selected:candidates[0]??choices[0]
  const {other,check,load}=current
  const input=check.status==='confirmed'?check.input:undefined
  const pair=[first,other]
  const requestDate=input&&check.sides[1]?.lessonId===input.lessonId?other[0]:first[0]
  const hours=pair.map(row=>{
    const item=report.items.find(i=>i.className===row[2]&&i.subject===row[5])
    return item?item.subject+' '+item.projected+'시간'+(item.target!==null?' (목표 '+item.target+')':''):row[5]
  })
  return <>
    <div className="hr-line"><b>{first[2]} · {slot(first)}</b>
      <small>{exact?'두 수업 비교':'같은 주 후보 '+candidates.length+'건'}</small>
    </div>
    {candidates.length>1&&<div className="ta-swap-list" role="group" aria-label="상대 수업 선택">
      {candidates.map(c=><button type="button" key={slot(c.other)} aria-pressed={current===c}
        onClick={()=>select(c)}>{slot(c.other)}
        <small>{label[c.check.status]}{c.load?' · '+(c.load.reference?'기본표 ':'')+'최대 '+c.load.before+' → '+c.load.after+'건':''}</small>
      </button>)}
    </div>}
    {!candidates.length&&!exact?<p role="status">교환 가능한 수업을 찾지 못했어요. {check.reason}</p>:<div className="ta-swap-choice" aria-live="polite">
      <div className="hr-line"><b>↔ {slot(other)}</b><b data-checked={!!input}>{label[check.status]}</b></div>
      <small>{check.reason}</small>
      {!!candidates.length&&<>
        <div>학년 말 시수 유지{custom?' · 개인 목표':''}<small>{hours.join(' · ')}</small></div>
        <div>{load?(load.reference?'기본표':'운영표')+' · 하루 최대 수업 '+load.before+' → '+load.after+'건':'교사별 수업 수 확인 필요'}
          {load?.teachers.map(({name,values},i)=><small key={i}>{name} · {values.map(v=>
            short(v.date)+' '+v.before+' → '+v.after+'건').join(' / ')}</small>)}
        </div>
        <div>{check.sides.map((s,i)=><small key={i}>{pair[i][4]} · {s.teacher} · {s.room}</small>)}</div>
      </>}
    </div>}
    {onOpenExchange&&<div className="hr-controls">
      {input&&<button type="button" className="hr-primary" onClick={()=>onOpenExchange(requestDate,input)}>교환 요청서 열기</button>}
      <button type="button" onClick={()=>onOpenExchange(first[0])}>교환·승인 현황</button>
    </div>}
  </>
}

export function AgentSwap({request,context,register}:Props){
  const {current,report,hoursStatus,onOpenExchange}=context
  const pair=useMemo(()=>current&&report&&hoursStatus!=='pending'?swapPairing(register,report,request):undefined,
    [current,report,hoursStatus,register,request])
  const checks=useWeekChecks(context,pair&&'dates' in pair?pair.dates:[])
  const choices=useMemo(()=>pair&&'first' in pair&&checks.ready&&checks.swap&&checks.source?
    rankSwaps(pair,checks.source,checks.swap):undefined,[pair,checks.ready,checks.swap,checks.source])
  return <section aria-label="교환 후보 비교" className="ta-swap">
    <style>{styles}</style>
    {!pair||!report?<p role="status">최신 시간표와 승인 내역을 확인해 주세요.</p>
      :'error' in pair?<p role="status">{pair.error}</p>
      :checks.busy?<p role="status">교사와 교실을 확인하고 있어요.</p>
      :!choices?.length?<div role="status">교사와 교실을 확인하지 못했어요.
        {checks.retry&&<button type="button" onClick={checks.retry}>배정 다시 확인</button>}</div>
      :<SwapComparison first={pair.first} choices={choices} report={report} exact={pair.exact}
        custom={hoursStatus==='custom'} onOpenExchange={onOpenExchange}/>}
  </section>
}
