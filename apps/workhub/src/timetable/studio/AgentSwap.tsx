import { useMemo, useState } from 'react'
import type { EditContext } from './EditImpact'
import type { Register } from './register'
import type { HoursReport, HoursRow } from './analysis'
import { useWeekChecks } from './useWeekChecks'
import { rankSwaps, swapPairing, type AgentSwapRequest } from './agent-swap'
import { chainHandoff, rankChains, type ChainChoice } from './chain-swap'
import type { DeskIntent } from './desk'
import styles from './agent-swap.css?inline'

type Props={request:AgentSwapRequest;context:EditContext;register:Register;chain?:boolean;onMode:(chain:boolean)=>void;onDesk:(intent:DeskIntent)=>void}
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

function ChainComparison({choices,report,register,onDesk,context,first,request}:Props & {
  choices:ChainChoice[];report:HoursReport;first:HoursRow
}){
  const [selection,select]=useState<ChainChoice>()
  const choice=selection&&choices.includes(selection)?selection:choices[0]
  const handoff=choice?.status==='confirmed'&&context.current?chainHandoff(choice,register,report):undefined
  const goal=request.otherDate&&short(request.otherDate)+(request.otherPeriod?' '+request.otherPeriod+'교시':'')
  return <>
    <div className="hr-line"><b>{first[2]} · {slot(first)}</b><small>{goal?'이동 희망 '+goal:'같은 주 · 3~4교시'}</small></div>
    {!choice?<p role="status">교사와 교실 조건을 모두 만족하는 연쇄 교환이 없어요.</p>:<>
      {choices.length>1&&<div className="ta-swap-list" role="group" aria-label="연쇄 교환 선택">
        {choices.map((c,i)=><button type="button" key={i} aria-pressed={c===choice} onClick={()=>select(c)}>
          {i+1}안 · {c.moves.length}교시 · {c.status==='confirmed'?'운영표':'기본표 참고'}
          <small>첫 이동 → {short(c.moves[0].to[0])} {c.moves[0].to[3]}교시</small>
          <small>하루 최대 {c.load.before} → {c.load.after}교시</small>
        </button>)}
      </div>}
      <div className="ta-cycle" aria-live="polite">
        <div className="hr-line"><b>{choice.moves.length}교시 순환</b>
          <span className="hr-met">교과별 시수 유지</span></div>
        <ol aria-label="수업 이동 순서">{choice.moves.map(({from,to,teacher,room},i)=>
          <li key={i}>
            <span className="ta-index">{i+1}</span>
            <div><b>{from[4]}</b><small>{teacher} · {room}</small></div>
            <span>{short(from[0])} {from[3]}교시 <b>→</b> {short(to[0])} {to[3]}교시</span>
          </li>)}</ol>
        <div className="hr-line"><b>하루 최대 수업</b><b>{choice.load.before} → {choice.load.after}교시</b></div>
        {choice.load.teachers.map(({name,values},i)=><small key={i}>{name} · {values.map(v=>
          short(v.date)+' '+v.before+' → '+v.after+'교시').join(' / ')}</small>)}
      </div>
      <small>{choice.status==='reference'?'기본표 참고안 · 운영 수업 확인 필요':
        handoff?'학급표 편집용 · 교사 배정은 변경되지 않아요.':'학급표 원본과 배정을 다시 확인해 주세요.'}</small>
    </>}
    <div className="hr-controls">
      {handoff&&<button type="button" className="hr-primary" onClick={()=>onDesk(handoff)}>주간 편집기에서 검토</button>}
      {context.onOpenExchange&&<button type="button" onClick={()=>context.onOpenExchange?.(first[0])}>교환·승인 현황</button>}
    </div>
  </>
}

export function AgentSwap(props:Props){
  const {request,context,register}=props
  const {current,report,hoursStatus,onOpenExchange}=context
  const {chain=false,onMode:setChain}=props
  const pair=useMemo(()=>current&&report&&hoursStatus!=='pending'?swapPairing(register,report,chain?
    {date:request.date,period:request.period,group:request.group}:request):undefined,
    [current,report,hoursStatus,register,request,chain])
  const checks=useWeekChecks(context,pair&&'dates' in pair?pair.dates:[])
  const choices=useMemo(()=>!chain&&pair&&'first' in pair&&checks.ready&&checks.swap&&checks.source?
    rankSwaps(pair,checks.source,checks.swap):undefined,[pair,checks.ready,checks.swap,checks.source,chain])
  const chains=useMemo(()=>chain&&pair&&'first' in pair&&checks.ready&&checks.swap&&checks.source?
    rankChains(pair,checks.source,checks.swap,request.otherDate?{date:request.otherDate,period:request.otherPeriod}:undefined)
    :undefined,[pair,checks.ready,checks.swap,checks.source,chain,request])
  return <section aria-label="교환 후보 비교" className="ta-swap">
    <style>{styles}</style>
    <div className="hr-controls ta-toggle" role="group" aria-label="교환 방식">
      <button type="button" aria-pressed={!chain} onClick={()=>setChain(false)}>두 수업 교환</button>
      <button type="button" aria-pressed={chain} onClick={()=>setChain(true)}>연쇄 교환</button>
    </div>
    {!pair||!report?<p role="status">최신 시간표와 승인 내역을 확인해 주세요.</p>
      :'error' in pair?<p role="status">{pair.error}</p>
      :checks.busy?<p role="status">교사와 교실을 확인하고 있어요.</p>
      :chains?<ChainComparison {...props} first={pair.first} choices={chains} report={report}/>
      :!choices?.length?<div role="status">교사와 교실을 확인하지 못했어요.
        {checks.retry&&<button type="button" onClick={checks.retry}>배정 다시 확인</button>}</div>
      :<SwapComparison first={pair.first} choices={choices} report={report} exact={pair.exact}
        custom={hoursStatus==='custom'} onOpenExchange={onOpenExchange}/>}
  </section>
}
