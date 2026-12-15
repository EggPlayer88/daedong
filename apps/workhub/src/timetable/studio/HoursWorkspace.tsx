import { useEffect, useMemo, useState } from 'react'
import type { WorkspaceProps } from '../designer-model'
import { recoveryScope } from '../../services/recovery-scope'
import { message, useServer } from '../../neis/shared'
import { NeisError } from '../../neis/contracts'
import type { NeisServer } from '../../neis/server'
import { askHours, computeHours, makeSuggestions, type HoursItem, type HoursReport } from './analysis'
import { download, keyOf, parseRegister, targetsOf, type Register, type Values } from './register'
import { Goals, goalsKey, readGoals } from './Goals'
import { DayComparison } from './DayComparison'
import { ClassWeek } from './ClassWeek'
import styles from './hours.css?inline'

// 현재 검증을 마친 보관본의 학년도. 새 학년도의 날짜를 이 자료에 섞지 않는다.
const archivalYear = 2026
type Props = Pick<WorkspaceProps,'connection'|'member'|'date'|'revision'|'onNavigationLockChange'> & {onOpenExchange:(date?:string)=>void}
type Loaded = Props & {register:Register; server:NeisServer}
const number = (n:number)=>n.toLocaleString('ko-KR')
const short = (d:string)=>d.slice(5).replace('-','.')
const pages = [['summary','교과별 시수'],['week','주간 시간표'],['compare','나이스 대조']] as const
const states = {short:'부족',surplus:'초과',met:'충족',unset:'미설정'}
type Page = typeof pages[number][0]

export function HoursWorkspace(props: Props) {
  const scope = recoveryScope(props.member)
  return <section className="hr-studio" aria-label="학급 시수 관리"><style>{styles}</style>
    <LoadRegister {...props} key={scope}/>
  </section>
}
function LoadRegister(props:Props) {
  const server = useServer(props.connection)
  const [register,loaded]=useState<Register>(), [error,warn]=useState(''), [attempt,retry]=useState(0)
  const {member}=props
  const [stale,setStale]=useState(false)
  useEffect(()=>{
    let active=true
    // 창에 다시 포커스할 때 같은 소속의 목표 편집기를 내리지 않는다.
    warn('');setStale(false)
    void server.classHours(member,archivalYear).then(raw=>{
      if(active) loaded(parseRegister(raw,member,archivalYear))
    }).catch(e=>{
      if (!active) return
      if (e instanceof NeisError && e.code==='QUERY_FAILED' && register) setStale(true)
      else {loaded(undefined);warn(message(e))}
    })
    return ()=>{active=false}
  },[server,props.revision,attempt])
  if(error) return <div className="hr-card"><p role="alert">{error}</p><button type="button" onClick={()=>retry(v=>v+1)}>시수 다시 확인</button></div>
  if(!register)return <p role="status">{archivalYear}학년도 학급 시수를 계산하고 있습니다…</p>
  return <>{stale&&<div role="alert">재조회에 실패해 마지막 확인 자료를 표시합니다. <button type="button" onClick={()=>retry(v=>v+1)}>다시 확인</button></div>}
    <HoursBoard {...props} register={register} server={server}/></>
}

