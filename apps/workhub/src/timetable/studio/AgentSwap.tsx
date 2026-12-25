import { useEffect, useMemo, useRef, useState } from 'react'
import { isTimetableInternalId } from '../display-labels'
import { chainApprovalGuide } from '../exchange-inbox'
import type { EditContext } from './EditImpact'
import type { Register } from './register'
import type { HoursReport, HoursRow } from './analysis'
import { useWeekChecks } from './useWeekChecks'
import { rankSwaps, swapPairing, type AgentSwapRequest } from './agent-swap'
import { chainHandoff, chainRequest, searchChains, recheckChain, sameChain, type ChainChoice } from './chain-swap'
import { ChainReview, ChainResults } from './chain-review'
import type { DeskIntent } from './desk'
import styles from './agent-swap.css?inline'

type Props={request:AgentSwapRequest;context:EditContext;register:Register;chain?:boolean;onMode:(chain:boolean)=>void;onDesk:(intent:DeskIntent)=>void}
type Choice=ReturnType<typeof rankSwaps>[number]
const label={confirmed:'교환 가능',reference:'참고 후보',unknown:'확인 필요',blocked:'교환 불가'}
const short=(day:string)=>day.slice(5).replace('-','/')
const slot=(r:HoursRow)=>short(r[0])+' '+r[3]+'교시 '+(
  isTimetableInternalId(r[4])||/\d{1,2}:\d{2}/.test(r[4])?'수업':r[4])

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

function ChainComparison({result,report,register,onDesk,context,pair,request,checks}:Props & {
  result?:ReturnType<typeof searchChains>;report:HoursReport;pair:Parameters<typeof searchChains>[0];checks:ReturnType<typeof useWeekChecks>
}){
  const {first}=pair
  const choices=result?.choices
  const [selection,select]=useState<{wanted:ChainChoice;checked:boolean}>()
  type Destination='editor'|'request'
  const opening=useRef<{target:Destination;requested:typeof selection;pair:typeof pair;context:EditContext}>(undefined)
  const {source,swap,busy,retry,refresh}=checks
  const choice=useMemo(()=>{
    if(!choices||!source||!swap)return
    if(!selection)return choices[0]
    const {wanted}=selection
    return choices.find(c=>sameChain(wanted,c))??recheckChain(wanted,pair,source,swap)
  },[selection,choices,pair,source,swap])
  const handoff=choice?.status==='confirmed'&&context.current?chainHandoff(choice,register,report):undefined
  const draft=choice&&handoff&&context.onOpenExchange?chainRequest(choice,context.member.id):undefined
  // 검토안이 바뀌거나 조회가 실패하면 이동도 취소한다. 재시도 후에는 요청서나 편집기를 직접 열어야 한다.
  useEffect(()=>{
    if(busy||!opening.current)return
    const pending=opening.current
    opening.current=undefined
    if(pending.requested!==selection||pending.pair!==pair||pending.context.member!==context.member||
      pending.context.connection!==context.connection||pending.context.staff!==context.staff||!handoff)return
    if(pending.target==='editor')onDesk(handoff)
    else if(draft)context.onOpenExchange?.(draft.date,draft.input)
  },[busy,selection,handoff,draft,onDesk,pair,context])
  function confirm(target?:Destination){
    if(!refresh)return
    if(!choice){refresh();return}
    const next={wanted:choice,checked:true}
    opening.current=target?{target,requested:next,pair,context}:undefined
    select(next)
    refresh()
  }
  const goal=(request.otherDate||request.otherPeriod)&&short(request.otherDate??request.date)+(request.otherPeriod?' '+request.otherPeriod+'교시':'')
  if(busy)return <p role="status">교사와 교실을 확인하고 있어요.</p>
  if(!result||!choices)return <div role="status">자료 부족 · 교사와 교실을 확인하지 못했어요.
    {retry&&<button type="button" onClick={retry}>배정 다시 확인</button>}</div>
  return <>
    <div className="hr-line"><b>{first[2]} · {slot(first)}</b><small>{goal?'이동 희망 '+goal:'같은 주 · 3~4교시'}</small></div>
    {!choice&&selection&&<p className="hr-attention" role="alert">배정이나 수업 조건이 달라져 검토를 중단했어요.
      {!!choices.length&&' 새로 검토할 안을 골라 주세요.'}</p>}
    <ChainResults result={result} className={first[2]} report={report} custom={context.hoursStatus==='custom'}/>
    {(choices.length>1||choices.length===1&&!choice)&&<div className="ta-swap-list" role="group" aria-label="연쇄 교환 선택">
      {choices.map((c,i)=><button type="button" key={i} aria-pressed={c===choice}
        onClick={()=>select({wanted:c,checked:false})}>
        {i+1}안 · {c.moves.length}교시 · {c.status==='confirmed'?'운영표':'기본표 참고'}
        <small>첫 이동 → {short(c.moves[0].to[0])} {c.moves[0].to[3]}교시</small>
        <small>하루 최대 {c.load.before} → {c.load.after}교시</small>
        <small>쏠림 완화 {c.load.eased}명 · 증가 {c.load.worsened}명</small>
      </button>)}
    </div>}
    {choice&&<>
      {selection?.checked&&<small className="hr-met" role="status">선택한 안의 교사·교실과 수업 조건이 같아요.</small>}
      <ChainReview choice={choice}/>
      <small>{choice.status==='reference'?'기본표 참고안 · 운영 수업 확인 필요':
        !handoff?'학급표 원본과 배정을 다시 확인해 주세요.':
        draft?chainApprovalGuide:
        '참여 교사가 직접 신청해야 해요. 교사용 협의문을 전달해 주세요.'}</small>
      {handoff&&<small>주간 편집기에서는 학급표 초안만 작성해요.</small>}
    </>}
    <div className="hr-controls">
      {draft&&<button type="button" className="hr-primary" onClick={()=>confirm('request')}>연쇄 교환 요청서 열기</button>}
      {handoff&&<button type="button" className={draft?undefined:'hr-primary'} onClick={()=>confirm('editor')}>주간 편집기에서 검토</button>}
      {refresh&&<button type="button" onClick={()=>confirm()}>교사·교실 다시 확인</button>}
      {context.onOpenExchange&&<button type="button" onClick={()=>context.onOpenExchange?.(first[0])}>교환·승인 현황</button>}
    </div>
  </>
}

