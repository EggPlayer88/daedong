import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { addDays, range } from '../../neis/contracts'
import { download, type Register } from './register'
import styles from './class-week.css?inline'

type Props = {
  register:Register; day:string; group:string; classes:string[]; onDate:(v:string)=>void; onGroup:(v:string)=>void
  onCompare:(date:string,group?:string,period?:number)=>void
  onEdit?:()=>void; today?:string; initialSubject?:string; onInspect?:(group:string,subject:string)=>void
}
const label = (d:string)=>d.slice(5).replace('-','/')+' '+'일월화수목금토'[new Date(d+'T00:00:00Z').getUTCDay()]
const slotId = (date:string,period:number)=>date+'/'+period
function category(date:string,subject:string,kind:string,cutoff:string) {
  if(!subject)return kind
  return (kind==='고사'?'고사 · ':'')+(date<=cutoff?'누계':'예정')
}
export function ClassWeek({register,day,group,classes,onDate,onGroup,onCompare,onEdit,today,initialSubject,onInspect}:Props) {
  const [subject,select] = useState(initialSubject??'')
  const [filter,mode] = useState('all')
  const [active,pick] = useState(''), panelId=useId()
  const grid=useRef<HTMLTableElement>(null)
  const term=range('schedule',register.year+'-03-01'), span=range('timetable',day)
  const days=Array.from({length:7},(_,i)=>addDays(span.from,i)).filter(d=>d>=term.from&&d<=term.to)
  const rows=register.rows.filter(r=>r[2]===group)
  const subjects=[...new Set(rows.map(r=>r[5]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko'))
  const selected=subjects.includes(subject)?subject:''
  const week=rows.filter(r=>days.includes(r[0]))
  const visible=days.filter(d=>![0,6].includes(new Date(d+'T00:00:00Z').getUTCDay())||week.some(r=>r[0]===d))
  const max=week.reduce((n,r)=>Math.max(n,r[3]),1)
  const slots=new Map(week.map(r=>[slotId(r[0],r[3]),r])), detail=slots.get(active)
  const before=(r:Register['rows'][number])=>register.beforeApproval?.get([r[0],r[2],r[3]].join('/'))
  const lessons=week.filter(r=>r[5]).length
  const result=(filter==='week'?week:rows).filter(([date,,,,,s,kind])=>{
    if(selected && s!==selected)return false
    if(filter==='past')return date<=register.cutoff && !!s
    if(filter==='plan')return date>register.cutoff && !!s
    if(filter==='exam')return kind==='고사' && !!s
    return filter!=='excluded' || !s
  })
  function move(d:string) {
    if(!d)return
    pick('')
    onDate(d<term.from?term.from:d>term.to?term.to:d)
  }
  function close() {
    grid.current?.querySelector<HTMLButtonElement>('button[aria-expanded=true]')?.focus()
    pick('')
  }
  // 키보드 이동 시 값이 없는 칸은 건너뛰며, 표 밖으로 나가는 Tab 동작은 유지한다.
  function navigate(e:KeyboardEvent<HTMLButtonElement>,col:number,period:number) {
    const dx=Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft')
    const dy=Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp')
    if(!(dx||dy)||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return
    e.preventDefault()
    for(let x=col+dx,y=period+dy;x>=0&&x<visible.length&&y>=1&&y<=max;x+=dx,y+=dy){
      const next=grid.current?.querySelector<HTMLButtonElement>('[data-position="'+x+'-'+y+'"]')
      if(next){next.focus();break}
    }
  }
  return <section className="hr-card hr-class-week" aria-label="학급별 주간 시간표"
    onKeyDown={e=>{if(e.key==='Escape'&&detail){e.stopPropagation();close()}}}>
    <style>{styles}</style>
    <header className="hr-line"><div className="hr-controls">
      <select aria-label="주간 시간표 학급" value={group} onChange={e=>{pick('');onGroup(e.target.value)}}>
        {classes.map(c=><option key={c} value={c}>{c}반</option>)}
      </select>
      {onEdit&&<button type="button" className="hr-primary" onClick={onEdit}>이 주 편집</button>}
      {today&&today>=term.from&&today<=term.to&&<button type="button" onClick={()=>move(today)}>오늘</button>}
      <div className="hr-controls">
        <button type="button" aria-label="이전 주" onClick={()=>move(addDays(day,-7))} disabled={span.from<=term.from}>‹</button>
        <input type="date" aria-label="주간 시간표 날짜" value={day} min={term.from} max={term.to} onChange={e=>{
          const v=e.target.value;if(v>=term.from&&v<=term.to)move(v)
        }}/>
        <button type="button" aria-label="다음 주" onClick={()=>move(addDays(day,7))} disabled={addDays(span.from,7)>term.to}>›</button>
      </div></div>
      <div className="hr-controls" aria-live="polite">
        {selected&&<button type="button" className="hr-week-course" onClick={()=>select('')} aria-label={selected+' 강조 해제'}>
          {selected} {week.filter(r=>r[5]===selected).length}시간 ×</button>}
        {week.length>0&&<strong>주간 편성 {lessons}시간 · 집계 제외 {week.length-lessons}칸</strong>}
      </div>
    </header>
    {week.length?<div className="hr-scroll" tabIndex={0} aria-label="선택 주의 교시">
      <table ref={grid} className="hr-week" aria-label={group+'반 '+days[0]+' 주간 시간표'}><thead><tr><th scope="col">교시</th>{visible.map(d=><th scope="col" key={d}>
        <button type="button" aria-label={d+' 기본표 비교'} aria-current={d===today?'date':undefined} data-picked={day===d}
          onClick={()=>onCompare(d,group)}>{label(d)} ↗</button></th>)}</tr></thead>
      <tbody>{Array.from({length:max},(_,i)=>i+1).map(period=><tr key={period}><th scope="row">{period}</th>{visible.map((d,col)=>{
        const id=slotId(d,period), r=slots.get(id), open=id===active
        return <td key={d} className={r?.[5]?(r[5]===selected?'hr-highlight':d>register.cutoff?'hr-future':''):'hr-muted'}>
          {r?<button type="button" title={r[4]} aria-expanded={open} aria-controls={open?panelId:undefined} data-position={col+'-'+period}
            aria-label={d+' '+group+' '+period+'교시 '+(r[5]||r[4])+(r[6]==='고사'?' 고사':'')} onKeyDown={e=>navigate(e,col,period)}
            onClick={()=>{pick(open?'':id);if(!open&&day!==d)onDate(d)}}>
            {r[5]||r[4]}{before(r)&&<small>승인</small>}{r[6]!=='수업·활동'&&r[4]!==r[6]&&<small>{r[6]}</small>}
          </button>:'—'}</td>
      })}</tr>)}</tbody></table>
    </div>:<div className="hr-line"><p role="status">이 주의 나이스 시간표 자료가 없습니다.</p>
      <button type="button" onClick={()=>onCompare(day,group)}>나이스 대조</button></div>}
    {detail&&<aside id={panelId} className="hr-line hr-week-detail" aria-live="polite" aria-label="선택한 교시">
      <div><strong>{label(detail[0])} · {group}반 {detail[3]}교시 · {detail[5]||detail[6]}</strong>
        <small>{before(detail)?'학급표 '+before(detail)![4]+' → 승인 '+detail[5]:'나이스 원문 '+detail[4]} · {detail[5]?category(detail[0],detail[5],detail[6],register.cutoff):'집계 제외'}</small></div>
      <div className="hr-controls">
        {detail[5]&&onInspect&&<button type="button" onClick={()=>onInspect(group,detail[5])}>시수 분석</button>}
        <button type="button" className="hr-primary" onClick={()=>onCompare(detail[0],group,detail[3])}>나이스 대조</button>
        <button type="button" onClick={close} aria-label="교시 상세 닫기">닫기</button>
      </div>
    </aside>}
    <div className="hr-line"><div className="hr-controls">
      <h3>교시별 원본</h3>
      <select aria-label="원본 구분" value={filter} onChange={e=>{mode(e.target.value);if(e.target.value==='excluded')select('')}}>
        <option value="all">연간 전체</option><option value="week">선택 주</option><option value="past">누계</option><option value="plan">예정</option><option value="exam">교과 고사</option><option value="excluded">집계 제외</option></select>
      <select aria-label="원본 교과" disabled={filter==='excluded'} value={selected} onChange={e=>select(e.target.value)}>
        <option value="">전체 교과</option>{subjects.map(s=><option key={s}>{s}</option>)}</select>
      <small>{result.length.toLocaleString('ko-KR')}칸</small>
    </div><button type="button" disabled={!result.length} onClick={()=>download(register.year+'_'+group+'_교시별원본',[
      ['날짜','학기','학급','교시','나이스 원문','집계 교과','구분'],
      ...result.map(r=>[r[0],r[1],r[2]+'반',r[3],before(r)?.[4]??r[4],r[5],category(r[0],r[5],r[6],register.cutoff)])
    ])}>원본 CSV</button></div>
    <details><summary>연간 기록 펼치기</summary><RowList key={group+filter+selected+(filter==='week'?span.from:'')} data={result.map(r=>[r[0],r[1],r[2],r[3],before(r)?.[4]??r[4],r[5],r[6]])} cutoff={register.cutoff} onCompare={onCompare}/></details>
  </section>
}

function RowList({data,cutoff,onCompare}:{data:Register['rows'];cutoff:string;onCompare:Props['onCompare']}) {
  const [page,set]=useState(0)
  const size=40
  const pages=Math.ceil(data.length/size)
  if(!data.length)return <p role="status">선택한 조건에 맞는 원본이 없습니다.</p>
  return <><div className="hr-scroll" key={page} tabIndex={0} aria-label="교시별 원본 목록"><table><thead><tr><th>날짜</th><th>학기</th><th>교시</th><th>나이스 원문</th><th>집계 교과</th><th>구분</th></tr></thead>
    <tbody>{data.slice(page*size,(page+1)*size).map(([date,semester,c,p,raw,s,k])=>
      <tr key={date+p}><th scope="row"><button type="button" aria-label={date+' '+c+' '+p+'교시 대조'} onClick={()=>onCompare(date,c,p)}>{date} ↗</button></th>
        <td>{semester}</td><td>{p}</td><td>{raw}</td><td>{s||'—'}</td><td>{category(date,s,k,cutoff)}</td></tr>)}</tbody></table></div>
    {pages>1&&<div className="hr-controls"><button type="button" disabled={!page} onClick={()=>set(page-1)}>이전</button>
      <select aria-label="원본 목록 페이지" value={page} onChange={e=>set(Number(e.target.value))}>
        {Array.from({length:pages},(_,i)=><option key={i} value={i}>{i+1} / {pages} · {data[i*size][0].slice(5)}부터</option>)}</select>
      <button type="button" disabled={page>=pages-1} onClick={()=>set(page+1)}>다음</button></div>}</>
}
