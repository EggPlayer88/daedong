import { useEffect, useMemo, useState } from 'react'
import type { WorkspaceProps } from '../designer-model'
import { addDays, iso, NeisError, range } from '../../neis/contracts'
import { Action, DesignSurface } from '../../design/Primitives'
import { Glyph } from '../../design/Symbol'
import { useServer } from '../../neis/shared'
import { recoveryScope } from '../../services/recovery-scope'
import { publicationWindow, teacherWeek, type PublishedWeek, type PublishedLesson } from './teacher-publication'
import { localTime } from './internal'
import styles from './teacher-publication.css?inline'

type Props=Pick<WorkspaceProps,'connection'|'member'|'date'|'revision'> & {
  initialDate?:string; initialGroup?:string; onSelection?:(date:string,group:string)=>void
}
const dayOfWeek=(d:string)=>new Date(d+'T00:00:00Z').getUTCDay()
const dayName=(d:string)=>'일월화수목금토'[dayOfWeek(d)]
const stamp=(d:string)=>Number(d.slice(5,7))+'/'+Number(d.slice(8))
const className=(group:string)=>group.replace('-','학년 ')+'반'
const groupOrder=(a:string,b:string)=>a.localeCompare(b,'ko',{numeric:true})
const slot=(d:string,p:number)=>d+'/'+p

function errorMessage(e:unknown) {
  if(e instanceof NeisError){
    if(['FORBIDDEN','CANCELLED','INACTIVE_MEMBERSHIP','UNAUTHENTICATED'].includes(e.code))
      return '시간표 조회 권한을 확인해 주세요.'
    if(e.code==='NOT_READY')return '학교 시간표가 아직 준비되지 않았습니다.'
  }
  return '학급 시간표를 불러오지 못했습니다.'
}

export function TeacherPublication(props:Props) {
  return <DesignSurface><section aria-label="학급 시간표" className="tp-view">
    <style>{styles}</style>
    <Schedule key={recoveryScope(props.member)+'/'+props.date} {...props}/>
  </section></DesignSurface>
}

function Schedule({connection,member,date,revision,initialDate,initialGroup,onSelection}:Props) {
  const server=useServer(connection)
  const term=range('schedule',date)
  const [selected,setDate]=useState(()=>{
    if(!initialDate||initialDate<term.from||initialDate>term.to)return date
    try{return iso(initialDate)}catch{return date}
  })
  const [group,setGroup]=useState(initialGroup&&/^[1-9]\d?-[1-9]\d?$/.test(initialGroup)?initialGroup:'')
  const [daily,mode]=useState(false)
  const [attempt,retry]=useState(0)
  const {from,to,year}=publicationWindow(selected)
  // 조회 조건이 바뀌는 순간 이전 표를 지운다. 같은 주의 학급·요일 선택은 현재 공개판 안에서만 바꾼다.
  const request=useMemo(()=>({server,from,to,year,revision,attempt}),[server,from,to,year,revision,attempt])
  const [response,loaded]=useState<{request:typeof request; data?:PublishedWeek; error?:string}>()
  useEffect(()=>{
    let current=true
    void server.teacherPublication(member,year,from,to).then(raw=>{
      if(current)loaded({request,data:teacherWeek(raw,member,request)})
    }).catch(e=>{if(current)loaded({request,error:errorMessage(e)})})
    return ()=>{current=false}
  },[request])
  const state=response?.request===request?response:undefined
  const data=state?.data
  const groups=useMemo(()=>Array.from(new Set(data?.rows.map(r=>r[1]))).sort(groupOrder),[data])
  const currentGroup=data?(group||groups[0]):undefined
  // 주를 옮겨도 선택한 반을 유지해 다른 반의 공개 자료와 섞이지 않도록 한다.
  function choose(next:string){
    setGroup(next)
    onSelection?.(selected,next)
  }
  function move(next:string){
    const keep=currentGroup??group
    setDate(next)
    setGroup(keep)
    onSelection?.(next,keep)
  }
  const bounds=(d:string)=>d<term.from?term.from:d>term.to?term.to:d
  const period=daily?'날':'주'
  return <>
    {initialDate && (initialDate<term.from || initialDate>term.to) && <p role="status">선택한 날짜는 학급표 공개 조회 범위 밖입니다. {term.from} ~ {term.to} 중에서 선택해 주세요.</p>}
    <div className="tp-toolbar">
      <select aria-label="시간표 학급" disabled={!groups.length} value={currentGroup??''} onChange={e=>choose(e.target.value)}>
        {!currentGroup&&<option value="">학급</option>}
        {currentGroup&&!groups.includes(currentGroup)&&<option value={currentGroup}>{className(currentGroup)}</option>}
        {groups.map(c=><option key={c} value={c}>{className(c)}</option>)}
      </select>
      <div role="group" aria-label="표시 방식" className="tp-mode">
        <button type="button" aria-pressed={!daily} onClick={()=>mode(false)}>주간</button>
        <button type="button" aria-pressed={daily} onClick={()=>mode(true)}>일간</button>
      </div>
      <div className="tp-dates">
        <Action iconLabel={'이전 '+period} disabled={(daily?selected:from)<=term.from}
          onClick={()=>move(bounds(addDays(selected,daily?-1:-7)))}><Glyph name="back"/></Action>
        <input type="date" aria-label="시간표 날짜" min={term.from} max={term.to} value={selected}
          onChange={e=>{const d=e.target.value;if(d>=term.from&&d<=term.to)move(d)}}/>
        <Action iconLabel={'다음 '+period} disabled={(daily?selected:to)>=term.to}
          onClick={()=>move(bounds(addDays(selected,daily?1:7)))}><Glyph name="right"/></Action>
        <button type="button" onClick={()=>move(date)}>오늘</button>
      </div>
    </div>
    {groups.length>1&&groups.length<=12&&<div className="tp-quick" role="group" aria-label="학급 바로 선택">
      {groups.map(c=><button type="button" key={c} aria-label={className(c)} aria-pressed={currentGroup===c}
        onClick={()=>choose(c)}>{c}</button>)}
    </div>}
    {state?.error?<div className="tp-notice" role="alert">{state.error}
      <button type="button" onClick={()=>retry(n=>n+1)}>다시 확인</button></div>
      :!data?<p className="tp-notice" role="status">시간표를 불러오는 중…</p>
      :<PublishedBoard data={data} group={currentGroup} today={date} selected={selected} daily={daily}
        open={d=>{move(d);mode(true)}}/>}
  </>
}

