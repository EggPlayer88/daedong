import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import type { WorkspaceProps } from '../designer-model'
import { recoveryScope } from '../../services/recovery-scope'
import { message, useServer } from '../../neis/shared'
import { NeisError } from '../../neis/contracts'
import type { NeisServer } from '../../neis/server'
import { askHours, computeHours, type HoursItem } from './analysis'
import { download, keyOf, parseRegister, targetsOf, type Register, type Values } from './register'
import { useAvailability } from './useAvailability'
import { Goals, goalsKey, readGoals } from './Goals'
import { DayComparison } from './DayComparison'
import { ClassWeek } from './ClassWeek'
import { HourGrid } from './HourGrid'
import { MakeupDesk, type MakeupPick } from './MakeupDesk'
import { defaults, type Filters } from './grid'
import gridStyles from './grid.css?inline'
import styles from './hours.css?inline'

// 현재 검증을 마친 보관본의 학년도. 새 학년도의 날짜를 이 자료에 섞지 않는다.
const archivalYear = 2026
type Props = Pick<WorkspaceProps,'connection'|'member'|'date'|'revision'|'onNavigationLockChange'> & {memory?:MutableRefObject<StudioMemory|null>; onOpenExchange:(date?:string)=>void}
type Loaded = Props & {register:Register; server:NeisServer; onAccessLost:()=>void}
const number = (n:number)=>n.toLocaleString('ko-KR')
const short = (d:string)=>d.slice(5).replace('-','.')
const pages = [['summary','교과별 시수'],['week','주간 시간표'],['compare','나이스 대조'],['makeup','보강 추천']] as const
export type StudioMemory = {
  scope:string; page:Page; day:string; group:string; filter:Filters; plan:MakeupPick[]
  focus?:string; course?:string; compareGroup?:string; period?:number
}
type Page = typeof pages[number][0]

export function HoursWorkspace(props: Props) {
  const scope = recoveryScope(props.member)
  return <section className="hr-studio" aria-label="학급 시수 관리"><style>{styles}{gridStyles}</style>
    <LoadRegister {...props} key={scope}/>
  </section>
}
function LoadRegister(props:Props) {
  const server = useServer(props.connection)
  const [register,loaded]=useState<Register>(), [error,warn]=useState(''), [attempt,retry]=useState(0)
  const {member}=props
  const [stale,setStale]=useState(false)
  const generation=useRef(0)
  function clear(reason:string){
    generation.current++
    if(props.memory)props.memory.current=null
    setStale(false);loaded(undefined);warn(reason)
  }
  useEffect(()=>{
    const seq=++generation.current
    // 창에 다시 포커스할 때 같은 소속의 목표 편집기를 내리지 않는다.
    warn('');setStale(false)
    void server.classHours(member,archivalYear).then(raw=>{
      if(generation.current===seq) loaded(parseRegister(raw,member,archivalYear))
    }).catch(e=>{
      if (generation.current!==seq) return
      if (e instanceof NeisError && e.code==='QUERY_FAILED' && register) setStale(true)
      else clear(message(e))
    })
    return ()=>{generation.current++}
  },[server,props.revision,attempt])
  if(error) return <div className="hr-card"><p role="alert">{error}</p><button type="button" onClick={()=>retry(v=>v+1)}>시수 다시 확인</button></div>
  if(!register)return <p role="status">{archivalYear}학년도 학급 시수를 계산하고 있습니다…</p>
  return <>{stale&&<div role="alert">재조회에 실패해 마지막 확인 자료를 표시합니다. <button type="button" onClick={()=>retry(v=>v+1)}>다시 확인</button></div>}
    <HoursBoard {...props} register={register} server={server} onAccessLost={()=>clear('조회 권한이나 소속이 바뀌었습니다. 다시 확인해 주세요.')}/></>
}

