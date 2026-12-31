import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { NeisError, addDays } from '../../neis/contracts'
import type { NeisServer } from '../../neis/server'
import type { Register } from './register'
import { PublicationWarning, useEditImpact, type EditContext } from './EditImpact'
import { localTime } from './internal'
import { AnnualRefresh, RefreshProgress } from './AnnualRefresh'
import { SourceDetail, SourceDifferences } from './SourceDifferences'
import { useSyncImpact } from './SyncImpact'
import { SyncOperations } from './SyncOperations'
import {
  failedWindow, pendingWindows, readWindow, refreshDays, syncThrough, yearWindows, type AnnualProgress, type AnnualReport,
} from './annual-refresh'
import {
  completeReceipt, contains, editPlan, holidayCorrection, keyAt, maxChoices, publicationDelta, publishSpans, readDesk, selectedChanges, syncSpan, termFor,
  readPublicationCheck, releaseWarning, reviewableDesk, type PublicationCheck, type PublicationConflict,
  validDate, validSpan, verifyDeskReceipt, type Choice, type Correction, type Desk, type DeskIntent, type Span,
} from './desk'
import { editImpact } from './edit-impact'
import { agentWeek } from './agent-edit'
import { WeeklyEditor } from './WeeklyEditor'
import type { WeekState } from './weekly-edits'
import styles from './desk.css?inline'

type Props = EditContext & {
  register:Register; date:string; school:string; server:NeisServer
  schoolDay?:string; schoolCell?:Register['rows'][number]
  initial:DeskIntent; onBack:()=>void; onRefresh:()=>void; onLock:(v:boolean)=>void; onAgent?:()=>void
}
type Review = {action:'apply'; plan:Correction}|{action:'apply_batch'; plan:Correction; steps:import('./desk').Edit[][]}|{action:'publish'; span:Span; result:PublicationCheck}
const tabs=[['sync','나이스 검토'],['week','주간 편집기'],['edit','학급표 편집'],['publish','교사 공개']] as const
const num=(n:number)=>n.toLocaleString('ko-KR')
const sorted=(a:string,b:string)=>a.localeCompare(b,'ko',{numeric:true})
const weekday=(d:string)=>'일월화수목금토'[new Date(d+'T00:00:00Z').getUTCDay()]
const when=(d:string)=>d.slice(5).replace('-','/')+' '+weekday(d)
const dateLabel=(span:Span)=>span.from===span.to?span.from:span.from+' ~ '+span.to
const vacated=(reason:PublicationConflict[5])=>reason==='취소'||reason==='이동 전'
const statusText={
  none:'',updated:'수신 완료',recent:'기존 수신본으로 비교',
  kept:'일부 자료 확인 필요 · 기존 표 유지',empty:'수신된 수업 없음 · 기존 표 유지',
}
const denied=['CANCELLED','FORBIDDEN','INACTIVE_MEMBERSHIP','UNAUTHENTICATED']