function HoursBoard(props:Loaded) {
  const {register, member, date, onOpenExchange}=props
  const {rows,year,cutoff,coverageEnd}=register
  const [page,open]=useState<Page>('summary'), [editing,edit]=useState(false)
  const [day,pickDay]=useState(date>=rows[0][0]&&date<=coverageEnd?date:cutoff)
  const groups=useMemo(()=>[...new Set(rows.map(r=>r[2]))].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true})),[rows])
  const subjects=useMemo(()=>[...new Set(rows.map(r=>r[5]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ko')),[rows])
  const key=goalsKey(member.schoolId,member.id,year)
  const [saved,save]=useState(()=>readGoals(key,Object.fromEntries(groups.flatMap(group=>subjects.map(subject=>[keyOf(group,subject),''])))))
  const [group,pickGroup]=useState(groups[0])
  const [query,setQuery]=useState(''), [question,ask]=useState('')
  const report=useMemo(()=>computeHours(rows,targetsOf(saved.values),cutoff,date),[rows,saved,cutoff,date])
  const deficits=report.items.filter(i=>i.status==='short')
  const surplus=report.items.filter(i=>i.status==='surplus')
  const known=report.items.filter(i=>i.target!==null).length
  const answer=useMemo(()=>question?askHours(report,question):'',[report,question])
  function apply(values:Values) {
    try {
      window.localStorage.setItem(key,JSON.stringify(Object.fromEntries(Object.entries(values).filter(([,v])=>v!==''))))
      save({values,error:''})
    } catch {save({values,error:'브라우저 저장이 차단되어 지금 화면에만 적용했습니다. 목표 CSV를 받아 두세요.'})}
    edit(false)
  }
  function compare(d:string) {pickDay(d);open('compare')}
  if(editing)return <Goals initial={saved.values} classes={groups} subjects={subjects} year={year} onCancel={()=>edit(false)} onSave={apply} changeLock={props.onNavigationLockChange}/>
  return <>
    <header className="hr-line"><div><h2>{year}학년도 학급 시수</h2>
      <small>나이스 편성 기준 · {groups.length}학급 · {cutoff}까지 누계</small></div>
      <div className="hr-controls"><button type="button" onClick={()=>download(year+'_학급별시수',[
        ['학년도','학년','반','교과','누계 기준일','누계','예정','자료 종료일','예상 합계','연간 목표','목표 대비'],
        ...report.items.map(i=>[year,...i.className.split('-'),i.subject,cutoff,i.completed,i.remaining,coverageEnd,i.projected,i.target??'',i.delta??''])
      ])}>시수 CSV</button><button type="button" className="hr-primary" onClick={()=>edit(true)}>연간 목표 설정</button></div>
    </header>
    {saved.error&&<p role="alert">{saved.error}</p>}
    <div className="hr-metrics">
      <div><span>누계</span><strong>{number(report.completed)}</strong><small>~ {short(cutoff)}</small></div>
      <div><span>예정</span><strong>+{number(report.remaining)}</strong><small>~ {short(coverageEnd)}</small></div>
      <div><span>학년 말 예상</span><strong>{number(report.projected)}</strong><small>확인된 시간표 기준</small></div>
      <div><span>목표 대비</span><strong className={deficits.length?'hr-attention':''}>{known?'부족 '+deficits.length+'건':'목표 미설정'}</strong>
        <small>{known?'초과 '+surplus.length+' · 목표 입력 '+known+'건':'연간 목표 입력 후 비교'}</small></div>
    </div>
    <div className="hr-basis"><small>{coverageEnd<report.yearEnd?coverageEnd+' 이후 미확인 · ':''}실시 여부는 별도 확인</small>
      <details><summary>집계 기준</summary><p>날짜·학급·교시별로 한 번만 합산합니다. 담당 교사가 바뀌어도 학급 시수는 유지됩니다. 고사·행사·휴업 등 {number(report.excluded)}칸은 제외했습니다.</p>
      <p>주제선택과 진로탐색은 별도 활동으로 집계합니다. 미확인 기간은 예상치에 포함하지 않았습니다.</p></details></div>
    <div className="hr-assist">
      <form onSubmit={e=>{e.preventDefault();ask(query.trim())}}>
        <label htmlFor="hr-question"><span aria-hidden="true">✦ </span>시수 도우미</label>
        <input id="hr-question" value={query} maxLength={500} placeholder={group+' 수학 몇 시간이야?'} onChange={e=>setQuery(e.target.value)}/>
        <button type="submit" disabled={!query.trim()}>묻기</button>
      </form>
      <div className="hr-examples">{[group+' 과목별 시수',group.split('-')[0]+'학년 수학 비교','부족한 과목'].map(q=>
        <button type="button" key={q} onClick={()=>{setQuery(q);ask(q)}}>{q}</button>)}<small>자료 내 계산 · 무료</small></div>
      {answer&&<div className="hr-answer"><div role="status">{answer}</div><button type="button" onClick={()=>ask('')}>답변 닫기</button></div>}
    </div>
    <nav className="hr-controls hr-nav" aria-label="시수 보기">{pages.map(([id,label])=>
      <button type="button" key={id} aria-pressed={page===id} onClick={()=>open(id)}>{label}</button>)}</nav>
    {page==='summary'&&<Totals report={report} classes={groups} group={group} onGroup={pickGroup} onEdit={()=>edit(true)} onOpenExchange={onOpenExchange} onCompare={compare}/>}
    {page==='week'&&<ClassWeek register={register} day={day} group={group} classes={groups} onDate={pickDay} onGroup={pickGroup} onCompare={compare}/>}
    {page==='compare'&&<DayComparison register={register} day={day} onDate={pickDay} today={date} member={member} connection={props.connection} server={props.server} onOpenExchange={onOpenExchange}/>}
  </>
}

function Totals({report,classes,group,onGroup,onEdit,onOpenExchange,onCompare}:{
  report:HoursReport; classes:string[]; group:string; onGroup:(v:string)=>void; onEdit:()=>void
  onOpenExchange:Props['onOpenExchange']; onCompare:(day:string)=>void
}) {
  const [subject,select]=useState(''), [status,filter]=useState(''), [current,detail]=useState('')
  const courses=[...new Set(report.items.map(i=>i.subject))].sort((a,b)=>a.localeCompare(b,'ko'))
  const term = useMemo(()=>{
    const counts=new Map<string,number>()
    report.rows.forEach(([date,semester,c,,,s])=>{const k=keyOf(c,s);if(semester===1&&date<=report.cutoff)counts.set(k,(counts.get(k)??0)+1)})
    return counts
  },[report])
  const wide=!!(subject||status)
  const items=report.items.filter(i=>(wide||i.className===group)&&(!subject||i.subject===subject)&&(!status||i.status===status))
  const selected=items.find(i=>keyOf(i.className,i.subject)===current)
  return <section className="hr-card" aria-label="교과별 학급 시수">
    <div className="hr-line"><div className="hr-controls">
      <select aria-label="시수 학급" value={wide?'':group} onChange={e=>{onGroup(e.target.value);select('');filter('');detail('')}}>
        {wide&&<option value="" disabled>모든 학급</option>}{classes.map(c=><option value={c} key={c}>{c}반</option>)}</select>
      <select aria-label="교과별 학급 비교" value={subject} onChange={e=>{select(e.target.value);detail('')}}>
        <option value="">교과 비교</option>{courses.map(s=><option key={s}>{s}</option>)}</select>
      <select aria-label="목표 대비 필터" value={status} onChange={e=>{filter(e.target.value);detail('')}}>
        <option value="">전체 상태</option>{Object.entries(states).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select>
    </div><small>{wide?'전체 학급':'학급별'} · {items.length}건 · {number(items.reduce((n,i)=>n+i.projected,0))}시간 예상</small></div>
    {selected&&<ItemReview report={report} item={selected} onEdit={onEdit} close={()=>detail('')} onOpenExchange={onOpenExchange} onCompare={onCompare}/>}
    {!items.length?<p role="status">{status&&status!=='unset'&&!report.items.some(i=>i.target!==null&&(!subject||i.subject===subject))
      ? '연간 목표를 먼저 입력해 주세요.' : '선택한 조건에 해당하는 교과가 없습니다.'}</p>:<div className="hr-scroll" tabIndex={0} aria-label="시수 비교표">
      <table><thead><tr><th>학급 · 교과</th><th>1학기</th><th>2학기 누계</th><th>누계</th><th>예정</th><th>예상</th><th>목표</th><th>목표 대비</th></tr></thead>
        <tbody>{items.map(i=>{
          const id=keyOf(i.className,i.subject), first=term.get(id)??0
          return <tr key={id} data-active={selected===i}>
            <th scope="row"><button type="button" aria-expanded={selected===i} onClick={()=>detail(current===id?'':id)}>{i.className} · {i.subject} ›</button></th>
            <td>{first}</td><td>{i.completed-first}</td><td>{i.completed}</td><td>{i.remaining}</td><td><b>{i.projected}</b></td>
            <td>{i.target??'—'}</td><td><span className={'hr-tag hr-'+i.status}>{i.delta===null?'—':i.delta===0?'충족':Math.abs(i.delta)+' '+states[i.status]}</span></td>
          </tr>
        })}</tbody>
      </table>
    </div>}
  </section>
}

function ItemReview({report,item,close,onEdit,onOpenExchange,onCompare}:{
  report:HoursReport; item:HoursItem; close:()=>void; onEdit:()=>void; onOpenExchange:Props['onOpenExchange']; onCompare:(day:string)=>void
}) {
  const months=new Map<string,number>()
  for(const [date,,group,,,subject] of report.rows) {
    if(group!==item.className||subject!==item.subject)continue
    const m=date.slice(0,7);months.set(m,(months.get(m)??0)+1)
  }
  const max=Math.max(1,...months.values())
  return <aside className="hr-detail">
    <div className="hr-line"><h3>{item.className} · {item.subject} <small>예상 {item.projected}시간</small></h3>
      <button type="button" onClick={close}>상세 닫기</button></div>
    <div className="hr-chart" aria-label="월별 편성 시수">{Array.from(months,([m,v])=><div key={m}>
      <b>{v}</b><span style={{height:Math.round(40*v/max)+'px'}}/><small>{Number(m.slice(-2))}월</small></div>)}</div>
    {makeSuggestions(report,item).map(s=><div key={s.text} className="hr-line"><span>{s.text}</span>
      {s.date&&<div className="hr-controls"><button type="button" onClick={()=>onCompare(s.date!)}>해당 날짜 대조</button>
        <button type="button" onClick={()=>onOpenExchange(s.date)}>교환·변경 검토 →</button></div>}</div>)}
    {item.target===null&&<button type="button" onClick={onEdit}>연간 목표 설정</button>}
  </aside>
}