export function PublishedBoard({data,group,today,selected,daily,open}:{
  data:PublishedWeek; group:string|undefined; today:string; selected:string; daily:boolean; open:(d:string)=>void
}) {
  const {from,to}=publicationWindow(selected)
  const week=Array.from({length:7},(_,i)=>addDays(from,i)).filter(d=>d<=to)
  const rows=data.rows.filter(r=>r[1]===group && (!daily||r[0]===selected))
  const dates=daily?[selected]:week.filter(d=>![0,6].includes(dayOfWeek(d))||rows.some(row=>row[0]===d))
  if(!(daily?[selected]:week).some(d=>data.published.includes(d))){
    return <p className="tp-notice" role="status">{daily?'이 날짜에':'이 주에'} 공개된 시간표가 없습니다.</p>
  }
  const notice=<div className="tp-source">
    <span>교환 승인 후에는 이 공개본과 수업이 다를 수 있습니다. 교사별 시간표 보기에서 내 수업을 확인하세요.</span>
    {data.publishedAt&&<span>학교 전체 학급표 최종 공개 <time dateTime={data.publishedAt}>{localTime(data.publishedAt)}</time>
      {' · '}날짜별 반영 시점은 다를 수 있습니다.</span>}
  </div>
  if(!group||!rows.length)return <>{notice}<p className="tp-notice" role="status">공개한 기간에 편성된 수업이 없습니다.</p></>
  const map=new Map(rows.map(row=>[slot(row[0],row[2]),row]))
  const periods=Array.from({length:Math.max(...rows.map(row=>row[2]))},(_,i)=>i+1)
  return <><div className="tp-grid" data-daily={daily} role="region" aria-label="교시별 시간표" tabIndex={0}>
    <table aria-label={className(group)+(daily?' 일간':' 주간')+' 시간표'} style={{minWidth:44+dates.length*44}}>
      <thead><tr><th scope="col">교시</th>
        {dates.map(d=><th scope="col" key={d} aria-current={d===today?'date':undefined}>
          {daily?<span>{stamp(d)} {dayName(d)}요일</span>:
            <button type="button" aria-label={stamp(d)+' '+dayName(d)+'요일 일간 보기'} onClick={()=>open(d)}>
              {dayName(d)} <span>{stamp(d)}</span>
            </button>}
        </th>)}
      </tr></thead>
      <tbody>{periods.map(p=><tr key={p}><th scope="row">{p}</th>{dates.map(d=>{
        if(!data.published.includes(d))return p===1?<td key={d} rowSpan={periods.length} className="tp-muted">미공개</td>:null
        const row=map.get(slot(d,p))
        return <td key={d} data-today={d===today}>{row?<Lesson row={row}/>:<span className="tp-muted">—</span>}</td>
      })}</tr>)}</tbody>
    </table>
  </div>{notice}</>
}

function Lesson({row}:{row:PublishedLesson}) {
  const label=row[3], kind=row[4]
  const parts=/^([^()]+)(\([^()]+\))$/.exec(label)
  return <span className="tp-subject" data-kind={kind}>
    {parts?<span>{parts[1]}<span className="tp-subtitle">{parts[2]}</span></span>:label}
    {(kind==='고사'||kind==='행사')&&<small>{kind}</small>}
  </span>
}