// 같은 화면에서 파일 확정, 다른 관리자 변경, 권한 회수가 일어나도 이전 작업을 새 판에 다시 붙이지 않는다.
export function ControlDesk(props:Props) {
  const {initial,register,member,date,school,server,current,onBack,onRefresh,onAccessLost}=props
  const {year,rows,internal}=register, term=termFor(year)
  // 조회·공개의 기본 날짜만 전교표에 맞춘다. '오늘'과 명시적 갱신 명령의 기준은 유지한다.
  const viewed=!initial.refresh&&!initial.syncYear&&validDate(props.schoolDay,term)?props.schoolDay:undefined
  const base=validDate(initial.date,term)?initial.date:viewed??(validDate(date,term)?date:register.cutoff)
  const [tab,open]=useState(initial.tab)
  const [loadedDesk,load]=useState<Desk>(), [review,show]=useState<Review>()
  const [draft,fill]=useState<DeskIntent>({...initial,tab:'edit',action:initial.action??'change',
    date:initial.date??base,otherDate:initial.otherDate??initial.date??base})
  const [choices,select]=useState(new Map<string,Choice>()), [dirty,mark]=useState(false)
  const [sync,changeSync]=useState<Span>(()=>initial.tab==='sync'&&initial.date?
    {from:initial.date,to:initial.to??initial.date}:syncSpan(base,term))
  const [publish,changePublish]=useState<Span>(()=>initial.tab==='publish'?
    {from:initial.date??base,to:initial.to??initial.date??base}:{from:base,to:base})
  const [busy,note]=useState(''), [error,warn]=useState(''), [checked,check]=useState(false)
  const [halt,stop]=useState(''), [done,finish]=useState('')
  const [reviewDates,setReviewDates]=useState<string[]>([])
  const [changed,remember]=useState(false)
  const [queried,setQueried]=useState<Span>()
  const [annual,setAnnual]=useState<AnnualReport>(), [progress,setProgress]=useState<AnnualProgress>()
  const desk=useMemo(()=>loadedDesk&&reviewableDesk(loadedDesk,annual),[loadedDesk,annual])
  const stopping=useRef(false)
  const through=initial.syncYear?syncThrough(year):undefined
  const syncRequested=useRef(initial.tab==='sync'&&initial.syncYear===true)
  const loading=useRef(false), generation=useRef(0), started=useRef(false)
  const back=changed||halt||done?onRefresh:onBack
  const lock=useRef(props.onLock)
  lock.current=props.onLock
  const title=useRef<HTMLHeadingElement>(null)
  const hasInput=!!choices.size||dirty||!!review
  const locked=!!busy||hasInput
  const allowed=!!internal?.canConfirm&&current
  const canContinue=useRef(allowed)
  canContinue.current=allowed
  const stale=!!desk&&desk.version!==internal?.version
  // 최신 조회 직후에는 서버가 돌려준 차이를 바로 결정할 수 있다. 편집·공개에는 같은 판의 학급표가 필요하다.
  const obsolete=!!desk&&stale&&(tab!=='sync'||desk.version<(internal?.version??0))
  const groups=useMemo(()=>[...new Set([...rows.map(r=>r[2]),...(desk?.restorable??[]).map(r=>r[1])])].sort(sorted),[rows,desk])
  // 최종 확인을 열 때 목록이 사라져도 다시 편집할 때 같은 조건과 페이지로 돌아간다.
  const [syncList,setSyncList]=useState({group:initial.group??'',filter:'all',page:0})
  const [week,setWeek]=useState<WeekState>(()=>({
    group:initial.group&&groups.includes(initial.group)?initial.group:groups[0],day:base,history:[],cursor:0,
  }))
  const periods=useMemo(()=>(desk?.restorable??[]).reduce((p,r)=>Math.max(p,r[2]),rows.reduce((p,r)=>Math.max(p,r[3]),1)),[rows,desk])
  const agentPending=useRef(initial.tab==='week'&&!!initial.agentEdits)
  const [entryCell,forgetCell]=useState(()=>initial.tab==='week'&&!initial.agentEdits?props.schoolCell:undefined)

  useEffect(()=>{
    title.current?.focus()
    return ()=>{generation.current++}
  },[])
  useEffect(()=>{
    if(!locked)return
    lock.current(true)
    const block=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
    window.addEventListener('beforeunload',block)
    return ()=>{lock.current(false);window.removeEventListener('beforeunload',block)}
  },[locked])
  useEffect(()=>{
    // StrictMode의 첫 마운트가 해제된 경우 최신 조회를 두 번 시작하지 않는다.
    let active=true
    if(allowed&&!started.current)void Promise.resolve().then(()=>{
      if(!active||started.current)return
      started.current=true
      void inspect(initial.tab==='sync'&&initial.refresh===true&&validSpan(sync,term,refreshDays))
    })
    return ()=>{active=false}
  },[allowed])
  useEffect(()=>{if(review||halt||done)title.current?.focus()},[!!review,halt,done])
  useEffect(()=>{
    if(syncRequested.current&&desk&&allowed&&!busy&&!obsolete){
      syncRequested.current=false
      void refreshYear(false)
    }
  },[desk,allowed,busy,obsolete])
  // 서버의 현재 자료를 확인한 뒤 한 번만 채운다. 초기화·되돌리기 후에는 다시 덮어쓰지 않는다.
  useEffect(()=>{
    if(!agentPending.current||!desk||!allowed||busy)return
    agentPending.current=false
    const next=props.report&&props.hoursStatus!=='pending'?agentWeek(initial,register,props.report,desk):
      '승인 내역 확인 후 다시 편집해 주세요.'
    if(typeof next==='string'){warn(next);return}
    setWeek(next);mark(true)
  },[initial,register,props.report,props.hoursStatus,desk,busy,allowed])

  function reset(){
    show(undefined);check(false);select(new Map());mark(false);warn('')
    forgetCell(undefined)
    setWeek(w=>({...w,history:[],cursor:0}))
    fill({tab:'edit',action:'change',date:base,otherDate:base})
  }
  function reject(e:unknown,writing:boolean){
    const code=e instanceof NeisError?e.code:''
    if(denied.includes(code)){
      reset();load(undefined);onAccessLost();return
    }
    if(code==='CONFLICT'||code==='IDEMPOTENCY_CONFLICT'){
      reset();stop('검토 중 시간표가 바뀌었습니다. 최신 시간표와 승인 보강 내역을 다시 확인해 주세요.')
    }else if(code==='INVALID_INPUT')warn('기간과 교시를 확인해 주세요. 고사는 보호되며 같은 반에 휴업과 수업이 섞이면 확정할 수 없습니다.')
    else if(code==='NOT_READY'&&writing){
      reset();stop('승인 내역을 확인할 수 없어 변경을 보류했습니다. 보강 승인 담당자와 운영 설정을 확인해 주세요.')
    }else if(code==='NOT_READY'||code==='KEY_MISSING')warn('나이스 연동 설정을 확인해 주세요.')
    else if(writing){
      reset();stop('처리 결과가 확인되지 않았습니다. 다시 보내지 말고 새 시간표와 공개 기간을 확인해 주세요.')
    }else warn('나이스 자료를 불러오지 못했습니다. 다시 확인해 주세요.')
  }
  async function inspect(refresh:boolean){
    if(!allowed||loading.current||hasInput||done||halt||refresh&&!validSpan(sync,term,refreshDays))return
    const span=refresh?sync:term
    loading.current=true
    const id=++generation.current
    note(refresh?'나이스에서 불러오는 중…':'학급표와 공개 상태 확인 중…');warn('')
    if(refresh){remember(true);setAnnual(undefined)}
    try{
      const raw=await server.desk(member,year,refresh?'refresh':'inspect',{from:span.from,to:span.to})
      if(id!==generation.current)return
      const next=readDesk(raw,member,year,span)
      load(next);setQueried(span)
      if(next.version!==internal?.version)remember(true)
    }catch(e){
      if(id===generation.current){load(undefined);reject(e,false)}
    }finally{
      if(id===generation.current){loading.current=false;note('')}
    }
  }
  async function refreshYear(retry:boolean){
    if(!allowed||loading.current||hasInput||tab!=='sync'||!desk||done||halt||obsolete)return
    const report:AnnualReport=retry?{...annual}:{}
    const windows=retry?pendingWindows(year,report,through):yearWindows(year,through)
    const id=++generation.current
    loading.current=true
    stopping.current=false
    note('학년도 갱신');warn('');remember(true);setAnnual(undefined)
    try{
      // 한 요청이 확정된 뒤에만 다음 구간을 연다. 중간에 소속·권한이 바뀌면 즉시 중단한다.
      for(const [index,window] of windows.entries()){
        if(id!==generation.current)return
        if(stopping.current||!canContinue.current)break
        setProgress({step:index+1,total:windows.length,window,stopping:false})
        try{
          const raw=await server.desk(member,year,'refresh_window',window)
          Object.assign(report,readWindow(raw,member,year,window))
        }catch(e){
          if(e instanceof NeisError&&e.code==='QUERY_FAILED'){
            Object.assign(report,failedWindow(window))
          }else throw e
        }
      }
      if(id!==generation.current)return
      setAnnual(report)
      if(!canContinue.current){load(undefined);return}
      setProgress(undefined);note('갱신한 시간표와 차이 확인 중…')
      const raw=await server.desk(member,year,'inspect',term)
      if(id!==generation.current)return
      load(readDesk(raw,member,year,term));setQueried(term)
    }catch(e){
      if(id===generation.current){setAnnual(report);load(undefined);reject(e,false)}
    }finally{
      if(id===generation.current){loading.current=false;setProgress(undefined);note('')}
    }
  }
  async function checkSchedule(){
    if(!allowed||loading.current||!desk||review||halt||done||obsolete||!validSpan(publish,term))return
    const id=++generation.current
    loading.current=true
    check(false);warn('');note('승인 보강과 운영표 대조 중…')
    try{
      const raw=await server.desk(member,year,'publication_check',{token:desk.token,...publish})
      if(id!==generation.current||!canContinue.current)return
      const result=readPublicationCheck(raw,member,year,desk.version,publish)
      show({action:'publish',span:publish,result})
    }catch(e){
      if(id!==generation.current)return
      if(e instanceof NeisError && ['NOT_READY','QUERY_FAILED','INVALID_RESPONSE'].includes(e.code)){
        warn(e.code==='NOT_READY'?'운영표와 보강 승인 준비 상태를 확인해 주세요.':'공개를 보류했습니다. 기간을 줄여 다시 대조해 주세요.')
      }else reject(e,false)
    }finally{
      if(id===generation.current){loading.current=false;note('')}
    }
  }
  function correct([day,group,period,,actual,reason]:PublicationConflict){
    if(loading.current||!desk||!allowed||obsolete)return
    const subject=vacated(reason)?'':desk.subjects.find(s=>s===actual)
    show(undefined);check(false);warn('');open('edit')
    fill({tab:'edit',date:day,group,period,subject,action:'change',otherDate:day})
    mark(true)
  }
  function preview(next:Exclude<Review,{action:'publish'}>){
    if(!allowed||loading.current||!desk||halt||done||obsolete)return
    if(!next.plan.rows.length)return
    check(false);warn('');show(next)
  }
  async function approve(exams:boolean,closures:boolean,shortened:boolean){
    if(!allowed||loading.current||!desk||!review||!checked||done||halt||obsolete||invalidReview)return
    const action=review.action
    if(review.action==='publish'&&(!review.result.token||
      (review.result.unmatched&&holidayCorrection(rows,desk.published,review.span))))return
    if(review.action==='publish'&&((!!review.result.exams.length!==exams)||(!!review.result.releaseDays.length!==closures)||(!!review.result.shortDays.length!==shortened)))return
    const body=review.action==='publish'?{token:desk.token,...review.span,reviewToken:review.result.token,acceptGaps:review.result.gaps,
      ...(exams&&{acceptExams:true}),...(closures&&{acceptClosures:true}),...(shortened&&{acceptShortDays:true})}:
      review.action==='apply_batch'?{token:desk.token,steps:review.steps}:
      {token:desk.token,edits:review.plan.edits,decisions:review.plan.decisions}
    const id=++generation.current
    loading.current=true
    note(action==='publish'?'교사에게 공개 중…':'학급표에 반영 중…');warn('');check(false)
    try{
      const raw=await server.desk(member,year,action,body)
      if(id!==generation.current)return
      const count=verifyDeskReceipt(raw,member,year,desk.version,action)
      if(count!==(review.action!=='publish'?review.plan.rows.length:rows.filter(r=>publishable(r,review.span)).length))
        throw new NeisError('RESULT_UNKNOWN')
      if(review.action==='publish'){
        const warning=releaseWarning(raw)
        if(warning){reset();stop(dateLabel(review.span)+' · '+warning);return}
      }else setReviewDates([...new Set(review.plan.edits.map(r=>r[0]).filter(d=>d>=date))])
      finish(review.action==='publish'?dateLabel(review.span)+' 학급표를 교사에게 공개했습니다.':
        num(review.plan.rows.length)+'칸을 확정했습니다. 교사 공개 시간표는 그대로입니다.')
      reset()
    }catch(e){
      if(id===generation.current)reject(e,true)
    }finally{
      if(id===generation.current){loading.current=false;note('')}
    }
  }
  function changeTab(next:DeskIntent['tab']){
    if(loading.current||review||tab===next||hasInput)return
    forgetCell(undefined)
    open(next);warn('')
  }
  const edit=useMemo(()=>({...draft,group:draft.group??(draft.period?'':groups[0])}),[draft,groups])
  const plan=useMemo(()=>tab==='edit'&&desk ? editPlan(rows,desk.subjects,edit,termFor(year),periods,desk.restorable) : '',
    [tab,desk,rows,edit,year,periods])
  const syncImpact=useSyncImpact(props,tab==='sync'&&allowed&&!busy&&!obsolete&&!halt&&!done?desk:undefined,choices,!!review)
  // 나이스 조회 직후에는 새 판의 승인값과 대조한다. 현재 유지 선택은 수업을 바꾸지 않는다.
  const invalidReview=useMemo(()=>{
    if(!review||review.action==='publish'||!review.plan.rows.some(r=>r[3]!==r[4]))return false
    if(review.action==='apply_batch'&&props.hoursStatus==='pending')return true
    const basis=tab==='sync'&&stale?syncImpact.basis:props.report?{report:props.report,rows}:undefined
    if(!basis)return !!props.report
    if(props.hoursStatus==='pending'&&!basis.report.approvedCourses)return true
    return !!editImpact(basis.report,basis.rows,review.plan).error
  },[review,tab,stale,syncImpact.basis,props.report,props.hoursStatus,rows])
  const impact=useEditImpact(rows, tab==='sync'||!allowed||stale||done||halt ? undefined :
    review&&review.action!=='publish'?review.plan:typeof plan==='string'?undefined:plan, props,review?.action==='apply_batch')
  const reload=<div className="hr-line"><p>시간표가 갱신되었습니다. 새 시간표에서 다시 확인해 주세요.</p>
    <button type="button" className="hr-primary" onClick={onRefresh}>새 시간표 확인</button></div>
  return <section className="hr-card hr-desk" aria-label="학급표 관리">
    <style>{styles}</style>
    <header className="hr-line hd-head">
      <div className="hd-title"><h2 ref={title} tabIndex={-1}>{review?'최종 확인':'학급표 관리'}</h2>
        <small>{school} · {year}학년도</small></div>
      {!halt&&!done&&<div className="hr-controls">
        <button type="button" aria-label={props.schoolDay?'전교 주간표로 돌아가기':'시수표로 돌아가기'} onClick={stale?onRefresh:back} disabled={!!busy||allowed&&hasInput}>
          <span aria-hidden="true">← </span>{props.schoolDay?'전교 주간표':'시수표'}<span className="hd-back-long">로 돌아가기</span>
        </button>
        {props.onAgent&&allowed&&desk&&!stale&&!changed&&!review&&<button type="button" className="hd-agent"
          disabled={locked} onClick={props.onAgent}><span aria-hidden="true">✦ </span>시간표 AI</button>}
        {hasInput&&!review&&<button type="button" className="hd-reset" disabled={!allowed||!!busy} onClick={reset}>
          {choices.size?'선택 초기화':'입력 초기화'}
        </button>}
      </div>}
    </header>
    {progress?<RefreshProgress progress={progress} stop={()=>{
      stopping.current=true;setProgress({...progress,stopping:true})
    }}/>:busy&&<p role="status">{busy}</p>}
    {error&&<p role="alert">{error}</p>}
    {halt||done?<div className="hr-line">
      {halt?<p role="alert">{halt}</p>:<p role="status" className="hr-met">{done}</p>}
      {done&&allowed&&props.onOpenExchange&&reviewDates.map(d=>
        <button type="button" key={d} onClick={()=>props.onOpenExchange?.(d)}>{when(d)} 교환·변경 검토</button>)}
      <button type="button" className="hr-primary" onClick={onRefresh}>새 시간표 확인</button></div>
    :!internal?.canConfirm?<p role="alert">학급표 관리 권한이 없습니다.</p>
    :!desk?(!busy&&<button type="button" onClick={()=>void inspect(false)} disabled={!allowed}>다시 확인</button>)
    :<fieldset disabled={!allowed||!!busy} className="hd-stack">
      {obsolete&&review?reload:review?<FinalReview review={review} register={register} desk={desk} school={school} checked={checked} blocked={invalidReview&&!busy}
        context={props} impact={tab==='sync'?syncImpact.summary:impact}
        syncRange={tab==='sync'&&validSpan(sync,term,refreshDays)?sync:undefined}
        check={check} correct={correct} onBack={()=>{check(false);show(undefined);warn('')}} approve={approve}/>
      :<>
        <div className="hr-line hd-tools">
          <nav className="hr-controls hr-nav" aria-label="학급표 관리 도구">
            {tabs.map(([key,text])=><button type="button" key={key} aria-pressed={tab===key}
              disabled={hasInput&&tab!==key} onClick={()=>changeTab(key)}>{text}
              {key==='sync'&&<> <span className="hd-count">{num(desk.changes.length)}</span></>}</button>)}
          </nav>
        </div>
        {obsolete?reload:tab==='sync'?<SyncPanel desk={desk} cutoff={register.cutoff} queried={queried} list={syncList} setList={setSyncList} choices={choices} select={select} impact={syncImpact}
          operations={props.connection&&desk.apiSlots&&queried?.from===sync.from&&queried.to===sync.to?
            <SyncOperations connection={props.connection} member={member} register={register} server={server}
              onAccessLost={onAccessLost} desk={desk} span={sync} disabled={!allowed||locked}/>:null}
          year={year} annual={annual} through={through} refreshYear={retry=>void refreshYear(retry)}
          term={term} span={sync} setSpan={changeSync} refresh={()=>void inspect(true)}
          preview={()=>preview({action:'apply',plan:selectedChanges(desk.changes,choices)})}/>
        :tab==='week'?<WeeklyEditor state={week} groups={groups} today={date} desk={desk} periods={periods} term={term}
          register={register} context={props} entryCell={entryCell}
          onChange={next=>{forgetCell(undefined);setWeek(next);mark(next.cursor>0);warn('')}}
          preview={(plan,steps)=>preview({action:'apply_batch',plan,steps})}/>
        :tab==='edit'?<EditPanel intent={edit} groups={groups} periods={periods} register={register} desk={desk} term={term} plan={plan} impact={impact}
          fill={update=>{mark(true);fill({...edit,...update})}} preview={plan=>preview({action:'apply',plan})}/>
        :<PublishPanel desk={desk} register={register} date={date} span={publish} term={term} setSpan={changePublish} context={props}
          preview={()=>void checkSchedule()}/>}
      </>}
    </fieldset>}
  </section>
}