function HoursBoard(props:Loaded) {
  const {register, member, date, onOpenExchange}=props
  const {rows,year,cutoff,coverageEnd,curriculum}=register
  const scope=recoveryScope(member)
  const prev=props.memory?.current?.scope===scope?props.memory.current:null
  const [page,open]=useState<Page>(prev?.page??'summary'), [editing,edit]=useState(false)
  const [filter,setFilter]=useState(prev?.filter??defaults)
  const [course,setCourse]=useState(prev?.course), [focus,setFocus]=useState(prev?.focus)
  const [compareGroup,setCompareGroup]=useState(prev?.compareGroup), [period,setPeriod]=useState(prev?.period)
  const [plan,setPlan]=useState<MakeupPick[]>(prev?.plan??[])
  const [target,setTarget]=useState<HoursItem>(), [saveError,setSaveError]=useState('')
  const tabs=useRef<HTMLElement>(null)
  const [day,pickDay]=useState(prev?.day??(date>=rows[0][0]&&date<=coverageEnd?date:cutoff))
  const groups=useMemo(()=>[...new Set(rows.map(r=>r[2]))].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true})),[rows])
  const subjects=useMemo(()=>[...new Set([...rows.map(r=>r[5]).filter(Boolean), ...curriculum?.rows.map(r=>r.subject)??[]])].sort((a,b)=>a.localeCompare(b,'ko')),[rows,curriculum])
  const key=goalsKey(member.schoolId,member.id,year)
  const [saved,save]=useState(()=>readGoals(key,Object.fromEntries(groups.flatMap(group=>subjects.map(subject=>[keyOf(group,subject),'']))),curriculum))
  const [group,pickGroup]=useState(prev?.group??groups[0])
  useEffect(()=>{
    if(props.memory)props.memory.current={scope,page,day,group,filter,plan,course,focus,compareGroup,period}
  },[props.memory,scope,page,day,group,filter,plan,course,focus,compareGroup,period])
  const [query,setQuery]=useState(''), [question,ask]=useState('')
  const report=useMemo(()=>computeHours(rows,targetsOf(saved.values),cutoff,date),[rows,saved,cutoff,date])
  const resources=useAvailability(report, props, page==='makeup' && !editing)
  const deficits=report.items.filter(i=>i.status==='short')
  const surplus=report.items.filter(i=>i.status==='surplus')
  const known=report.items.filter(i=>i.target!==null).length
  const answer=useMemo(()=>question?askHours(report,question):'',[report,question])
  function setup(item?:HoursItem) {setSaveError('');setTarget(item);edit(true)}
  function apply(values:Values) {
    try {
      const latest=readGoals(key,Object.fromEntries(Object.keys(values).map(id=>[id,''])),curriculum)
      if(!saved.error&& (latest.error||Object.keys(values).some(k=>saved.values[k]!==latest.values[k]))){
        setSaveError('다른 창에서 목표가 변경됐습니다. 현재 입력을 CSV로 받은 뒤 새로고침해 주세요.')
        return
      }
      window.localStorage.setItem(key,JSON.stringify(Object.fromEntries(Object.entries(values).filter(([,v])=>v!==''))))
      save({values,error:''})
    } catch {save({values,error:'브라우저 저장이 차단되어 지금 화면에만 적용했습니다. 목표 CSV를 받아 두세요.'})}
    edit(false)
  }
  function show(next:Page){
    open(next)
    tabs.current?.scrollIntoView({block:'nearest'})
  }
  function compare(d:string,c?:string,p?:number){
    if(c)pickGroup(c)
    setCompareGroup(c);setPeriod(p);pickDay(d);show('compare')
  }
  function week(d:string,c:string,s?:string){pickDay(d);pickGroup(c);setCourse(s);show('week')}
  function inspect(c:string,s:string){
    setFilter({...defaults,current:keyOf(c,s)})
    pickGroup(c);show('summary')
  }
  function makeup(i?:HoursItem){
    setFocus(i?keyOf(i.className,i.subject):undefined)
    show('makeup')
  }
  if(editing)return <Goals curriculum={curriculum} focus={target} saveError={saveError} report={report} initial={saved.values} classes={groups} subjects={subjects} year={year} onCancel={()=>edit(false)} onSave={apply} changeLock={props.onNavigationLockChange}/>
  return <>
    <header className="hr-line"><div><h2>{year}학년도 학급 시수</h2>
      <small>나이스 편성 기준 · {groups.length}학급 · {cutoff}까지 누계</small></div>
      <div className="hr-controls"><button type="button" onClick={()=>download(year+'_학급별시수',[
        ['학년도','학년','반','교과','누계 기준일','누계','예정','자료 종료일','예상 합계','연간 목표','목표 대비'],
        ...report.items.map(i=>[year,...i.className.split('-'),i.subject,cutoff,i.completed,i.remaining,coverageEnd,i.projected,i.target??'',i.delta??''])
      ])}>시수 CSV</button><button type="button" className="hr-primary" onClick={()=>setup()}>연간 목표 설정</button></div>
    </header>
    {curriculum && <div className="hr-line hr-origin">
      <small>{curriculum.source} · {known}개 목표 적용 중</small>
      <button type="button" className="hr-link" onClick={()=>setup()}>학교 기준과 비교</button>
    </div>}
    {saved.error&&<p role="alert">{saved.error}</p>}
    <div className="hr-metrics">
      <div><span>누계</span><strong>{number(report.completed)}</strong><small>~ {short(cutoff)}</small></div>
      <div><span>예정</span><strong>+{number(report.remaining)}</strong><small>~ {short(coverageEnd)}</small></div>
      <div><span>학년 말 예상</span><strong>{number(report.projected)}</strong><small>확인된 시간표 기준</small></div>
      <div><span>목표 대비</span><strong className={deficits.length?'hr-attention':''}>{known?'부족 '+deficits.length+'건':'목표 미설정'}</strong>
        {deficits.length?<button className="hr-link" type="button" onClick={()=>makeup()}>보강 {deficits.reduce((n,i)=>n-i.delta!,0)}시간 검토 →</button>
          :<small>{known?'초과 '+surplus.length+' · 목표 입력 '+known+'건':'연간 목표 입력 후 비교'}</small>}</div>
    </div>
    <div className="hr-basis"><small>{coverageEnd<report.yearEnd?coverageEnd+' 이후 미확인 · ':''}실시 여부는 별도 확인</small>
      <details><summary>집계 기준</summary><p>날짜·학급·교시별로 한 번만 합산합니다. 담당 교사가 바뀌어도 학급 시수는 유지됩니다. 고사·행사·휴업 등 {number(report.excluded)}칸은 제외했습니다.</p>
      <p>주제선택과 진로탐색은 별도 활동으로 집계합니다. 미확인 기간은 예상치에 포함하지 않았습니다.</p></details></div>
    {page==='summary'&&<div className="hr-assist">
      <form onSubmit={e=>{e.preventDefault();ask(query.trim())}}>
        <label htmlFor="hr-question"><span aria-hidden="true">✦ </span>시수 도우미</label>
        <input id="hr-question" value={query} maxLength={500} placeholder={group+' 수학 몇 시간이야?'} onChange={e=>setQuery(e.target.value)}/>
        <button type="submit" disabled={!query.trim()}>묻기</button>
      </form>
      <div className="hr-examples">{[group+' 과목별 시수',group.split('-')[0]+'학년 수학 비교','부족한 과목'].map(q=>
        <button type="button" key={q} onClick={()=>{setQuery(q);ask(q)}}>{q}</button>)}<small>자료 내 계산 · 무료</small></div>
      {answer&&<div className="hr-answer"><div role="status">{answer}</div><button type="button" onClick={()=>ask('')}>답변 닫기</button></div>}
    </div>}
    <nav ref={tabs} className="hr-controls hr-nav" aria-label="시수 보기">{pages.map(([id,label])=>
      <button type="button" key={id} aria-pressed={page===id} onClick={()=>show(id)}>{label}{id==='makeup'&&plan.length>0?' ('+plan.length+')':''}</button>)}</nav>
    {page==='summary'&&<HourGrid report={report} classes={groups} filters={filter} onFilter={setFilter} onGroup={pickGroup}
      onEdit={setup} onOpenExchange={onOpenExchange} onCompare={compare} onMakeup={makeup} onWeek={week}/>}
    {page==='week'&&<ClassWeek register={register} day={day} group={group} classes={groups} onDate={pickDay}
      onGroup={pickGroup} onCompare={compare} today={date} initialSubject={course} onInspect={inspect}/>}
    {page==='compare'&&<DayComparison register={register} day={day} onDate={pickDay} today={date} member={member} connection={props.connection} server={props.server}
      onOpenExchange={onOpenExchange} initialGroup={compareGroup} initialPeriod={period} onWeek={week} onAccessLost={props.onAccessLost}/>}
    {page==='makeup'&&<MakeupDesk resources={resources} report={report} initialKey={focus} onCompare={compare} onOpenExchange={onOpenExchange}
      onEdit={()=>setup()} plan={plan} onPlanChange={setPlan} onFocus={setFocus}/>}
  </>
}
