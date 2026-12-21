import { useEffect, useRef, useState } from 'react'
import { lostAccess } from './comparison'
import { localTime } from './internal'
import type { ConnectionContext } from './year-connection'
import type { Assignment } from './lesson-sheet'
import { readLatest, readReceipt, readReview, type Approval, type Review } from './dated-approval'

type Props=Pick<ConnectionContext,'member'|'server'|'register'|'today'>&{
  rows:Assignment[]; month:string; version:number; stale:boolean
  onClose:(refresh:boolean)=>void; onAccessLost:()=>void
}
const label=(d:string)=>Number(d.slice(5,7))+'/'+Number(d.slice(8))+' ('+'일월화수목금토'[new Date(d+'T00:00:00Z').getUTCDay()]+')'

export function DatedApproval({member,server,register,today,rows,month,version,stale,onClose,onAccessLost}:Props){
  const [dates,select]=useState<string[]>([]), [review,setReview]=useState<Review>()
  const [latest,show]=useState<Approval|null>(null), [checked,check]=useState(false)
  const [pending,wait]=useState('조회 중…'), [error,warn]=useState(''), [notice,notify]=useState('')
  const [uncertain,recover]=useState(false), [done,finish]=useState(false)
  const active=useRef(0), sending=useRef(false)
  const days=[...new Set(rows.map(r=>r.date))].sort().map(date=>{
    const list=rows.filter(r=>r.date===date)
    const missing=list.filter(r=>!r.ids.length||r.conflict).length
    const temporary=list.filter(r=>r.temporary.length).length
    const joint=list.filter(r=>r.ids.length>1).length
    return {date,count:list.length,available:date>today&&!missing,summary:[
      date<=today&&'오늘·과거',missing&&'담당 확인 '+missing,temporary&&'임시 '+temporary,joint&&'공동 '+joint,
    ].filter(Boolean).join(' · ')}
  })
  const choices=days.filter(d=>d.available).map(d=>d.date)
  const counts=new Map(days.map(d=>[d.date,d.count]))
  const total=dates.reduce((n,d)=>n+(counts.get(d)??0),0)
  const selection={month,version,dates}
  const locked=!!pending||uncertain||done
  const approved=review?.approved&&review.approval
  const send=(action:string,body:Record<string,unknown>)=>server.desk(member,register.year,action,body)

  function choose(next:string[]){
    if(locked)return
    select(next.sort());setReview(undefined);check(false);warn('');notify('')
  }

  async function request(action:'dated_latest'|'dated_review'|'approve_dated'|'apply_dated'|'dated_result'){
    if(sending.current)return
    const prior=latest
    const id=++active.current
    const current=()=>id===active.current
    const processing=action==='apply_dated'
    sending.current=true
    wait(processing?'운영 반영 중…':action==='approve_dated'?'비공개 승인 중…':'조회 중…')
    check(false);warn('');notify('')
    try{
      if(action==='dated_latest'){
        const info=readLatest(await send(action,{month}),member,month)
        if(current())show(info)
      }else if(processing||action==='dated_result'){
        if(!prior||processing&&(!checked||!approved||!review?.ready||stale||uncertain||done))return
        const body=processing?{...selection,key:prior.key,token:review!.token,confirmVisible:true}:
          {month,key:prior.key,number:prior.number}
        const at=readReceipt(await send(action,body),member,month,prior)
        if(!current())return
        if(at){
          recover(false);finish(true);setReview(undefined)
          notify('운영 반영 완료 · '+localTime(at)+' · '+prior.dates.length+'일 '+prior.count+'교시')
        }else{
          recover(uncertain||processing)
          notify('완료 기록이 없습니다. 요청 직후라면 잠시 뒤 결과를 다시 조회하세요.')
        }
      }else{
        if(stale||!dates.length||dates.some(d=>!choices.includes(d))||locked)return
        if(action==='approve_dated'&&(!review||review.approved||!review.checks.every(c=>c.canApprove)))return
        const body=action==='approve_dated'?{...selection,token:review!.token}:selection
        const next=readReview(await send(action,body),member,selection,counts)
        if(!current())return
        setReview(next);show(next.approval)
        if(next.approved)notify('비공개 승인 완료 · 교사 시간표는 그대로입니다.')
      }
    }catch(e){
      if(!current())return
      if(lostAccess(e)){onAccessLost();return}
      setReview(undefined)
      const code=(e as {code?:string})?.code
      if(code==='CONFLICT')warn('승인 기준이 바뀌었거나 반영할 수 없는 날짜입니다. 최신 수업안을 확인하세요.')
      else if(processing){recover(true);warn('반영 결과를 확인하지 못했습니다. 재전송 없이 결과만 조회하세요.')}
      else if(action==='approve_dated')warn('승인 결과가 불확실합니다. 선택한 날짜를 다시 점검하세요.')
      else warn('조회에 실패했습니다. 잠시 뒤 다시 확인하세요.')
    }finally{
      if(current()){sending.current=false;wait('')}
    }
  }
  useEffect(()=>{
    void request('dated_latest')
    return ()=>{active.current++;sending.current=false}
  },[])

  return <section className="hr-card hl-sheet" aria-label="수업안 일괄 승인">
    <div className="hr-line">
      <h3>{Number(month.slice(5))}월 일괄 승인 <small>관리자 전용</small></h3>
      <button type="button" disabled={!!pending} onClick={()=>onClose(done||uncertain)}>‹ 수업안</button>
    </div>
    {latest&&<div className="hl-prompt">
      <div className="hr-line">
        <strong>최근 승인 · {latest.dates.length}일 {latest.count}교시</strong>
        <small>{localTime(latest.approvedAt)}{latest.version!==version&&' · 이전 저장안'}</small>
      </div>
      <div>{latest.dates.map(label).join(' · ')}</div>
      <div className="hr-controls">
        {!stale&&latest.version===version&&latest.dates.every(d=>choices.includes(d))&&
          <button type="button" disabled={locked} onClick={()=>choose([...latest.dates])}>승인한 날짜 선택</button>}
        <button type="button" disabled={!!pending||done} onClick={()=>void request('dated_result')}>운영 반영 결과 조회</button>
      </div>
    </div>}
    {stale&&!done&&<p role="alert">저장 기준이 바뀌었습니다. 수업안을 다시 만든 뒤 승인하세요.</p>}
    {!stale&&!done&&!uncertain&&<>
      <div className="hr-line">
        <strong>선택 {dates.length}일 · {total}교시</strong>
        <div className="hr-controls">
          <button type="button" disabled={locked||!choices.length} onClick={()=>choose(choices)}>승인 후보 전체 선택</button>
          <button type="button" disabled={locked||!dates.length} onClick={()=>choose([])}>해제</button>
        </div>
      </div>
      <div className="hd-days">
        {days.map(d=>{
          const result=review?.checks.find(c=>c.date===d.date)
          return <label key={d.date} data-pick={dates.includes(d.date)}>
            <input type="checkbox" disabled={!d.available||locked} checked={dates.includes(d.date)}
              onChange={e=>choose(e.target.checked?[...dates,d.date]:dates.filter(v=>v!==d.date))}/>
            <b>{label(d.date)}</b><span>{d.count}교시</span>
            <small data-warn={!!result?.reasons.length}>
              {result?result.reasons.join(' · ')||'점검 통과':d.summary||'담당 연결'}
            </small>
          </label>
        })}
      </div>
      <div className="hr-controls">
        <button type="button" className={review?'':'hr-primary'} disabled={locked||!dates.length}
          onClick={()=>void request('dated_review')}>{review?'다시 점검':'선택일 점검'}</button>
        {review&&!approved&&review.checks.every(c=>c.canApprove)&&
          <button type="button" className="hr-primary" disabled={locked} onClick={()=>void request('approve_dated')}>
            {dates.length}일 비공개 승인
          </button>}
      </div>
      {review&&!approved&&(!review.checks.every(c=>c.canApprove)?
        <p role="alert">승인할 수 없는 날짜를 제외한 뒤 다시 점검하세요.</p>:
        <small>{latest?'이번 달의 기존 승인 이력은 보존하고 새 선택을 승인합니다. ':''}비공개 승인만으로 교사에게 보이지 않습니다.</small>)}
    </>}
    {pending&&<p role="status">{pending}</p>}
    {error&&<p role="alert">{error}</p>}
    {notice&&<p role="status" className="hr-met">{notice}</p>}
    {approved&&review&&!uncertain&&!done&&<div className="hl-prompt">
      <strong>운영 반영 · {dates.length}일 {total}교시</strong>
      {!review.ready?<span>{review.checks.some(c=>c.reasons.length)?
        '표시된 항목을 해결해야 운영에 반영할 수 있습니다.':'운영 반영 서버의 준비 상태를 확인할 수 없습니다.'}</span>:<>
        <label className="hd-visible"><input type="checkbox" checked={checked} disabled={locked} onChange={e=>check(e.target.checked)}/>
          반영 즉시 교사가 수업을 조회할 수 있음을 확인했습니다.</label>
        <button type="button" className="hr-primary" disabled={locked||!checked}
          onClick={()=>void request('apply_dated')}>선택한 {total}교시 운영 반영</button>
      </>}
    </div>}
  </section>
}