function Dates({span,term,setSpan}:{span:Span;term:Span;setSpan:(value:Span)=>void}){
  return <div className="hr-controls hd-dates">
    <label><span>시작일</span><input type="date" aria-label="시작일" value={span.from} min={term.from} max={term.to}
      onChange={e=>setSpan({...span,from:e.target.value})}/></label>
    <span aria-hidden="true">~</span>
    <label><span>종료일</span><input type="date" aria-label="종료일" value={span.to} min={term.from} max={term.to}
      onChange={e=>setSpan({...span,to:e.target.value})}/></label>
  </div>
}

const pageSize=40
type SyncList={group:string;filter:string;page:number}
type SyncProps={
  cutoff:string
  impact:ReturnType<typeof useSyncImpact>
  operations:ReactNode
  queried?:Span
  year:number;annual?:AnnualReport;through?:string;refreshYear:(retry:boolean)=>void
  desk:Desk;list:SyncList;setList:(v:SyncList)=>void;choices:Map<string,Choice>;select:(v:Map<string,Choice>)=>void
  term:Span;span:Span;setSpan:(v:Span)=>void;refresh:()=>void;preview:()=>void
}
function SyncPanel({desk,cutoff,queried,list,setList,choices,select,term,span,setSpan,refresh,preview,year,annual,through,refreshYear,impact,operations}:SyncProps){
  const {page,filter,group}=list
  const heading=useRef<HTMLHeadingElement>(null)
  const returning=useRef(choices.size>0)
  useEffect(()=>{if(returning.current)heading.current?.focus()},[])
  const [detail,show]=useState<{id:string;trigger:HTMLButtonElement}>()
  const inspect=(id:string,trigger:HTMLButtonElement)=>show({id,trigger})
  const {changes,refreshStatus:status}=desk
  const report=desk.receiptDays??annual
  const incomplete=(day:string)=>!!desk.heldDays?.[day]
  const [priorLimit,moreDays]=useState(refreshDays)
  const prior=Object.entries(desk.heldDays??{}).filter(([day])=>!report?.[day])
    .sort(([d,a],[e,b])=>Number(a==='empty')-Number(b==='empty')||d.localeCompare(e))
  const retry=prior.filter(([,state])=>state!=='empty').length
  const dayEntries=Object.entries(desk.receiptDays??{})
  const held=dayEntries.filter(([,state])=>state==='kept'||state==='failed')
  const emptyDays=dayEntries.filter(([,state])=>state==='empty')
  const classes=[...new Set(changes.map(r=>r[1]))].sort(sorted)
  // 수신 기간과 별개로 학년도 전체의 차이가 내려온다. 필터는 이미 고른 결정을 지우지 않는다.
  const valid=validSpan(span,term,refreshDays)
  const inRange=valid?changes.filter(row=>contains(span,row[0])):[]
  const filtered=(filter==='range'?inRange:changes).filter(row=>(!group||row[1]===group)&&
    (filter==='all'||filter===row[5]||filter==='selected'&&choices.has(keyAt(row))||
      filter==='unselected'&&!choices.has(keyAt(row))||filter==='range'))
  const last=Math.max(0,Math.ceil(filtered.length/pageSize)-1), index=Math.min(page,last)
  const visible=filtered.slice(index*pageSize,(index+1)*pageSize)
  const count=choices.size
  const hidden=count-visible.filter(row=>choices.has(keyAt(row))).length
  const outside=valid&&count?count-inRange.filter(row=>choices.has(keyAt(row))).length:0
  const apiCount=[...choices.values()].filter(value=>value==='api').length
  const canAdd=count<maxChoices
  const chooseAll=new Map(choices)
  for(const r of visible)if(!incomplete(r[0])&&!chooseAll.has(keyAt(r)))chooseAll.set(keyAt(r),'keep')
  function toggle(key:string,value:Choice){
    const next=new Map(choices)
    if(next.get(key)===value)next.delete(key)
    else if(canAdd||next.has(key))next.set(key,value)
    select(next)
  }
  return <>
    <div className="hd-steps" aria-label="나이스 검토 순서" role="group">
      <strong>기간 조회</strong><span aria-hidden="true">→</span><strong>차이 선택</strong><span aria-hidden="true">→</span><strong>최종 확인</strong>
    </div>
    <small>이미 받은 차이는 바로 선택할 수 있습니다. 최종 확인 전에는 시수표와 교사별 시간표가 그대로입니다.</small>
    <div className="hr-detail hd-sync">
      <div className="hd-ranged">
        <div className="hd-query">
          <h3>나이스 수업일 조회 <small>최대 {refreshDays}일</small></h3>
          <small>{desk.fetchedAt?'마지막 정상 수신 '+localTime(desk.fetchedAt):'조회 기록 없음'}</small>
        </div>
        <div className="hr-controls">
          <Dates span={span} term={term} setSpan={value=>{setSpan(value);if(filter==='range')setList({...list,page:0})}}/>
          <button type="button" disabled={!valid||!!count} onClick={refresh}>선택 기간 조회</button>
        </div>
        <small>시수 누계 기준일은 {cutoff}입니다. {through&&<>일괄 조회는 {through}까지입니다. </>}기간 조회는 직접 선택한 수업 날짜를 기준으로 합니다.</small>
        <small>나이스 공개 자료는 매일 갱신됩니다. 수정 직후에는 변경 전 값이 보일 수 있습니다. 같은 기간은 직전 조회 시도 후 30분간 기존 수신본을 사용할 수 있습니다.</small>
        {/* 처음 읽는 학년도 저장본은 사용자가 직접 조회한 기간이 아니다. */}
        {queried&&validSpan(queried,term,refreshDays)&&(queried.from!==span.from||queried.to!==span.to)&&
          <p className="hr-attention">기간을 변경했습니다. 아래는 이전 조회 결과입니다. 새 기간의 최신 자료를 조회하세요.</p>}
        {!valid?<p role="alert">학년도 안에서 최대 {refreshDays}일을 선택해 주세요.</p>:status!=='none'&&
          <p role="status" className={status==='empty'||status==='kept'||held.length?'hr-attention':'hr-muted'}>
            {queried&&dateLabel(queried)+' · '}{statusText[held.length?'kept':status]}
            {!!dayEntries.length&&' · 대조 가능 '+dayEntries.filter(([,state])=>completeReceipt(state)).length+'일'}
          </p>}
        {dayEntries.some(([,state])=>state==='recent')&&<p className="hr-attention">기존 수신본을 사용한 날짜가 있습니다. 나이스 수정 시각과 사이트 수신 시각은 다릅니다.</p>}
        {!!desk.olderSources?.length&&<div role="alert" className="hr-attention">
          <p>나이스 원본 적재일이 이전보다 이르거나 확인되지 않아 해당 날짜의 반영을 보류했습니다. 나이스 갱신 후 다시 조회하세요.</p>
          <details><summary>적재일 확인이 필요한 교시 {num(desk.olderSources.length)}칸</summary>
            <ul>{desk.olderSources.map(([d,c,p,old,next])=><li key={keyAt([d,c,p])}>{when(d)} · {c}반 {p}교시 · 기존 {old} → 수신 {next??'미확인'}</li>)}</ul>
          </details>
        </div>}
        {!!dayEntries.length&&<details>
          <summary>날짜별 수신 시각 확인</summary>
          <ul>{dayEntries.map(([day,state])=><li key={day}>{when(day)} · {state==='recent'?'기존 수신본':state==='exam'?'고사 보호':state==='updated'?'새 수신':'이번 자료 보류'}
            {desk.sourceComparison?.received[day]&&' · 마지막 정상 수신 '+localTime(desk.sourceComparison.received[day])}</li>)}</ul>
        </details>}
        {!!desk.unknownSlots?.length&&<p role="alert" className="hr-attention">과목 표기를 확인할 수 없어 해당 날짜를 보류했습니다. {desk.unknownSlots.map(([d,c,p])=>when(d)+' '+c+'반 '+p+'교시').join(', ')} · 나이스 과목명을 확인하고 다시 조회하세요.</p>}
        {!!(held.length||emptyDays.length)&&<details open={!!held.length}>
          <summary>누락·실패 {held.length}일 · 자료 없음 {emptyDays.length}일</summary>
          {!!held.length&&<p className="hr-attention">{held.map(([d,state])=>when(d)+(state==='failed'?' 조회 실패':' 일부 누락')).join(', ')}</p>}
          {!!emptyDays.length&&<p>{emptyDays.map(([d])=>when(d)).join(', ')} 자료 없음</p>}
          <small>수업이 취소된 것으로 추정하지 않습니다. 이전 수신본을 유지하므로 해당 날짜는 다시 조회하세요.</small>
        </details>}
      </div>
      <AnnualRefresh year={year} through={through} report={annual} start={refreshYear} disabled={!!count}/>
    </div>
    {!!prior.length&&<details open={!!retry}>
      <summary>이전 조회에서 누락·실패 {retry}일 · 자료 없음 {prior.length-retry}일</summary>
      <p>기존 수업을 유지합니다. 날짜를 선택하고 최신 자료를 조회하면 정상 수신 후 다시 검토할 수 있습니다.</p>
      <div className="hr-controls">{prior.slice(0,priorLimit).map(([day,state])=>
        <button key={day} type="button" disabled={!!count} onClick={()=>{setSpan({from:day,to:day});setList({...list,filter:'range',page:0})}}>
          {when(day)} {state==='failed'?'조회 실패':state==='kept'?'일부 누락':'자료 없음'}
        </button>)}
        {prior.length>priorLimit&&<button type="button" onClick={()=>moreDays(n=>n+refreshDays)}>이전 조회 날짜 더 보기</button>}
      </div>
    </details>}
    {operations}
    {!!changes.length&&<div className="hr-line" role="status">
      <strong>학년도 전체 차이 {num(changes.length)}칸</strong>
      {valid&&<span>선택 기간 안 {num(inRange.length)}칸 · 기간 밖 {num(changes.length-inRange.length)}칸</span>}
    </div>}
    {impact.summary}
    {desk.sourceComparison&&<SourceDifferences key={desk.version} year={year} data={desk.sourceComparison} heldDays={desk.heldDays} inspect={inspect}/>}
    {detail&&<SourceDetail desk={desk} id={detail.id} impact={impact} back={()=>{
      detail.trigger.focus({preventScroll:true})
      show(undefined)
    }}/>}
    <h3 ref={heading} tabIndex={-1}>반영할 차이 검토 <small>· 선택한 교시만 관리실에 반영</small></h3>
    <small>‘현재 유지’는 기존 수업을 보존하고 ‘나이스 반영’은 수신한 값을 고릅니다. 아래에서 선택한 교시를 검토한 뒤 확정하세요.</small>
    <div className="hr-line hd-filters">
      <div className="hr-controls">
        <select aria-label="나이스 비교 범위" value={filter} onChange={e=>setList({...list,filter:e.target.value,page:0})}>
          <option value="all">학년도 전체</option><option value="range">위 기간만</option>
          <option value="unselected">미선택 교시</option><option value="selected">선택한 교시</option>
          <option value="excel">엑셀</option><option value="manual">관리실·직접 편집</option><option value="exam">고사 보호</option>
        </select>
        <select aria-label="나이스 비교 학급" value={group} onChange={e=>setList({...list,group:e.target.value,page:0})}>
          <option value="">전체 학급</option>
          {[...new Set([...classes,...(group?[group]:[])])].map(c=><option key={c} value={c}>{c}반</option>)}
        </select>
      </div>
      <div className="hr-controls">
        <strong>차이 {num(filtered.length)}칸</strong>
        {!!visible.length&&<button type="button" disabled={chooseAll.size===count||chooseAll.size>maxChoices}
          onClick={()=>select(chooseAll)}>이 페이지 미선택 칸 유지</button>}
      </div>
    </div>
    {visible.length?<div className="hr-scroll hd-table hd-compare" aria-label="나이스 차이" tabIndex={0} key={[index,group,filter].join('/')}>
      <table><thead><tr><th>날짜 · 학급</th><th>현재</th><th>나이스</th><th>적용할 기준</th></tr></thead>
        <tbody>{visible.map(row=>{
          const [day,c,p,before,after,source,available]=row, id=keyAt(row), action=choices.get(id)
          const basis=source==='exam'?'고사 보호':source==='excel'?'엑셀':'관리실', label=day+' '+c+'반 '+p+'교시'
          const received=desk.sourceComparison?.received[day]
          return <tr key={id} data-active={!!action}>
            <th scope="row"><button type="button" className="hd-inspect" aria-haspopup="dialog"
              aria-label={label+' 시수 증감'} onClick={e=>inspect(id,e.currentTarget)}>
              {when(day)} · {c}반 {p}교시 <span>시수 증감</span>
            </button></th>
            <td data-caption="현재">{before||'빈칸'} <small className="hd-basis">{basis}</small></td>
            <td data-caption="나이스">{after||'빈칸'}
              <small className="hd-basis">{received?'수신 '+localTime(received):'초기 자료'}</small>
              {incomplete(day)&&<small className="hr-attention">이전 자료 · 재조회 필요</small>}
              {!after&&!available&&<small>빈칸으로 변경하려면 실제 단축·취소 여부를 확인하고 직접 편집하세요.</small>}
            </td>
            <td><div className="hr-controls">
              <button type="button" aria-label={label+' 현재 유지'} aria-pressed={action==='keep'}
                disabled={incomplete(day)||!canAdd&&!action} onClick={()=>toggle(id,'keep')}>현재 유지</button>
              <button type="button" aria-label={label+' 나이스 반영'} aria-pressed={action==='api'}
                disabled={!available||!canAdd&&!action} onClick={()=>toggle(id,'api')}>{available?'나이스 반영':'반영 불가'}</button>
            </div></td>
          </tr>
        })}</tbody>
      </table>
    </div>:<p className="hr-muted" role="status">{changes.length?'조건에 맞는 교시가 없습니다.':
      held.length||retry||status==='empty'?'확인된 변경이 없습니다. 미수신 날짜는 다시 조회하세요.':'판단이 필요한 차이가 없습니다.'}</p>}
    {!!changes.length&&<div className="hr-line hd-actions">
      {last>0&&<div className="hr-controls">
        <button type="button" disabled={!index} onClick={()=>setList({...list,page:index-1})}>이전</button>
        <small>{index+1} / {last+1}</small>
        <button type="button" disabled={index===last} onClick={()=>setList({...list,page:index+1})}>다음</button>
      </div>}
      <div aria-live="polite"><strong>총 {num(count)}칸 선택</strong>
        {!!outside&&<strong className="hr-attention"> · 선택 기간 밖 {num(outside)}칸 포함</strong>}
        <small>{canAdd?'':'한 번에 최대 '+num(maxChoices)+'칸 · '}
          현재 유지 {num(count-apiCount)} · 나이스 반영 {num(apiCount)} · 미선택 {num(changes.length-count)}
        </small>
        {!!hidden&&<small className="hr-attention">이 페이지에 보이지 않는 선택 {num(hidden)}칸도 검토합니다.</small>}
      </div>
      {!!hidden&&(filter!=='selected'||group)&&<button type="button" onClick={()=>{
        setList({filter:'selected',group:'',page:0})
        heading.current?.focus()
      }}>선택한 교시만 보기</button>}
      <button type="button" className="hr-primary" disabled={!count} onClick={preview}>선택한 교시 검토</button>
    </div>}
  </>
}

