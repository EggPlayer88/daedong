import { retryableLazy as lazy } from '../app/retryable-lazy'
import { Suspense, useMemo, useRef, useState } from 'react'
import type { StudioMemory } from './studio/HoursWorkspace'
import { recoveryScope } from '../app/pending-requests'
import { createTimetableServer } from './server'
import themeStyles from './timetable-theme.css?inline'
import assistantStyles from './timetable-conversation.css?inline'
import { createAssistantServer } from '../assistant/server'
import type { AssistantHttpPort } from '../assistant/http'
import { createPreparationServer } from './preparation-server'
import { createTimetableSetupServer } from './setup-server'
import { createTimetableTargetServer } from './target-server'
import { createTimetableImportServer } from './import-server'
import type { WorkspaceProps, PanelProps } from './designer-model'
import { useTimetableDesigner } from './useTimetableDesigner'
import { TimetableDesignerView } from './TimetableDesignerView'
import { useTimetableEntry } from './useTimetableEntry'
import { TimetableEntryNavigation, TimetableStudioHeader } from './TimetableEntryNavigation'
export { TimetableBoard } from './TimetableBoard'
const PublishedRoster = lazy(() => import('../teacher-roster/PublishedRoster').then(module => ({ default: module.PublishedRoster })))
const TimetableOperationsWorkspace = lazy(() => import('./TimetableOperationsWorkspace').then(module => ({ default: module.TimetableOperationsWorkspace })))
const TimetablePilotPanel = lazy(() => import('./pilot/TimetablePilotPanel').then(module => ({ default: module.TimetablePilotPanel })))
const TimetableImportPanel = lazy(() => import('./TimetableImportPanel').then(module => ({ default: module.TimetableImportPanel })))
const TeacherPublication = lazy(() => import('./studio/TeacherPublication').then(module => ({ default: module.TeacherPublication })))
const TeacherRosterPanel = lazy(() => import('../teacher-roster/TeacherRosterPanel').then(module => ({ default: module.TeacherRosterPanel })))
const HoursWorkspace = lazy(() => import('./studio/HoursWorkspace').then(module => ({ default: module.HoursWorkspace })))

