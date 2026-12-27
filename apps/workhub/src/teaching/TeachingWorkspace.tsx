import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { Membership } from '../contracts'
import type { SupabaseConnection } from '../connection/supabase-connection'
import { activeAt } from '../domain'
import { useEditDraft } from '../app/edit-drafts'
import { recoveryScope, usePendingRequest } from '../app/pending-requests'
import type { WorkflowResultListener } from '../app/workflow-results'
import { createTeachingAdapter } from './adapter'
import { SourceFollowupPanel } from './SourceFollowupPanel'
import { CourseBatchPanel } from './CourseBatchPanel'
import type { SourceFollowup } from './source-followup'
import { assertRosterImportReady, rosterReviewBasis } from './roster-import'
import { assertRosterCorrectionTarget, rosterCorrectionLabels, type RosterCorrectionTarget, type RosterView } from './roster-correction'
import { createTeachingRelationsAdapter } from './relations-adapter'
import type { TeachingRelationsAdapter } from './relations-contracts'
import { RelationsPanel } from './RelationsPanel'
import { SchoolDataMaintenancePanel } from './SchoolDataMaintenancePanel'
import { createSchoolDataMaintenanceServer } from './school-data-maintenance-server'
import type { SchoolDataMaintenanceServer } from './school-data-maintenance-contracts'
import { RecordExportPanel } from './record-export-panel'
import { TeachingError, teachingScope, type TeachingAdapter, type TeachingCatalog, type CourseSnapshot, type StudentSnapshot, type CounselingSnapshot, type TeachingCommand, type Observation, type Counseling, type Assessment, type Student, type ActivitySnapshot, type Rubric } from './contracts'
import { validateCommand } from './commands'
import { receiptResponse } from './validation'
import { reportTeachingResult } from './workflow-results'
import { validateCriteria, validateScores, scoreStateLabels } from './assessment'
import { validateActivityInput } from './csv'
import { RecordEditor, RubricEditor, AssessmentEditor, CourseEditor, type RecordDraft, type AssessmentDraft, type RubricDraft, type CourseDraft } from './editors'
import { TeachingImportPanel, type ImportDraft } from './ImportPanel'
import { recordEvidence, utf8Bytes, evidenceReference, type EvidenceReference } from './evidence'
import { ActivityCorrection, newActivityCorrection, type ActivityCorrectionDraft } from './ActivityCorrection'
import { ActivityReview, type ActivityReviewDraft } from './ActivityReview'
import styles from './teaching.css?inline'
import workflowStyles from '../app/school-records-ui.css?inline'
import assistantStyles from './assistant-teaching.css?inline'
import pageStyles from './teaching-page.css?inline'
import { Glyph } from '../design/Symbol'
import { TeachingPaneSection } from './TeachingPaneSection'
import { ComposerOptions } from '../app/ComposerOptions'
export interface StudentDraftSource { schoolId:string;memberId:string;studentId:string;courseId:string;evidence:EvidenceReference[] }
export type TeachingConversationTab = 'records'|'assessment'|'activity'
export interface TeachingOpenRequest { courseId:string;token:string;source:'home'|'search'|'assistant';tab?:TeachingConversationTab }
export interface TeachingWorkspaceProps { presentation?:'page'|'assistant';initialTab?:TeachingConversationTab;initialAction?:'activityImport'; initialRequest?:TeachingOpenRequest; onRequestStudentDraft?:(source:StudentDraftSource)=>void; connection:SupabaseConnection; member:Membership; date:string; revision?:number; onNavigationLockChange?:(locked:boolean)=>void;onWorkflowResult?:WorkflowResultListener }
interface Draft {rosterCorrection?:RosterCorrectionTarget;courseBatchOpen?:boolean;recordCursor?:string|null;maintenanceOpen?:boolean;recordExportOpen?:boolean;relationsOpen?:boolean;correction?:ActivityCorrectionDraft;courseId:string;studentId:string;activityImportId?:string;activityReview?:ActivityReviewDraft;withdraw?:{recordKind:'observation'|'counseling'|'assessment';recordId:string;expectedVersion:number;reason:string};tab:'records'|'assessment'|'activity'|'counseling';record?:RecordDraft;assessment?:AssessmentDraft;rubric?:RubricDraft;newCourse?:CourseDraft;import?:ImportDraft}
const blank=():Draft=>({courseId:'',studentId:'',tab:'records'})
const isEditing=(d:Draft)=>Boolean(d.courseBatchOpen||d.maintenanceOpen||d.recordExportOpen||d.relationsOpen||d.correction||d.record||d.assessment||d.rubric||d.newCourse||d.import||d.activityReview||d.withdraw)
const cleanEditor=(d:Draft):Draft=>({courseId:d.courseId,studentId:d.studentId,tab:d.tab,activityImportId:d.activityImportId,recordCursor:d.recordCursor})
export function TeachingWorkspace(props:TeachingWorkspaceProps){const adapter=useMemo(()=>createTeachingAdapter(props.connection),[props.connection]),relationsAdapter=useMemo(()=>createTeachingRelationsAdapter(props.connection),[props.connection]),maintenanceServer=useMemo(()=>createSchoolDataMaintenanceServer(props.connection),[props.connection]);return <TeachingWorkspacePanel key={recoveryScope(props.member)} adapter={adapter} relationsAdapter={relationsAdapter} maintenanceServer={maintenanceServer} member={props.member} date={props.date} revision={props.revision} onNavigationLockChange={props.onNavigationLockChange} onRequestStudentDraft={props.onRequestStudentDraft} initialRequest={props.initialRequest} presentation={props.presentation} initialTab={props.initialTab} initialAction={props.initialAction} onWorkflowResult={props.onWorkflowResult}/>}
export function TeachingWorkspacePanel({presentation='page',initialTab='records',initialAction,initialRequest,adapter,relationsAdapter,maintenanceServer,member,date,revision=0,onNavigationLockChange,onWorkflowResult,onRequestStudentDraft}:{presentation?:'page'|'assistant';initialTab?:TeachingConversationTab;initialAction?:'activityImport';initialRequest?:TeachingOpenRequest;onRequestStudentDraft?:(source:StudentDraftSource)=>void;adapter:TeachingAdapter;relationsAdapter?:TeachingRelationsAdapter;maintenanceServer?:SchoolDataMaintenanceServer;member:Membership;date:string;revision?:number;onNavigationLockChange?:(locked:boolean)=>void;onWorkflowResult?:WorkflowResultListener}){
  const inConversation=presentation==='assistant'
  const [courseQuery,setCourseQuery]=useState('')
  const id=useId(), memory=useEditDraft<Draft>(member,'teaching-editor'),recovery=usePendingRequest(member,'teaching')
  const [draft,setDraft]=useState<Draft>(()=>memory.initial??{...blank(),tab:initialTab}),[catalog,setCatalog]=useState<TeachingCatalog>(),[course,setCourse]=useState<CourseSnapshot>(),[records,setRecords]=useState<StudentSnapshot>(),[counseling,setCounseling]=useState<CounselingSnapshot>(),[activity,setActivity]=useState<ActivitySnapshot>(),[historicalRubric,setHistoricalRubric]=useState<Rubric>(),[historicalRubricErrorKey,setHistoricalRubricErrorKey]=useState('')
  const [batchBusy,setBatchBusy]=useState(false)
  const [reload,setReload]=useState(0),[loading,setLoading]=useState(false),[error,setError]=useState(''),[loadError,setLoadError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[conflict,setConflict]=useState(false),[query,setQuery]=useState(''),[page,setPage]=useState(0),[counselOpen,setCounselOpen]=useState(false),[denied,setDenied]=useState(false)
  const alive=useRef(true),life=useRef(0),adapterRef=useRef(adapter),inFlight=useRef(false),draftRef=useRef(draft),catalogGeneration=useRef(0),courseGeneration=useRef(0),recordGeneration=useRef(0),counselGeneration=useRef(0),activityGeneration=useRef(0)
  // 같은 학교에서 연결이 교체돼도 이전 저장 응답을 새 화면 결과로 받지 않는다.
  if(adapterRef.current!==adapter){adapterRef.current=adapter;life.current++}
  const [followupOpen,setFollowupOpen]=useState(false),[recordRefresh,setRecordRefresh]=useState(0),[followupRecord,setFollowupRecord]=useState<SourceFollowup>(),[opening,setOpening]=useState<TeachingOpenRequest>(),[openError,setOpenError]=useState('')
  const initialActionUsed=useRef(Boolean(memory.initial||recovery.request)),initialActionCourse=useRef('')
  const consumedOpen=useRef(''),followupFocus=useRef(false),studentHeading=useRef<HTMLHeadingElement>(null)
  const rosterHeading=useRef<HTMLHeadingElement>(null)
  const selectIntent=useRef<HTMLButtonElement>()
  const correctionHeading=useRef<HTMLHeadingElement>(null),heading=useRef<HTMLHeadingElement>(null),feedback=useRef<HTMLDivElement>(null)
  const pending=recovery.request,locked=busy||batchBusy||Boolean(pending)||conflict,dirty=isEditing(draft),navLocked=dirty||Boolean(pending)||busy||batchBusy
  const currentCourse=course?.course.id===draft.courseId?course:undefined,currentRecords=records?.courseId===draft.courseId&&records.studentId===draft.studentId?records:undefined,currentCounseling=counseling?.courseId===draft.courseId&&counseling.studentId===draft.studentId?counseling:undefined
  const recordCursor=draft.recordCursor??null
  const historicalRubricKey=JSON.stringify([draft.courseId,draft.studentId,draft.assessment?.recordId,draft.assessment?.rubricId,draft.assessment?.rubricRevisionId])
  const currentActivity=activity?.courseId===draft.courseId&&activity.importId===draft.activityImportId?activity:undefined
  const student=currentCourse?.students.find(s=>s.id===draft.studentId), enabled=activeAt(member,date)&&!denied
  const draftPermissionMissing=Boolean(currentCourse&&(draft.record&&(draft.record.kind==='counseling'?!currentCourse.course.canCounsel:!currentCourse.course.canRecord)||draft.assessment&&!currentCourse.course.canRecord||draft.rubric&&!currentCourse.course.canRecord||draft.import&&(draft.import.mode==='roster'?!currentCourse.course.canManageRoster:!currentCourse.course.canRecord)||(draft.activityReview||draft.correction)&&!currentCourse.course.canRecord||draft.withdraw&&(draft.withdraw.recordKind==='counseling'?!currentCourse.course.canCounsel:!currentCourse.course.canRecord))||draft.newCourse&&catalog&&!catalog.canManageCourses)
  const writeAllowed=enabled&&!loadError&&!loading&&Boolean(catalog)&&Boolean(currentCourse?.course.canRecord)
  function openRequestedCourse(request:TeachingOpenRequest) {
    if(navLocked||!catalog||loading||loadError)return
    if(!catalog.courses.some(c=>c.id===request.courseId)){initialActionUsed.current=true;setOpenError(`${request.source==='search'?'검색':request.source==='assistant'?'대화':'홈'}에서 선택한 수업을 현재 권한으로 찾을 수 없습니다. 다른 수업을 대신 열지 않았습니다.`);setOpening(undefined);return}
    if(initialAction==='activityImport'&&!initialActionUsed.current)initialActionCourse.current=request.courseId
    change({courseId:request.courseId,studentId:'',tab:request.tab??initialTab});setRecords(undefined);setCounseling(undefined);setCounselOpen(false);setFollowupOpen(request.source==='home');setOpening(undefined);setOpenError('');setQuery('');setPage(0)
  }
  useEffect(()=>{
    if(!initialRequest||initialRequest.token===consumedOpen.current||!catalog||loading||loadError||!enabled)return
    consumedOpen.current=initialRequest.token
    if(navLocked)setOpening(initialRequest)
    else openRequestedCourse(initialRequest)
  },[initialRequest,catalog,loading,loadError,enabled,navLocked])
  function openFollowup(target:SourceFollowup){
    if(navLocked||!currentCourse?.students.some(s=>s.id===target.studentId))return
    followupFocus.current=true;setFollowupRecord(target);setRecordRefresh(value=>value+1);setRecords(undefined);setCounselOpen(false);setCounseling(undefined)
    change({...cleanEditor(draft),studentId:target.studentId,tab:'records',recordCursor:target.cursor})
  }
  useEffect(()=>{if(followupFocus.current&&currentRecords&&followupRecord?.studentId===currentRecords.studentId){followupFocus.current=false;studentHeading.current?.focus();studentHeading.current?.scrollIntoView({block:'start'})}},[currentRecords,followupRecord])
  // 명부 아래에 기록이 놓이는 폭에서만 직접 선택한 학생에게 초점을 넘긴다.
  // 서버 응답을 기다려 이동하면 다음 조작 중에 초점이 바뀔 수 있다.
  useEffect(()=>{
    const button=selectIntent.current
    selectIntent.current=undefined
    const title=studentHeading.current
    if(!button?.isConnected || button.getAttribute('aria-current')!=='true' || !title || inConversation)return
    if(document.activeElement!==button && document.activeElement!==document.body)return
    const roster=button.closest('.teaching-roster')
    const content=title.closest('.teaching-content')
    if(roster && content && content.getBoundingClientRect().top >= roster.getBoundingClientRect().bottom){
      title.focus({preventScroll:true})
      content.scrollIntoView({block:'start'})
    }
  },[recordRefresh,inConversation])
  function change(next:Draft){draftRef.current=next;setDraft(next);memory.save(isEditing(next)?next:undefined,isEditing(next))}
  useEffect(()=>{alive.current=true;inFlight.current=false;setBusy(false);return()=>{alive.current=false;life.current++;catalogGeneration.current++;courseGeneration.current++;recordGeneration.current++;counselGeneration.current++;activityGeneration.current++}},[adapter])
  useEffect(()=>{onNavigationLockChange?.(navLocked);return()=>onNavigationLockChange?.(false)},[navLocked,onNavigationLockChange])
  useEffect(()=>{if(!navLocked)return;const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=''};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)},[navLocked])
  useEffect(()=>{if(!enabled)return;const generation=++catalogGeneration.current;setLoading(true);setLoadError('');void adapter.catalog(member.id).then(value=>{if(!alive.current||generation!==catalogGeneration.current)return;setCatalog(value);setLoading(false)}).catch(f=>{if(!alive.current||generation!==catalogGeneration.current)return;setCatalog(undefined);setCourse(undefined);setRecords(undefined);setCounseling(undefined);setLoading(false);setLoadError(message(f));if(f instanceof TeachingError&&f.code==='FORBIDDEN')setDenied(true)})},[adapter,member.id,revision,reload,enabled])
  useEffect(()=>{if(!enabled||!catalog||!draft.courseId)return;const generation=++courseGeneration.current;void adapter.course(member.id,draft.courseId).then(value=>{if(!alive.current||generation!==courseGeneration.current)return;setCourse(value)}).catch(f=>{if(alive.current&&generation===courseGeneration.current){setLoadError(message(f));setCourse(undefined)}});return()=>{courseGeneration.current++}},[adapter,member.id,draft.courseId,catalog,enabled])
  useEffect(()=>{if(!enabled||!currentCourse||!draft.studentId)return;const generation=++recordGeneration.current;void adapter.student(member.id,currentCourse.course.id,draft.studentId,recordCursor).then(value=>{if(alive.current&&generation===recordGeneration.current)setRecords(value)}).catch(f=>{if(alive.current&&generation===recordGeneration.current){setLoadError(message(f));setRecords(undefined)}});return()=>{recordGeneration.current++}},[adapter,member.id,draft.studentId,currentCourse,enabled,recordCursor,recordRefresh])
  useEffect(()=>{if(!enabled||!currentCourse||!student||!counselOpen||!currentCourse.course.canCounsel)return;const generation=++counselGeneration.current;void adapter.counseling(member.id,currentCourse.course.id,student.id).then(value=>{if(alive.current&&generation===counselGeneration.current)setCounseling(value)}).catch(f=>{if(alive.current&&generation===counselGeneration.current){setCounseling(undefined);setError(message(f))}});return()=>{counselGeneration.current++}},[adapter,member.id,currentCourse,student,counselOpen,enabled,recordRefresh])
  useEffect(()=>{if(!enabled||!currentCourse||!draft.activityImportId)return;const generation=++activityGeneration.current;void adapter.activity(member.id,currentCourse.course.id,draft.activityImportId).then(value=>{if(alive.current&&generation===activityGeneration.current)setActivity(value)}).catch(f=>{if(alive.current&&generation===activityGeneration.current){setActivity(undefined);setError(message(f))}});return()=>{activityGeneration.current++}},[adapter,member.id,currentCourse,draft.activityImportId,enabled])
  useEffect(()=>{let current=true;setHistoricalRubric(undefined);setHistoricalRubricErrorKey('');const key=historicalRubricKey,a=draft.assessment;if(!enabled||!currentCourse||!a?.recordId||currentCourse.rubrics.some(r=>r.id===a.rubricId&&r.revisionId===a.rubricRevisionId))return;void adapter.rubricRevision(member.id,currentCourse.course.id,a.rubricId,a.rubricRevisionId).then(r=>{if(current&&alive.current)setHistoricalRubric(r)}).catch(f=>{if(current&&alive.current){setHistoricalRubricErrorKey(key);setError(message(f))}});return()=>{current=false}},[adapter,member.id,currentCourse,historicalRubricKey,enabled])
  useEffect(()=>{if(error||notice)feedback.current?.focus()},[error,notice])
  function message(f:unknown):string{return f instanceof TeachingError?f.message:'자료를 확인하지 못했습니다. 입력을 유지했습니다.'}
  function cancel(){if(locked)return;change(cleanEditor(draft));setError('');setConflict(false);heading.current?.focus()}
  function selectCourse(courseId:string){if(navLocked)return;if(initialAction==='activityImport'&&!initialActionUsed.current)initialActionCourse.current=courseId;followupFocus.current=false;setFollowupOpen(false);setFollowupRecord(undefined);setOpenError('');change({...blank(),courseId,...(inConversation&&draft.tab!=='counseling'?{tab:draft.tab}:{})});setCourse(undefined);setRecords(undefined);setCounseling(undefined);setCounselOpen(false);setError('');setLoadError('');setQuery('');setPage(0)}
  function selectStudent(studentId:string){if(navLocked)return;followupFocus.current=false;setFollowupRecord(undefined);setRecordRefresh(value=>value+1);change({...draft,studentId,recordCursor:null});setRecords(undefined);setCounseling(undefined);setCounselOpen(false);setError('')}
  async function perform(command:TeachingCommand,key?:string){
    if(inFlight.current||(!key&&(pending||conflict)))return
    let normalized:TeachingCommand
    try{normalized=validateCommand(command)}catch(f){setError(message(f));return}
    const requestKey=key??crypto.randomUUID(),epoch=life.current,resultListener=onWorkflowResult
    const current=()=>alive.current&&epoch===life.current
    inFlight.current=true;setBusy(true);setError('');setNotice('');recovery.put({command:normalized,key:requestKey})
    try{
      const raw=await adapter.mutate(member.id,normalized,requestKey)
      // 대체 어댑터도 같은 접수증 계약을 지킨다. 응답 오류를 저장 거절로 오인하지 않는다.
      const receipt=(()=>{try{return receiptResponse(raw,teachingScope(member),normalized,requestKey)}catch{throw new TeachingError('SAVE_UNCERTAIN','수업 접수증이 원래 요청과 맞지 않습니다. 원래 번호로 결과를 다시 확인해 주세요.')}})()
      if(!current())return
      recovery.remove(requestKey)
      change({...cleanEditor(draftRef.current),...(normalized.kind==='activity_correct'?{activityImportId:receipt.entityId}:{})})
      setConflict(false);setNotice('서버에서 저장을 확인했습니다. 최신 자료를 다시 불러옵니다.')
      reportTeachingResult(resultListener,member,normalized,receipt)
      setRecordRefresh(v=>v+1);setReload(v=>v+1)
    }catch(f){
      if(!current())return
      const code=f instanceof TeachingError?f.code:'SAVE_UNCERTAIN'
      if(!key&&['INVALID_INPUT','NOT_FOUND','CONFLICT','FORBIDDEN'].includes(code)){recovery.remove(requestKey);if(code==='CONFLICT'){setConflict(true);setReload(v=>v+1)}}
      setError(message(f))
    }finally{if(current()){inFlight.current=false;setBusy(false)}}
  }
  function saveRecord(){if(!currentCourse||!student||!draft.record||!currentCourse.course.assignmentId)return;const r=draft.record;if(r.kind==='counseling'&&!currentCourse.course.canCounsel)return;void perform({kind:r.kind==='observation'?'observation_save':'counseling_save',courseId:currentCourse.course.id,studentId:student.id,courseMembershipId:student.courseMembershipId,assignmentId:currentCourse.course.assignmentId,recordId:r.recordId,expectedVersion:r.expectedVersion,...(r.sourceActivity?{sourceActivity:r.sourceActivity}:{}),input:{occurredOn:r.occurredOn,text:r.text,followUpOn:r.followUpOn,reason:r.reason}})}
  function beginRecord(kind:'observation'|'counseling',original?:Observation|Counseling){change({...draft,record:{kind,recordId:original?.id??null,expectedVersion:original?.version??0,occurredOn:original?.occurredOn??date,text:original?.text??'',followUpOn:original?.kind==='counseling'?original.followUpOn:'',reason:''}})}
  function saveAssessment(){if(!currentCourse?.course.assignmentId||!student||!draft.assessment)return;const a=draft.assessment,r=historicalRubric?.id===a.rubricId&&historicalRubric.revisionId===a.rubricRevisionId?historicalRubric:currentCourse.rubrics.find(r=>r.id===a.rubricId&&r.revisionId===a.rubricRevisionId);try{if(!r)throw new TeachingError('INVALID_INPUT','사용한 평가 기준판을 먼저 확인해 주세요.');validateScores(a.scores,r.criteria)}catch(f){setError(message(f));return}void perform({kind:'assessment_save',courseId:currentCourse.course.id,studentId:student.id,courseMembershipId:student.courseMembershipId,assignmentId:currentCourse.course.assignmentId,...a})}
  function beginAssessment(a?:Assessment){change({...draft,assessment:{recordId:a?.id??null,expectedVersion:a?.version??0,rubricId:a?.rubricId??'',rubricRevisionId:a?.rubricRevisionId??'',occurredOn:a?.occurredOn??date,comment:a?.comment??'',scores:a?.scores??[],confirmed:false,reason:''}})}
  function saveRubric(){if(!currentCourse||!draft.rubric)return;try{validateCriteria(draft.rubric.criteria)}catch(f){setError(message(f));return}void perform({kind:'rubric_save',courseId:currentCourse.course.id,...draft.rubric})}
  function beginImport(mode:'roster'|'activity'){if(!currentCourse)return;change({...draft,import:{mode,...(mode==='roster'?{rosterBasis:rosterReviewBasis(currentCourse)}:{}),kind:'dilemmas',rawCsv:'',roster:[],activity:null,validFrom:currentCourse.course.validFrom,validThrough:currentCourse.course.validThrough,expectedVersion:currentCourse.course.version,confirmed:false}})}
  // 대화가 수업을 추정하지 않는다. 사용자가 고른 수업의 최신 권한 확인 후 입력기만 한 번 연다.
  useEffect(()=>{
    if(initialAction!=='activityImport'||initialActionUsed.current)return
    if(!enabled||navLocked||loadError){initialActionUsed.current=true;return}
    if(loading||!currentCourse||!initialActionCourse.current||currentCourse.course.id!==initialActionCourse.current)return
    initialActionUsed.current=true
    if(!writeAllowed){setOpenError('선택한 수업에서 활동 자료를 가져올 권한이 없습니다. 원본은 변경하지 않았습니다.');return}
    beginImport('activity')
  },[initialAction,enabled,navLocked,loadError,loading,currentCourse,writeAllowed])
  function openRosterCorrection(target:RosterCorrectionTarget,view:RosterView){
    if(!enabled||locked||loading||loadError||!currentCourse||draft.import?.mode!=='roster')return
    if(target.kind==='membership'?!relationsAdapter:!maintenanceServer||!catalog?.canManageCourses)return
    try{assertRosterCorrectionTarget(target,draft.import,currentCourse)}catch(f){setError(message(f));return}
    change({...draft,import:{...draft.import,confirmed:false,rosterView:view},rosterCorrection:target});setError('');setNotice('')
  }
  useEffect(()=>{if(draft.rosterCorrection)correctionHeading.current?.focus()},[draft.rosterCorrection])
  function returnToRoster(){
    if(!draft.import||pending||busy)return
    // 정정 성공 여부와 관계없이 최신 서버 명부를 읽은 뒤 다시 비교한다.
    courseGeneration.current++;setCourse(undefined);setRecords(undefined);setCounseling(undefined)
    change({...draft,rosterCorrection:undefined,import:{...draft.import,confirmed:false,rosterBasis:undefined}})
    setConflict(false);setError('');setNotice('파일과 수강 기간을 보관했습니다. 최신 명부를 읽은 뒤 다시 비교하고 확인해 주세요.');setReload(v=>v+1)
  }
  function saveImport(){if(!currentCourse||!draft.import?.confirmed)return;const i=draft.import;if(i.mode==='roster'){try{assertRosterImportReady(i,currentCourse)}catch(f){setError(message(f));return}void perform({kind:'roster_import',courseId:currentCourse.course.id,expectedVersion:i.expectedVersion,rows:i.roster,validFrom:i.validFrom,validThrough:i.validThrough})}else if(i.activity&&currentCourse.course.assignmentId){try{validateActivityInput(i.activity,currentCourse.students)}catch(f){setError(message(f));return}void perform({kind:'activity_import',courseId:currentCourse.course.id,assignmentId:currentCourse.course.assignmentId,expectedVersion:i.expectedVersion,input:i.activity})}}
  async function moreRecords(){if(!currentRecords?.nextCursor||busy)return;const studentId=draft.studentId,courseId=draft.courseId,previous=currentRecords;setBusy(true);try{const next=await adapter.student(member.id,courseId,studentId,previous.nextCursor);if(!alive.current||draftRef.current.studentId!==studentId||draftRef.current.courseId!==courseId)return;setRecords({...next,observations:mergeRecords(previous.observations,next.observations),assessments:mergeRecords(previous.assessments,next.assessments)})}catch(f){if(alive.current)setError(message(f))}finally{if(alive.current)setBusy(false)}}
  async function moreCounseling(){if(!currentCounseling?.nextCursor||busy)return;const studentId=draft.studentId,courseId=draft.courseId,previous=currentCounseling;setBusy(true);try{const next=await adapter.counseling(member.id,courseId,studentId,previous.nextCursor);if(!alive.current||draftRef.current.studentId!==studentId||draftRef.current.courseId!==courseId)return;setCounseling({...next,records:mergeRecords(previous.records,next.records)})}catch(f){if(alive.current)setError(message(f))}finally{if(alive.current)setBusy(false)}}
  const conflictRecord=draft.record?.recordId?(draft.record.kind==='observation'?currentRecords?.observations:currentCounseling?.records)?.find(r=>r.id===draft.record!.recordId):undefined
  const conflictAssessment=draft.assessment?.recordId?currentRecords?.assessments.find(r=>r.id===draft.assessment!.recordId):undefined
  const conflictRubric=draft.rubric?.rubricId?currentCourse?.rubrics.find(r=>r.id===draft.rubric!.rubricId):undefined
  const conflictActivity=draft.activityReview?currentActivity?.items.find(i=>i.id===draft.activityReview!.itemId):undefined
  const canResolve=Boolean(conflictActivity||conflictRecord||conflictAssessment||conflictRubric||draft.import&&currentCourse)
  function useLatestVersion(){if(!canResolve)return;let next={...draft};if(next.activityReview&&conflictActivity)next.activityReview={...next.activityReview,expectedVersion:conflictActivity.version};if(next.record&&conflictRecord)next.record={...next.record,expectedVersion:conflictRecord.version};if(next.assessment&&conflictAssessment){if(next.assessment.rubricRevisionId!==conflictAssessment.rubricRevisionId){setError('평가 기준판이 달라졌습니다. 현재 작성 내용을 취소한 뒤 최신 평가를 다시 열어 주세요.');return}next.assessment={...next.assessment,expectedVersion:conflictAssessment.version,confirmed:false}}if(next.rubric&&conflictRubric)next.rubric={...next.rubric,expectedVersion:conflictRubric.version};if(next.import&&currentCourse)next.import={...next.import,expectedVersion:currentCourse.course.version,confirmed:false};change(next);setConflict(false);setError('');setNotice('최신 자료를 기준으로 다시 검토할 수 있습니다. 아직 저장하지 않았습니다.')}
  const filtered=currentCourse?.students.filter(s=>`${s.name} ${s.grade} ${s.classLabel} ${s.seatNumber} ${s.schoolStudentKey}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))??[],pages=Math.max(1,Math.ceil(filtered.length/30)),shown=filtered.slice(Math.min(page,pages-1)*30,(Math.min(page,pages-1)+1)*30)
  const matchingCourses=catalog?.courses.filter(c=>`${c.label} ${catalog.terms.find(t=>t.id===c.termId)?.label??''} ${c.id}`.toLocaleLowerCase('ko-KR').includes(courseQuery.trim().toLocaleLowerCase('ko-KR')))??[]
  const selectedOutsideSearch=catalog?.courses.find(c=>c.id===draft.courseId&&!matchingCourses.some(row=>row.id===c.id))
  const selectableCourses=selectedOutsideSearch?[selectedOutsideSearch,...matchingCourses]:matchingCourses
  const compactImport=inConversation&&draft.import?.mode==='activity'
  return <section className={`teaching-workspace school-records-ui${inConversation?' teaching-assistant':' teaching-page'}`} aria-labelledby={`${id}-heading`}><style>{styles}{workflowStyles}{inConversation?assistantStyles:pageStyles}</style><header className="teaching-heading ws-page-intro"><div><h2 id={`${id}-heading`} ref={heading} tabIndex={-1}>{inConversation?'수업·기록 이어서':'수업과 학생'}</h2></div><button className="secondary" type="button" disabled={busy||batchBusy||loading} onClick={()=>{setDenied(false);setReload(v=>v+1)}}>자료 새로 확인</button></header>
    {inConversation&&enabled&&!loadError&&(compactImport?<ol className="teaching-conversation-steps" aria-label="활동 가져오기 순서"><li aria-current={!draft.import?.activity?'step':undefined}>파일 선택</li><li aria-current={draft.import?.activity&&!draft.import.confirmed?'step':undefined}>학생 연결</li><li aria-current={draft.import?.confirmed?'step':undefined}>내용 검토</li></ol>:<ol className="teaching-conversation-steps" aria-label="수업 기록 작업 순서"><li aria-current={!currentCourse?'step':undefined}>수업 선택</li><li aria-current={currentCourse&&!student?'step':undefined}>학생 확인</li><li aria-current={student?'step':undefined}>{draft.tab==='activity'?'근거 선택':draft.tab==='assessment'?'평가 검토':'기록 검토'}</li></ol>)}
    {(error||notice)&&<div ref={feedback} tabIndex={-1} role={error?'alert':'status'} className={error?'teaching-error':'teaching-notice'}>{error||notice}</div>}
    {pending&&!draft.courseBatchOpen&&(busy?<section className="teaching-card" role="status" aria-label="기록 처리 중"><h3>기록 처리 결과를 확인하고 있습니다</h3><p>입력과 요청 번호를 유지하고 있습니다. 결과가 나올 때까지 기다려 주세요.</p></section>:<section className="teaching-card" aria-label="저장 결과 확인 필요"><h3>이전 저장 결과를 먼저 확인해 주세요</h3><p>입력과 원래 요청 번호를 이 탭에 보관했습니다. 새로고침하면 이 복구 정보가 사라집니다. 재시도는 같은 내용과 번호로 진행합니다.</p><button type="button" disabled={busy||!enabled} onClick={()=>{try{void perform(validateCommand(pending.command),pending.key)}catch(f){setError(message(f))}}}>같은 요청으로 결과 다시 확인</button></section>)}
    {draft.courseBatchOpen&&<CourseBatchPanel adapter={adapter} member={member} catalog={catalog} disabled={!enabled||loading||Boolean(loadError)||!catalog||!catalog.canManageCourses} canRecover={enabled} onBusyChange={setBatchBusy} onWorkflowResult={onWorkflowResult} onSaved={()=>setReload(v=>v+1)} onClose={()=>{change(cleanEditor(draft));setReload(v=>v+1);heading.current?.focus()}}/>}
    {draft.recordExportOpen&&<RecordExportPanel onWorkflowResult={onWorkflowResult} adapter={adapter} member={member} courseId={draft.courseId} studentId={draft.studentId} firstDay={currentCourse?.course.validFrom??date} lastDay={currentCourse?.course.validThrough??date} revision={revision+reload} blockedReason={!enabled?'현재 학교에서 기록을 조회할 수 없습니다.':loadError?'학생·수업 자료를 다시 확인하지 못했습니다.':loading||!catalog||!currentCourse||!student?'학생·수업 연결을 다시 확인하고 있습니다.':''} onClose={()=>{change(cleanEditor(draft));heading.current?.focus()}}/>}
    {draft.maintenanceOpen&&maintenanceServer&&<SchoolDataMaintenancePanel date={date} onWorkflowResult={onWorkflowResult} server={maintenanceServer} member={member} courseId={draft.courseId} onClose={()=>change(cleanEditor(draft))} onSaved={()=>setReload(v=>v+1)}/>}
    {draft.relationsOpen&&relationsAdapter&&<RelationsPanel date={date} onWorkflowResult={onWorkflowResult} adapter={relationsAdapter} member={member} courseId={draft.courseId} revision={revision+reload} blockedReason={!enabled?'현재 계정과 학교 권한을 확인할 때까지 관계 자료를 표시하지 않습니다.':loadError||loading||!catalog||!currentCourse?'수업 연결을 다시 확인하는 동안 새 관계 변경을 막았습니다.':undefined} onClose={()=>change(cleanEditor(draft))} onSaved={()=>setReload(v=>v+1)}/>}
    {draft.rosterCorrection&&<section className="teaching-card" aria-label="명부 정정 왕복"><h3 ref={correctionHeading} tabIndex={-1}>{rosterCorrectionLabels[draft.rosterCorrection.kind]}</h3><p>학교내학생번호 {draft.rosterCorrection.schoolStudentKey} · 읽은 파일과 수강 기간은 현재 탭에 보관합니다. 정정 화면의 확인과 저장은 별도로 진행합니다.</p><p>명부로 돌아온 뒤 최신 자료와 다시 비교해야 가져오기를 저장할 수 있습니다.</p>
      {draft.rosterCorrection.kind==='membership'&&relationsAdapter?<RelationsPanel date={date} onWorkflowResult={onWorkflowResult} adapter={relationsAdapter} member={member} courseId={draft.rosterCorrection.courseId} focusStudent={draft.rosterCorrection} closeLabel="명부로 돌아가 다시 비교" onClose={returnToRoster} onSaved={()=>{}} blockedReason={!enabled?'현재 계정과 학교 권한을 확인해 주세요.':undefined}/>:maintenanceServer&&draft.rosterCorrection.kind!=='membership'?<SchoolDataMaintenancePanel date={date} onWorkflowResult={onWorkflowResult} server={maintenanceServer} member={member} courseId={draft.rosterCorrection.courseId} focusStudent={{...draft.rosterCorrection,kind:draft.rosterCorrection.kind}} closeLabel="명부로 돌아가 다시 비교" onClose={returnToRoster}/>:<><p role="alert">정정 화면의 연결을 확인하지 못했습니다. 명부 입력을 보관했습니다.</p><button type="button" onClick={returnToRoster}>명부로 돌아가 다시 비교</button></>}
    </section>}
    {draft.rosterCorrection?<></>:!enabled?<p role="alert">현재 계정과 학교의 자료 접근 권한을 확인해 주세요. 이전 학생 자료를 표시하지 않습니다.</p>:loading&&!catalog?<p role="status">수업 연결을 확인하는 중…</p>:loadError?<section className="teaching-card"><h3>수업 자료 연결 확인이 필요합니다</h3><p role="alert">{loadError}</p><p>학교 수업 자료용 DB 기능이 준비되지 않았거나 연결을 확인하지 못했습니다. 입력은 이 탭에 유지하며 가상 학생으로 대신 표시하지 않습니다.</p><button type="button" onClick={()=>setReload(v=>v+1)}>다시 연결 확인</button></section>:catalog&&<>
      <TeachingPaneSection compact={inConversation} expanded={!currentCourse} summary={currentCourse?`수업 바꾸기 · ${currentCourse.course.label}`:"수업 선택"}><div className="teaching-course-picker"><div className="teaching-course-search">
        <label>수업 찾기<span className="teaching-query">{!inConversation&&<Glyph name="search" />}<input type="search" value={courseQuery} disabled={navLocked} onChange={e=>setCourseQuery(e.target.value)} placeholder="수업명·학기"/></span></label>
        <label>수업 선택<select aria-label="수업 선택" value={draft.courseId} disabled={navLocked} onChange={e=>selectCourse(e.target.value)}><option value="">담당 수업을 선택해 주세요</option>{selectableCourses.map(c=><option key={c.id} value={c.id}>{c.label} · {catalog.terms.find(t=>t.id===c.termId)?.label}</option>)}</select></label></div>
        <p className="school-records-muted" role="status">{courseQuery?`검색 결과 ${matchingCourses.length}개 · 전체 ${catalog.courses.length}개`:`조회 가능한 수업 ${catalog.courses.length}개`}{selectedOutsideSearch&&' · 검색 밖의 선택한 수업은 유지합니다.'}</p>{catalog.canManageCourses&&<ComposerOptions className="school-records-tools" summary="수업 등록·자료 관리"><div className="teaching-actions">{catalog.canManageCourses&&maintenanceServer&&<button type="button" disabled={navLocked} onClick={()=>change({...draft,maintenanceOpen:true})}>학교 자료 정정·보관</button>}{catalog.canManageCourses&&<button type="button" disabled={navLocked} onClick={()=>change({...draft,newCourse:{label:'',termId:'',subjectId:'',teacherMemberIds:[],validFrom:'',validThrough:''}})}>수업·담당 등록</button>}{catalog.canManageCourses&&<button type="button" className="secondary" disabled={navLocked} onClick={()=>change({...cleanEditor(draft),courseBatchOpen:true})}>수업 여러 개 등록</button>}</div></ComposerOptions>}</div></TeachingPaneSection>{catalog.courses.length===0&&<p>아직 승인된 담당 수업이 없습니다. 학교 관리자에게 담당과 학기를 연결해 달라고 요청해 주세요.</p>}
      {draftPermissionMissing&&<section className="teaching-card" aria-label="작성 권한 재확인"><h3>작성 권한을 다시 확인해 주세요</h3><p>보관한 입력을 표시하지 않고 이 탭에 유지했습니다. 권한 확인 후 계속 작성할 수 있습니다.</p><button type="button" className="secondary" disabled={busy} onClick={()=>setReload(v=>v+1)}>현재 권한 다시 확인</button>{!pending&&<button type="button" className="secondary" disabled={busy} onClick={()=>{change(cleanEditor(draft));setConflict(false);setError('')}}>저장하지 않은 입력 폐기</button>}</section>}
      {draft.newCourse&&catalog.canManageCourses&&<CourseEditor catalog={catalog} draft={draft.newCourse} onChange={newCourse=>change({...draft,newCourse})} disabled={locked} onCancel={cancel} onSave={()=>{if(draft.newCourse)void perform({kind:'course_create',input:draft.newCourse})}}/>}
      {draft.courseId&&!currentCourse&&<p role="status">현재 수업 명부를 확인하는 중…</p>}
      {openError&&<p role="alert">{openError}</p>}{opening&&<section className="teaching-card"><p>작성 중인 입력과 요청 번호를 유지했습니다. 저장 또는 취소를 마친 뒤 {opening.source==='search'?'검색':opening.source==='assistant'?'대화':'홈'}에서 선택한 수업을 열 수 있습니다.</p><button type="button" disabled={navLocked||loading||Boolean(loadError)} onClick={()=>openRequestedCourse(opening)}>{opening.source==='search'?'검색':opening.source==='assistant'?'대화':'홈'}에서 선택한 수업 열기</button><button type="button" className="secondary" onClick={()=>setOpening(undefined)}>이동 취소</button></section>}
      {currentCourse&&<><div className="teaching-course-context"><div><span className="school-records-kicker">선택한 수업</span><h3>{currentCourse.course.label}</h3><p>수강 학생 {currentCourse.students.length}명 · {currentCourse.course.validFrom} ~ {currentCourse.course.validThrough}</p></div><div className="teaching-actions" hidden={compactImport}><button type="button" className="secondary" disabled={navLocked||loading||Boolean(loadError)} onClick={()=>setFollowupOpen(value=>!value)}>{!inConversation&&<Glyph name="plan" />}학생 기록 근거 확인</button></div></div>
        <div className="teaching-course-tools" hidden={compactImport}><ComposerOptions className="school-records-tools" summary="명부·활동 가져오기·관계 관리"><div className="teaching-actions">{currentCourse.course.canManageRoster&&<button type="button" className="secondary" disabled={navLocked} onClick={()=>beginImport('roster')}>수강 명부 가져오기</button>}<button type="button" className="secondary" disabled={navLocked||!writeAllowed} onClick={()=>beginImport('activity')}>활동 CSV 가져오기</button>{relationsAdapter&&(catalog.canManageCourses||currentCourse.course.canManageRoster)&&<button type="button" className="secondary" disabled={navLocked} onClick={()=>change({...draft,relationsOpen:true})}>담당·수강 관계 관리</button>}</div></ComposerOptions>
        {followupOpen&&<SourceFollowupPanel adapter={adapter} scope={teachingScope(member)} course={currentCourse} disabled={navLocked||loading||Boolean(loadError)||!enabled} onOpen={openFollowup} onClose={()=>setFollowupOpen(false)}/>}
        </div>
        {conflict&&<section className="teaching-card teaching-conflict" aria-label="최신 자료와 입력 비교"><h3>서버 자료가 먼저 바뀌었습니다</h3><p>내 입력은 아래에 유지했습니다. 최신 자료의 모든 항목을 확인한 뒤 다시 저장할지 결정해 주세요.</p>{conflictRecord&&<dl><dt>최신 날짜</dt><dd>{conflictRecord.occurredOn}</dd><dt>최신 본문</dt><dd className="teaching-text">{conflictRecord.text}</dd>{conflictRecord.kind==='counseling'&&<><dt>후속 확인일</dt><dd>{conflictRecord.followUpOn||'없음'}</dd></>}<dt>상태</dt><dd>{conflictRecord.state==='active'?'유효':'철회'}</dd></dl>}{conflictAssessment&&<AssessmentContents record={conflictAssessment} rubrics={currentCourse.rubrics}/>} {conflictRubric&&<><p>최신 평가 이름: {conflictRubric.label}</p><ul>{conflictRubric.criteria.map(c=><li key={c.key}>{c.label} · {c.maximum}점</li>)}</ul></>}{draft.import&&<p>최신 명부 {currentCourse.students.length}명과 가져올 CSV를 다시 비교해 주세요. 파일에서 빠진 학생을 삭제하지 않습니다.</p>}{conflictActivity&&<p>최신 처리 상태: {conflictActivity.disposition} · {currentCourse.students.find(s=>s.id===conflictActivity.studentId)?.name??'학생 미연결'} · {conflictActivity.reason||'이전 사유 없음'}</p>}{!canResolve&&<p>최신 원본을 아직 확인하지 못했습니다. 자료를 다시 불러오거나 내 입력을 취소한 뒤 원본을 다시 열어 주세요.</p>}<div className="teaching-actions"><button type="button" disabled={!canResolve||busy} onClick={useLatestVersion}>최신 자료 확인 · 내 입력 다시 검토</button><button type="button" className="secondary" disabled={busy} onClick={()=>{setConflict(false);change(cleanEditor(draft));setError('')}}>내 입력 취소 · 최신 자료 유지</button></div></section>}
        {draft.import&&(draft.import.mode==='roster'?currentCourse.course.canManageRoster:currentCourse.course.canRecord)&&<TeachingImportPanel onOpenCorrection={openRosterCorrection} canCorrectStudent={Boolean(maintenanceServer&&catalog.canManageCourses)} canCorrectMembership={Boolean(relationsAdapter)} draft={draft.import} course={currentCourse} disabled={locked} onChange={value=>change({...draft,import:value})} onSave={saveImport} onCancel={cancel}/>}
        <div hidden={compactImport}>
        {draft.activityImportId&&!currentActivity&&<p role="status">활동 원문과 연결을 확인하는 중…</p>}{draft.correction&&currentCourse.course.canRecord&&<ActivityCorrection draft={draft.correction} course={currentCourse} disabled={locked} onChange={correction=>change({...draft,correction})} onCancel={cancel} onSave={command=>void perform(command)}/>}
        {currentActivity&&!draftPermissionMissing&&!draft.correction&&<ActivityReview activity={currentActivity} course={currentCourse} draft={draft.activityReview} disabled={locked||!writeAllowed||dirty&&!draft.activityReview} onEdit={activityReview=>change({...draft,activityReview})} onChange={activityReview=>change({...draft,activityReview})} onCancel={cancel} onSave={command=>void perform(command)} onCorrect={()=>change({...draft,correction:newActivityCorrection(currentActivity,currentCourse)})} onOpenRevision={activityImportId=>{if(!navLocked)change({...draft,activityImportId})}} onObserve={(itemId,itemVersion,studentId,text)=>{change({...draft,studentId,tab:'records',record:{kind:'observation',recordId:null,expectedVersion:0,occurredOn:currentActivity.occurredOn,text,followUpOn:'',reason:'',sourceActivity:{itemId,itemVersion}}})}}/>}
        {draft.rubric&&currentCourse.course.canRecord&&<RubricEditor draft={draft.rubric} disabled={locked} onChange={rubric=>change({...draft,rubric})} onSave={saveRubric} onCancel={cancel}/>}
        <div className="teaching-layout"><TeachingPaneSection compact={inConversation} expanded={!student} summary={student?`학생 바꾸기 · ${student.name} · ${student.grade}학년 ${student.classLabel}반 ${student.seatNumber}번`:"학생 선택"}>
          <aside className="teaching-roster" aria-label="수강 학생 목록">
            <h3 ref={rosterHeading} tabIndex={-1}>수강 학생</h3><p className="school-records-muted" role="status">{query?`검색 결과 ${filtered.length}명 · 전체 ${currentCourse.students.length}명`:`전체 ${currentCourse.students.length}명`}</p>
            <label>학생 찾기<span className="teaching-query">{!inConversation&&<Glyph name="search" />}<input type="search" value={query} disabled={navLocked} onChange={e=>{setQuery(e.target.value);setPage(0)}} placeholder="이름·반·번호·학번"/></span></label>
            {shown.length?<ul>{shown.map(s=><li key={s.id}><button type="button" className="secondary" aria-current={s.id===draft.studentId?'true':undefined} disabled={navLocked} onClick={e=>{selectIntent.current=e.currentTarget;selectStudent(s.id)}}><strong>{s.name}</strong><span>{s.grade}학년 {s.classLabel}반 {s.seatNumber}번</span></button></li>)}</ul>:<p>{query?'검색한 학생이 없습니다.':'등록된 수강 명부가 없습니다.'}</p>}
            {pages>1&&<nav className="teaching-actions" aria-label="학생 목록 페이지"><button type="button" className="secondary" disabled={navLocked||page===0} onClick={()=>setPage(p=>p-1)}>이전</button><span>{Math.min(page,pages-1)+1}/{pages}</span><button type="button" className="secondary" disabled={navLocked||page+1>=pages} onClick={()=>setPage(p=>p+1)}>다음</button></nav>}
          </aside></TeachingPaneSection>
        <div className="teaching-content">{student?<>{followupRecord?.studentId===student.id&&currentRecords&&!currentRecords.observations.some(r=>r.id===followupRecord.recordId&&r.state==='active'&&r.sourceReviewRequired)&&<p role="status">선택한 관찰의 재검토 상태가 달라졌습니다. 현재 기록을 확인하거나 근거 확인 목록을 다시 열어 주세요.</p>}{recordCursor!==null&&<p role="status">근거 확인에서 선택한 관찰이 있는 페이지부터 표시합니다. <button type="button" className="secondary" disabled={navLocked} onClick={()=>{setRecords(undefined);change({...draft,recordCursor:null})}}>최근 기록부터 보기</button></p>}
          <div className="teaching-student-context"><div><span className="school-records-kicker">선택한 학생 · {currentCourse.course.label}</span><h3 ref={studentHeading} tabIndex={-1}>{student.name}<small> · {student.grade}학년 {student.classLabel}반 {student.seatNumber}번</small></h3></div>
            {!inConversation&&<button type="button" className="secondary teaching-change-student" disabled={navLocked}
              onClick={()=>{rosterHeading.current?.focus({preventScroll:true});rosterHeading.current?.closest('.teaching-roster')?.scrollIntoView({block:'start'})}}>
              <Glyph name="back" />학생 바꾸기</button>}
            <button type="button" className="secondary" disabled={navLocked||!enabled||loading||Boolean(loadError)||!currentRecords} onClick={()=>change({...cleanEditor(draft),recordExportOpen:true})}>{!inConversation&&<Glyph name="download" />}기록 출력·내보내기</button>
          </div>
          {currentRecords&&<p className="school-records-muted">현재 불러온 기록 · 관찰 {currentRecords.observations.length}건 · 평가 {currentRecords.assessments.length}건{currentRecords.nextCursor&&' · 이전 기록은 아래에서 더 볼 수 있습니다.'}</p>}
          <div className="teaching-tabs" role="group" aria-label="학생 자료 보기">{([['records','관찰'],['assessment','평가'],['activity','활동·근거'],['counseling','상담']] as const).filter(([tab])=>tab!=='counseling'||currentCourse.course.canCounsel).map(([tab,label])=><button type="button" key={tab} aria-pressed={draft.tab===tab} disabled={navLocked} onClick={()=>{change({...draft,tab});if(tab!=='counseling'){setCounselOpen(false);setCounseling(undefined)}}}>{label}</button>)}</div>
          {draft.withdraw&&(draft.withdraw.recordKind==='counseling'?currentCourse.course.canCounsel:currentCourse.course.canRecord)&&<form className="teaching-card" onSubmit={e=>{e.preventDefault();if(draft.withdraw)void perform({kind:'record_withdraw',courseId:draft.courseId,studentId:draft.studentId,...draft.withdraw})}}><h3>기록 철회</h3><p>기록을 더 이상 유효한 근거로 쓰지 않도록 철회합니다. 이전 이력은 남으며 연결된 초안은 다시 검토해야 합니다.</p><fieldset disabled={locked}><legend className="teaching-sr">철회 사유 입력</legend><label>철회 사유<textarea aria-label="철회 사유" required maxLength={2000} value={draft.withdraw.reason} onChange={e=>change({...draft,withdraw:{...draft.withdraw!,reason:e.target.value}})}/></label><div className="teaching-actions"><button type="submit">사유 확인 · 기록 철회</button><button type="button" className="secondary" onClick={cancel}>철회 취소</button></div></fieldset></form>}
          {draft.record&&(draft.record.kind==='counseling'?currentCourse.course.canCounsel:currentCourse.course.canRecord)&&<RecordEditor draft={draft.record} disabled={locked} onChange={record=>change({...draft,record})} onSave={saveRecord} onCancel={cancel}/>}{draft.assessment&&currentCourse.course.canRecord&&<AssessmentEditor rubricLoading={historicalRubricErrorKey!==historicalRubricKey} rubricSnapshot={historicalRubric} draft={draft.assessment} course={currentCourse} student={student} disabled={locked} onChange={assessment=>change({...draft,assessment})} onSave={saveAssessment} onCancel={cancel}/>}
          {draft.tab==='records'&&<><div className="teaching-actions"><button type="button" disabled={navLocked||!writeAllowed||!currentRecords} onClick={()=>beginRecord('observation')}>{!inConversation&&<Glyph name="add" />}관찰 기록 작성</button></div>{!currentRecords?<p role="status">학생 기록을 확인하는 중…</p>:currentRecords.observations.length?currentRecords.observations.map(r=><article className="teaching-card teaching-record-card" key={r.id} data-withdrawn={r.state==='withdrawn'||undefined}><p className="teaching-record-meta">{r.occurredOn} · {r.state==='withdrawn'?'철회한 기록':`기록 ${r.version}판`}</p>{r.sourceReviewRequired&&<p role="status">연결한 활동 원문 또는 학생 연결이 바뀌어 AI 근거에서 제외했습니다. 최신 활동에서 새 관찰을 작성하거나 기존 기록을 철회해 주세요.</p>}<p className="teaching-text">{r.text}</p>{r.state==='active'&&<div className="teaching-actions"><button type="button" className="secondary" disabled={navLocked||!writeAllowed} onClick={()=>beginRecord('observation',r)}>기록 정정</button><button type="button" className="secondary" disabled={navLocked||!writeAllowed} onClick={()=>change({...draft,withdraw:{recordKind:'observation',recordId:r.id,expectedVersion:r.version,reason:''}})}>기록 철회</button></div>}</article>):<p>아직 직접 작성한 관찰 기록이 없습니다.</p>}</>}
          {draft.tab==='assessment'&&<><div className="teaching-actions"><button type="button" disabled={navLocked||!writeAllowed||!currentRecords} onClick={()=>beginAssessment()}>{!inConversation&&<Glyph name="add" />}평가 입력</button><button type="button" className="secondary" disabled={navLocked||!writeAllowed} onClick={()=>change({...draft,rubric:{rubricId:null,expectedVersion:0,label:'',criteria:[{key:'criterion-1',label:'',maximum:0}]}})}>평가 기준 등록</button></div><details><summary>평가 기준 {currentCourse.rubrics.length}개</summary>{currentCourse.rubrics.map(r=><article className="teaching-card" key={r.id}><h4>{r.label}</h4><ul>{r.criteria.map(c=><li key={c.key}>{c.label} · {c.maximum}점</li>)}</ul><button type="button" className="secondary" disabled={navLocked||!writeAllowed||r.archived} onClick={()=>change({...draft,rubric:{rubricId:r.id,expectedVersion:r.version,label:r.label,criteria:r.criteria}})}>새 기준판 작성</button></article>)}</details>{!currentRecords?<p role="status">평가를 확인하는 중…</p>:currentRecords.assessments.length?currentRecords.assessments.map(a=><article className="teaching-card teaching-record-card" key={a.id} data-withdrawn={a.state==='withdrawn'||undefined}><AssessmentContents record={a} rubrics={currentCourse.rubrics}/>{a.state==='active'&&<div className="teaching-actions"><button type="button" className="secondary" disabled={navLocked||!writeAllowed} onClick={()=>beginAssessment(a)}>평가 정정</button><button type="button" className="secondary" disabled={navLocked||!writeAllowed} onClick={()=>change({...draft,withdraw:{recordKind:'assessment',recordId:a.id,expectedVersion:a.version,reason:''}})}>평가 철회</button></div>}</article>):<p>아직 저장한 평가가 없습니다.</p>}</>}
          {draft.tab==='activity'&&<EvidenceSummary key={`${currentCourse.course.id}:${student.id}`} records={currentRecords} member={member} student={student} courseId={currentCourse.course.id} disabled={navLocked||!writeAllowed} onRequestDraft={onRequestStudentDraft}/>}
          {draft.tab==='counseling'&&!currentCourse.course.canCounsel&&<p>현재 연결에서는 상담 기록을 열 수 없습니다. 관찰·평가 탭에서 허용된 자료를 확인해 주세요.</p>}{draft.tab==='counseling'&&currentCourse.course.canCounsel&&<section><h4>상담 기록 · 작성자 전용</h4><p>상담은 관찰·평가와 분리해 조회하며 생기부 근거에 포함하지 않습니다.</p>{!counselOpen?<button type="button" disabled={navLocked} onClick={()=>setCounselOpen(true)}>내 상담 기록 열기</button>:<><button type="button" disabled={navLocked||!writeAllowed||!currentCounseling} onClick={()=>beginRecord('counseling')}>상담 기록 작성</button>{!currentCounseling?<p role="status">상담 권한과 기록을 확인하는 중…</p>:currentCounseling.records.length?currentCounseling.records.map(r=><article className="teaching-card" key={r.id}><p>{r.occurredOn} · {r.state==='withdrawn'?'철회':'상담 기록'}</p><p className="teaching-text">{r.text}</p>{r.followUpOn&&<p>후속 확인 {r.followUpOn}</p>}{r.state==='active'&&<div className="teaching-actions"><button type="button" className="secondary" disabled={navLocked||!writeAllowed} onClick={()=>beginRecord('counseling',r)}>상담 정정</button><button type="button" className="secondary" disabled={navLocked||!writeAllowed} onClick={()=>change({...draft,withdraw:{recordKind:'counseling',recordId:r.id,expectedVersion:r.version,reason:''}})}>상담 철회</button></div>}</article>):<p>작성한 상담 기록이 없습니다.</p>}{currentCounseling?.nextCursor&&<button className="secondary" type="button" disabled={busy} onClick={()=>void moreCounseling()}>이전 상담 더 보기</button>}</>}</section>}
          {draft.tab!=='counseling'&&currentRecords?.nextCursor&&<button className="secondary" type="button" disabled={busy} onClick={()=>void moreRecords()}>이전 관찰·평가 더 보기</button>}
        </>:<div className="teaching-empty"><h3>기록할 학생을 선택하세요</h3><p>수강 학생 목록에서 이름을 고르면 관찰·평가와 활동 근거를 확인할 수 있습니다.</p></div>}</div></div>
        <details className="teaching-card"><summary>가져온 활동 {currentCourse.imports.length}회</summary>{currentCourse.imports.map(i=><article key={i.id}><h4>{i.label} · {i.occurredOn}{i.state==='superseded'?' · 정정 전 원문':''}</h4><p>채택 {i.adopted} · 보류 {i.held} · 제외 {i.excluded}</p><button type="button" className="secondary" disabled={navLocked} onClick={()=>change({...draft,activityImportId:i.id})}>원문·학생 연결 확인</button></article>)}<p>같은 활동 파일은 원문 지문으로 중복 접수 여부를 확인합니다. 채택은 평가 확정을 뜻하지 않습니다.</p></details>
        </div>
      </>}
    </>}
  </section>
}
function mergeRecords<T extends {id:string;version:number}>(first:T[],second:T[]):T[]{const values=new Map(first.map(v=>[v.id,v]));for(const next of second){const previous=values.get(next.id);if(!previous||previous.version<=next.version)values.set(next.id,next)}return [...values.values()]}
function AssessmentContents({record:a,rubrics}:{record:Assessment;rubrics:Rubric[]}){const rubric=rubrics.find(r=>r.id===a.rubricId&&r.revisionId===a.rubricRevisionId);return <>{a.sourceReviewRequired&&<p>원천 자료 재검토가 필요하여 AI 근거에서 제외한 평가입니다.</p>}<p className="teaching-record-meta">{a.occurredOn} · {a.state==='withdrawn'?'철회':a.confirmed?'교사 확인':'미확정'}</p><ul>{a.scores.map((s,i)=><li key={s.criterionKey}>{rubric?.criteria.find(c=>c.key===s.criterionKey)?.label??`항목 ${i+1} (평가 당시 기준판 확인 필요)`}: {scoreStateLabels[s.state]}{s.points!==null?` ${s.points}점`:''}</li>)}</ul><p className="teaching-total">합계 {a.total===null?'미계산':`${a.total}점`}</p><p className="teaching-text">{a.comment||'평가 의견 없음'}</p></>}
function EvidenceSummary({records,member,student,courseId,disabled,onRequestDraft}:{records?:StudentSnapshot;member:Membership;student:Student;courseId:string;disabled:boolean;onRequestDraft?:(source:StudentDraftSource)=>void}){
  const [selected,setSelected]=useState<string[]>([])
  const evidence=records?recordEvidence(records.observations,records.assessments,teachingScope(member),student.id):[]
  const chosen=evidence.filter(e=>selected.includes(`${e.kind}:${e.id}:${e.revisionId}`))
  return <section className="teaching-evidence-block">
    <h4>생기부 작성에 사용할 수 있는 내 근거</h4>
    <p className="school-records-muted">유효한 관찰과 교사가 확인한 평가 의견만 표시합니다. 상담과 원천 자료 재검토가 필요한 기록은 포함하지 않습니다.</p>
    {evidence.length?<ul className="teaching-evidence">{evidence.map(e=>{
      const key=`${e.kind}:${e.id}:${e.revisionId}`
      const checked=selected.includes(key)
      const kind=e.kind==='observation'?'관찰':'평가 의견'
      return <li key={key} data-picked={onRequestDraft&&checked||undefined}>
        {onRequestDraft?<label className="teaching-check">
          <input type="checkbox" checked={checked} disabled={disabled}
            onChange={event=>setSelected(event.target.checked?[...selected,key]:selected.filter(k=>k!==key))}/>
          {kind} 근거 선택
        </label>:<strong>{kind}</strong>}
        <p className="teaching-text">{e.text}</p>
        <small>UTF-8 {utf8Bytes(e.text)}바이트 · 근거판 보존</small>
      </li>
    })}</ul>:<p>선택한 학생의 확인된 근거가 아직 없습니다.</p>}
    {onRequestDraft&&<div className="teaching-evidence-actions">
      {evidence.length>0&&<span role="status">근거 {evidence.length}건 중 {chosen.length}건 선택</span>}
      <button type="button" disabled={disabled||!chosen.length}
        onClick={()=>onRequestDraft({schoolId:member.schoolId,memberId:member.id,studentId:student.id,courseId,evidence:chosen.map(evidenceReference)})}>
        선택한 근거로 생기부 초안 작성</button>
    </div>}
    <p className="school-records-muted">문서 작성에서 근거와 학교 규칙을 다시 확인한 뒤 AI 초안 작성과 출력을 진행합니다. UTF-8 바이트 수는 참고용입니다.</p>
  </section>
}