export function AgentSwap(props:Props){
  const {request,context,register}=props
  const {current,report,hoursStatus,onOpenExchange}=context
  const {chain=false,onMode:setChain}=props
  const pair=useMemo(()=>current&&report&&hoursStatus!=='pending'?swapPairing(register,report,chain?
    {date:request.date,period:request.period,group:request.group}:request,chain?'chain':'pair'):undefined,
    [current,report,hoursStatus,register,request,chain])
  const checks=useWeekChecks(context,pair&&'dates' in pair?pair.dates:[])
  const choices=useMemo(()=>!chain&&pair&&'first' in pair&&checks.ready&&checks.swap&&checks.source?
    rankSwaps(pair,checks.source,checks.swap):undefined,[pair,checks.ready,checks.swap,checks.source,chain])
  const chains=useMemo(()=>chain&&pair&&'first' in pair&&checks.ready&&checks.swap&&checks.source?
    searchChains(pair,checks.source,checks.swap,request.otherDate||request.otherPeriod?
      {date:request.otherDate??request.date,period:request.otherPeriod}:undefined)
    :undefined,[pair,checks.ready,checks.swap,checks.source,chain,request])
  return <section aria-label="교환 후보 비교" className="ta-swap">
    <style>{styles}</style>
    <div className="hr-controls ta-toggle" role="group" aria-label="교환 방식">
      <button type="button" aria-pressed={!chain} onClick={()=>setChain(false)}>두 수업 교환</button>
      <button type="button" aria-pressed={chain} onClick={()=>setChain(true)}>연쇄 교환</button>
    </div>
    {!pair||!report?<p role="status">최신 시간표와 승인 내역을 확인해 주세요.</p>
      :'error' in pair?<p role="status">{pair.error}</p>
      :chain?<ChainComparison {...props} pair={pair} checks={checks} result={chains} report={report}/>
      :checks.busy?<p role="status">교사와 교실을 확인하고 있어요.</p>
      :!choices?.length?<div role="status">교사와 교실을 확인하지 못했어요.
        {checks.retry&&<button type="button" onClick={checks.retry}>배정 다시 확인</button>}</div>
      :<SwapComparison first={pair.first} choices={choices} report={report} exact={pair.exact}
        custom={hoursStatus==='custom'} onOpenExchange={onOpenExchange}/>}
  </section>
}
