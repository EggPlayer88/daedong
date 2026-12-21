import { useEffect, useMemo, useRef, useState } from 'react'
import { RosterOperatingBridgePanel } from '../RosterOperatingBridgePanel'
import type { RosterOperatingServer } from '../roster-bridge-contracts'
import type { Snapshot } from '../../teacher-roster/contracts'
import { loadLedger } from './operation-ledger-source'
import { checkMonth, daysIn, monthsIn, type Readiness } from './year-schedule'
import { connectionForDay, savedSheetDays, type ConnectionContext } from './year-connection'
import { lostAccess, slotKey } from './comparison'
import { download } from './register'
import { LessonSheet } from './LessonSheet'
import styles from './year-schedule.css?inline'

type Props=Omit<ConnectionContext,'active'> & {
  current:boolean; day:string; group:string; groups:string[]; onDate:(date:string)=>void; onClass:(group:string)=>void
  onWeek:(date:string,group:string)=>void; onCompare:(date:string,group:string,period?:number)=>void
  onLock:(value:boolean)=>void; onRefresh:()=>void; onAccessLost:()=>void
  sharedStaff:boolean; onImport:()=>void; onShared?:()=>void
}
const monthOf=(day:string)=>day.slice(0,7)
const label=(d:string)=>Number(d.slice(5,7))+'/'+Number(d.slice(8))+' '+'일월화수목금토'[new Date(d+'T00:00:00Z').getUTCDay()]
const state=(item:Readiness,today:string)=>item.saved?'수업안 저장됨':item.notes.length?'확인 필요':item.input?'연결 검토':!item.lessons?'—':
  item.linked===item.lessons?'일치':item.date<today?'미연결':'대조 필요'

