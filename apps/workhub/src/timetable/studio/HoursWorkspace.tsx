import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import type { WorkspaceProps } from '../designer-model'
import { recoveryScope } from '../../services/recovery-scope'
import { message, useServer } from '../../neis/shared'
import { NeisError } from '../../neis/contracts'
import type { NeisServer } from '../../neis/server'
import { archivalYear } from './archival-year'
import { askHours, computeHours, hoursTotals, type HoursItem, type HoursRow } from './analysis'
import { download, keyOf, parseRegister, targetsOf, type Register, type Values } from './register'
import { useReplacements } from './useReplacements'
import { PlanApproval } from './PlanApproval'
import { AdvisorPanel } from './AdvisorPanel'
import { AutoProposal } from './AutoProposal'
import type { OptimizerOptions } from './optimizer'
import advisorStyles from './advisor.css?inline'
import { useAvailability } from './useAvailability'
import { usePlanProgress } from './usePlanProgress'
import { Goals, goalsKey, readGoals } from './Goals'
import { DayComparison } from './DayComparison'
import { SchoolWeek } from './SchoolWeek'
import weekLayout from './week-layout.css?inline'
import { ClassWeek } from './ClassWeek'
import { YearSchedule } from './YearSchedule'
import { syncThrough } from './annual-refresh'
import { currentRegister, fillSchoolGoals, schoolRow } from './curriculum'
import { OperationLedger } from './OperationLedger'
import { OperationStatus } from './OperationStatus'
import { WeeklyInbox } from './WeeklyInbox'
import { HoursPriorities } from './HoursPriorities'
import { effectiveRegister, withApprovedCourses } from './replacements'
import { emptyShared, readShared, sharedCurriculum, type SharedState } from './shared'
import { SharedDesk, type SharedTab } from './SharedDesk'
import { HourGrid } from './HourGrid'
import { MakeupDesk, type MakeupPick } from './MakeupDesk'
import { InternalTimetable, Coverage } from './InternalTimetable'
import { localTime, matchesRegister, type StaffPreview } from './internal'
import { ControlDesk } from './ControlDesk'
import type { DeskIntent } from './desk'
import { TimetableAgent, type AgentDestination, type AgentTurn } from './TimetableAgent'
import { annualDraft } from './agent-plans'
import { defaults, type Filters } from './grid'
import gridStyles from './grid.css?inline'
import styles from './hours.css?inline'
import internalStyles from './internal.css?inline'

type Props = Pick<WorkspaceProps,'connection'|'member'|'date'|'revision'|'onNavigationLockChange'> & {
  weekFirst?:boolean
  headerAI?:boolean
  memory?:MutableRefObject<StudioMemory|null>
  onOpenExchange:(date?:string,proposal?:import('../operations-contracts').ExchangeInput)=>void
  onOpenInboxItem?:(mode:'exchange'|'interventions',date:string,requestId?:string)=>void
  onOpenRoster?:()=>void
  onAdminTool?:(destination:Exclude<AgentDestination,Page|'excel'|'exchange'>,date?:string)=>void
  agentRequested?:boolean
  onAgentOpened?:()=>void
  advisorRequested?:boolean
  onAdvisorOpened?:()=>void
}
type Loaded = Props & {register:Register; shared?:SharedState; onShare:(next:SharedState)=>void; server:NeisServer; onAccessLost:()=>void; current:boolean
  onRefresh:(version?:number,staff?:StaffPreview)=>void; confirmed:boolean
  staff?:StaffPreview; setStaff:(value?:StaffPreview)=>void}
const number = (n:number)=>n.toLocaleString('ko-KR')
const short = (d:string)=>d.slice(5).replace('-','.')
const pages = [['school','전교 주간표'],['week','주간 시간표'],['summary','교과별 시수'],['year','연간표'],['compare','기본표 비교'],['makeup','보강 추천']] as const
const tools = {
  annual:'M4 19h16M6 15v-4m6 4V6m6 9V9',
  week:'M3 6h18v15H3zM8 3v5m8-5v5M3 11h18M9 11v10m6-10v10',
  exchange:'M3 7h17l-4-4m5 14H4l4 4',
  inbox:'M5 4h14l3 10v6H2v-6zM2 14h6l2 3h4l2-3h6M9 9l2 2 4-4',
  publish:'M3 12Q12 -1 21 12Q12 25 3 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
}
function ToolIcon({name}:{name:keyof typeof tools}){
  return <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={tools[name]}/></svg>
}
export type StudioMemory = {
  scope:string; page:Page; day:string; group:string; filter:Filters; plan:MakeupPick[]
  custom?:boolean; focus?:string; course?:string; compareGroup?:string; period?:number; internalVersion?:number
  inboxDate?:string
}
type Page = typeof pages[number][0]

