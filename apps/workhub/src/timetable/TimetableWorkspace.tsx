import { retryableLazy as lazy } from '../app/retryable-lazy'
import { Suspense, useMemo, useRef } from 'react'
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

  const server = useMemo(() => createTimetableServer(props.connection), [props.connection])
  const assistantServer = useMemo(() => props.delegated ? undefined : createAssistantServer(props.connection, timetableAssistantHttp, {policyReads:true}), [props.connection, props.delegated])
  const preparationServer = useMemo(() => createPreparationServer(props.connection), [props.connection])
  const setupServer = useMemo(() => createTimetableSetupServer(props.connection), [props.connection])
  const targetServer = useMemo(() => createTimetableTargetServer(props.connection), [props.connection])
  const importServer = useMemo(() => createTimetableImportServer(props.connection), [props.connection])
  const {
    studio, coreOnly, inConversation, management, canManage, selectedMode, locked, recovering,
    hasEditorRecovery, hasImportRecovery, rosterDate, exchangeDate, exchangeDraft, publicationDraft,
    consumedIntent, consumeIntent, consumePublicationDraft, notifyLock,
    navigate, openExchange, openPublication, openBasicTimetable, inboxItem, openInboxItem,
    entryStep, panel, openPanel, selectTool, openTool, clearPanel,
  } = useTimetableEntry(props, server)
  // 주소만으로 관리 화면이나 시수 자료를 열지 않는다. 권한 재확인 중에도 원번호 복구는 유지한다.
  if (studio && !canManage && !recovering) return <>
    <style>{themeStyles}</style>
    <TimetableStudioHeader locked={locked} onOpenCore={props.onOpenCore} onNavigate={navigate} />
    {management.status === 'loading' ? <p role="status">시간표 관리 권한을 확인하고 있습니다.</p>
      : management.status === 'error' ? <div role="alert"><p>시간표 관리 권한을 확인하지 못했습니다.</p><button type="button" onClick={management.retry}>관리 도구 권한 다시 확인</button></div>
      : <p role="status">현재 학교의 시간표 관리 권한이 필요합니다.</p>}
  </>

  const canOpenRoster = canManage && (props.delegated || Boolean(props.onOpenSchoolAdmin))
  const content = <><style>{themeStyles}</style>{inConversation && <style>{assistantStyles}</style>}
    {studio ? <TimetableStudioHeader mode={canManage ? selectedMode : undefined} locked={locked} onOpenCore={props.onOpenCore}
      onOpenRoster={props.delegated && canOpenRoster ? () => openPanel('roster') : undefined}
      onOpenAdvisor={()=>openPanel('advisor')} onOpenAgent={()=>openPanel('agent')} onNavigate={selectTool} />
    : <header className="timetable-entry-header ws-page-intro"><div>{inConversation ? <h3>시간표 업무</h3> : selectedMode === 'editor' ? <strong>시간표</strong> : <h1>시간표</h1>}</div>
      <TimetableEntryNavigation mode={selectedMode} locked={locked} canManage={canManage} coreOnly={coreOnly} onOpenStudio={props.onOpenStudio} editorRecovery={hasEditorRecovery} importRecovery={hasImportRecovery} managementError={management.status === 'error'} onRetry={management.retry} onNavigate={navigate} />
    </header>}
    {studio&&canManage&&selectedMode==='operations'&&inboxItem&&<div className="timetable-actions">
      <button type="button" className="secondary" disabled={locked} onClick={()=>navigate('hours')}>승인함으로 돌아가기</button>
    </div>}
    {selectedMode === 'classes' ? <Suspense fallback={<p role="status">학급 시간표를 확인하고 있습니다.</p>}>
      <TeacherPublication connection={props.connection} member={props.member} date={props.date} revision={props.revision}/>
    </Suspense> : selectedMode === 'hours' && panel==='roster' && canOpenRoster ? <>
      <div className="timetable-actions">
        <button type="button" className="secondary" disabled={locked} onClick={clearPanel}>시수표로 돌아가기</button>
        <button type="button" className="secondary" disabled={locked} onClick={()=>openTool('assignment')}>수업·교실 연결</button>
      </div>
      <Suspense fallback={<p role="status">교사 배정을 확인하고 있습니다.</p>}>
        <TeacherRosterPanel allowAccountLink={!props.delegated} connection={props.connection} member={props.member} date={props.date} onNavigationLockChange={notifyLock}/>
      </Suspense>
    </> : selectedMode === 'hours' ? <Suspense fallback={<p role="status">학급별 시수를 확인하고 있습니다.</p>}>
      <HoursWorkspace memory={studioMemory} connection={props.connection} member={props.member} date={props.date} revision={props.revision}
        advisorRequested={panel==='advisor'} onAdvisorOpened={clearPanel}
        agentRequested={panel==='agent'} onAgentOpened={clearPanel}
        onOpenRoster={canOpenRoster?()=>openPanel('roster'):undefined}
        onAdminTool={openTool} onOpenInboxItem={openInboxItem}
        onNavigationLockChange={notifyLock} onOpenExchange={openExchange} />
    </Suspense> : selectedMode === 'roster' ? <Suspense fallback={<p role="status">기본 시간표를 여는 중…</p>}><PublishedRoster key={rosterDate} connection={props.connection} member={props.member} date={rosterDate}/></Suspense> : selectedMode === 'editor'
      ? <TimetableWorkspacePanel {...props} initialPreparationStep={entryStep} server={server} assistantServer={assistantServer} preparationServer={preparationServer} setupServer={setupServer} targetServer={targetServer} onOpenOperations={openPublication} onOpenPublished={props.onOpenCore ?? (() => navigate('operations'))} onNavigationLockChange={notifyLock} />
      : selectedMode === 'pilot' ? <Suspense fallback={<p role="status">학교 운영 연습을 준비하는 중…</p>}><TimetablePilotPanel scope={JSON.stringify([props.member.schoolId, props.member.userId])} member={props.delegated ? undefined : props.member} connection={props.delegated ? undefined : props.connection} onNavigationLockChange={notifyLock} /></Suspense>
      : selectedMode === 'import' ? <Suspense fallback={<p role="status">시간표 가져오기를 준비하는 중…</p>}><TimetableImportPanel onWorkflowResult={props.onWorkflowResult} server={importServer} member={props.member} correctionContext={props.delegated ? undefined : { connection: props.connection, date: props.date, revision: props.revision }} onLockChange={notifyLock} onOpenPublish={openPublication} onOpenSchoolAdmin={props.onOpenSchoolAdmin} onOpenTeaching={props.onOpenTeaching} /></Suspense>
      : <Suspense fallback={<p role="status">시간표 운영 화면을 준비하는 중…</p>}><TimetableOperationsWorkspace embeddedHeader {...props} aiEnabled={!props.delegated}
          coreOnly={coreOnly} canManageRoster={canManage} onOpenBasicTimetable={openBasicTimetable}
          initialOperationTab={exchangeDate ? 'exchange' : studio ? 'publish' : props.initialOperationTab}
          initialOperationMode={inboxItem?.mode??props.initialOperationMode}
          initialRequestId={inboxItem?inboxItem.requestId:props.initialRequestId}
          initialDate={exchangeDate ?? props.initialDate} initialExchangeDraft={studio && canManage ? exchangeDraft : undefined}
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
