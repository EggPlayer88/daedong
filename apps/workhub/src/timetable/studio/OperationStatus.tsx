import { useEffect, useMemo, useState } from 'react'
import type { WorkspaceProps } from '../designer-model'
import { ServiceError } from '../../services/service-values'
import { recoveryScope } from '../../services/recovery-scope'
import type { NeisServer } from '../../neis/server'
import { lostAccess } from './comparison'
import { readDesk, termFor, validDate, type DeskIntent } from './desk'
import { localTime } from './internal'
import { loadComparisonLedger } from './operation-ledger-source'
import { checkOverlap, reviewPublished } from './operation-status'
import type { Register } from './register'
import type { HoursItem } from './analysis'
import { publicationWindow, teacherWeek } from './teacher-publication'
import { loadWeeklyInbox } from './weekly-inbox'
import styles from './operation-status.css?inline'

type Props=Pick<WorkspaceProps,'connection'|'member'|'revision'|'date'> & {
  register:Register; effective:Register; items:HoursItem[]; current:boolean; ready:boolean
  server:NeisServer; onAccessLost:()=>void; refresh:()=>void; review:(intent:DeskIntent)=>void
  inbox?:(day:string)=>void; operations?:(day:string)=>void; ledger:(day:string)=>void; subject:(item:HoursItem)=>void
}

async function inspect(props:Props,day:string,active:()=>boolean){
  const {connection,member,server,register,effective}=props
  const span=publicationWindow(day)
  const {from,to,year}=span
  // 외부 조회·시수 반영은 하지 않는다. 같은 화면에서 읽은 판과 다르면 과거 수치를 합치지 않는다.
  const read=async()=>readDesk(await server.desk(member,year,'inspect',{from,to}),member,year,{from,to})
  const desk=await read()
  if(!active())return
  if(desk.version!==register.internal?.version)return {stale:true} as const
  const held=Object.entries(desk.heldDays??{}).filter(([,v])=>v!=='empty').map(([d])=>d).sort()
  const summary={stale:false as const,held,hasReceipt:desk.heldDays!==undefined,at:Date.now()}
  const [requests,schedule]=await Promise.allSettled([
    loadWeeklyInbox(connection,member.id,day),
    (async()=>{
      const overlaps:ReturnType<typeof checkOverlap>=[]
      const ledger=await loadComparisonLedger({connection,member,active,progress:()=>{},
        onWindow:view=>overlaps.push(...checkOverlap(view,span))},span,effective,register)
      if(!ledger||!active())return
      const board=teacherWeek(await server.teacherPublication(member,year,from,to),member,span)
      return {...reviewPublished(ledger,board),overlaps}
    })(),
  ])
  if(!active())return
  for(const part of [requests,schedule]){
    if(part.status==='rejected'&&lostAccess(part.reason)&&part.reason?.code!=='NOT_READY')throw part.reason
  }
  if((await read()).token!==desk.token)return {stale:true} as const
  return {...summary,requests:requests.status==='fulfilled'?requests.value:undefined,
    schedule:schedule.status==='fulfilled'?schedule.value:undefined}
}