export function HoursWorkspace(props: Props) {
  const scope = recoveryScope(props.member)
  return <section className="hr-studio" aria-label="학급 시수 관리"><style>{styles}{gridStyles}{advisorStyles}{internalStyles}{weekLayout}</style>
    <LoadRegister {...props} key={scope}/>
  </section>
}
function LoadRegister(props:Props) {
  const server = useServer(props.connection)
  const [register,loaded]=useState<Register>(), [error,warn]=useState(''), [attempt,retry]=useState(0)
  const {member}=props
  const [stale,setStale]=useState(false)
  const [checked,setChecked]=useState<{revision:Props['revision'];attempt:number}>()
  const [confirmed,setConfirmed]=useState<number>()
  const generation=useRef(0)
  const [staff,setStaff]=useState<StaffPreview>()
  const [shared,setShared]=useState<SharedState>(), [sharedError,shareFailed]=useState(false)
  function refresh(version?:number, assignments?:StaffPreview){
    setStaff(assignments)
    // 확정 직후 이전 보강안이나 시간표가 잠깐이라도 재사용되지 않게 새로 조회한다.
    generation.current++
    if(props.memory)props.memory.current=null
    loaded(undefined);setChecked(undefined);setConfirmed(version);retry(v=>v+1)
  }
  function clear(reason:string){
    generation.current++
    if(props.memory)props.memory.current=null
    setStaff(undefined);setStale(false);loaded(undefined);warn(reason)
  }
  useEffect(()=>{
    const seq=++generation.current
    // 창에 다시 포커스할 때 같은 소속의 목표 편집기를 내리지 않는다.
    warn('');setStale(false)
    void server.classHours(member,archivalYear).then(async raw=>{
      if(generation.current===seq) {
        const next=parseRegister(raw,member,archivalYear)
        if(confirmed!==undefined&&(!next.internal||next.internal.version<confirmed)){
          clear('방금 확정한 시간표를 아직 불러오지 못했습니다. 시수를 다시 확인해 주세요.')
          return
        }
        let snapshot:SharedState|undefined
        const hint=next.desk?.sharedVersion
        if(hint!==undefined&&next.internal?.canConfirm){
          try{
            snapshot=hint===0?emptyShared(next.internal.version):readShared(await server.desk(member,archivalYear,'shared',{}),member,next)
            if(snapshot.version<hint)snapshot=undefined
          }catch(e){
            if(e instanceof NeisError&&['FORBIDDEN','INACTIVE_MEMBERSHIP','CANCELLED'].includes(e.code))throw e
          }
        }
        if(generation.current!==seq)return
        shareFailed(hint!==undefined&&!snapshot)
        setShared(snapshot)
        setStaff(old=>old&&next.desk&&matchesRegister(old,next.rows,next.internal)?old:undefined)
        loaded(next)
        setChecked({revision:props.revision,attempt})
      }
    }).catch(e=>{
      if (generation.current!==seq) return
      if (e instanceof NeisError && e.code==='QUERY_FAILED' && register) setStale(true)
      else clear(message(e))
    })
    return ()=>{generation.current++}
  },[server,props.revision,attempt])
  if(error) return <div className="hr-card"><p role="alert">{error}</p><button type="button" onClick={()=>retry(v=>v+1)}>시수 다시 확인</button></div>
  if(!register)return <p role="status">{confirmed!==undefined?'내부 시간표 확정 · ':''}{archivalYear}학년도 학급 시수를 계산하고 있습니다…</p>
  return <>{stale&&<div role="alert">재조회에 실패해 마지막 확인 자료를 표시합니다. <button type="button" onClick={()=>retry(v=>v+1)}>다시 확인</button></div>}
    {sharedError&&<div role="alert">공동 자료를 확인하지 못해 기본 기준으로 표시합니다. <button type="button" onClick={()=>retry(v=>v+1)}>공동 자료 다시 확인</button></div>}
    <HoursBoard {...props} register={register} shared={shared} onShare={next=>{
      generation.current++;setShared(next);setChecked({revision:props.revision,attempt})
      if(next.history[0]?.section==='staff')setStaff(undefined)
    }} server={server} onRefresh={refresh} confirmed={confirmed!==undefined&&register.internal?.version===confirmed}
      staff={staff} setStaff={setStaff}
      current={!stale&&!sharedError&&checked?.revision===props.revision&&checked?.attempt===attempt}
      onAccessLost={()=>clear('조회 권한이나 소속이 바뀌었습니다. 다시 확인해 주세요.')}/></>
}

