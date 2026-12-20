import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {TimetableOperationsPanel} from '../../apps/workhub/src/timetable/TimetableOperationsWorkspace'
import {createTimetableOperationsServer,operationCommandHash} from '../../apps/workhub/src/timetable/operations-server'
import {createTimetableOperationsExtensions} from '../../apps/workhub/src/timetable/operations-next-server'
import {EditDraftsProvider,createEditDrafts} from '../../apps/workhub/src/app/edit-drafts'
import {PendingRequestsProvider,createPendingRequests,recoveryScope} from '../../apps/workhub/src/app/pending-requests'
import baseStyles from '../../apps/workhub/src/timetable/timetable.css?inline'
const w:any=window, copy=(v:any)=>structuredClone(v), now=()=>new Date().toISOString()
const date=new Date().toISOString().slice(0,10), future=new Date(Date.parse(date)+3*86400000).toISOString().slice(0,10)
const span=(hour:number)=>({startsAt:future+'T'+String(hour).padStart(2,'0')+':00:00.000Z',endsAt:future+'T'+String(hour).padStart(2,'0')+':45:00.000Z'})
const a={id:'m',name:'내 교사'},b={id:'other',name:'상대 교사'}
const member={id:'m',schoolId:'s',userId:'u',name:'내 교사',role:'teacher',active:true,validFrom:'2026-01-01',validThrough:'2099-12-31',departmentIds:[],gradeIds:[],subjectIds:[]}
w.member=member;w.calls=[];w.receipts={};w.previews={};w.actualWrites=0;w.drafts=createEditDrafts();w.pending=createPendingRequests()
w.memberScope=()=>recoveryScope(member)
const makeLesson=(id:string,teacher:any,hour:number,canRequest:boolean)=>({id,version:1,label:id==='one'?'국어 수업':'과학 수업',time:span(hour),teachers:[teacher],groupNames:['1학년 1반'],roomNames:['1반 교실'],state:'scheduled',canRequest,allowedTargets:[span(0),span(1),span(2)]})
w.view={asOf:now(),timeZone:'Asia/Seoul',from:date,until:new Date(Date.parse(date)+28*86400000).toISOString().slice(0,10),canPublish:false,canRequest:true,drafts:[],lessons:[makeLesson('one',a,0,true),makeLesson('two',b,1,false)],requests:[],publications:[]}
w.originalLessons=copy(w.view.lessons);w.future=future
const envelope=(data:any)=>({contract:'timetable-operations.v1',schoolId:'s',memberId:member.id,data}), failure=(code:string)=>({contract:'timetable-operations.v1',schoolId:'s',memberId:member.id,error:{code}})
function proposal(input:any){
  const otherIds=input.kind==='chain'?input.others.map((r:any)=>r.lessonId):input.kind==='swap'?[input.otherLessonId]:[]
  const order=[input.lessonId,...otherIds].map(id=>copy(w.view.lessons.find((lesson:any)=>lesson.id===id)))
  const changes=order.map((before,index)=>({before,after:{...copy(before),version:before.version+1,time:copy(input.kind==='move'?input.target:order[(index+1)%order.length].time)}}))
  const people=[...new Map(changes.flatMap(c=>c.before.teachers).map((t:any)=>[t.id,t])).values()]
  return {previewId:'preview-'+(Object.keys(w.previews).length+1),previewHash:'a'.repeat(64),createdAt:now(),expiresAt:new Date(Date.now()+600000).toISOString(),input:copy(input),complete:true,changes,participants:people,blockers:w.blocked?[{code:'RESOURCE_BUSY',message:'학교 행사와 시간이 겹칩니다.',lessonIds:['one']}]:[]}
}
// 맞교환은 불가능하고 각 교시가 다음 자리로만 이동할 수 있는 합성 시간표다.
const chainTeachers=[a,b,{id:'teacher3',name:'수학 교사'},{id:'teacher4',name:'영어 교사'}]
w.setupChain=(count:number)=>{
  const lessons=chainTeachers.slice(0,count).map((teacher,i)=>({
    ...makeLesson(['one','two','three','four'][i],teacher,i,i===0),label:['국어','과학','수학','영어'][i]+' 수업',
    version:i*2+3,allowedTargets:[span((i+1)%count)],
  }))
  w.view.lessons=lessons;w.originalLessons=copy(lessons)
  w.refresh?.()
}
// 같은 요청을 다른 교사와 별도 승인 담당자의 조회 권한으로 차례로 연다.
w.viewAs=(id:string)=>{
  w.root.unmount()
  const person=chainTeachers.find(t=>t.id===id)??{id:'manager',name:'승인 담당자'}
  Object.assign(member,person,{userId:'user-'+id})
  w.view.canPublish=id==='manager'
  for(const r of w.view.requests){
    r.requesterIsViewer=r.requester.id===id
    r.actions=r.requesterIsViewer?['withdraw']:r.state==='awaiting_consent'&&r.participants.some((t:any)=>t.id===id&&t.response==='pending')?['accept','reject']
      :r.state==='awaiting_approval'&&w.view.canPublish?['approve','rejectApproval']:[]
  }
  w.initialExchangeDraft=undefined;w.initialOperationTab='exchange';w.mount()
}
function submittedRequest(p:any,entityId:string,version:number,status:string){
  const createdAt=now(),changes=copy(p.changes)
  if(p.input.kind==='chain')for(const change of changes){change.before.canRequest=false;change.after.canRequest=false}
  return {id:entityId,version,proposalHash:p.previewHash,state:status,kind:p.input.kind,requester:a,requesterIsViewer:true,createdAt,
    expiresAt:p.input.kind==='chain'?changes.map((c:any)=>c.before.time.startsAt).sort()[0]:p.expiresAt,reason:p.input.reason,changes,
    participants:p.participants.map((t:any)=>({...t,response:t.id===member.id?'accepted':'pending',respondedAt:t.id===member.id?createdAt:null})),actions:['withdraw']}
}
w.addRequest=(kind='incoming')=>{const input={kind:'swap',lessonId:'one',expectedVersion:1,otherLessonId:'two',otherExpectedVersion:1,reason:'연수에 따른 수업 교환'},p=proposal(input),createdAt=new Date(Date.now()-60000).toISOString(),answered=new Date(Date.now()-30000).toISOString();w.view.requests=[{id:'request-existing',version:1,proposalHash:'a'.repeat(64),state:kind==='incoming'?'awaiting_consent':'awaiting_approval',kind:'swap',requester:kind==='own'?a:b,requesterIsViewer:kind==='own',createdAt,expiresAt:new Date(Date.now()+600000).toISOString(),reason:input.reason,changes:p.changes,participants:p.participants.map((t:any)=>({...t,response:kind==='incoming'&&t.id===member.id?'pending':'accepted',respondedAt:kind==='incoming'&&t.id===member.id?null:answered})),actions:kind==='incoming'?['accept','reject']:kind==='own'?['withdraw']:['approve','rejectApproval']}];w.refresh()}
const connection:any={info:()=>({memberships:[member],schools:[{id:'s'}],basisDate:date}),getIdentity:async()=>({userId:member.userId,approved:true}),rpcVerified:async(name:string,args:any)=>{w.calls.push({name,args:copy(args)});if(w.enableNext&&name==='workhub_timetable_operations_references'){if(w.failReferences)throw {code:'QUERY_FAILED'};return {contract:'timetable-operations.next.v1',schoolId:'s',memberId:'m',data:{asOf:args.p_source_as_of,from:args.p_from,until:args.p_until,lessons:w.view.lessons.map((l:any,i:number)=>({lessonId:l.id,version:l.version,groups:[{id:'group-'+i,name:l.groupNames[0]}],rooms:[{id:'room',name:l.roomNames[0]}]}))}}}
if(w.enableNext&&name==='workhub_timetable_operations_recommend'){if(w.failRecommendation)return {contract:'timetable-operations.next.v1',schoolId:'s',memberId:'m',error:{code:'NOT_READY'}};const input={kind:'swap',lessonId:'one',expectedVersion:1,otherLessonId:'two',otherExpectedVersion:1,reason:args.p_input.reason};const data={input:copy(args.p_input),sourceAsOf:args.p_source_as_of,coverage:{from:args.p_input.from,until:args.p_input.until,complete:true},status:'candidates',explanations:[],candidates:[{id:'suggestion',explanation:'두 수업만 바꾸는 후보입니다.',input,preview:proposal(input)}]};if(w.delayRecommend)await new Promise(resolve=>w.releaseRecommend=resolve);return {contract:'timetable-operations.next.v1',schoolId:'s',memberId:'m',data}}
if(w.enableNext&&name==='workhub_timetable_operations_school_day_preview')return {contract:'timetable-operations.next.v1',schoolId:'s',memberId:'m',data:{input:copy(args.p_input),sourceAsOf:args.p_source_as_of,previewId:'day',previewHash:'a'.repeat(64),expiresAt:new Date(Date.now()+600000).toISOString(),complete:true,affectedLessons:w.view.lessons.filter((l:any,i:number)=>l.time.startsAt.startsWith(args.p_input.date)&&args.p_input.groupIds.includes('group-'+i)).map((l:any)=>({lessonId:l.id,version:l.version})),blockers:[],pendingRequests:0,changesActualSchedule:false}};
if(name.endsWith('_readiness'))return envelope({available:true})
if(name.endsWith('_get')){
  if(w.holdNextRead){w.holdNextRead=false;await new Promise<void>(resolve=>{w.releaseRead=()=>{delete w.releaseRead;resolve()}})}
  if(w.failRead)throw {code:'QUERY_FAILED'}
  const view=copy(w.view)
  if(w.initialOperationTab==='exchange')for(const lesson of view.lessons)lesson.canRequest=lesson.teachers[0].id===member.id
  return envelope({...view,asOf:now(),from:args.p_from,until:args.p_until})
}
if(name.endsWith('_exchange_preview')){
  if(w.chainUnavailable&&args.p_input.kind==='chain')return failure('NOT_READY')
  const p=proposal(args.p_input)
  w.previews[p.previewId]=copy(p)
  if(w.delayPreview)await new Promise(resolve=>w.releasePreview=resolve)
  return envelope(p)
}
if(name.endsWith('_execute')){
  if(w.holdNextExecute){w.holdNextExecute=false;await new Promise<void>(resolve=>{w.releaseExecute=()=>{delete w.releaseExecute;resolve()}})}
  const c=args.p_command,key=args.p_request_key
  if(args.p_recover_only){if(w.recoverDenied)return failure('FORBIDDEN');return w.receipts[key]?envelope(w.receipts[key]):failure('NOT_FOUND')}
  if(!w.receipts[key]){
    let entityId,version,status,changedLessons=[]
    if(c.kind==='submit'){
      const p=w.previews[c.preview.previewId]
      entityId='request-'+(++w.actualWrites);version=1
      status=p.participants.every((t:any)=>t.id===member.id)?'awaiting_approval':'awaiting_consent'
      w.view.requests.push(submittedRequest(p,entityId,version,status))
    }else if(c.kind==='action'){
      const r=w.view.requests.find((r:any)=>r.id===c.requestId)
      if(!r||r.version!==c.expectedVersion||r.proposalHash!==c.proposalHash)return failure('CONFLICT')
      if(!r.actions.includes(c.action))return failure('FORBIDDEN')
      w.actualWrites++;entityId=r.id;version=++r.version
      if(c.action==='accept'||c.action==='reject'){
        const teacher=r.participants.find((p:any)=>p.id===member.id)
        teacher.response=c.action==='accept'?'accepted':'rejected';teacher.respondedAt=now()
        status=c.action==='reject'?'rejected':r.participants.every((p:any)=>p.response==='accepted')?'awaiting_approval':'awaiting_consent'
      }else if(c.action==='approve'){
        status='applied'
        w.view.lessons=w.view.lessons.map((l:any)=>copy(r.changes.find((change:any)=>change.after.id===l.id)?.after??l))
        changedLessons=r.changes.map((c:any)=>({id:c.after.id,version:c.after.version}))
      }else status=c.action==='withdraw'?'withdrawn':'rejected'
      r.state=status;r.actions=[];delete r.canSelfApprove
    }else throw Error('unexpected publish')
    w.receipts[key]={requestKey:key,commandHash:await operationCommandHash(c),kind:c.kind,entityId,version,status,recordedAt:now(),changedLessons}
  }
  if(w.failOnce){w.failOnce=false;throw {code:'QUERY_FAILED'}}
  return envelope(w.receipts[key])
}
throw Error('unexpected rpc '+name)}}
function Harness(){const[revision,refresh]=useState(0),[server]=useState(()=>createTimetableOperationsServer(connection)),[extensions]=useState(()=>w.enableNext?createTimetableOperationsExtensions(connection):undefined);w.refresh=()=>refresh(x=>x+1);return <EditDraftsProvider store={w.drafts}><PendingRequestsProvider store={w.pending}><style>{baseStyles}</style><TimetableOperationsPanel exchangeOnly={w.exchangeOnly} server={server} extensions={extensions} member={member} date={date} initialDate={w.initialDate} initialOperationTab={w.initialOperationTab} initialLessonId={w.initialLessonId} initialExchangeDraft={w.initialExchangeDraft} revision={revision} onNavigationLockChange={value=>w.locked=value}/></PendingRequestsProvider></EditDraftsProvider>}
w.mount=()=>{w.root=createRoot(document.getElementById('root'));w.root.render(<Harness/>)};if(!w.deferTimetableFixture)w.mount()

// 대화 작업 공간 시험도 같은 합성 RPC와 실제 parser를 사용한다.
export {connection,member,date}
