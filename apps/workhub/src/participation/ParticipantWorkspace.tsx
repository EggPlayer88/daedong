import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { Membership } from '../contracts'
import { enabledModules, type PageId } from '../modules'
import '../typography.css'
import { MessageLiveProvider } from '../messaging/MessageLive'
import { WorkspaceShell } from '../app/WorkspaceShell'
import { createSupabaseConnection, type SupabaseConnection } from '../connection/supabase-connection'
import { activeAt } from '../domain'
import { createEditDrafts, EditDraftsProvider } from '../app/edit-drafts'
import { createPendingRequests, PendingRequestsProvider, recoveryScope } from '../app/pending-requests'
import { participantCheckpoint, participantAccessKey, type ParticipantAccess } from './participant-recovery'
import { useMessageWork } from '../app/useMessageWork'
import { FollowupContext } from '../app/FollowupActions'
import { useWorkspaceNavigation } from '../app/navigation'
import { ModuleBoundary } from '../app/ModuleBoundary'
import { watchSchoolDay } from '../app/school-day'
import { navigationBlockedMessage } from '../app/navigation'
import { createSupabaseTaskAdapter } from '../tasks/supabase-task-adapter'
import { createSupabaseCalendarAdapter } from '../connection/supabase-calendar'
import { createSupabaseCollectionServer } from '../collections/supabase-collections'
import { createCollectionOperations } from '../collections/operations'
import { TaskPanel } from '../tasks/TaskPanel'
import { CalendarPanel } from '../calendar/CalendarPanel'
import scopeDefinitions from './scopes.json'
import theme from '../style.css?inline'
import recoveryStyle from './participant-recovery.css?inline'

const Messages=lazy(()=>import('../messaging/MessagingWorkspace').then(m=>({default:m.MessagingWorkspace})))
const Cooperation=lazy(()=>import('../cooperation/CooperationWorkspace').then(m=>({default:m.CooperationWorkspace})))
const Transitions=lazy(()=>import('../administration/SchoolTransitions').then(m=>({default:m.SchoolTransitions})))
const Timetable=lazy(()=>import('../timetable/TimetableOperationsWorkspace').then(m=>({default:m.TimetableOperationsWorkspace})))
const Teaching=lazy(()=>import('../teaching/TeachingWorkspace').then(m=>({default:m.TeachingWorkspace})))
const Collections=lazy(()=>import('../collections/CollectionServerPanel').then(m=>({default:m.CollectionServerPanel})))
const PublishedRoster=lazy(()=>import('../teacher-roster/PublishedRoster').then(m=>({default:m.PublishedRoster})))
const PersonalRosterAgenda=lazy(()=>import('../teacher-roster/PersonalRosterAgenda').then(m=>({default:m.PersonalRosterAgenda})))
const TimetableAgenda=lazy(()=>import('../timetable/TimetableAgendaPanel').then(m=>({default:m.TimetableAgendaWorkspace})))
export type { ParticipantAccess } from './participant-recovery'
import { participantPage } from './page'
export { participantPage } from './page'