function HoursBoard(props:Loaded) {
  const {member, date, onOpenExchange}=props
  const register=useMemo(()=>{
    const next=currentRegister(props.register,date)
    const sharedVersion=props.shared?.version
    if(!next.desk||sharedVersion===undefined||sharedVersion===(next.desk.sharedVersion??0))return next
    return {...next,desk:{...next.desk,sharedVersion}}
  },[props.register,date,props.shared?.version])
  const {rows,year,cutoff,coverageEnd,internal}=register
  const {shared}=props
  const curriculum=useMemo(()=>sharedCurriculum(register.curriculum,shared?.targets),[register.curriculum,shared])
  const [panel,openPanel]=useState<SharedTab>(), [sharing,setSharing]=useState(false)
  const [ignoreStaff,skipStaff]=useState<number>()
  const version=internal?.version
  const [upload,showUpload]=useState(false)
  const [showNotice,setShowNotice]=useState(props.confirmed)
  const importing=upload&&internal?.canConfirm===true
  const approvals=useReplacements(props,register)
  const effective=useMemo(()=>effectiveRegister(register,approvals.rows),[register,approvals.rows])
  const allowPlan=props.current&&!approvals.busy&&!approvals.failed&&!approvals.conflicts
  const referenceOnly=props.current&&approvals.missingApprovers
  const scope=recoveryScope(member)
  const prev=props.memory?.current?.scope===scope?props.memory.current:null
  const [inboxDate,setInboxDate]=useState(prev?.inboxDate)
  const [toolsOpen,toggleTools]=useState(false)
  const [ledgerRequest,openLedger]=useState(0)
  const [ledgerDay,selectLedgerDay]=useState<string>()
  const inboxToggle=useRef<HTMLButtonElement>(null)
  const inboxPanel=useRef<HTMLDivElement>(null)
  const [page,open]=useState<Page>(prev?.page??(props.weekFirst?'school':'summary')), [editing,edit]=useState(false)
  const [filter,setFilter]=useState(prev?.filter??defaults)
  const [course,setCourse]=useState(prev?.course), [focus,setFocus]=useState(prev?.focus)
  const [compareGroup,setCompareGroup]=useState(prev?.compareGroup), [period,setPeriod]=useState(prev?.period)
  const [plan,setPlan]=useState<MakeupPick[]>(prev?.internalVersion===version?prev?.plan??[]:[])
  const [target,setTarget]=useState<HoursItem>(), [saveError,setSaveError]=useState('')
  const tabs=useRef<HTMLElement>(null)
  const annualAdjustment=()=><button type="button" className="hr-release" disabled={!props.current||locked} onClick={()=>openAgent('학년 말 부족 시수 자동 조정해줘')}><ToolIcon name="annual"/>학년 말 조정</button>
  const inRange=props.weekFirst ? date>=year+'-03-01' && date<(year+1)+'-03-01' : date>=rows[0][0] && date<=coverageEnd
  const [day,pickDay]=useState(prev?.day??(inRange?date:cutoff))
  const groups=useMemo(()=>[...new Set(rows.map(r=>r[2]))].sort((a,b)=>a.localeCompare(b,'ko',{numeric:true})),[rows])
  const subjects=useMemo(()=>[...new Set([...rows.map(r=>r[5]).filter(Boolean), ...(curriculum?.rows.map(r=>r.subject)??[])])].sort((a,b)=>a.localeCompare(b,'ko')),[rows,curriculum])
  const key=goalsKey(member.schoolId,member.id,year)
  const blank=useMemo(()=>Object.fromEntries(groups.flatMap(group=>subjects.map(subject=>[keyOf(group,subject),'']))),[groups,subjects])
  const school=useMemo(()=>fillSchoolGoals(blank,curriculum),[blank,curriculum])
  const [saved,save]=useState(()=>readGoals(key,blank,curriculum))
  const mine=saved.followsSchool?school:saved.values
  // 개인 검토안에 비운 칸이나 0이 있어도 첫 화면의 학교 기준은 바뀌지 않는다.
  const [useCustom,setCustom]=useState(prev?.custom??false)
  const hasCustom=!!curriculum?.termWeeks && Object.keys(blank).some(id=>school[id]!==mine[id])
  const custom=hasCustom && useCustom
  const values=curriculum?.termWeeks && !custom ? school : mine
  const [assist,showAssist]=useState(false)
  const [paid,selectPaid]=useState(false)
  const [auto,setAuto]=useState<OptimizerOptions>()
  const [aiLock,setAiLock]=useState(false), [requestLock,setRequestLock]=useState(false)
  const [agent,showAgent]=useState(false), [desk,setDesk]=useState<DeskIntent>()
  const [opening,startWith]=useState<AgentTurn>()
  const [needsResources,loadPlan]=useState(false)
  const [ticket,selectNew]=useState<MakeupPick>()
  const approvalRef=useRef<HTMLDivElement>(null)
  const [deskBusy,setDeskBusy]=useState(false)
  const [linkBusy,setLinkBusy]=useState(false)
  const canEdit=!!internal?.canConfirm&&!!register.desk
  const working=canEdit&&!!desk
  const collaborating=!!panel&&!!shared&&canEdit
  const covered=importing||working||agent||collaborating
  const locked=aiLock||requestLock||importing||deskBusy||sharing||linkBusy
  const planVersion=useRef(version)
  useEffect(()=>{
    if(planVersion.current!==version&&!requestLock&&!aiLock){
      planVersion.current=version;setPlan([]);setAuto(undefined)
    }
    if(!internal?.canConfirm)showUpload(false)
    if(!canEdit){setDesk(undefined);openPanel(undefined);setInboxDate(undefined)}
  },[version,internal?.canConfirm,requestLock,aiLock,canEdit])
  const aiActive=paid&&assist&&!editing
  const assistantRef=useRef<HTMLDivElement>(null)
  const [focusTicket,focusAssistant]=useState(0)
  // 무료 계산의 검색어를 유료 분석 요청에 섞지 않는다.
  const [aiDraft,setAiDraft]=useState({text:'',automatic:false})
  function openAI(item?:{className:string;subject:string}){
    if(locked)return
    edit(false);showAssist(true);selectPaid(true)
    // 다른 과목을 누르면 자동 질문만 교체하고 사용자가 쓴 질문은 보존한다.
    if(item)setAiDraft(current=>!current.automatic&&current.text.trim()?current:{
      text:item.className+' '+item.subject+' 부족 시수와 보강 가능한 교시를 알려 줘.',automatic:true,
    })
    focusAssistant(n=>n+1)
  }
  useEffect(()=>{
    if(collaborating)return
    if(props.agentRequested&&!locked&&!props.advisorRequested){
      if(props.current)openAgent()
      else {startWith(undefined);showAgent(true)}
      props.onAgentOpened?.()
    }
    if(props.advisorRequested&&!locked){
      showAgent(false);setDesk(undefined)
      openAI()
      props.onAdvisorOpened?.()
    }
  },[props.advisorRequested,props.agentRequested,locked,collaborating])
  useEffect(()=>{
    if(!focusTicket)return
    const panel=assistantRef.current
    panel?.querySelector('textarea')?.focus({preventScroll:true})
    panel?.scrollIntoView({block:'nearest'})
  },[focusTicket])
  const lock=useRef(props.onNavigationLockChange)
  lock.current=props.onNavigationLockChange
  useEffect(()=>{lock.current?.(locked);return ()=>{if(locked)lock.current?.(false)}},[locked])
  const [group,pickGroup]=useState(prev?.group??groups[0])
  const [schoolCell,selectCell]=useState<HoursRow>()
  const selected=schoolCell&&schoolCell[0]===day&&schoolCell[2]===group&&effective.rows.includes(schoolCell)?schoolCell:undefined
  const inboxVisible=canEdit&&!!inboxDate&&!covered&&!editing&&!!props.onOpenInboxItem
  useEffect(()=>{
    if(covered||editing)setInboxDate(undefined)
    if(inboxVisible){
      toggleTools(false)
      inboxPanel.current?.focus({preventScroll:true})
      inboxPanel.current?.scrollIntoView({block:'nearest'})
    }
  },[covered,editing,inboxVisible])
  function closeInbox(){
    setInboxDate(undefined)
    inboxToggle.current?.focus()
  }
  function visitRequest(mode:'exchange'|'interventions',when:string,id?:string){
    if(!inboxVisible||locked||!props.current)return
    // 마운트가 풀리기 전에 돌아올 주만 보존한다. 승인 상세나 응답은 항상 다시 조회한다.
    if(props.memory?.current?.scope===scope)props.memory.current.inboxDate=when
    props.onOpenInboxItem?.(mode,when,id)
  }
  useEffect(()=>{
    if(props.memory)props.memory.current={scope,page,day,group,filter,plan,course,focus,compareGroup,period,custom,internalVersion:planVersion.current}
  },[props.memory,scope,page,day,group,filter,plan,course,focus,compareGroup,period,custom,version])
  const [query,setQuery]=useState(''), [question,ask]=useState('')
  const report=useMemo(()=>withApprovedCourses(computeHours(approvals.rows,targetsOf(values),cutoff,date,year),
    approvals.approved),[approvals.rows,approvals.approved,values,cutoff,date,year])
  const exams=useMemo(()=>report.rows.filter(r=>r[6]==='고사').length,[report])
  const sharedStaff=shared?.staffCurrent&&shared.version!==ignoreStaff?shared.staff:null
  const staff=canEdit&&props.current&&version!==undefined?(props.staff?.version===version?props.staff:sharedStaff??undefined):undefined
  const resources=useAvailability(report, props, (page==='makeup'||aiActive||agent&&needsResources) && !editing, staff, approvals.refresh)
  const totals=hoursTotals(report.items)
  const known=totals.count
  const rule=curriculum?.termWeeks
  const canReview=canEdit&&allowPlan&&!referenceOnly&&!custom&&!!rule&&!locked
  const progress=usePlanProgress(plan,setPlan,resources,approvals.approved,allowPlan&&!locked,member)
  useEffect(()=>{
    if(!ticket||agent||page!=='makeup')return
    if(!plan.includes(ticket)){selectNew(undefined);return}
    const section=approvalRef.current
    section?.focus({preventScroll:true})
    section?.scrollIntoView({block:'center'})
  },[ticket,plan])

  const answer=useMemo(()=>question?askHours(report,question):'',[report,question])
  function setup(item?:HoursItem) {setSaveError('');setTarget(item);edit(true)}
  function apply(values:Values) {
    try {
      const latest=readGoals(key,Object.fromEntries(Object.keys(values).map(id=>[id,''])),curriculum)
      if(!saved.error&& (latest.error||Object.keys(values).some(k=>mine[k]!==latest.values[k]))){
        setSaveError('다른 창에서 목표가 변경됐습니다. 현재 입력을 CSV로 받은 뒤 새로고침해 주세요.')
        return
      }
      window.localStorage.setItem(key,JSON.stringify(Object.fromEntries(Object.entries(values).filter(([,v])=>v!==''))))
      save({values,error:''})
    } catch {save({values,error:'브라우저 저장이 차단되어 지금 화면에만 적용했습니다. 목표 CSV를 받아 두세요.'})}
    setCustom(true);edit(false)
  }
  function show(next:Page){
    setInboxDate(undefined)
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
  function reviewMakeup(next:MakeupPick[]){
    if(!canReview||!agent||next.length<=plan.length||!plan.every((p,i)=>next[i]===p))return
    selectNew(next[plan.length]);setPlan(next);setAuto(undefined)
    showAgent(false);showAssist(false);makeup()
  }
  function go(destination:AgentDestination,when=day,which=group){
    if(locked||!props.current)return
    showAgent(false)
    switch(destination){
      case 'summary':setFilter(defaults);show('summary');return
      case 'week':week(when,which);return
      case 'compare':compare(when,which);return
      case 'makeup':makeup();return
      case 'excel':if(internal?.canConfirm){setShowNotice(false);showUpload(true)}return
      case 'exchange':onOpenExchange(when);return
      case 'assignment':
        // 학교 관리자로 확인된 경우에만 기존 명부 편집기를 사용한다. 그 외에는 수업 연결 상태를 연다.
        if(canEdit&&props.onOpenRoster)props.onOpenRoster()
        else props.onAdminTool?.('assignment',when)
        return
      default:props.onAdminTool?.(destination,when)
    }
  }
  function review(intent:DeskIntent){
    if(!canEdit||locked||!props.current)return
    showAgent(false);setShowNotice(false);setDesk(intent)
  }
  function openAgent(question?:string){
    if(locked||!props.current)return
    setDesk(undefined)
    startWith(question?{question,reply:annualDraft({report,register:effective,date,canConfirm:canEdit,current:props.current},question)}:undefined)
    showAgent(true)
  }
  if(editing)return <Goals curriculum={curriculum} focus={target} saveError={saveError} report={report} initial={mine} classes={groups} subjects={subjects} year={year} onCancel={()=>edit(false)} onSave={apply} changeLock={props.onNavigationLockChange}/>
  return <>
    {collaborating&&<SharedDesk tab={panel} register={register} data={shared} member={member} server={props.server}
      report={report} plan={plan} personal={custom} canPlan={allowPlan&&!custom&&!!rule} current={props.current}
      onLock={setSharing} onChange={next=>{props.onShare(next);setAuto(undefined);setCustom(false);skipStaff(undefined)}}
      onBack={()=>openPanel(undefined)} onLoad={items=>{openPanel(undefined);setPlan(items);setAuto(undefined);makeup()}}
      onRefresh={()=>props.onRefresh()} onAccessLost={props.onAccessLost}/>}
    {agent&&<TimetableAgent date={date} report={report} register={effective} current={props.current&&!locked} canConfirm={canEdit}
      initial={opening}
      context={{connection:props.connection,member,staff,report,current:props.current&&!locked,onAccessLost:props.onAccessLost,
        hoursStatus:!allowPlan?'pending':custom?'custom':'school',onOpenExchange}}
      makeup={{resources,allow:allowPlan,referenceOnly,plan,canApprove:canReview,onReview:reviewMakeup,active:loadPlan}}
      onBack={()=>showAgent(false)} onGo={go} onDesk={review} onSonnet={text=>{
        if(!props.current||locked)return
        showAgent(false)
        if(text)setAiDraft(current=>current.text.trim()&&!current.automatic&&current.text!==text?current:{text,automatic:false})
        openAI()
      }}/>}
    {working&&desk&&<ControlDesk connection={props.connection} report={report} staff={staff} onAgent={props.headerAI?undefined:()=>openAgent()}
      schoolDay={page==='school'?day:undefined} schoolCell={page==='school'&&allowPlan?selected:undefined}
      onOpenExchange={onOpenExchange} hoursStatus={!allowPlan?'pending':custom?'custom':'school'} initial={desk} register={register} member={member} server={props.server} date={date}
      current={props.current} school={props.connection.info().schools.find(s=>s.id===member.schoolId)?.name||'현재 학교'}
      onBack={()=>setDesk(undefined)} onRefresh={()=>props.onRefresh()} onLock={setDeskBusy} onAccessLost={props.onAccessLost}/>}
    {!covered&&showNotice&&props.confirmed&&<p role="status" className="hr-met">확정한 내부 시간표로 시수를 다시 계산했습니다.</p>}
    {importing&&<InternalTimetable member={member} server={props.server} year={year} hasPlan={!!plan.length}
      school={props.connection.info().schools.find(s=>s.id===member.schoolId)?.name||'현재 학교'}
      status={internal} current={props.current} onAccessLost={props.onAccessLost} forYear={page==='year'}
      onStaff={canEdit?assignments=>{
        if(!props.current||!matchesRegister(assignments,rows,internal))return props.onRefresh()
        props.setStaff(assignments);showUpload(false)
        if(page!=='year'){setAuto({});makeup()}
      }:undefined}
      onBack={()=>showUpload(false)} onRefresh={props.onRefresh}/>}
    {(aiLock||requestLock)&&<small role="status">{aiLock?'시수 분석 요청을 확인하고 있습니다…':'변경 요청을 확인하고 있습니다…'}</small>}
    <div ref={node=>{node?.toggleAttribute('inert',locked||covered)}} className="ha-body" data-week-layout={props.weekFirst || undefined} style={covered?{display:'none'}:undefined}>
    <section className="hr-launch" aria-label="시간표 바로가기">
      <div className="hr-controls hr-main-actions">
        {!props.headerAI&&<button type="button" className={props.weekFirst?'hr-ask':'hr-primary'} disabled={!props.current||locked} onClick={()=>openAgent()}><span aria-hidden="true">✦ </span>시간표 AI</button>}
        {canEdit&&<>
          {!props.weekFirst&&annualAdjustment()}
          <button type="button" className={props.weekFirst?'hr-primary':undefined} disabled={!props.current||locked} onClick={()=>review({tab:'week',group,date:day})}><ToolIcon name="week"/>주간 편집기</button>
        </>}
        <button type="button" disabled={!props.current||locked} onClick={()=>go('exchange',props.weekFirst?day:date)}><ToolIcon name="exchange"/>교환·대강</button>
        {canEdit&&props.onOpenInboxItem&&<button type="button" ref={inboxToggle} className="hr-inbox-toggle"
          aria-expanded={inboxVisible} disabled={!props.current||locked}
          onClick={()=>inboxVisible?closeInbox():setInboxDate(props.weekFirst?day:date)}><ToolIcon name="inbox"/>승인함</button>}
        {props.weekFirst&&canEdit&&<button type="button" className="hr-sync-link" disabled={!props.current||locked}
          onClick={()=>review({tab:'sync'})}>나이스 검토 {number(register.desk?.pending??0)}건</button>}
        {canEdit&&<div className="hr-release-area">
          {!!register.desk?.unpublished&&<small className="hr-attention">공개 후 변경 {number(register.desk.unpublished)}칸</small>}
          <button type="button" disabled={!props.current||locked} onClick={()=>review({tab:'publish'})}><ToolIcon name="publish"/>교사 공개</button>
        </div>}
      </div>
      {(internal?.canConfirm||register.desk||props.onAdminTool)&&<button className="hr-tools-toggle" type="button"
        aria-expanded={toolsOpen} onClick={()=>toggleTools(v=>!v)}>
        자료·배정{!props.weekFirst&&canEdit&&!!register.desk?.pending&&<b>나이스 차이 {number(register.desk.pending)}건</b>}
        <span aria-hidden="true">{toolsOpen?'▴':'▾'}</span>
      </button>}
      <div className="hr-tools-panel" data-open={toolsOpen}>
      {canEdit&&<div className="hr-year-launch">
        <button type="button" aria-pressed={page==='year'} disabled={locked} onClick={()=>show('year')}>{year}학년도 시간표</button>
        <small>{year}.03 ~ {syncThrough(year).replaceAll('-','.')}</small>
        <button type="button" disabled={!props.current||locked} onClick={()=>review({tab:'sync',syncYear:true})}>나이스 졸업식까지 조회</button>
        {!props.weekFirst&&<button type="button" disabled={!props.current||locked} onClick={()=>review({tab:'sync'})}>나이스 검토
          {!!register.desk?.pending&&<b>{number(register.desk.pending)}건</b>}</button>}
      </div>}
      <div className="hr-controls hr-secondary" data-open={toolsOpen} role="group" aria-label="시간표 자료와 배정">
        {canEdit&&props.weekFirst&&annualAdjustment()}
        {canEdit&&<>
          <button type="button" disabled={!props.current||locked} onClick={()=>review({tab:'sync',refresh:true})}>나이스 이번 주·다음 주 조회</button>
        </>}
        {internal?.canConfirm&&<button type="button" disabled={!props.current||locked} onClick={()=>go('excel')}>내부 시간표<span aria-hidden="true"> · 엑셀</span></button>}
        {canEdit&&<>
          <button type="button" disabled={!props.current||locked} onClick={()=>review({tab:'edit'})}>학급표 편집</button>
        </>}
        {props.onAdminTool&&<button type="button" disabled={!props.current||locked} onClick={()=>go('assignment')}>교사 배정</button>}
        {canEdit&&shared&&<button type="button" disabled={!props.current||locked} onClick={()=>openPanel('targets')}>공동 자료</button>}
        {register.desk&&<details>
          <summary>나이스 수신·교사 공개 기록</summary>
          <small>시간표 담당자가 요청할 때만 조회{register.desk.receivedAt?' · 최근 수신 '+localTime(register.desk.receivedAt):''}
            {register.desk.publishedAt?' · 최근 공개 '+localTime(register.desk.publishedAt):' · 학급표 미공개'}</small>
        </details>}
      </div></div>
    </section>
    {inboxVisible&&inboxDate&&<div ref={inboxPanel} tabIndex={-1} className="hr-inbox-panel"
      onKeyDown={e=>{if(e.key==='Escape'&&!e.defaultPrevented){e.preventDefault();closeInbox()}}}>
      <WeeklyInbox onClose={closeInbox} connection={props.connection} member={member} date={inboxDate} today={date} revision={props.revision}
        current={props.current&&!locked} onAccessLost={props.onAccessLost} onOpen={visitRequest}/>
    </div>}
    {!props.current?<small role="status">최신 시수 확인 전까지 자동 배정과 승인 요청을 보류합니다.</small>:!allowPlan&&<div className="hr-line"><small role="status">{approvals.busy?'승인 내역 확인 중…':referenceOnly?
      '보강 참고안만 가능 · 승인 담당자 2명 필요':approvals.failed?
      '승인 내역을 불러오지 못했습니다. 나이스 원본만 표시합니다.':'승인 내역 중 '+approvals.conflicts+'건을 다시 확인해야 합니다. 자동 배정은 보류합니다.'}</small>
      {!approvals.busy&&<button type="button" onClick={approvals.refresh}>승인 내역 다시 확인</button>}</div>}
    {saved.error&&<p role="alert">{saved.error}</p>}
    <nav ref={tabs} className="hr-controls hr-nav" aria-label="시수 보기">{pages.filter(([id])=>id!=='year'||canEdit).map(([id,label])=>
      <button type="button" key={id} aria-pressed={page===id&&!inboxVisible} onClick={()=>show(id)}>{id==='week'&&props.weekFirst?'학급 주간표':label}{id==='makeup'&&plan.length>0?' ('+plan.length+')':''}</button>)}</nav>
    {page==='school'&&!inboxVisible&&<SchoolWeek register={effective} day={day} classes={groups} today={date}
      covered={covered} selected={selected} approved={report.approvedCourses}
      onSelect={row=>{selectCell(row);pickDay(row[0]);pickGroup(row[2])}}
      editBlocked={!allowPlan||locked}
      onEdit={canEdit?row=>{if(allowPlan)review({tab:'week',group:row[2],date:row[0]})}:undefined}
      onDate={d=>{selectCell(undefined);pickDay(d)}} onOpenClass={(c,d)=>week(d,c)} onCompare={compare}/>}
    {page==='week'&&<ClassWeek register={effective} day={day} group={group} classes={groups} onDate={pickDay}
      onGroup={pickGroup} onCompare={compare} onEdit={canEdit&&props.current?()=>review({tab:'week',group,date:day}):undefined} today={date} initialSubject={course} onInspect={inspect}/>}
    {canEdit&&!covered&&!inboxVisible&&<OperationStatus connection={props.connection} member={member} date={date}
      register={register} effective={effective} server={props.server} revision={props.revision} items={report.items}
      current={props.current&&!locked} ready={allowPlan} onAccessLost={props.onAccessLost} refresh={props.onRefresh}
      inbox={props.onOpenInboxItem?setInboxDate:undefined} review={review}
      operations={props.onAdminTool?when=>go('operations',when):undefined}
      ledger={when=>{selectLedgerDay(when);show('summary');openLedger(n=>n+1)}} subject={item=>inspect(item.className,item.subject)}/>}
    {(!props.weekFirst||page==='summary')&&<header className="hr-line"><div><h2>{year}학년도 학급 시수</h2>
      <small>나이스 · {groups.length}학급 · {coverageEnd}까지{custom?' · 내 설정':shared?.targets.length?' · 공동 목표 '+shared.targets.length+'건':''}</small>
      {internal?.confirmedAt&&<details><summary>내부 시간표 보호 중 · {localTime(internal.confirmedAt)} 확정</summary>
        <Coverage ranges={internal.ranges}/></details>}</div>
      <div className="hr-controls hr-target-tools">
        {hasCustom&&<button type="button" aria-pressed={custom} onClick={()=>setCustom(!custom)}>{custom?'학교 기준으로 복귀':'내 설정으로 비교'}</button>}
        <button type="button" onClick={()=>download(year+(custom?'_개인검토':'')+'_학급별시수',[
          ['학년도','학년','반','교과','누계 기준일','현재 누계','예정','자료 종료일','학년 말 예상','연간 목표','목표 대비','1학기 주당','2학기 주당','학기당 주수','학교 목표'],
          ...report.items.map(i=>{
            const ref=schoolRow(curriculum,i.className,i.subject)
            return [year,...i.className.split('-'),i.subject,cutoff,i.completed,i.remaining,coverageEnd,i.projected,i.target??'',i.delta??'',
              ref?.firstWeekly??'',ref?.weekly??'',ref?rule??'':'',ref?.annual??'']
          })
        ])}>시수 CSV</button>
        <button type="button" onClick={()=>setup()}>연간 목표 설정</button>
        <button type="button" aria-expanded={assist&&!paid} onClick={()=>{selectPaid(false);showAssist(!assist||paid)}}>빠른 계산</button>
      </div>
    </header>}
    {approvals.applied>0&&<details className="hr-origin"><summary>승인 교과 반영 {approvals.applied}건 · 학급표 원본과 대조</summary>
      <div className="hr-scroll"><table aria-label="승인된 교과 변경"><thead><tr><th>날짜</th><th>학급</th><th>교시</th><th>원본</th><th>승인</th></tr></thead>
        <tbody>{effective.rows.map(r=>{
          const old=effective.beforeApproval?.get([r[0],r[2],r[3]].join('/'))
          return old&&<tr key={[r[0],r[2],r[3]].join('/')}><td><button type="button" onClick={()=>compare(r[0],r[2],r[3])}>{r[0]} ↗</button></td>
            <td>{r[2]}</td><td>{r[3]}</td><td>{old[4]}</td><td>{r[5]}</td></tr>
        })}</tbody></table></div>
    </details>}
    {(!props.weekFirst||page==='summary')&&<><div className="hr-balance">
    <div className="hr-metrics">
      <div><span>현재 누계</span><strong>{number(totals.current)}</strong><small>{short(cutoff)}까지 편성</small></div>
      <div><span>학년 말 예상</span><strong>{number(totals.projected)}</strong><small>+{number(totals.projected-totals.current)}</small></div>
      <div><span>연간 목표</span><strong>{known?number(totals.target):'—'}</strong>
        <small>{!known?'목표 미설정':rule&&!custom?'학기별 주당 × '+rule+'주':'직접 설정'}</small></div>
      <div><span>부족 합계</span><strong className={totals.short?'hr-attention':''}>{known?number(totals.missing)+'시간':'—'}</strong>
        {totals.short?<button className="hr-link" type="button" onClick={()=>makeup()}>{totals.short}건 보강 검토 →</button>
          :<small>{!known?'목표 입력 후 비교':!allowPlan?'원본 편성 기준':custom?'개인 기준 충족':'편성 기준 충족'}</small>}</div>
    </div>
    <HoursPriorities items={report.items} disabled={locked||!props.current} custom={custom}
      basis={allowPlan?'school':approvals.busy?'loading':'original'}
      onInspect={inspect}
      onShort={()=>{setFilter({...defaults,status:'short'});show('summary')}}
      onCloseout={canEdit?()=>{selectLedgerDay(undefined);show('summary');openLedger(n=>n+1)}:undefined}/>
    </div>
    <div className="hr-basis">
      <details><summary>집계 기준</summary>
        <p>{cutoff}까지의 편성 누계입니다. 실제 수업 실시 여부와 {coverageEnd} 이후 일정은 별도 확인이 필요합니다.</p>
        <p>전체 편성 {number(report.completed)} + 예정 {number(report.remaining)} = {number(report.projected)}시간. 집계 교과가 있는 지필고사 {number(exams)}시간을 포함했습니다. 자기주도학습·행사·휴업 등 {number(report.excluded)}칸은 제외했습니다.</p>
        <p>같은 학급·날짜·교시는 한 번만 셉니다. 목표가 있는 교과끼리 비교하며 부족분에서 다른 과목이나 반의 초과분을 빼지 않습니다.</p>
        {curriculum&&<p>{curriculum.source} · {curriculum.weeklySource} · {known}개 목표 적용 중</p>}
        {rule&&<p>학교 목표 = 1학기 주당 시수 × {rule} + 2학기 주당 시수 × {rule}. 창체·스포츠는 교과별 목표에서 제외합니다.</p>}
        {curriculum&&<button type="button" className="hr-link" onClick={()=>setup()}>학교 기준과 비교</button>}
      </details></div></>}
    <div className="hr-assist" ref={assistantRef} hidden={!assist}>
      <div className="hr-line"><div className="hr-controls">
        <button type="button" aria-pressed={!paid} onClick={()=>selectPaid(false)}>무료 계산</button>
        <button type="button" aria-pressed={paid} onClick={()=>openAI()}>Sonnet 전용 AI</button>
      </div><button type="button" aria-label="도우미 닫기" className="ha-close" onClick={()=>showAssist(false)}>×</button></div>
      <AdvisorPanel member={member} connection={props.connection} active={aiActive} report={report} resources={resources} plan={plan}
        source={{date,report,register:effective,current:props.current&&!locked,canConfirm:canEdit}}
        onCompare={turn=>{
          if(!canEdit||locked||!props.current||!turn.reply.plan)return
          startWith(turn);showAssist(false);showAgent(true)
        }}
        question={aiDraft.text} setQuestion={text=>setAiDraft({text,automatic:false})} allowPlan={allowPlan} referenceOnly={referenceOnly} custom={custom} onLock={setAiLock} onAccessLost={props.onAccessLost}
        onDraft={o=>{setAuto(o);showAssist(false);makeup()}}/>
      {assist&&!paid&&<>
      <form onSubmit={e=>{e.preventDefault();ask(query.trim())}}>
        <label htmlFor="hr-question"><span aria-hidden="true">✦ </span>시수 도우미</label>
        <input id="hr-question" autoFocus value={query} maxLength={500} placeholder={group+' 수학 몇 시간이야?'} onChange={e=>setQuery(e.target.value)}/>
        <button type="submit" disabled={!query.trim()}>묻기</button>
      </form>
      <div className="hr-examples">{[group+' 과목별 시수',group.split('-')[0]+'학년 수학 비교','부족한 과목'].map(q=>
        <button type="button" key={q} onClick={()=>{setQuery(q);ask(q)}}>{q}</button>)}<small>시간표 내 검색 · 무료</small></div>
      {answer&&<div className="hr-answer"><div role="status">{answer}</div><button type="button" onClick={()=>ask('')}>답변 닫기</button></div>}
      </>}
    </div>
    {canEdit&&<div hidden={page!=='summary'}><OperationLedger key={ledgerDay??date} openRequest={ledgerRequest} connection={props.connection} member={member} date={ledgerDay??date}
      register={effective} original={register} current={allowPlan} onCompare={compare}
      onOpenExchange={onOpenExchange} onAccessLost={props.onAccessLost}/></div>}
    {page==='summary'&&<HourGrid onAskAI={openAI} curriculum={curriculum} report={report} classes={groups} filters={filter} onFilter={setFilter} onGroup={pickGroup}
      beforeApproval={effective.beforeApproval} onEdit={setup} onOpenExchange={onOpenExchange} onCompare={compare} onMakeup={makeup} onWeek={week}/>}
    {page==='compare'&&<DayComparison register={effective} current={props.current} day={day} onDate={pickDay} today={date} member={member} connection={props.connection} server={props.server}
      onOpenExchange={onOpenExchange} initialGroup={compareGroup} initialPeriod={period} onWeek={week} onAccessLost={props.onAccessLost}/>}
    {page==='makeup'&&canEdit&&<div className="hr-line hr-staff">
      <small>{staff?(staff===sharedStaff?'공동 담당 · ':'엑셀 담당 적용 중 · ')+staff.ranges.map(r=>short(r.from)+'~'+short(r.to)).join(' · '):'기본표 담당 기준'}</small>
      <div className="hr-controls">
        {shared&&<button type="button" disabled={locked||!props.current} onClick={()=>openPanel('plan')}>검토안 공유{shared.plan.length?' · '+shared.plan.length+'교시':''}</button>}
        {shared&&!shared.staffCurrent&&<button type="button" disabled={locked} onClick={()=>openPanel('staff')}>공동 담당 재확인</button>}
        {shared?.staff&&!staff&&<button type="button" disabled={locked} onClick={()=>{skipStaff(undefined);setAuto(undefined)}}>공동 담당 사용</button>}
        {staff&&<button type="button" disabled={locked} onClick={()=>{props.setStaff();skipStaff(shared?.version);setAuto(undefined)}}>엑셀 담당 해제</button>}
        <button type="button" disabled={locked||!props.current} onClick={()=>go('excel')}>{staff?'엑셀 다시 선택':'엑셀 담당 불러오기'}</button>
      </div>
    </div>}
    {page==='makeup'&&<AutoProposal resources={resources} report={report} plan={plan} onChange={setPlan} staff={!!staff}
      allow={allowPlan} referenceOnly={referenceOnly} options={auto} onOptions={setAuto}/>}
    {page==='makeup'&&<MakeupDesk progress={progress} onAskAI={openAI} resources={resources} report={report} initialKey={focus} onCompare={compare} onOpenExchange={onOpenExchange}
      onEdit={()=>setup()} plan={plan} onPlanChange={setPlan} onFocus={setFocus}/>}
    </div>
    {page==='year'&&canEdit&&!covered&&<div ref={node=>{node?.toggleAttribute('inert',locked&&!linkBusy)}}>
      <YearSchedule register={effective} day={day} today={date} groups={groups} group={group} onDate={pickDay}
        onImport={()=>go('excel')} onShared={shared?()=>openPanel('staff'):undefined} sharedStaff={!!staff&&staff===sharedStaff}
        onClass={pickGroup} onWeek={week} onCompare={compare} staff={staff} current={allowPlan&&!custom}
        member={member} connection={props.connection} server={props.server} onAccessLost={props.onAccessLost}
        onRefresh={()=>props.onRefresh()} onLock={setLinkBusy}/>
    </div>}
    {page==='makeup'&&plan.length>0&&<>
      <div ref={approvalRef} tabIndex={-1} hidden={covered||aiLock||!allowPlan||custom||!rule}>
      <PlanApproval onRequested={progress.requested} connection={props.connection} member={member} report={report} plan={plan} resources={resources} focusPick={ticket}
        onLockChange={setRequestLock} onOpenExchange={onOpenExchange} onAccessLost={props.onAccessLost}/>
      </div>
      {!covered&&custom&&<small>실제 변경 요청은 학교 기준으로 복귀한 뒤 검토해 주세요.</small>}
    </>}
  </>
}
