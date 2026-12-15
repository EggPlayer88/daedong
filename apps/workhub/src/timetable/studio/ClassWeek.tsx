import { useState } from 'react'
import { addDays, range } from '../../neis/contracts'
import { download, type Register } from './register'

type Props = {register:Register; day:string; group:string; classes:string[]; onDate:(v:string)=>void; onGroup:(v:string)=>void; onCompare:(date:string)=>void}
export function ClassWeek({register,day,group,classes,onDate,onGroup,onCompare}:Props) {
  const [subject,select] = useState('')
  const [filter,mode] = useState('all')
  const term=range('schedule',register.year+'-03-01'), span=range('timetable',day)
  const days=Array.from({length:7},(_,i)=>addDays(span.from,i)).filter(d=>d>=term.from&&d<=term.to)
  const rows=register.rows.filter(r=>r[2]===group)
  const subjects=[...new Set(rows.map(r=>r[5]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko'))
  const selected=subjects.includes(subject)?subject:''
  const week=rows.filter(r=>days.includes(r[0]))
  const visible=days.filter(d=>![0,6].includes(new Date(d+'T00:00:00Z').getUTCDay())||week.some(r=>r[0]===d))
  const max=Math.max(1,...rows.map(r=>r[3]))
  const result=rows.filter(([date,,,,,s])=>(!selected||s===selected)&&(filter==='all'||(filter==='past'?date<=register.cutoff&&!!s:filter==='plan'?date>register.cutoff&&!!s:!s)))
  const category = (date:string,subject:string,kind:string)=>!subject?kind:date<=register.cutoff?'누계':'예정'
  return <section className="hr-card" aria-label="학급별 주간 시간표">
    <header className="hr-line"><div className="hr-controls">
      <select aria-label="주간 시간표 학급" value={group} onChange={e=>onGroup(e.target.value)}>
        {classes.map(c=><option key={c} value={c}>{c}반</option>)}
      </select>
      <button type="button" aria-label="이전 주" onClick={()=>onDate(addDays(span.from,-1))} disabled={span.from<=term.from}>‹</button>
      <input type="date" aria-label="주간 시간표 날짜" value={day} min={term.from} max={term.to} onChange={e=>{const v=e.target.value;if(v>=term.from&&v<=term.to)onDate(v)}}/>
      <button type="button" aria-label="다음 주" onClick={()=>onDate(addDays(span.from,7))} disabled={addDays(span.from,7)>term.to}>›</button></div>
      <strong>주간 편성 {week.filter(r=>r[5]).length}시간 · 집계 제외 {week.filter(r=>!r[5]).length}칸</strong>
    </header>
    {week.length?<div className="hr-scroll" tabIndex={0} aria-label="선택 주의 교시">
      <table className="hr-week"><thead><tr><th>교시</th>{visible.map(d=><th key={d}>
        <button type="button" aria-label={d+' 기본표 비교'} onClick={()=>onCompare(d)}>{d.slice(5).replace('-','/')} {['일','월','화','수','목','금','토'][new Date(d+'T00:00:00Z').getUTCDay()]} ↗</button></th>)}</tr></thead>
      <tbody>{Array.from({length:max},(_,i)=>i+1).map(period=><tr key={period}><th scope="row">{period}</th>{visible.map(d=>{
        const r=week.find(row=>row[0]===d&&row[3]===period)
        return <td key={d} title={r?.[4]} className={r?.[5]?(r[5]===selected?'hr-highlight':d>register.cutoff?'hr-future':''):'hr-muted'}>
          {r?r[5]||r[4]||r[6]:'—'}{r&&!r[5]&&<small>{r[6]}</small>}</td>
      })}</tr>)}</tbody></table>
    </div>:<p role="status">이 주의 나이스 시간표 자료가 없습니다.</p>}
    <div className="hr-line"><div className="hr-controls">
      <h3>교시별 원본</h3>
      <select aria-label="원본 구분" value={filter} onChange={e=>{mode(e.target.value);if(e.target.value==='excluded')select('')}}>
        <option value="all">연간 전체</option><option value="past">누계</option><option value="plan">예정</option><option value="excluded">집계 제외</option></select>
      <select aria-label="원본 교과" disabled={filter==='excluded'} value={selected} onChange={e=>select(e.target.value)}>
        <option value="">전체 교과</option>{subjects.map(s=><option key={s}>{s}</option>)}</select>
      <small>{result.length.toLocaleString('ko-KR')}칸</small>
    </div><button type="button" disabled={!result.length} onClick={()=>download(register.year+'_'+group+'_교시별원본',[
      ['날짜','학기','학급','교시','나이스 원문','집계 교과','구분'],
      ...result.map(r=>[r[0],r[1],r[2]+'반',r[3],r[4],r[5],category(r[0],r[5],r[6])])
    ])}>원본 CSV</button></div>
    <details><summary>연간 기록 펼치기</summary><RowList key={group+filter+selected} data={result} cutoff={register.cutoff} onCompare={onCompare}/></details>
  </section>
}

function RowList({data,cutoff,onCompare}:{data:Register['rows'];cutoff:string;onCompare:(date:string)=>void}) {
  const [page,set]=useState(0)
  const size=40
  return <><div className="hr-scroll"><table><thead><tr><th>날짜</th><th>학기</th><th>교시</th><th>나이스 원문</th><th>집계 교과</th><th>구분</th></tr></thead>
    <tbody>{data.slice(page*size,(page+1)*size).map(([date,semester,,p,raw,s,k])=>
      <tr key={date+p}><th><button type="button" onClick={()=>onCompare(date)}>{date} ↗</button></th>
        <td>{semester}</td><td>{p}</td><td>{raw}</td><td>{s||'—'}</td><td>{s?date<=cutoff?'누계':'예정':k}</td></tr>)}</tbody></table></div>
    <div className="hr-controls"><button type="button" disabled={!page} onClick={()=>set(page-1)}>이전</button>
      <span>{page+1} / {Math.max(1,Math.ceil(data.length/size))}</span>
      <button type="button" disabled={data.length<=(page+1)*size} onClick={()=>set(page+1)}>다음</button></div></>
}