// 공통 화면 틀을 재사용하되 승인된 업무만 구성한다. 서버도 모든 RPC에서 같은 범위를 검사한다.
export function ParticipantWorkspace({access,connection:provided}:{access:ParticipantAccess;connection?:SupabaseConnection}) {
 const [connection]=useState(()=>provided??createSupabaseConnection(undefined,{participant:true}))
 const accessKey = participantAccessKey(access)
 const recovery = useMemo(() => participantCheckpoint(access), [accessKey])
 const { checkpoint } = recovery
 const drafts = useMemo(() => createEditDrafts(true, checkpoint), [checkpoint])
 const pending = useMemo(() => createPendingRequests(checkpoint), [checkpoint])
 const checkpointStatus = useSyncExternalStore(checkpoint.subscribe, checkpoint.status, checkpoint.status)
 const [, updateRestore] = useState(0)
 useEffect(() => () => drafts.suspend(), [drafts])
 const draftCount=useSyncExternalStore(drafts.subscribe,drafts.count,drafts.count),pendingCount=useSyncExternalStore(pending.subscribe,pending.count,pending.count)
 const [loaded,setContext]=useState<{key:string;member:Membership;members:Membership[];date:string;name:string}>(),[error,setError]=useState(''),[attempt,setAttempt]=useState(0),[locked,setLocked]=useState(false)
 // 소속/범위가 바뀐 렌더에서 이전 학교 내용을 한 프레임도 전달하지 않는다.
 const context=loaded?.key===accessKey?loaded:undefined
 const scope = context ? recoveryScope(context.member) : ''
 const restorePending = scope ? pending.restoreCount(scope) : 0
 const awaitingRestore = !!scope && (restorePending > 0 || drafts.restoreCount(scope) > 0)
 const restoreGroups = awaitingRestore ? recovery.restoreGroups(drafts.restoreSlots(scope)) : []
 const pages=scopeDefinitions.filter(s=>access.scopes.includes(s.id))
 const displayModules=pages.flatMap(scope=>enabledModules('connected').filter(module=>module.id===participantPage(scope.id)).map(module=>({...module,title:scope.label})))
 const navigation=useWorkspaceNavigation({allowedPages:pages.map(s=>participantPage(s.id)),defaultPage:participantPage(pages[0]?.id??'messages'),scopeKey:accessKey,locked:locked||(!context&&(draftCount>0||pendingCount>0)),exitLocked:awaitingRestore||draftCount>0||pendingCount>0})
 const page=navigation.page as PageId
 const [basicTimetable,setBasicTimetable]=useState(false)
 const [opened,setOpened]=useState<{page:PageId;id:string;key:string;lessonDate?:string;messageId?:string}>()
 const basisDate=useRef<string>();basisDate.current=context?.date
 const host=useRef<HTMLDivElement>(null),[root,setRoot]=useState<ShadowRoot>()
 const taskAdapter=useMemo(()=>createSupabaseTaskAdapter(connection),[connection]),calendarAdapter=useMemo(()=>createSupabaseCalendarAdapter(connection),[connection])
 const collectionServer=useMemo(()=>createSupabaseCollectionServer(connection),[connection]),collectionOperations=useMemo(()=>createCollectionOperations(connection),[connection])
 useEffect(()=>{if(host.current)setRoot(host.current.shadowRoot??host.current.attachShadow({mode:'open'}))},[])
 useEffect(()=>watchSchoolDay(window,()=>setAttempt(n=>n+1),()=>basisDate.current),[])
 useEffect(()=>{setOpened(undefined);setBasicTimetable(false);setLocked(false)},[accessKey])
 useEffect(()=>{
  let alive=true,invalidated=false
  setContext(undefined);setError('')
  const stop=(revoked=false)=>{
   if (!alive) return
   invalidated=true
   if (revoked) { drafts.clear(); pending.clear() }
   else drafts.suspend()
   setContext(undefined);setError('현재 참여 허용과 학교 소속을 다시 확인해 주세요.')
  }
  const off=connection.subscribeInvalidation(reason=>stop(reason?.code!=='QUERY_FAILED')),deadline=setTimeout(()=>stop(),10000)
  void connection.loadContext(access.schoolId).then(c=>{
   if(!alive||invalidated)return
   clearTimeout(deadline)
   const member=c.memberships.find(m=>m.id===access.memberId&&m.userId===access.userId&&m.schoolId===access.schoolId)
   if(!(Date.parse(access.expiresAt)>Date.now())||!member||!activeAt(member,c.basisDate)||c.schools.length!==1||c.schools[0]?.id!==access.schoolId||c.memberships.some(m=>m.schoolId!==access.schoolId)){stop(true);return}
   drafts.activate(recoveryScope(member));pending.retainScopes([recoveryScope(member)])
   setContext({key:accessKey,member,members:c.memberships,date:c.basisDate,name:c.schools.find(s=>s.id===member.schoolId)!.name})
  }).catch(reason=>{clearTimeout(deadline);stop(['FORBIDDEN','INACTIVE_MEMBERSHIP','CANCELLED'].includes(reason?.code))})
  const expiry=setTimeout(()=>stop(Date.parse(access.expiresAt)<=Date.now()),Math.min(2147483647,Math.max(0,Date.parse(access.expiresAt)-Date.now())))
  return()=>{alive=false;clearTimeout(deadline);clearTimeout(expiry);off()}
 },[connection,drafts,pending,accessKey,attempt])
 function open(next:PageId,id?:string,lessonDate?:string,messageId?:string){
  if(!pages.some(s=>participantPage(s.id)===next)||!navigation.requestNavigate(next))return false
  // 전체 보기는 특정 수업 번호 없이 선택한 날짜만 전달한다.
  if(next==='timetable'&&(id||lessonDate))setBasicTimetable(false)
  setOpened(id||lessonDate?{page:next,id:id??'',key:crypto.randomUUID(),lessonDate,messageId}:undefined)
  return true
 }
 const messageWork = useMessageWork({
  readers: { calendar: calendarAdapter, tasks: taskAdapter, collections: collectionServer, operations: collectionOperations },
  member: !error && !awaitingRestore ? context?.member : undefined, date: context?.date, session: accessKey,
  page, allowed: displayModules.map(item => item.id), locked, pending: pendingCount > 0,
  busy: target => {
   if (!(Date.parse(access.expiresAt)>Date.now())) return true
   if (target === 'collections') return drafts.bind(scope, 'collection-editor').dirty
   if (target === 'tasks') return Boolean(drafts.bind(scope,'task-editor').initial)
   const prior = drafts.bind<{editor?:unknown;importing?:boolean}>(scope, 'calendar-panel').initial
   return Boolean(prior?.editor || prior?.importing ||
    ['calendar-editor','calendar-import','calendar-cancel','calendar-batch'].some(slot => drafts.bind(scope, slot).initial))
  },
  enter: target => open(target), back: (thread,message) => open('messages',thread,undefined,message),
  show: (target,id) => open(target,id),
 })
 function restoreInputs(first?:PageId) {
  if (!awaitingRestore || !context || !(Date.parse(access.expiresAt)>Date.now())) return
  const destination = restorePending ? recovery.firstPendingPage(scope) : first ?? restoreGroups[0]?.page
  if (destination && !open(destination)) return
  pending.restore(scope)
  drafts.restore(scope)
  updateRestore(n=>n+1)
 }
 const props=context?{connection,member:context.member,date:context.date,onNavigationLockChange:setLocked}:null
 const content=awaitingRestore?<main className="participant-workspace participant-recovery" aria-label="작성 중 입력 복구">
  <style>{recoveryStyle}</style>
  <h1>작성하던 내용이 있습니다</h1>
  {restoreGroups.length>0&&<ul aria-label="보관한 입력 목록">{restoreGroups.map(group=><li key={group.page}>
   <span>{group.label}</span>{!restorePending&&restoreGroups.length>1&&<button type="button" className="text-button" aria-label={group.label+'부터 이어쓰기'} onClick={()=>restoreInputs(group.page)}>먼저 열기</button>}
  </li>)}</ul>}
  {restorePending>0&&<p role="status">결과를 확인하지 못한 요청 {restorePending}건은 원래 요청 번호로 먼저 확인해 주세요.</p>}
  <p>이어써도 자동 전송·저장은 되지 않습니다.{restoreGroups.some(group=>group.page==='messages'||group.page==='collections')&&' 첨부 파일은 다시 선택해 주세요.'}</p>
  <div className="button-row">
   <button type="button" className="primary" onClick={()=>restoreInputs()}>보관한 입력 이어쓰기</button>
   {!restorePending&&<button type="button" className="secondary" onClick={()=>{drafts.discardRestore(scope);updateRestore(n=>n+1)}}>보관한 입력 버리기</button>}
  </div>
  <p className="hint">공용 PC에서는 사용 후 로그아웃해 주세요.</p>
 </main>:<MessageLiveProvider connection={connection} member={!error && access.scopes.includes('messages') ? context?.member : undefined}
   locked={locked || pendingCount > 0} open={id=>open('messages',id)}><WorkspaceShell participant mode="connected" page={page} onNavigate={next=>{open(next)}} schoolName={context?.name??'업무실'} memberName={context?.member.name??'선생님'} navigationModules={displayModules} locked={locked} notice={navigation.announcement&&<p role="status">{navigation.announcement}</p>}><main className="main-content participant-workspace"><header className="page-header"><div><p className="eyebrow">{context?.name??'업무실'} · 업무 참여</p><h1>{pages.find(scope=>participantPage(scope.id)===page)?.label??'업무실'}</h1></div></header>
 {checkpointStatus==='unavailable'&&<p role="status">이 브라우저에서는 새로고침 후 입력 복구를 사용할 수 없습니다. 작성 중에는 탭을 유지해 주세요.</p>}
 {error?<div role="alert"><p>{error}</p><button onClick={()=>setAttempt(n=>n+1)}>학교 소속 다시 확인</button></div>:props&&context?<ModuleBoundary moduleName={pages.find(s=>participantPage(s.id)===page)?.label??'업무'} resetKey={`${access.userId}:${access.memberId}:${page}`}><Suspense fallback={<p role="status">업무 화면을 준비하고 있습니다…</p>}>
 <FollowupContext.Provider value={messageWork.bridge}>
 {messageWork.trail}
 {messageWork.issue}
 {page==='messages'?<Messages {...props} {...messageWork.messageProps} openRequest={opened?.page===page?{key:opened.key,id:opened.id,fromInbox:!opened.messageId,messageId:opened.messageId}:undefined} canOpenSource={s=>['messages','cooperation','timetable','collections','tasks','calendar','transitions'].includes(s.module)&&access.scopes.includes(s.module)} onOpenSource={s=>{if(!open(s.module==='transitions'?'schoolAdmin':s.module as PageId,s.id))throw new Error(navigationBlockedMessage)}}/>:null}
 {page==='tasks'?<TaskPanel {...messageWork.taskProps} adapter={taskAdapter} member={context.member} date={context.date} onNavigationLockChange={setLocked} openRequest={opened?.page===page?{key:opened.key,taskId:opened.id}:undefined}/>:null}
 {page==='calendar'?<CalendarPanel {...messageWork.calendarProps} member={context.member} members={context.members} schoolName={context.name} date={context.date} adapter={calendarAdapter} revision={attempt} page="calendar" onPageChange={()=>{}} onNavigationLockChange={setLocked} openRequest={opened?.page===page?{key:opened.key,id:opened.id}:undefined}
 renderLessonAgenda={access.scopes.includes('timetable')?date=><ModuleBoundary moduleName="내 수업" resetKey={`${context.member.id}:${date}`}><Suspense fallback={<p role="status">내 수업을 확인하고 있습니다…</p>}><TimetableAgenda connection={connection} member={context.member} date={date} revision={attempt} onOpen={(id,day)=>{open('timetable',id,day)}}/><PersonalRosterAgenda connection={connection} member={context.member} date={date} revision={attempt}/></Suspense></ModuleBoundary>:undefined}/>:null}
 {page==='cooperation'?<Cooperation {...props} onOpenTask={id=>open('tasks',id)} openRequest={opened?.page===page?{key:opened.key,id:opened.id}:undefined}/>:null}
 {page==='schoolAdmin'?<Transitions {...props} openRequest={opened?.page===page?{key:opened.key,id:opened.id}:undefined}/>:null}
 {page==='timetable'?<><div role="group" aria-label="시간표 기준" className="participant-timetable-mode"><button type="button" disabled={locked||pendingCount>0||draftCount>0} aria-pressed={!basicTimetable} onClick={()=>setBasicTimetable(false)}>날짜별 시간표</button><button type="button" disabled={locked||pendingCount>0||draftCount>0} aria-pressed={basicTimetable} onClick={()=>setBasicTimetable(true)}>기본 주간표</button></div>{basicTimetable?<PublishedRoster connection={connection} member={context.member} date={opened?.page===page&&opened.lessonDate||context.date}/>:<Timetable embeddedHeader {...props} aiEnabled={false} initialOperationTab={opened?.page===page&&opened.lessonDate?'shared':undefined} initialNotificationId={opened?.page===page&&!opened.lessonDate?opened.id:undefined} initialLessonId={opened?.page===page&&opened.lessonDate&&opened.id?opened.id:undefined} initialDate={opened?.page===page?opened.lessonDate:undefined}/>}</>:null}
 {page==='students'?<Teaching {...props}/>:null}
 {page==='collections'?<Collections {...messageWork.collectionProps} server={collectionServer} operations={collectionOperations} member={context.member} members={context.members} date={context.date} onNavigationLockChange={setLocked} openRequest={opened?.page===page?{key:opened.key,id:opened.id}:undefined}/>:null}
 </FollowupContext.Provider></Suspense></ModuleBoundary>:<p role="status">학교 소속을 확인하고 있습니다…</p>}
 </main></WorkspaceShell></MessageLiveProvider>
 return <div ref={host}>{root?createPortal(<EditDraftsProvider store={drafts}><PendingRequestsProvider store={pending}><style>{theme.replaceAll(':root',':host').replace(/(^|[}\s,])body(?=\s*[{,])/g,'$1.participant-workspace')}{`:host{display:block}.participant-workspace{min-width:0}.ws-participant .participant-workspace>.page-header{margin-bottom:20px}.ws-participant .ws-context{min-height:64px}@media(max-width:720px){.ws-shell.ws-participant .ws-navigation{grid-template-columns:repeat(var(--ws-nav-count),minmax(0,1fr))}.ws-participant .ws-context{min-height:36px}}`}</style>{content}</PendingRequestsProvider></EditDraftsProvider>,root):<p role="status">업무 참여 화면을 준비하고 있습니다…</p>}</div>
}