export function YearSchedule(props:Props){
  const {register,day,group,groups,onDate,onClass,onWeek,onCompare,today,current,member,connection,onLock}=props
  const months=useMemo(()=>monthsIn(register),[register])
  const span=months.find(s=>monthOf(s.from)===monthOf(day))??months[months.length-1]
  const selected=day>=span.from&&day<=span.to?day:span.from
  const [audit,save]=useState<{rows:Readiness[];revision:number}>()
  const [busy,wait]=useState(false),[error,warn]=useState('')
  const [bridge,prepare]=useState<{server:RosterOperatingServer;entry:Readiness}>()
  const [locked,lock]=useState(false)
  const [making,openSheet]=useState(false)
  const generation=useRef(0), running=useRef(false)
  const live=useRef(current);live.current=current
  useEffect(()=>{onLock(locked);return ()=>onLock(false)},[locked,onLock])
  useEffect(()=>{
    generation.current++;running.current=false;wait(false);warn('');save(undefined)
    if(!locked)prepare(undefined)
    return ()=>{generation.current++}
  },[span,register,current,member.id,connection,props.staff])
  const rows=register.rows.filter(r=>r[0]>=span.from&&r[0]<=span.to)
  const map=new Map(rows.map(r=>[slotKey(r[0],r[2],r[3]),r]))
  const periods=Array.from({length:register.rows.reduce((n,r)=>Math.max(n,r[3]),1)},(_,i)=>i+1)
  const dates=daysIn(span)
  const lines=dates.filter(d=>d===selected||rows.some(r=>r[0]===d))
  const picked=audit?.rows.find(r=>r.date===selected)
  const assigned=rows.filter(r=>r[2]===group&&r[5]).length
  async function inspect(){
    if(!current||running.current||bridge)return
    const id=++generation.current
    const active=()=>id===generation.current&&live.current
    running.current=true;wait(true);warn('');save(undefined)
    let snapshot:Snapshot|undefined
    try{
      const ledger=await loadLedger({connection,member,active,progress:()=>{},onVerifiedRoster:s=>{snapshot=s}},span,register)
      if(!active()||!ledger||!snapshot)return
      const saved=span.to>=today?await savedSheetDays(props,span.from):undefined
      if(!active())return
      const rows=checkMonth(span,today,register,snapshot,ledger,props.staff,saved)
      save({rows,revision:snapshot.revision})
      const next=rows.find(r=>r.date===selected&&r.saved)??rows.find(r=>r.date>=today&&r.input)??rows.find(r=>r.date>=today&&r.notes.length)
      if(next)onDate(next.date)
    }catch(e){
      if(active()){
        if(lostAccess(e))props.onAccessLost()
        else warn('명부나 운영 수업을 확인하지 못했습니다. 다시 대조해 주세요.')
      }
    }finally{if(id===generation.current){running.current=false;wait(false)}}
  }
  function start(){
    if(!picked?.input||!audit||!current||bridge)return
    const id=generation.current
    const server=connectionForDay({...props,active:()=>live.current&&generation.current===id},picked.input,audit.revision)
    prepare({server,entry:picked})
  }
  if(making)return <LessonSheet key={[member.schoolId,member.id,register.year,span.from].join('/')} {...props} span={span} selected={selected} onLock={lock}
    onBack={()=>{openSheet(false);save(undefined)}}/>
  if(bridge&&bridge.entry.input)return <section className="hr-card hy-bridge" aria-label="선택일 운영 연결">
    <style>{styles}</style>
    <div className="hr-line"><button type="button" disabled={locked} onClick={()=>prepare(undefined)}>‹ 연간 시간표</button>
      <strong>{bridge.entry.date} · 전체 학급 {bridge.entry.lessons}교시</strong></div>
    <RosterOperatingBridgePanel server={bridge.server} member={member} date={today} prepared={bridge.entry.input}
      canManage={current} disabled={!current} onLock={lock} onPublished={props.onRefresh}/>
  </section>
  return <section className="hr-card hy-year" aria-label="학년도 전체 시간표">
    <style>{styles}</style>
    <div className="hr-line"><h3>{span.from.slice(0,4)}년 {Number(span.from.slice(5,7))}월 · {group}반 <small>{assigned}시간</small></h3>
      <div className="hr-controls">
        <select aria-label="연간 시간표 학급" value={group} onChange={e=>onClass(e.target.value)}>
          {groups.map(c=><option key={c} value={c}>{c}반</option>)}</select>
        {today>=months[0].from&&today<=register.coverageEnd&&<button type="button" onClick={()=>onDate(today)}>오늘</button>}
        <button type="button" onClick={()=>download(register.year+'_연간시간표',[
          ['날짜','학년','반','교시','관리실 과목','시수 과목','종류'],...register.rows.map(r=>[r[0],...r[2].split('-'),r[3],r[4],r[5],r[6]])])}>전 학급 CSV</button>
      </div>
    </div>
    <div className="hy-months" role="group" aria-label="학년도 월 선택">
      {months.map(m=><button type="button" key={m.from} aria-label={monthOf(m.from)+' 시간표'} aria-pressed={m===span}
        onClick={()=>onDate(m.from===span.from?selected:register.rows.find(r=>r[0]>=m.from&&r[0]<=m.to)?.[0]??m.from)}>
        {Number(m.from.slice(5,7))}월</button>)}
    </div>
    <div className="hy-link">
      <div className="hr-line">
        <strong>전체 학급 · 운영 수업</strong>
        <div className="hr-controls">
          <button type="button" disabled={!current||busy} onClick={()=>void inspect()}>
            {busy?'대조 중…':audit?'이달 다시 대조':'이달 연결 점검'}</button>
          {register.internal?.confirmedAt&&<button type="button" className="hr-primary" disabled={!current||busy}
            onClick={()=>openSheet(true)}>{picked?.saved?'날짜별 수업안 열기':'운영 수업안 만들기'}</button>}
        </div>
      </div>
      {current&&<div className="hr-line">
        <small>{props.staff?(props.sharedStaff?'공동 담당':'이번 엑셀 담당'):'기본표 담당 대조'}</small>
        <div className="hr-controls">
          <button type="button" disabled={busy} onClick={props.onImport}>엑셀 담당 불러오기</button>
          {props.onShared&&<button type="button" disabled={busy} onClick={props.onShared}>공동 담당 관리</button>}
        </div>
      </div>}
      {!current&&<small>승인 내역과 최신 자료 확인 후 점검할 수 있습니다.</small>}
      {error&&<p role="alert">{error}</p>}
      {audit&&picked&&<div>
        <div className="hr-controls hy-counts" role="status">
          <span>운영표 일치 {audit.rows.reduce((sum,r)=>sum+r.linked,0)}교시</span>
          <span>연결 후보 {audit.rows.filter(r=>r.input).length}일</span>
          <span>확인 필요 {audit.rows.filter(r=>r.notes.length).length}일</span>
        </div>
        <div className="hr-line"><strong>{label(selected)} · {state(picked,today)}</strong>
          {picked.input&&<button type="button" onClick={start}>이 날짜 연결 검토</button>}
          {!!picked.notes.length&&<button type="button" onClick={()=>onCompare(selected,group)}>기본표 대조</button>}
        </div>
        {picked.input&&<small>{picked.title} · 주간표 {picked.lessons}교시 일치 · 엑셀 담당 대조 {picked.staffChecked}교시</small>}
        {!!picked.notes.length&&<details open key={selected}><summary>{picked.notes[0]}{picked.notes.length>1?' 외 '+(picked.notes.length-1)+'건':''}</summary>
          {picked.notes.length>1&&<ul>{picked.notes.slice(1).map((n,i)=><li key={i}>{n}</li>)}</ul>}</details>}
      </div>}
    </div>
    <div className="hr-line"><div className="hr-controls">
      <input type="date" aria-label="연간 시간표 날짜" value={selected} min={months[0].from} max={register.coverageEnd}
        onChange={e=>{const d=e.target.value;if(d>=months[0].from&&d<=register.coverageEnd)onDate(d)}}/>
      <button type="button" onClick={()=>onWeek(selected,group)}>주간표 열기</button>
    </div><small>과목 선택 → 교시 대조</small></div>
    <div className="hr-scroll" tabIndex={0}>
      <table aria-label={monthOf(span.from)+' '+group+'반 월간표'}><thead><tr><th>날짜</th>
        {periods.map(p=><th key={p}>{p}교시</th>)}{audit&&<th>전 학급</th>}</tr></thead>
        <tbody>{lines.map(d=>{
          const info=audit?.rows.find(r=>r.date===d)
          return <tr key={d} data-focus={d===selected}>
            <th scope="row"><button type="button" aria-pressed={d===selected} aria-current={d===today?'date':undefined} onClick={()=>onDate(d)}>{label(d)}</button></th>
            {periods.map(p=>{
              const row=map.get(slotKey(d,group,p))
              return <td key={p}>{row?<button type="button" data-type={row[6]} onClick={()=>onCompare(d,group,p)}
                aria-label={d+' '+group+'반 '+p+'교시 '+row[4]+' 대조'}>{row[5]||row[4]}{row[6]==='고사'&&<small>고사</small>}</button>:'—'}</td>
            })}
            {info&&<td><button type="button" className={info.notes.length?'hr-attention':''} onClick={()=>onDate(d)}>{state(info,today)}</button></td>}
          </tr>
        })}</tbody>
      </table>
    </div>
  </section>
}