export function OperationStatus(props:Props){
  const {register,member,date,current,ready,revision,connection,server,review}=props
  const term=termFor(register.year)
  const [day,choose]=useState(validDate(date,term)?date:register.cutoff)
  const [attempt,reload]=useState(0)
  const scope=recoveryScope(member)
  const key=useMemo(()=>({day,attempt,scope,register,revision,connection,current,ready,server,effective:props.effective}),
    [day,attempt,scope,register,revision,connection,current,ready,server,props.effective])
  const [state,set]=useState<{key:typeof key;result?:Awaited<ReturnType<typeof inspect>>}>()
  useEffect(()=>{
    if(!attempt||!current||!ready)return
    let running=true
    void inspect(props,day,()=>running).then(result=>{
      if(running)set({key,result})
    }).catch(error=>{
      if(!running)return
      if(lostAccess(error)&&!(error instanceof ServiceError&&error.code==='NOT_READY'))props.onAccessLost()
      set({key})
    })
    return ()=>{running=false}
  },[key])
  const busy=current&&ready&&attempt>0&&key!==state?.key
  const result=state?.key===key?state.result:undefined
  const data=result&&!result.stale?result:undefined
  const schedule=data?.schedule
  const short=props.items.filter(i=>i.status==='short')
  const unknown=props.items.filter(i=>i.status==='unset').length
  const span=publicationWindow(day)
  const desk=register.desk
  if(!desk)return null
  return <section className="hr-card tt-status" aria-label="시간표 운영 현황">
    <style>{styles}</style>
    <div className="hr-line"><h3>시간표 운영 현황</h3>
      <small>{current?'학년도 기준 · '+(desk.receivedAt?'최근 수신 '+localTime(desk.receivedAt):'수신 시각 미확인'):'최신 자료 확인 필요'}</small></div>
    <div className="tt-status-actions">
      <button type="button" disabled={!current} onClick={()=>review({tab:'sync'})}>나이스 검토 <strong>{desk.pending}건</strong></button>
      <button type="button" disabled={!current} onClick={()=>review({tab:'publish'})}>시수표 공개 후 변경 <strong>{desk.unpublished}칸</strong></button>
      <button type="button" disabled={!current||!ready||!short.length} onClick={()=>props.subject(short[0])}>
        예상 부족 <strong>{ready?short.length+'개 반·교과':'확인 보류'}</strong></button>
      {props.operations&&<button type="button" disabled={!current} onClick={()=>props.operations?.(day)}>학기 변경 · 필수조건 검사</button>}
    </div>
    {ready&&!!unknown&&<small>목표가 없는 {unknown}개 반·교과는 부족 판단에서 제외했습니다.</small>}
    {ready&&short.length>0&&<details><summary>예상 부족 시수 확인</summary>
      <div className="tt-status-list">{short.map(i=><button type="button" disabled={!current} key={JSON.stringify([i.className,i.subject])} onClick={()=>props.subject(i)}>
        {i.className} {i.subject} · {Math.abs(i.delta!)}시간 부족</button>)}</div></details>}
    <div className="hr-controls">
      <label>점검할 주 <input type="date" min={term.from} max={term.to} value={day} disabled={!current}
        onChange={e=>{if(validDate(e.target.value,term)){choose(e.target.value);reload(0)}}}/></label>
      <button type="button" disabled={!current||!ready||busy} onClick={()=>reload(n=>n+1)}>{busy?'점검 중…':'교환·공개본 점검'}</button>
    </div>
    <small>선택한 주의 운영표와 교사용 학급표를 대조합니다. 나이스를 새로 조회하지 않습니다.</small>
    {!ready&&<small>시수표와 승인 내역을 먼저 확인하세요. 주간 점검은 확인이 끝난 후 이용할 수 있습니다.</small>}
    {result?.stale?<p role="alert">시수표가 바뀌었습니다. <button type="button" onClick={()=>props.refresh()}>최신 시수표로 다시 확인</button></p>
      :!busy&&attempt>0&&current&&ready&&!data?<p role="alert">점검하지 못했습니다. 연결 상태를 확인하고 다시 시도하세요.</p>:null}
    {data&&<div className="tt-status-review">
      <strong>{span.from} ~ {span.to} · {localTime(new Date(data.at).toISOString())} 점검</strong>
      {!data.held.length&&<small>{data.hasReceipt?'학년도 수신 보류 0일 · 빈 응답은 제외':'수신 보류 이력 미확인'}</small>}
      {data.held.length>0&&<details><summary className="hr-attention">학년도 수신 보류 {data.held.length}일</summary>
        <div className="tt-status-list">{data.held.map(d=><button key={d} type="button" onClick={()=>review({tab:'sync',date:d})}>{d} 수신 확인</button>)}</div>
      </details>}
      <div className="tt-status-actions">
        {props.inbox&&<button type="button" onClick={()=>props.inbox?.(day)}>
          {data.requests?.partial?'교환·이동':'교환·보강'} 대기 {data.requests?data.requests.rows.length+'건':'미확인'}</button>}
        <button type="button" disabled={span.from>register.coverageEnd} onClick={()=>props.ledger(day)}>고사 검토 {schedule?schedule.exams.length+'칸':'미확인'} · 마감 원장</button>
        <button type="button" onClick={()=>review({tab:'publish',date:span.from,to:span.to})}>운영표와 교사 공개본 차이 {schedule?schedule.differences.length+'칸':'미확인'}</button>
      </div>
      {!schedule?<p role="alert">운영 수업과 공개본을 대조하지 못했습니다. 명부와 조회 범위를 확인하세요.</p>:<>
        <small>교사 시간 겹침 {schedule.overlaps.filter(o=>o.teacher).length}건 · 학급·교실 이름 겹침 {schedule.overlaps.filter(o=>!o.teacher).length}건
          {' · '}미공개 {schedule.unpublished.length}칸 · 연결 미확인 {schedule.unknown}건</small>
        <small>공동 사용·동명 공간은 별도로 확인하세요. 고정·불가 조건과 실제 정원은 확정 전 검사합니다.</small>
        <div className="tt-status-list">
          {schedule.overlaps.map((o,i)=><button type="button" key={i} disabled={!props.operations} onClick={()=>props.operations?.(o.date)}>{o.date} {o.label} · 겹침 확인</button>)}
          {schedule.exams.map(o=><button key={[o.date,o.group,o.period].join('/')} type="button" onClick={()=>props.ledger(o.date)}>
            {o.date} {o.group} {o.period}교시 · {o.planned} {o.examReason??o.state}</button>)}
          {schedule.differences.map(o=><button key={[o.date,o.group,o.period].join('/')} type="button" onClick={()=>review({tab:'publish',date:o.date})}>
            {o.date} {o.group} {o.period}교시 · 공개 {o.old} → 운영 {o.next} {o.origin}</button>)}
        </div>
      </>}
    </div>}
  </section>
}