type EditProps={
  register:Register; desk:Desk; term:Span; intent:DeskIntent; periods:number; groups:string[]
  plan:Correction|string; impact:ReactNode
  fill:(v:Partial<DeskIntent>)=>void;preview:(plan:Correction)=>void
}
function EditPanel({register,desk,term,intent,periods,groups,fill,preview,plan,impact}:EditProps){
  const {group,action,date,period,otherDate,otherPeriod,subject}=intent
  const picker=(d:string|undefined,p:number|undefined,second=false)=>{
    const slots=new Map(register.rows.filter(r=>r[0]===d&&r[2]===group).map(r=>[r[3],r]))
    const label=second?'맞바꿀 수업':'변경할 수업'
    const chooseDate=(day:string)=>fill(second?{otherDate:day,otherPeriod:undefined}:{date:day,period:undefined})
    const day=validDate(d,term)?d:undefined
    return <div className="hd-stack hd-pick">
      <div className="hr-line">
        <h3>{label} {day&&<small>{weekday(day)}요일</small>}</h3>
        <div className="hr-controls hd-day">
          <button type="button" aria-label={label+' 전날'} disabled={!day||day===term.from}
            onClick={()=>day&&chooseDate(addDays(day,-1))}>‹</button>
          <input type="date" aria-label={label+' 날짜'} min={term.from} max={term.to} value={d??''}
            onChange={e=>chooseDate(e.target.value)}/>
          <button type="button" aria-label={label+' 다음 날'} disabled={!day||day===term.to}
            onClick={()=>day&&chooseDate(addDays(day,1))}>›</button>
        </div>
      </div>
      <div className="hd-slots" role="group" aria-label={label}>
        {Array.from({length:periods},(_,i)=>i+1).map(n=>{
          const r=slots.get(n), name=r?.[4]||'빈칸'
          const protectedBy=r&&r[6]!=='수업·활동'?r[6]:''
          return <button type="button" key={n} aria-pressed={n===p} data-empty={!r}
            disabled={!day||(r?!!protectedBy:second||action==='swap')}
            aria-description={protectedBy?protectedBy+' · 편집 불가':undefined}
            aria-label={label+' '+n+'교시 '+name} onClick={()=>fill(second?{otherPeriod:n}:{period:n})}>
            <small>{n}교시</small>{name}{protectedBy&&protectedBy!==name&&<small>{protectedBy}</small>}
          </button>
        })}
      </div>
    </div>
  }
  return <>
    <div className="hr-controls hd-mode">
      <select aria-label="편집 학급" value={group} onChange={e=>fill({group:e.target.value,period:undefined,otherPeriod:undefined})}>
        {!groups.includes(group??'')&&<option value={group}>학급 선택</option>}
        {groups.map(c=><option key={c} value={c}>{c}반</option>)}
      </select>
      <div className="hr-controls" role="group" aria-label="편집 방식">
        {([['change','과목 변경'],['swap','교시 교환'],['makeup','보강']] as const).map(([key,text])=>
          <button type="button" key={key} aria-pressed={action===key}
            onClick={()=>{if(action!==key)fill({action:key,subject:undefined,otherPeriod:undefined})}}>{text}</button>)}
      </div>
    </div>
    {action==='change'&&desk.restorable?.filter(([d,c])=>date===d&&group===c).map(([d,c,p,name])=>
      <button key={keyAt([d,c,p])} type="button" onClick={()=>fill({period:p,subject:name})}>{p}교시 {name} 원본 복원 검토</button>)}
    {picker(date,period)}
    {action==='swap'?picker(otherDate,otherPeriod,true):
      <label className="hr-controls">{action==='makeup'?'보강 과목':'변경할 과목'}
        <select aria-label="과목 선택" value={subject===undefined||!desk.subjects.includes(subject)&&subject!==''?'':subject||'__empty'}
          onChange={e=>fill({subject:e.target.value==='__empty'?'':e.target.value||undefined})}>
          <option value="">과목 선택</option>
          {desk.subjects.map(s=><option key={s}>{s}</option>)}
          {action!=='makeup'&&<option value="__empty">이 교시 비우기</option>}
        </select>
      </label>}
    {impact}
    <div className="hr-line hd-actions">
      <div aria-live="polite">{typeof plan==='string'?<p className="hr-muted">{plan}</p>:<strong>
        {plan.rows.map(r=>when(r[0])+' '+r[2]+'교시 '+(r[3]||'빈칸')+' → '+(r[4]||'빈칸')).join(' · ')}</strong>}
        <small>학급표만 변경 · 교환과 보강은 별도 승인</small></div>
      <button type="button" className="hr-primary" disabled={typeof plan==='string'}
        onClick={()=>{if(typeof plan!=='string')preview(plan)}}>변경안 검토</button>
    </div>
  </>
}

