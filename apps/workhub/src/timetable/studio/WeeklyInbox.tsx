import { useEffect, useMemo, useRef, useState } from 'react'
import { recoveryScope } from '../../services/recovery-scope'
import { ServiceError } from '../../services/service-values'
import type { WorkspaceProps } from '../designer-model'
import { timetableDateOffset } from '../operations-calendar'
import { exchangeDeadline } from '../exchange-inbox'
import { lostAccess } from './comparison'
import { inboxLabels, inboxWeek, loadWeeklyInbox, type InboxAction, type InboxItem } from './weekly-inbox'
import styles from './weekly-inbox.css?inline'

type Props = Pick<WorkspaceProps,'connection'|'member'|'date'|'revision'> & {
  current:boolean; today?:string; onAccessLost:()=>void
  onClose:()=>void
  onOpen:(mode:'exchange'|'interventions', date:string, requestId?:string)=>void
}
type Result = Awaited<ReturnType<typeof loadWeeklyInbox>>
const short = (date:string) => Number(date.slice(5,7))+'/'+Number(date.slice(8))
const filters = Object.keys(inboxLabels) as InboxAction[]

export function InboxRequests({rows,partial,thisWeek,onOpen}: Result & Pick<Props,'onOpen'> & {thisWeek:boolean}) {
  const [filter,select]=useState<InboxAction>()
  const [limit,expand]=useState(8)
  const [clock,tick]=useState(Date.now)
  const pending=rows.filter(row=>row.expires>clock)
  const expires=Math.min(...pending.map(row=>row.expires))
  useEffect(()=>{
    if (!Number.isFinite(expires)) return
    const timer=setTimeout(()=>tick(Date.now()),Math.max(1,Math.min(expires-Date.now(),60_000)))
    return ()=>clearTimeout(timer)
  },[expires,clock])
  const visible=filter?pending.filter(r=>r.action===filter):pending
  return <>
    {partial&&<small role="status">대강·보강을 조회할 수 없어 교환·이동만 표시합니다.</small>}
    <div className="wi-filters" role="group" aria-label="처리할 요청">
      {filters.map(key=><button type="button" key={key} aria-pressed={filter===key}
        onClick={()=>{select(key===filter?undefined:key);expand(8)}}>
        {inboxLabels[key]} <strong>{pending.filter(r=>r.action===key).length}</strong>
      </button>)}
    </div>
    {visible.length?<ul className="wi-items">
      {visible.slice(0,limit).map(row=>{
        const deadline = exchangeDeadline(row.expires,clock)
        return <li key={row.mode+'/'+row.requestId}>
        <button type="button" aria-label={[inboxLabels[row.action],short(row.date),row.label,row.detail,'요청 열기'].filter(Boolean).join(' ')}
          aria-description={deadline.label}
          onClick={()=>{
            if (row.expires<=Date.now()) {tick(Date.now());return}
            onOpen(row.mode,row.date,row.requestId)
          }}>
          <span className="wi-status" data-action={row.action}>{inboxLabels[row.action]}</span>
          <span className="wi-main"><b>{short(row.date)} · {row.label}</b>{row.detail&&<small>{row.detail}</small>}</span>
          <span className="wi-deadline" data-urgent={deadline.urgent}>{deadline.label}</span>
          <span aria-hidden="true">›</span>
        </button>
      </li>})}
    </ul>:<p className="hr-muted" role="status">{filter?inboxLabels[filter]+' 항목이 없습니다.':
      (thisWeek?'이번 주':'선택한 주')+(partial?' 대기 중인 교환·이동 요청이 없습니다.':' 대기 중인 요청이 없습니다.')}</p>}
    {visible.length>limit&&<button type="button" onClick={()=>expand(n=>n+8)}>요청 더 보기 · {visible.length-limit}건 남음</button>}
  </>
}

function Week({date,today=date,member,connection,revision,onAccessLost,onOpen}:Props) {
  const [from,choose]=useState(()=>inboxWeek(date).from)
  const [version,retry]=useState(0)
  const todayFrom=inboxWeek(today).from
  const {id}=member
  const scope=recoveryScope(member)
  const request=useMemo(()=>({from,version,connection,revision,scope,id}),[from,version,connection,revision,scope,id])
  const [response,finish]=useState<{request:typeof request; result?:Result}>()
  const clear=useRef(onAccessLost)
  clear.current=onAccessLost
  useEffect(()=>{
    let active=true
    void loadWeeklyInbox(connection,id,from).then(result=>{
      if(active)finish({request,result})
    }).catch(error=>{
      if(!active)return
      if(lostAccess(error)&&!(error instanceof ServiceError&&error.code==='NOT_READY'))clear.current()
      else finish({request})
    })
    return ()=>{active=false}
  },[request])
  // 월요일이 같아도 소속·권한·조회 판이 바뀌면 이전 목록은 즉시 닫는다.
  const busy=request!==response?.request
  const to=timetableDateOffset(from,6)
  return <>
    <div className="wi-toolbar">
    <div className="wi-week">
      <button type="button" aria-label="이전 주" onClick={()=>choose(timetableDateOffset(from,-7))}>‹</button>
      <span>{from.slice(0,4)}. {short(from)} – {from.slice(0,4)!==to.slice(0,4)&&to.slice(0,4)+'. '}{short(to)}</span>
      <button type="button" aria-label="다음 주" onClick={()=>choose(timetableDateOffset(from,7))}>›</button>
    </div>
    <div className="wi-refresh">
      {from!==todayFrom&&<button type="button" onClick={()=>choose(todayFrom)}>이번 주</button>}
      <button type="button" disabled={busy} onClick={()=>retry(n=>n+1)}>다시 조회</button>
    </div>
    </div>
    {busy?<p role="status">요청 확인 중…</p>:response?.result?
      <InboxRequests {...response.result} thisWeek={from===todayFrom} onOpen={onOpen}/>:
      <p role="alert">요청을 불러오지 못했습니다. 다시 조회해 주세요.</p>}
  </>
}

export function WeeklyInbox(props:Props) {
  const {current,date,today=date,member}=props
  let valid=true
  try {inboxWeek(date);inboxWeek(today)} catch {valid=false}
  return <section aria-label="주간 승인함" className="hr-card wi-inbox">
    <style>{styles}</style>
    <div className="hr-line"><h3>주간 승인함</h3>
      <button type="button" aria-label="승인함 닫기" className="hr-close-inbox" onClick={props.onClose}>닫기</button>
    </div>
    {!valid?<p role="alert">조회 날짜를 확인해 주세요.</p>:!current?<p role="status">최신 시간표 확인 중…</p>:
      <Week key={JSON.stringify([date,recoveryScope(member)])} {...props}/>}
  </section>
}