const timetableAssistantHttp: AssistantHttpPort = { async send(payload, expectedUserId, writing) { const { legacyAssistantHttp } = await import('../assistant/legacy-http'); return legacyAssistantHttp.send(payload, expectedUserId, writing) } }
export function TimetableWorkspace(props: WorkspaceProps) {
  return <TimetableWorkspaceEntry key={recoveryScope(props.member)} {...props} />
}
function TimetableWorkspaceEntry(props: WorkspaceProps) {
  const studioMemory = useRef<StudioMemory | null>(null)
  const [entryStep, setEntryStep] = useState<WorkspaceProps['initialPreparationStep']>(props.initialPreparationStep)
  const [advisorRequested, requestAdvisor] = useState(false)
  const [agentRequested, requestAgent] = useState(false)
  const [assigning, setAssigning] = useState(false)
  const server = useMemo(() => createTimetableServer(props.connection), [props.connection])
  const assistantServer = useMemo(() => createAssistantServer(props.connection, timetableAssistantHttp, {policyReads:true}), [props.connection])
  const preparationServer = useMemo(() => createPreparationServer(props.connection), [props.connection])
  const setupServer = useMemo(() => createTimetableSetupServer(props.connection), [props.connection])
  const targetServer = useMemo(() => createTimetableTargetServer(props.connection), [props.connection])
  const importServer = useMemo(() => createTimetableImportServer(props.connection), [props.connection])
  const {
    studio, coreOnly, inConversation, management, canManage, selectedMode, locked, recovering,
    hasEditorRecovery, hasImportRecovery, rosterDate, exchangeDate, publicationDraft,
    consumedIntent, consumeIntent, consumePublicationDraft, notifyLock,
    navigate, openExchange, openPublication, openBasicTimetable,
  } = useTimetableEntry(props, server)
  // 주소만으로 관리 화면이나 시수 자료를 열지 않는다. 권한 재확인 중에도 원번호 복구는 유지한다.
  if (studio && !canManage && !recovering) return <>
    <style>{themeStyles}</style>
    <TimetableStudioHeader locked={locked} onOpenCore={props.onOpenCore} onNavigate={navigate} />
    {management.status === 'loading' ? <p role="status">시간표 관리 권한을 확인하고 있습니다.</p>
      : management.status === 'error' ? <div role="alert"><p>시간표 관리 권한을 확인하지 못했습니다.</p><button type="button" onClick={management.retry}>관리 도구 권한 다시 확인</button></div>
      : <p role="status">현재 학교의 시간표 관리 권한이 필요합니다.</p>}
  </>
  // 기존 관리 권한과 미저장 입력 잠금을 그대로 적용한다. 버튼은 질문창만 연다.
  function openAdvisor() {
    if (!studio || !canManage || locked) return
    setAssigning(false);requestAgent(false);requestAdvisor(true)
    navigate('hours')
  }
  const content = <><style>{themeStyles}</style>{inConversation && <style>{assistantStyles}</style>}
    {studio ? <TimetableStudioHeader mode={canManage ? selectedMode : undefined} locked={locked} onOpenCore={props.onOpenCore}
      onOpenAdvisor={openAdvisor} onOpenAgent={()=>{
        if(canManage&&!locked){setAssigning(false);requestAdvisor(false);requestAgent(true);navigate('hours')}
      }} onNavigate={next=>{
        if(locked)return
        setAssigning(false);requestAdvisor(false);requestAgent(false);setEntryStep(undefined);navigate(next)
      }} />
    : <header className="timetable-entry-header ws-page-intro"><div>{inConversation ? <h3>시간표 업무</h3> : selectedMode === 'editor' ? <strong>시간표</strong> : <h1>시간표</h1>}</div>
      <TimetableEntryNavigation mode={selectedMode} locked={locked} canManage={canManage} coreOnly={coreOnly} onOpenStudio={props.onOpenStudio} editorRecovery={hasEditorRecovery} importRecovery={hasImportRecovery} managementError={management.status === 'error'} onRetry={management.retry} onNavigate={navigate} />
    </header>}
    {selectedMode === 'classes' ? <Suspense fallback={<p role="status">학급 시간표를 확인하고 있습니다.</p>}>
      <TeacherPublication connection={props.connection} member={props.member} date={props.date} revision={props.revision}/>
    </Suspense> : selectedMode === 'hours' && assigning && canManage && props.onOpenSchoolAdmin ? <>
      <div className="timetable-actions">
        <button type="button" className="secondary" disabled={locked} onClick={()=>setAssigning(false)}>시수표로 돌아가기</button>
        <button type="button" className="secondary" disabled={locked} onClick={()=>{
          setAssigning(false);setEntryStep('setup');navigate('editor')
        }}>수업·교실 연결</button>
      </div>
      <Suspense fallback={<p role="status">교사 배정을 확인하고 있습니다.</p>}>
        <TeacherRosterPanel connection={props.connection} member={props.member} date={props.date} onNavigationLockChange={notifyLock}/>
      </Suspense>
    </> : selectedMode === 'hours' ? <Suspense fallback={<p role="status">학급별 시수를 확인하고 있습니다.</p>}>
      <HoursWorkspace memory={studioMemory} connection={props.connection} member={props.member} date={props.date} revision={props.revision}
        advisorRequested={advisorRequested} onAdvisorOpened={()=>requestAdvisor(false)}
        agentRequested={agentRequested} onAgentOpened={()=>requestAgent(false)}
        onOpenRoster={canManage&&props.onOpenSchoolAdmin?()=>{if(!locked)setAssigning(true)}:undefined}
        onAdminTool={(destination,date)=>{
          if(destination==='roster')return openBasicTimetable(date??props.date)
          if(destination==='setup'||destination==='assignment'){
            setEntryStep(destination==='assignment'?'setup':'preparation')
            navigate('editor')
          } else {
            setEntryStep(undefined)
            navigate(destination)
          }
        }}
        onNavigationLockChange={notifyLock} onOpenExchange={openExchange} />
    </Suspense> : selectedMode === 'roster' ? <Suspense fallback={<p role="status">기본 시간표를 여는 중…</p>}><PublishedRoster key={rosterDate} connection={props.connection} member={props.member} date={rosterDate}/></Suspense> : selectedMode === 'editor'
      ? <TimetableWorkspacePanel {...props} initialPreparationStep={entryStep} server={server} assistantServer={assistantServer} preparationServer={preparationServer} setupServer={setupServer} targetServer={targetServer} onOpenOperations={openPublication} onOpenPublished={props.onOpenCore ?? (() => navigate('operations'))} onNavigationLockChange={notifyLock} />
      : selectedMode === 'pilot' ? <Suspense fallback={<p role="status">학교 운영 연습을 준비하는 중…</p>}><TimetablePilotPanel scope={JSON.stringify([props.member.schoolId, props.member.userId])} member={props.member} connection={props.connection} onNavigationLockChange={notifyLock} /></Suspense>
      : selectedMode === 'import' ? <Suspense fallback={<p role="status">시간표 가져오기를 준비하는 중…</p>}><TimetableImportPanel onWorkflowResult={props.onWorkflowResult} server={importServer} member={props.member} correctionContext={{ connection: props.connection, date: props.date, revision: props.revision }} onLockChange={notifyLock} onOpenPublish={openPublication} onOpenSchoolAdmin={props.onOpenSchoolAdmin} onOpenTeaching={props.onOpenTeaching} /></Suspense>
      : <Suspense fallback={<p role="status">시간표 운영 화면을 준비하는 중…</p>}><TimetableOperationsWorkspace embeddedHeader {...props}
          coreOnly={coreOnly} canManageRoster={canManage} onOpenBasicTimetable={openBasicTimetable}
          initialOperationTab={exchangeDate ? 'exchange' : studio ? 'publish' : props.initialOperationTab}
          initialDate={exchangeDate ?? props.initialDate}
          initialIntent={props.initialIntent?.token !== consumedIntent ? props.initialIntent : undefined} onInitialIntentConsumed={consumeIntent}
          initialDraftId={publicationDraft?.id} initialDraftVersion={publicationDraft?.version} onInitialDraftConsumed={consumePublicationDraft}
          onNavigationLockChange={notifyLock} /></Suspense>}
  </>
  return inConversation ? <div className="timetable-conversation" data-timetable-presentation="assistant">{content}</div> : content
}
export { IssueList } from './TimetableDesignerView'
export function TimetableWorkspacePanel(props: PanelProps) {
  return <TimetableDesignerView model={useTimetableDesigner(props)} inStudio={props.surface === 'studio'} />
}

export { timetableClock } from './designer-model'
