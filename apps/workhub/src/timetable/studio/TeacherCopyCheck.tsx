import { useEffect, useMemo, useRef, useState } from 'react'
import type { Membership } from '../../contracts'
import { NeisError } from '../../neis/contracts'
import type { NeisServer } from '../../neis/server'
import { lostAccess, slotKey } from './comparison'
import type { Register } from './register'
import { teacherWeek, type PublishedWeek } from './teacher-publication'

type Course = {label:string; kind:string}
type Row = {date:string; group:string; period:number; current?:Course; copy?:Course; published:boolean}

// 양쪽 교시를 합쳐야 시수표에서 지운 수업도 찾는다. 공개 기간만으로 빈칸과 미공개를 구분한다.
export function teacherCopyDiff(register:Register, copy:PublishedWeek, days:string[], group:string) {
  const published = new Set(copy.published)
  const rows = new Map<string,Row>()
  function slot(date:string, group:string, period:number) {
    const key=slotKey(date,group,period)
    if(!rows.has(key)) rows.set(key,{date,group,period,published:published.has(date)})
    return rows.get(key)!
  }
  for(const [date,,c,p,raw,subject,kind] of register.rows) {
    if(!days.includes(date) || group && group!==c || kind==='학기 경계') continue
    slot(date,c,p).current={label:subject||raw,kind}
  }
  for(const [date,c,p,label,kind] of copy.rows) {
    if(!days.includes(date) || group && group!==c) continue
    slot(date,c,p).copy={label,kind}
  }
  const all=[...rows.values()]
  const differences=all.filter(r=>r.published &&
    (r.current?.label!==r.copy?.label || r.current?.kind!==r.copy?.kind))
    .sort((a,b)=>a.date.localeCompare(b.date)||a.group.localeCompare(b.group,'ko',{numeric:true})||a.period-b.period)
  const unpublished=days.filter(d=>!published.has(d))
  const empty=days.filter(d=>published.has(d)&&!all.some(r=>r.date===d&&r.copy))
  const compared=all.filter(r=>r.published).length
  return {differences,unpublished,empty,matched:compared-differences.length}
}

type Props = {
  days:string[]; group:string; register:Register; member:Membership; server:NeisServer
  onAccessLost?:()=>void
}
const short=(day:string)=>day.slice(5).replace('-','/')
const display=(item?:Course)=>!item?'빈칸':item.label+(item.kind==='고사'||item.kind==='행사'?' ('+item.kind+')':'')

export function TeacherCopyCheck({days,group,register,member,server,onAccessLost}:Props) {
  // 같은 기간의 학급 필터만 다시 적용한다. 날짜·판이나 소속이 바뀌면 이전 응답을 폐기한다.
  const request=useMemo(()=>({days,register,member,server}),[days,register,member,server])
  const [result,set]=useState<{request:typeof request; copy?:PublishedWeek; error?:string}>()
  const seq=useRef(0)
  useEffect(()=>()=>{seq.current++},[request])
  const state=result?.request===request?result:undefined
  const busy=!!state&&!state.copy&&!state.error
  async function inspect(){
    if(busy)return
    const id=++seq.current
    set({request})
    const span={year:register.year,from:days[0],to:days[days.length-1]}
    try {
      const raw=await server.teacherPublication(member,span.year,span.from,span.to)
      if(id===seq.current)set({request,copy:teacherWeek(raw,member,span)})
    }catch(e){
      if(id!==seq.current)return
      if(e instanceof NeisError && e.code==='NOT_READY'){
        set({request,error:'교사 공개본 조회가 아직 준비되지 않았습니다.'})
        return
      }
      const denied=lostAccess(e)
      set({request,error:denied?'교사 공개본 조회 권한을 확인해 주세요.':'교사 공개본을 불러오지 못했습니다.'})
      if(denied)onAccessLost?.()
    }
  }
  const diff=state?.copy&&teacherCopyDiff(register,state.copy,days,group)
  return <section aria-label="교사 공개본과 시수 기준 대조" className={state?'hr-detail':''}>
    <div className="hr-line">
      <button type="button" disabled={busy} onClick={inspect}>{busy?'공개본 조회 중…':diff?'공개본 다시 확인':'교사 공개본 비교'}</button>
      {state?.error&&<p role="alert">{state.error}</p>}
      {diff&&<span role="status">{group?group+'반':'전체 학급'} · 일치 {diff.matched}칸 · <strong className={diff.differences.length?'hr-attention':''}>차이 {diff.differences.length}칸</strong></span>}
    </div>
    {diff&&diff.unpublished.length>0&&<p>미공개 · {diff.unpublished.map(short).join(', ')}</p>}
    {diff&&diff.empty.length>0&&<p>공개본 전체 빈칸 · {diff.empty.map(short).join(', ')}</p>}
    {diff&&diff.differences.length>0&&<div className="hr-scroll" tabIndex={0}>
      <table aria-label="공개본과 다른 교시">
        <thead><tr><th>날짜 · 학급</th><th>교시</th><th>교사 공개본</th><th>시수 기준</th></tr></thead>
        <tbody>{diff.differences.map(r=><tr key={slotKey(r.date,r.group,r.period)}>
          <th scope="row">{short(r.date)} · {r.group}</th><td>{r.period}</td><td>{display(r.copy)}</td>
          <td>{display(r.current)}{register.beforeApproval?.has(slotKey(r.date,r.group,r.period))&&<small>승인</small>}</td>
        </tr>)}</tbody>
      </table>
    </div>}
  </section>
}