type Publication={desk:Desk; register:Register;span:Span;context:EditContext}
// 학기 전환일에 남은 이전 학기의 방학 표시는 공개 사본에서도 빈칸이다.
const publishable=(row:Register['rows'][number],span:Span)=>row[6]!=='학기 경계'&&contains(span,row[0])
function PublicationDiff({desk,span}:Pick<Publication,'desk'|'span'>){
  const [page,move]=useState(0),[kind,filter]=useState('all'),[group,pick]=useState('')
  const delta=useMemo(()=>publicationDelta(desk.publicationChanges,span),[desk,span])
  if(!delta)return <p className="hr-attention">이전 공개본과의 차이는 제공되지 않습니다. 날짜별 내용을 확인해 주세요.</p>
  const {rows,added,cleared,changed}=delta
  if(!rows.length)return <p className="hr-muted">이미 공개한 교시는 그대로 유지됩니다.</p>
  const groups=[...new Set(rows.map(r=>r[1]))].sort(sorted)
  const filtered=rows.filter(([,c,,a,b])=>(!group||c===group)&&
    (kind==='all'||(kind==='change'?a&&b:kind==='added'?!a:!b)))
  const last=Math.max(0,Math.ceil(filtered.length/pageSize)-1), index=Math.min(last,page)
  return <section className="hd-delta" aria-label="다시 공개할 교시 비교">
    <header className="hr-line">
      <h3>공개본에서 바뀌는 교시 {num(rows.length)}칸</h3>
      <div className="hr-controls">
        <span>과목 변경 {num(changed)}</span><span>추가 {num(added)}</span>
        <span className={cleared?'hr-attention':''}>빈칸으로 변경 {num(cleared)}</span>
      </div>
    </header>
    <div className="hr-line">
      <div className="hr-controls">
        <select aria-label="공개본 변경 종류 보기" value={kind} onChange={e=>{filter(e.target.value);move(0)}}>
          <option value="all">모든 변경</option><option value="change">과목 변경</option>
          <option value="added">추가</option><option value="cleared">빈칸으로 변경</option>
        </select>
        <select aria-label="공개본 비교 학급" value={group} onChange={e=>{pick(e.target.value);move(0)}}>
          <option value="">전체 학급</option>
          {groups.map(c=><option key={c} value={c}>{c}반</option>)}
        </select>
        <small role="status">{num(filtered.length)}칸 표시{kind!=='all'||group?' · 공개 범위는 전체 학급':''}</small>
      </div>
      {!!last&&<nav className="hr-controls" aria-label="공개본 변경 목록">
        <button type="button" disabled={!index} onClick={()=>move(index-1)}>이전 교시 목록</button>
        <span aria-live="polite">{index+1} / {last+1}</span>
        <button type="button" disabled={index===last} onClick={()=>move(index+1)}>다음 교시 목록</button>
      </nav>}
    </div>
    {filtered.length>0&&<div key={[group,kind,index].join('/')} className="hr-scroll hd-table" tabIndex={0} aria-label="공개 전후 비교">
      <table aria-label="기존 공개본과 새 공개본">
        <thead><tr><th scope="col">날짜 · 학급</th><th scope="col">현재 공개</th><th scope="col">공개 후</th><th scope="col">변경</th></tr></thead>
        <tbody>{filtered.slice(index*pageSize,(index+1)*pageSize).map(row=>
          <tr key={keyAt(row)}>
            <th scope="row">{when(row[0])} · {row[1]}반 {row[2]}교시</th>
            <td data-caption="현재 공개">{row[3]||'빈칸'}</td>
            <td data-caption="공개 후"><strong className={row[4]?'hr-surplus':'hr-attention'}>{row[4]||'빈칸'}</strong></td>
            <td>{row[3]?row[4]?'과목 변경':'비우기':'추가'}</td>
          </tr>
        )}</tbody>
      </table>
    </div>}
  </section>
}
function ClassPreview({register,span}:{register:Register;span:Span}){
  const [day,pick]=useState(span.from)
  const active=contains(span,day)?day:span.from
  const groups=[...new Set(register.rows.map(r=>r[2]))].sort(sorted)
  const periods=register.rows.reduce((max,r)=>Math.max(max,r[3]),1)
  const rows=new Map(register.rows.filter(r=>r[0]===active&&publishable(r,span)).map(r=>[r[2]+'/'+r[3],r]))
  return <details className="hd-preview">
    <summary>날짜별 공개 내용 보기</summary>
    <div className="hr-controls">
      <button type="button" disabled={active===span.from} onClick={()=>pick(addDays(active,-1))}>전날</button>
      <input type="date" value={active} min={span.from} max={span.to} aria-label="공개 내용 확인일"
        onChange={e=>{if(validDate(e.target.value,span))pick(e.target.value)}}/>
      <button type="button" disabled={active===span.to} onClick={()=>pick(addDays(active,1))}>다음 날</button>
    </div>
    {rows.size?<div className="hr-scroll" tabIndex={0} aria-label="공개할 학급표">
      <table><thead><tr><th scope="col">학급</th>
        {Array.from({length:periods},(_,i)=><th key={i} scope="col">{i+1}교시</th>)}
      </tr></thead>
        <tbody>{groups.map(c=><tr key={c}>
          <th scope="row">{c}반</th>
          {Array.from({length:periods},(_,i)=>{
            const row=rows.get(c+'/'+(i+1))
            return <td key={i}>{row?row[4]+(row[6]==='고사'?' (고사)':''):'–'}</td>
          })}
        </tr>)}</tbody>
      </table>
    </div>:<p>이날은 모든 학급이 빈칸으로 공개됩니다.</p>}
  </details>
}
function Impact({desk,register,span,context,reviewed}:Publication&{reviewed?:boolean}){
  const lessons=register.rows.filter(r=>publishable(r,span))
  const dates=new Set(lessons.map(r=>r[0]))
  // 수업이 없는 반도 기존 공개본이 빈칸으로 바뀔 수 있으므로 함께 표시한다.
  const groups=new Map<string,number>()
  for(const r of register.rows)groups.set(r[2],0)
  for(const r of lessons)groups.set(r[2],(groups.get(r[2])??0)+1)
  const overlaps=desk.published.filter(r=>r.to>=span.from&&r.from<=span.to)
  const pending=desk.changes.filter(r=>contains(span,r[0])).length
  return <div className="hr-detail">
    <h3>{dateLabel(span)} · 전체 학급</h3>
    <div className="hr-line"><strong>{groups.size}개 학급 · 편성 {num(dates.size)}일 · {num(lessons.length)}칸</strong>
      {!!pending&&<span className="hr-attention">나이스 미결정 {num(pending)}칸은 현재 학급표 기준</span>}</div>
    {!reviewed&&<PublicationWarning rows={register.rows} span={span} context={context}/>}
    {!!groups.size&&<div className="hd-totals">{[...groups].sort(([a],[b])=>sorted(a,b)).map(([c,n])=>
      <span key={c}>{c}반 <strong>{num(n)}</strong></span>)}</div>}
    {!!overlaps.length&&<p className="hr-attention">이미 공개한 기간과 겹칩니다. 해당 날짜는 빈칸까지 교체됩니다.</p>}
    {!!overlaps.length&&<PublicationDiff desk={desk} span={span} key={dateLabel(span)}/>}
    {holidayCorrection(register.rows,desk.published,span)
      ?<p className="hr-attention">전교 휴업 정정입니다. 이 날짜에 공개된 모든 학급의 수업을 휴업으로 바꿉니다. {desk.heldDays?.[span.from]&&'나이스 수신이 보류되어 현재 학급표를 기준으로 합니다.'}</p>
      :!lessons.some(r=>r[6]==='수업·활동'||r[6]==='고사')&&<p className="hr-attention">선택한 기간에 공개할 수업이 없습니다. 이미 공개한 하루 전체가 모든 반에서 휴업으로 확인되면 해당 날짜만 정정할 수 있습니다.</p>}
    <ClassPreview register={register} span={span}/>
  </div>
}
function PublishPanel({desk,register,date,span,term,setSpan,preview,context}:Publication&{
  date:string;term:Span;setSpan:(v:Span)=>void;preview:()=>void
}){
  const valid=validSpan(span,term)
  return <>
    <div className="hr-line">
      <details>
        <summary>교사 공개 중 {num(desk.approvedCount)}칸{desk.publishedAt?' · '+localTime(desk.publishedAt):''}</summary>
        {desk.published.map(window=><p key={window.from}>{dateLabel(window)}</p>)}
      </details>
      <div className="hr-controls">
        {publishSpans(date,term).map(({title,from,to})=><button type="button" key={title}
          aria-pressed={from===span.from&&to===span.to} onClick={()=>setSpan({from,to})}>{title}</button>)}
      </div>
    </div>
    <div className="hr-line">
      <h3>공개할 기간 · 전체 학급</h3>
      <Dates span={span} term={term} setSpan={setSpan}/>
    </div>
    {valid?<Impact desk={desk} register={register} span={span} context={context}/>:<p role="alert">해당 학년도의 시작일과 종료일을 확인해 주세요.</p>}
    <div className="hr-line hd-actions">
      <small>선택 기간의 모든 학급 공개</small>
      <button type="button" className="hr-primary" disabled={!valid||(!holidayCorrection(register.rows,desk.published,span)&&
        !register.rows.some(r=>contains(span,r[0])&&(r[6]==='수업·활동'||r[6]==='고사')))} onClick={preview}>공개 범위 검토</button>
    </div>
  </>
}

