import './reset-fixture-checkpoint'
// 실제 업무실 셸과 각 전송 어댑터에 같은 학교·교사의 합성 RPC/HTTP만 제공한다.
import React from 'react'
import {createRoot} from 'react-dom/client'
import {ConnectedWorkspace} from '../../apps/workhub/src/app/ConnectedWorkspace'
import {ContractError} from '../../apps/workhub/src/contracts'
import {ASSISTANT_ROUTING} from '../../apps/workhub/src/assistant/contracts'
import {createMemoryAdapter} from '../../apps/workhub/src/preview/memory-adapter'
import {fixtureData,relationLabels} from '../../apps/workhub/src/preview/fixtures'
import {createWorkflowStore} from '../../apps/workhub/src/workflows/store'

const w=window as any,copy=structuredClone,now=()=>new Date().toISOString()
const offset=(day:string,n:number)=>new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10)
const data=copy(fixtureData)
data.basisDate=offset(now().slice(0,10),3)
data.memberships.forEach(m=>{m.validFrom='2020-01-01';m.validThrough='2099-12-31'})
const sampleTeacher=data.memberships.find(person=>person.id==='gaon-seojin')!
for(const id of ['gaon-peer-a-111111','gaon-peer-b-111111']){
 data.memberships.push({...copy(sampleTeacher),id,userId:'fixture-'+id,name:'이한결'})
}
const calendar=createMemoryAdapter(data,0),tasks=createWorkflowStore({members:data.memberships,date:data.basisDate,files:{
 check(refs){if(refs.length)throw Error('메시지 초안에 첨부가 포함됐습니다')},
 async stage(){throw Error('합성 수합에 파일을 올릴 수 없습니다')},
 async read(){throw Error('합성 수합에서 파일을 읽을 수 없습니다')},
 discardStaged(){},reset(){},
}})
const ctx={...calendar.info(),schoolLabels:Object.fromEntries(data.schools.map(s=>[s.id,relationLabels])),relationLabels}
const identity={userId:'fixture-soyeon',approved:true,profile:{id:'fixture-soyeon',name:'합성 교사',email:'test@example.invalid',role:'superadmin',extra_permissions:[],department_id:null,is_active:true}}
const primary=ctx.memberships.find(m=>m.id==='gaon-soyeon')!
const actor=(id:string)=>{const m=ctx.memberships.find(m=>m.id===id);if(!m)throw Error('unknown synthetic member');return m}
const envelope=(member:any,contract:string,value:any)=>({contract,schoolId:member.schoolId,memberId:member.id,data:copy(value)})
const messaging=(member:any,value:any)=>({contractVersion:1,schoolId:member.schoolId,memberId:member.id,userId:identity.userId,ok:true,data:copy(value)})
const recipient=(member:any)=>({memberId:member.id==='gaon-soyeon'?'gaon-minjun':'nuri-doyun',schoolId:member.schoolId,name:member.id==='gaon-soyeon'?'이민준':'정도윤',department:'교무부',version:1})
const thread=(member:any,id:string)=>({id,schoolId:member.schoolId,kind:'direct',title:id==='home-thread'?'홈에서 선택한 정확한 대화':id==='sent-thread'?'방금 보낸 정확한 대화':'목록의 다른 대화',participants:[{memberId:member.id,schoolId:member.schoolId,name:member.name,department:'',version:1},recipient(member)],version:1,latestSequence:2,readSequence:0,unreadCount:1,updatedAt:now(),canSend:true})
const message=(member:any,id:string)=>({id:'message-'+id,schoolId:member.schoolId,threadId:id,senderMemberId:recipient(member).memberId,senderName:recipient(member).name,sequence:2,body:id==='home-thread'?(w.cross.workText??'가온 홈 원본 내용'):id==='sent-thread'?'검토 후 한 번 보낸 AI 초안':'목록의 다른 대화 내용',createdAt:id==='home-thread'&&w.cross.sentAt||now(),attachments:[]})
const span=(day:string,hour:number)=>({startsAt:day+'T'+String(hour).padStart(2,'0')+':00:00.000Z',endsAt:day+'T'+String(hour).padStart(2,'0')+':45:00.000Z'})
const lesson=(member:any,day:string)=>({id:member.id+'-'+day,version:1,label:day+' '+member.name+' 원본 수업',time:span(day,0),teachers:[{id:member.id,name:member.name}],groupNames:['1학년 1반'],roomNames:['1반 교실'],state:'scheduled',canRequest:true,allowedTargets:[span(day,0),span(day,1)]})
const anchors=[0,1].map(n=>({id:`Contents/section0.xml:p00000${n}`,section:'Contents/section0.xml',paragraph:n,sourceText:'원문',sourceHash:'a'.repeat(64),cell:null}))
const mapping={profile:'explicit_paragraph_v1',templateSha256:'b'.repeat(64),questions:anchors.map((a,n)=>({id:`q${n}`,label:n?'참여 인원':'참여 계획',kind:n?'number':'longtext',required:true,maxLength:n?10:200,options:[],anchorId:a.id,sourceText:a.sourceText,sourceHash:a.sourceHash}))}
const template={id:'guided-template',schoolId:primary.schoolId,ownerMemberId:'gaon-minjun',title:'학교 행사 참여 원본 양식',version:2,state:'published',inspection:{profile:'explicit_paragraph_v1',templateSha256:'b'.repeat(64),anchors,unsupportedParagraphs:0},mapping,collectionRequestId:'collection-source',canManage:false}
let response={id:'guided-response',templateId:template.id,templateVersion:2,schoolId:primary.schoolId,ownerMemberId:primary.id,version:3,answers:{q0:'저장된 계획',q1:'3'},preview:false,artifact:null}
const receipts=new Map<string,any>(),aiThreads=new Map<string,any>()
w.cross={calls:[],writes:[],aiCalls:[],storageCalls:[],collectionUnavailable:false,unknownMessage:false,unknownGuided:false,unknownTask:false,appliedTasks:0,createdTaskId:null,holdMessage:false,releaseMessage:null,heldSettled:false,appliedMessages:0,appliedGuided:0,basisDate:data.basisDate}
w.cross.seedRepeat=()=>{
 w.cross.seedReminder()
 const old=tasks.createTask(primary.id,{title:'연수 안내 정리',notes:'자료 목록 대조',dueDate:offset(data.basisDate,-3)},'repeat-task')
 const closed=tasks.setTaskStatus(primary.id,old.id,'done',old.version,'repeat-done')
 w.cross.changeRepeat=()=>tasks.setTaskStatus(primary.id,old.id,'todo',closed.version,'repeat-open')
}
w.cross.seedUpcoming=async()=>{
 tasks.createTask(primary.id,{title:'체험학습 안전 점검',notes:'',dueDate:offset(data.basisDate,2)},'upcoming-task')
 const day=offset(data.basisDate,4)
 await calendar.save('gaon-minjun',{draft:{title:'2학년 현장체험학습',description:'',location:'',startDate:day,endDate:day,allDay:true,startTime:'',endTime:'',visibility:'school',audience:{all:false,groups:[{departmentIds:[],gradeIds:['2'],subjectIds:[]}],includeMemberIds:[],excludeMemberIds:[]}},idempotencyKey:'upcoming-event'})
}
w.cross.seedReminder=()=>{
 w.cross.reminder=true
 w.cross.workText='합성 안내 시험'
 const request=tasks.createCollection(primary.id,{title:'행사 자료',instructions:'학년 행사 자료 제출',dueDate:offset(data.basisDate,2),reviewMode:'none',reviewerMemberId:'',textLabel:'제출 내용',textRequired:true,numberLabel:'수량',numberRequired:true,units:['gaon-minjun','gaon-seojin','gaon-soyeon'].map((id,i)=>({label:'학급 '+(i+1),responsibleMemberId:id,contributorMemberIds:[]}))},'reminder-create')
 w.cross.reminderRequest=tasks.publishCollection(primary.id,request.id,request.version,'reminder-publish')
}
w.cross.assistantHttp=async(payload:any)=>{
 const member=actor(payload.memberId)
 if(payload.action==='readiness')return envelope(member,'assistant.v1',w.cross.budgetExhausted?{available:false,reason:'budget_exhausted'}:{available:true})
 if(payload.action!=='ask')throw Error('unexpected synthetic AI action '+payload.action)
 w.cross.aiCalls.push(copy(payload))
 const input=payload.input,prior=aiThreads.get(member.id)
 const proposal=input.intent==='personal_assistant'?{id:'task-proposal-'+payload.requestKey,version:1,kind:'create_personal_task',input:{title:'제출 자료 확인',notes:'확인한 개인 할 일 원본',dueDate:data.basisDate},status:'pending',resourceId:null}:null
 if(prior?.exchanges.some((e:any)=>e.requestKey===payload.requestKey))return envelope(member,'assistant.v1',{state:'completed',requestKey:payload.requestKey,thread:prior})
 const result={id:input.threadId??'assistant-'+member.id,mode:input.mode,version:input.expectedVersion+1,title:'같은 학교의 작성 도움',exchanges:[...(prior?.exchanges??[]),{id:'answer-'+payload.requestKey,requestKey:payload.requestKey,intent:input.intent,prompt:input.prompt,segments:[{text:input.intent==='guided_collection'?'AI가 제안한 참여 계획':'검토 후 한 번 보낸 AI 초안',citations:[]}],proposal,createdAt:now(),studentContext:null,...(input.quality?{execution:{quality:input.quality,model:ASSISTANT_ROUTING.models[input.quality as 'quick'|'review'].id,reviewOf:input.reviewOf}}:{})}],nextCursor:null}
 aiThreads.set(member.id,result)
 return envelope(member,'assistant.v1',{state:'completed',requestKey:payload.requestKey,thread:result})
}
const connection:any={getIdentity:async()=>({...copy(identity),approved:!w.cross.approvalRevoked}),
 loadContext:async()=>{
  if(w.cross.failContext)throw new ContractError('QUERY_FAILED','합성 학교 연결을 일시적으로 확인하지 못했습니다.')
  return copy(ctx)
 },info:()=>copy(ctx),subscribeIdentity:()=>()=>{},subscribeInvalidation:()=>()=>{},checkReadiness:async()=>({stage:'ready',code:'READY',checkedAt:now(),readySchoolCount:2}),rpcVerified:async(name:string,args:any)=>{
 const member=actor(args.p_member_id)
 w.cross.calls.push(copy({name,args}))
 if(/_(mutate|execute|close|render|publish|commit|save|confirm_task)$/.test(name))w.cross.writes.push(copy({name,args}))
 if(w.cross.workText && name==='workhub_calendar_save')return calendar.save(member.id,args.p_command)
 if(w.cross.workText && name==='workhub_task_mutate' && args.p_command.kind==='create'){
  const task=tasks.createTask(member.id,args.p_command.input,args.p_request_key)
  // 실제 저장 뒤 응답이 끊겨도 같은 명령의 복구가 두 번째 할 일을 만들지 않아야 한다.
  w.cross.createdTaskCount=tasks.listTasks(member.id).filter(item=>item.title===task.title).length
  if(w.cross.dropCreateReceipt){w.cross.dropCreateReceipt=false;throw Error('합성 할 일 저장 응답 유실')}
  return task
 }
 if(w.cross.eventKit && name.startsWith('workhub_knowledge_')){
  const current={id:'event-guide',version:3,title:'현장체험학습 운영 지침',kind:'regulation',status:'published',locator:'학교 안내서 3쪽',
    body:'필수 제출 서류: 학부모 동의서, 안전교육 확인서\n준비물: 필기구, 물',effectiveFrom:'2026-03-01',effectiveThrough:'2027-02-28',
    updatedAt:'2026-10-19T00:00:00Z',schoolId:member.schoolId,authorMemberId:member.id}
  const other={...current,version:1,id:'event-rain',title:'현장체험학습 준비 안내',kind:'school_guide',body:'우천 시 준비물: 우산'}
  if(w.cross.eventKit==='compare'){
   current.body='제4조(제출 서류) 학부모 동의서는 행사 7일 전까지 반드시 제출해야 한다.\n필수 제출 서류: 안전교육 확인서\n제출 서류: 사전 답사 보고서\n준비물: 필기구'
   other.body='학부모 동의서는 행사 3일 전까지 제출해야 합니다.\n숙박형인 경우에만 안전교육 확인서를 제출한다.\n사전 답사 보고서는 제출을 면제한다.\n교통 안전 점검표를 행사 5일 전까지 반드시 제출한다.'
  }
  const sources=[current,other]
  if(w.cross.eventKit==='extend'){
   for(let i=0;i<5;i++)sources.push({...other,id:'extra-'+i,title:'현장체험학습 추가 지침 '+i,
    body:i===4?'학부모 동의서는 제출을 면제한다.\n교통 안전 점검표를 행사 5일 전까지 반드시 제출한다.':'참고 안내'})
  }
  const prior={...current,version:2,body:'필수 제출 서류: 활동 보고서'}
  if(name==='workhub_knowledge_list')return envelope(member,'knowledge.v1',{items:sources,nextCursor:null,canManage:true})
  if(name==='workhub_knowledge_history')return envelope(member,'knowledge.v1',{sourceId:current.id,authorMemberId:member.id,items:[{version:2,status:'published',title:prior.title,isCurrent:false,recordedAt:prior.updatedAt}],nextBeforeVersion:null,canManage:true})
  if(name==='workhub_knowledge_get'){
   if(w.cross.eventKit==='denied' && args.p_source_id===other.id)throw Error('합성 자료 확인 실패')
   const found=[...sources,prior].find(item=>item.id===args.p_source_id && item.version===args.p_source_version)
   if(!found)throw Error('원본 확인')
   return envelope(member,'knowledge.v1',{source:found,isCurrent:found!==prior && !(w.cross.eventKit==='changed' && found.id===current.id),canManage:true})
  }
 }
 if(w.cross.goalLookup && name==='workhub_knowledge_list'){
  const source={id:'goal-source',schoolId:member.schoolId,authorMemberId:member.id,version:2,status:'published',
    title:'현장체험학습 운영 지침',body:'현장체험학습 합성 자료',kind:'school_guide',locator:'학교 안내서 3쪽',
    effectiveFrom:'2026-03-01',effectiveThrough:'2027-02-28',updatedAt:'2026-10-19T00:00:00Z'}
  return envelope(member,'knowledge.v1',{items:w.cross.goalLookup==='found'&&args.p_query==='현장체험학습'?[source]:[],nextCursor:null,canManage:true})
 }
 if(name==='workhub_event_links'){
  if(args.p_change!==null){w.cross.writes.push(copy({name,args}));throw Error('합성 조회 중 연결 변경 요청')}
  const event=await calendar.get(member.id,args.p_event_id)
  if(event.version!==args.p_version||event.schoolId!==member.schoolId)throw Error('합성 행사 또는 소속 불일치')
  return {schoolId:member.schoolId,memberId:member.id,eventId:event.id,version:event.version,links:[]}
 }
 if(name==='workhub_calendar_list')return calendar.list(member.id)
 if(name==='workhub_calendar_get' && w.cross.revisedMeeting){
  const item=await calendar.get(member.id,args.p_event_id)
  return {...item,version:item.version+1}
 }
 if(name==='workhub_calendar_get')return calendar.get(member.id,args.p_event_id)
 if(name==='workhub_task_list')return tasks.listTasks(member.id).filter(t=>t.id!==w.cross.createdTaskId)
 if(name==='workhub_task_get'){const task=tasks.listTasks(member.id).find(t=>t.id===args.p_task_id);if(!task)throw new ContractError('FORBIDDEN','합성 원본을 읽을 수 없습니다');return task}
 if(name==='workhub_home_overview')return envelope(member,'home.v1',{asOf:now(),items:member.id===primary.id?[{id:'home-message',kind:'message',title:'확인할 원본 메시지',dueDate:null,sourceId:'home-thread',priority:'normal',label:'안 읽은 메시지 1개'}]:[],counts:{collection:0,supplement:0,message:member.id===primary.id?1:0,student_followup:0,cooperation:0},unavailable:[]})
 if(name==='workhub_collection_document_readiness'||name==='workhub_collection_basic_readiness'||name==='workhub_collection_list'){
  if(name==='workhub_collection_list' && w.cross.denyCollectionList)throw new ContractError('FORBIDDEN','합성 수합 목록 접근 거절')
  const policy={extensions:['hwpx'],maxFileBytes:1048576,maxFiles:3}
  const ready=w.cross.collectionUnavailable?{available:false,reason:'storage_missing',policy:null}:{available:true,reason:'ready',policy}
  return {contractVersion:1,schoolId:member.schoolId,memberId:member.id,data:name==='workhub_collection_list'?{items:tasks.listCollections(member.id),nextCursor:null}:ready}
 }
 if(w.cross.workText && name==='workhub_collection_mutate' && ['create','publish'].includes(args.p_command.kind)){
  const r=args.p_command.kind==='publish' ? tasks.publishCollection(member.id,args.p_command.requestId,args.p_command.expectedVersion,args.p_request_key)
   : tasks.createCollection(member.id,args.p_command.input,args.p_request_key)
  return {contractVersion:1,schoolId:member.schoolId,memberId:member.id,data:{
   requestId:r.id,resourceId:r.id,resourceVersion:r.version,recordedAt:now(),requestKey:args.p_request_key}}
 }
 if(w.cross.workText && name==='workhub_collection_get'){
  const request=tasks.getCollection(member.id,args.p_request_id)
  return {contractVersion:1,schoolId:member.schoolId,memberId:member.id,data:{
   request,units:tasks.listUnits(member.id,request.id),submissions:[],reviews:[],supplements:[],withdrawals:[]}}
 }
 if(w.cross.reminder && name==='workhub_collection_operations_get'){
  const r=w.cross.reminderRequest
  const units=tasks.listUnits(member.id,r.id).map(u=>({id:u.id,label:u.label,responsibleMemberId:u.responsibleMemberId,version:u.version,state:w.cross.justSubmitted&&u.responsibleMemberId==='gaon-seojin'?'submitted':'missing'}))
  const submitted=units.filter(u=>u.state==='submitted').length
  return envelope(member,'collection-operations.v1',{requestId:r.id,version:1,phase:'open',dueDate:r.dueDate,canManage:true,units,totals:{total:units.length,missing:units.length-submitted,submitted,accepted:0,changesRequested:0}})
 }
 if(name==='workhub_messaging_readiness')return messaging(member,{available:true,reason:'ready',limits:{bodyCharacters:2000,titleCharacters:100,recipients:50},attachments:'not_configured'})
 if(name==='workhub_message_threads')return messaging(member,{items:[thread(member,'other-thread')],nextCursor:null})
 if(name==='workhub_message_recipients'){
  const search=(args.p_query??'').trim()
  if(w.cross.denyRecipientSearch && search)throw new ContractError('FORBIDDEN','합성 명부 조회 거절')
  const people=[recipient(member)]
  if(w.cross.reminder && !w.cross.removedRecipient)people.push({...recipient(member),memberId:'gaon-seojin',name:'김서진',department:'연구부'})
  if(w.cross.namesake && member.schoolId===primary.schoolId)people.push({...recipient(member),memberId:'gaon-minjun-alt',department:'연구부',version:w.cross.namesakeVersion??1})
  return messaging(member,{items:people.filter(person=>(person.name+' '+person.department).includes(search)),nextCursor:null})
 }
 if(name==='workhub_message_get'){
  const item=message(member,args.p_thread_id)
  if(args.p_thread_id==='sent-thread'&&w.cross.sentBody)item.body=w.cross.sentBody
  const result=messaging(member,{thread:thread(member,args.p_thread_id),items:[item],nextCursor:null})
  if(w.cross.holdMessage&&args.p_thread_id==='home-thread'){await new Promise(resolve=>w.cross.releaseMessage=resolve);w.cross.heldSettled=true}
  return result
 }
 if(name==='workhub_message_mutate'){
  const key=member.id+':'+args.p_request_key,c=args.p_command
  if(receipts.has(key))return messaging(member,receipts.get(key))
  if(args.p_replay_only)return {contractVersion:1,schoolId:member.schoolId,memberId:member.id,userId:identity.userId,ok:false,error:{code:'NOT_FOUND'}}
  const result={requestKey:args.p_request_key,kind:c.kind,recordedAt:now(),deliveries:c.kind==='start'?[{threadId:'sent-thread',messageId:'sent-message',recipientMemberIds:c.recipients.map((r:any)=>r.memberId),sequence:1}]:[],threadId:c.kind==='read_thread'?c.threadId:null,throughSequence:c.kind==='read_thread'?c.throughSequence:null,noticeId:null,version:null}
  if(w.cross.reminder && c.kind==='start' && c.mode==='individual')result.deliveries=c.recipients.map((person:any,i:number)=>({threadId:'reminder-'+i,messageId:'sent-'+i,recipientMemberIds:[person.memberId],sequence:1}))
  receipts.set(key,result);w.cross.appliedMessages++
  if(w.cross.workText&&c.kind==='start')w.cross.sentBody=c.body
  w.cross.messageReceipt={key,result:copy(result)}
  if(w.cross.unknownMessage){w.cross.unknownMessage=false;throw Error('synthetic lost message receipt')}
  return messaging(member,result)
 }
 if(name==='workhub_inbox_list')return messaging(member,{items:[{id:'notice-distinct-id',schoolId:member.schoolId,ownerMemberId:member.id,title:'정확한 시간표 변경 알림',body:'원본 요청을 확인하세요.',createdAt:now(),readAt:null,version:1,source:{module:'timetable',id:'notice-source-key'}}],nextCursor:null})
 if(name==='workhub_timetable_interventions_resolve')return envelope(member,'timetable-interventions.v1',{kind:'exchange',requestId:'request-24',schoolDayChangeId:null,date:data.basisDate,lessonId:null})
 if(name.startsWith('workhub_timetable_interventions_'))throw {code:'PGRST202'}
 if(name==='workhub_timetable_operations_readiness')return envelope(member,'timetable-operations.v1',{available:true})
 if(name==='workhub_timetable_operations_get'){
  const lessons=[];for(let date=args.p_from;date<args.p_until;date=offset(date,1))lessons.push(lesson(member,date))
  const before=lesson(member,data.basisDate),createdAt=new Date(Date.now()-60000).toISOString()
  const requests=Array.from({length:25},(_,i)=>({id:'request-'+String(i).padStart(2,'0'),version:1,proposalHash:'a'.repeat(64),state:'awaiting_approval',kind:'move',requester:{id:member.id,name:member.name},requesterIsViewer:true,createdAt,expiresAt:new Date(Date.now()+600000).toISOString(),reason:'정확한 변경 요청 '+i,changes:[{before,after:{...copy(before),version:2,time:span(data.basisDate,1)}}],participants:[{id:member.id,name:member.name,response:'accepted',respondedAt:createdAt}],actions:['withdraw']}))
  return envelope(member,'timetable-operations.v1',{asOf:now(),timeZone:'Asia/Seoul',from:args.p_from,until:args.p_until,canPublish:false,canRequest:true,drafts:[],lessons,requests,publications:[]})
 }
 if(name==='workhub_timetable_operations_references')return envelope(member,'timetable-operations.next.v1',{asOf:args.p_source_as_of,from:args.p_from,until:args.p_until,lessons:Array.from({length:(Date.parse(args.p_until)-Date.parse(args.p_from))/86400000},(_,i)=>({lessonId:member.id+'-'+offset(args.p_from,i),version:1,groups:[{id:'class-'+member.id,name:'1학년 1반'}],rooms:[{id:'room-'+member.id,name:'1반 교실'}]}))})
 if(name==='workhub_document_list')return envelope(member,'documents.v1',{items:[],nextCursor:null,canShare:false})
 if(name==='workhub_template_list')return envelope(member,'guided.v1',{items:member.id===primary.id?[template]:[],nextCursor:null,canCreate:false})
 if(name==='workhub_template_get')return envelope(member,'guided.v1',{template,response})
 if(name==='workhub_template_mutate'||name==='workhub_template_request_get'){
  const key=member.id+':'+args.p_request_key
  if(receipts.has(key))return envelope(member,'guided.v1',receipts.get(key))
  response={...response,version:response.version+1,answers:copy(args.p_command.answers)}
  const result={requestKey:args.p_request_key,templateId:template.id,templateVersion:2,responseId:response.id,responseVersion:response.version}
  receipts.set(key,result);w.cross.appliedGuided++
  if(w.cross.unknownGuided){w.cross.unknownGuided=false;throw Error('synthetic lost guided receipt')}
  return envelope(member,'guided.v1',result)
 }
 if(name==='workhub_ai_confirm_task'){
  const key=member.id+':task:'+args.p_request_key,input=args.p_input
  if(receipts.has(key))return envelope(member,'assistant.v1',receipts.get(key))
  const current=aiThreads.get(member.id),proposal=current?.exchanges.find((e:any)=>e.proposal?.id===input.proposalId)?.proposal
  if(!proposal||current.id!==input.threadId||proposal.version!==input.expectedVersion)throw new ContractError('CONFLICT','합성 제안 충돌')
  const task=tasks.createTask(member.id,input.input,args.p_request_key)
  const result={requestKey:args.p_request_key,proposalId:proposal.id,proposalVersion:proposal.version+1,taskId:task.id,taskVersion:task.version,threadVersion:current.version+1}
  aiThreads.set(member.id,{...current,version:result.threadVersion,exchanges:current.exchanges.map((e:any)=>e.proposal?.id===proposal.id?{...e,proposal:{...e.proposal,status:'applied',version:result.proposalVersion,resourceId:task.id}}:e)})
  receipts.set(key,result);w.cross.appliedTasks++;w.cross.createdTaskId=task.id
  if(w.cross.unknownTask){w.cross.unknownTask=false;throw Error('synthetic lost task receipt')}
  return envelope(member,'assistant.v1',result)
 }
 if(name==='workhub_ai_policy_threads_list')return envelope(member,'assistant.v1',{items:[],nextCursor:null})
 if(name==='workhub_ai_policy_thread_get')return envelope(member,'assistant.v1',aiThreads.get(member.id))
 throw new ContractError('QUERY_FAILED','이 선택 기능은 교차 모듈 합성 시험에 포함하지 않습니다')
}}
tasks.createTask(primary.id,{title:'제출 자료 확인',notes:'같은 제목의 다른 기존 업무',dueDate:data.basisDate},'seed-other-task')
createRoot(document.getElementById('root')!).render(<React.StrictMode><ConnectedWorkspace expectedUserId={identity.userId} legacyHomeHref='/legacy' connection={connection}/></React.StrictMode>)