function ScheduleCheck({result,correct}:{result:PublicationCheck;correct:(row:PublicationConflict)=>void}){
  const [limit,more]=useState(20)
  const {conflicts,exams,releaseDays,shortDays,blockedDays,matched,unlinked,unmatched,superseded}=result
  return <div className="hr-detail">
    <div className="hr-line">
      {conflicts.length?<strong role="alert" className="hr-attention">공개 보류 · {num(conflicts.length)}칸 조정 필요</strong>
        :!!blockedDays?<strong role="alert" className="hr-attention">공개 보류 · 학급별 하루 수업 확인 필요</strong>
        :exams.length||releaseDays.length||shortDays.length?<strong className="hr-attention">공개 전 별도 확인 필요</strong>
        :<strong className="hr-met">승인·운영 대조 완료</strong>}
      <small>운영표 일치 {num(matched)}칸</small>
      {!!unlinked&&<small className="hr-attention">운영표 미연결 {num(unlinked)}칸</small>}
      {!!unmatched&&<small className="hr-attention">학급·교시 미확인 {num(unmatched)}건</small>}
      {!!superseded&&<small className="hr-attention">연간 승인 후 재변경 {num(superseded)}건</small>}
    </div>
    {!!shortDays.length&&<>
      <p className="hr-attention">수업이 빠진 교시가 있습니다. 실제 단축수업인지 확인하세요. 누락이라면 공개 전에 학급표를 수정하세요.</p>
      <ul>{shortDays.map(([d,c,periods])=><li key={d+c}>{when(d)} · {c}반 · {periods.join('·')}교시 빠짐</li>)}</ul>
    </>}
    {!!releaseDays.length&&<>
      {!!blockedDays&&<p role="alert">수업이 통째로 빠졌거나 휴업이 불분명합니다. 날짜별 학급표와 운영표를 확인하고 휴업이면 해당 반에 휴업만 표시해 주세요.</p>}
      <div className="hr-scroll hd-table" tabIndex={0}>
        <table aria-label="학급별 하루 수업 변경">
          <thead><tr><th>날짜 · 학급</th><th>현재 공개</th><th>확인 사항</th></tr></thead>
          <tbody>{releaseDays.map(([day,group,count,reason])=>
            <tr key={day+group}><th scope="row">{when(day)} · {group}반</th>
              <td data-caption="현재 공개">{num(count)}교시분</td>
              <td data-caption="확인 사항" className="hr-attention">{reason}</td>
            </tr>)}</tbody>
        </table>
      </div>
    </>}
    {!!exams.length&&<>
      <p className="hr-attention">고사 운영 차이 {num(exams.length)}칸 · 고사 일정과 운영표를 대조하세요. 공개 시 확정한 고사 과목을 유지합니다.</p>
      <div className="hr-scroll hd-table" tabIndex={0}>
        <table aria-label="고사 운영 차이">
          <thead><tr><th>날짜 · 학급</th><th>학급표 고사</th><th>운영표</th><th>확인 사항</th></tr></thead>
          <tbody>{exams.map(row=><tr key={keyAt(row)}>
            <th scope="row">{when(row[0])} · {row[1]}반 {row[2]}교시</th>
            <td data-caption="학급표 고사">{row[3]}</td>
            <td data-caption="운영표">{row[4]||'–'}</td>
            <td data-caption="확인 사항">{row[5]}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
    {!!conflicts.length&&<div className="hr-scroll hd-table" tabIndex={0}>
      <table aria-label="공개 전 조정할 교시">
        <thead><tr><th>날짜 · 학급</th><th>학급표</th><th>승인·운영</th><th>확인</th></tr></thead>
        <tbody>{conflicts.slice(0,limit).map(row=>{
          const [day,group,period,before,after,reason]=row
          return <tr key={keyAt(row)}>
            <th scope="row">{when(day)} · {group}반 {period}교시</th>
            <td data-caption="학급표">{before||'빈칸'}</td>
            <td data-caption="승인·운영"><strong>{reason==='이동 전'?'빈칸 · 이동 전 자리':after||reason}</strong>{after&&<small> · {reason}</small>}</td>
            <td>{reason==='이동 범위'?after+'에 교환·이동 전 수업이 남아 있습니다. 이전 자리까지 공개 기간을 넓혀 다시 검토하세요.':after||vacated(reason)?<button type="button" onClick={()=>correct(row)}
              aria-label={when(day)+' '+group+'반 '+period+'교시 학급표 수정'}>학급표 수정</button>:'운영표 확인 필요'}</td>
          </tr>
        })}</tbody>
      </table>
      {limit<conflicts.length&&<button type="button" onClick={()=>more(limit+20)}>다음 교시 더 보기</button>}
    </div>}
  </div>
}

function FinalReview({review,register,desk,school,checked,blocked,check,onBack,approve,impact,context,correct,syncRange}:{
  blocked:boolean;syncRange?:Span
  correct:(row:PublicationConflict)=>void
  impact:ReactNode;context:EditContext
  review:Review;register:Register;desk:Desk;school:string;checked:boolean;check:(v:boolean)=>void;onBack:()=>void;approve:(exams:boolean,closures:boolean,shortened:boolean)=>void
}){
  const [examChecked,checkExam]=useState(false)
  const [closureChecked,checkClosure]=useState(false)
  const [shortChecked,checkShort]=useState(false)
  const shortened=review.action==='publish'&&review.result.shortDays.length>0
  const publish=review.action==='publish'
  const exams=publish&&review.result.exams.length>0
  const closures=publish&&review.result.releaseDays.length>0
  const closed=publish&&holidayCorrection(register.rows,desk.published,review.span)
  const unresolved=closed&&review.result.unmatched>0
  const cleared=publish?0:review.plan.rows.filter(r=>r[3]&&!r[4]).length
  const outside=syncRange&&!publish?review.plan.rows.filter(row=>!contains(syncRange,row[0])).length:0
  return <>
    {publish?<><ScheduleCheck result={review.result} correct={correct}/>
      <Impact desk={desk} register={register} span={review.span} context={context} reviewed/></>:<>
      <div className="hr-line"><h3>학급표 {num(review.plan.rows.length)}칸</h3>
        {!!cleared&&<strong className="hr-attention">{cleared}칸이 비워집니다.</strong>}</div>
      {syncRange&&outside>0&&<p className="hr-attention">선택 기간({dateLabel(syncRange)}) 밖의 교시 {num(outside)}칸도 포함합니다.</p>}
      <div className="hr-scroll hd-table" tabIndex={0} aria-label="반영할 교시">
        <table><thead><tr><th>날짜 · 학급</th><th>현재</th><th>확정 후</th><th>처리</th></tr></thead>
          <tbody>{review.plan.rows.map(row=><tr key={keyAt(row)}>
            <th scope="row">{when(row[0])} · {row[1]}반 {row[2]}교시{syncRange&&!contains(syncRange,row[0])&&<small className="hr-attention"> · 기간 밖</small>}</th>
            <td data-caption="현재">{row[3]||'빈칸'}</td>
            <td data-caption="확정 후"><strong>{row[4]||'빈칸'}</strong></td><td>{row[5]}</td>
          </tr>)}</tbody>
        </table>
      </div>
      {impact}
      {!!review.plan.edits.length&&<small>교사·교실 배정 유지{review.action==='apply_batch'&&' · 교환·보강 요청 시 다시 확인'}</small>}
    </>}
    {unresolved&&<p role="alert">학급·교시를 연결하지 못한 운영 수업이 남아 휴업 정정을 보류합니다. 해당 날짜의 운영표를 먼저 확인하세요.</p>}
    {publish&&(!review.result.token||unresolved)?<button type="button" onClick={onBack}>공개 기간 다시 선택</button>:<div className="hr-line hd-confirm">
      {exams&&<label><input type="checkbox" checked={examChecked} onChange={e=>checkExam(e.target.checked)}/>
        고사 운영 차이를 확인했고 확정된 고사 과목을 유지합니다.</label>}
      {shortened&&<label><input type="checkbox" checked={shortChecked} onChange={e=>checkShort(e.target.checked)}/>
        빠진 교시가 자료 누락이 아닌 실제 단축수업임을 확인했습니다.</label>}
      {closures&&!closed&&<label><input type="checkbox" checked={closureChecked} onChange={e=>checkClosure(e.target.checked)}/>
        휴업으로 바뀌는 날짜와 학급을 확인했습니다.</label>}
      {blocked&&<p role="alert">시수와 승인 내역을 확인한 뒤 변경안을 다시 검토해 주세요. 승인 내역이 열리지 않으면 보강 승인 담당자와 운영 설정을 확인하세요.</p>}
      <label><input type="checkbox" disabled={blocked} checked={checked&&!blocked} onChange={e=>check(e.target.checked)}/>
        {school} {closed?'이 날짜의 기존 수업과 전교 휴업을 확인했고 모든 학급에 휴업으로 정정 공개합니다.':
          publish?review.result.gaps?'기간과 빈칸을 확인했고 대조되지 않은 교시는 학급표대로 공개합니다.':
          '전체 학급표의 공개 기간과 빈칸을 확인했습니다.':'학급표에만 반영하고 교사 공개본은 유지합니다.'}</label>
      <div className="hr-controls">
        <button type="button" onClick={onBack}>다시 편집</button>
        <button type="button" disabled={blocked||!checked||(shortened&&!shortChecked)||(exams&&!examChecked)||(closures&&!closed&&!closureChecked)}
          className="hr-primary" onClick={()=>approve(exams&&examChecked,closures&&(closed||closureChecked),shortened&&shortChecked)}>{publish?'교사에게 공개':'학급표 확정'}</button>
      </div>
    </div>}
  </>
}
