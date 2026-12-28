// 실제 협업·일괄 가져오기 화면과 어댑터를 합성 RPC에 연결한다. 외부 서버 쓰기는 하지 않는다.
import assert from 'node:assert/strict'
import{buildSync}from'esbuild'
import{fileURLToPath}from'node:url'
import{mkdirSync,writeFileSync}from'node:fs'
import{join}from'node:path'
import{launchBrowser}from'./launch-browser.mjs'
const bundle=buildSync({stdin:{contents:`
import React,{useState}from'react';import{createRoot}from'react-dom/client';
import{CooperationWorkspace}from'./apps/workhub/src/cooperation/CooperationWorkspace';import{CalendarBatchImport}from'./apps/workhub/src/calendar/CalendarBatchImport';
import{allowedActions,nextCooperationStatus}from'./apps/workhub/src/cooperation/contracts';import{canonical,sha256}from'./apps/workhub/src/cooperation/protocol';
import{EditDraftsProvider,createEditDrafts}from'./apps/workhub/src/app/edit-drafts';import{PendingRequestsProvider,createPendingRequests,recoveryScope}from'./apps/workhub/src/app/pending-requests';
import{createCalendarBatchAdapter}from'./apps/workhub/src/calendar/batch-adapter';
import{parseImportTable,suggestImportMapping}from'./apps/workhub/src/calendar/import-table';
const now='2026-10-16T00:00:00Z',clone=structuredClone;
const member={id:'m1',schoolId:'s1',userId:'u1',name:'합성 교사 가',role:'teacher',active:true,validFrom:'2026-01-01',validThrough:'2027-12-31',departmentIds:[],gradeIds:[],subjectIds:[]},other={...member,id:'m2',userId:'u2',name:'합성 교사 나'};
const third={...member,id:'m3',userId:'u3',name:'합성 교사 다'},members=[member,other,third];
window.calls=[];window.pending=createPendingRequests();window.memory=createEditDrafts();window.saved=[];window.openedTask=null;
const env=contract=>({ok:true,contractVersion:contract,schoolId:'s1',memberId:'m1',ownerUserId:'u1'}),coenv=()=>env('cooperation.v1'),batchenv=()=>env('calendar-batch.v1');
const requests=window.requests=[{id:'r1',schoolId:'s1',version:1,senderMemberId:'m2',recipientMemberId:'m1',senderName:other.name,recipientName:member.name,title:'받은 협의 자료 요청',description:'공유할 요청 본문',dueDate:'2026-10-20',status:'requested',createdAt:now,updatedAt:now,taskLink:null},{id:'r2',schoolId:'s1',version:3,senderMemberId:'m1',recipientMemberId:'m2',senderName:member.name,recipientName:other.name,title:'보낸 실험 자료 요청',description:'확인 대기 본문',dueDate:'2026-10-21',status:'completion_requested',createdAt:now,updatedAt:now,taskLink:{taskId:'task-owned-2',ownerUserId:'u1'}}];
const histories=window.histories={r1:[{id:'h1',action:'create',actorMemberId:'m2',comment:'',version:1,recordedAt:now}],r2:[{id:'h2a',action:'create',actorMemberId:'m1',comment:'',version:1,recordedAt:now},{id:'h2b',action:'accept',actorMemberId:'m2',comment:'',version:2,recordedAt:now},{id:'h2c',action:'request_completion',actorMemberId:'m2',comment:'자료 준비 완료',version:3,recordedAt:now}]};
const receipts=new Map(),previews=new Map();let serial=10;
const baseDraft=(title,description='원본 설명')=>({title,description,location:'',startDate:'2026-10-20',endDate:'2026-10-20',allDay:true,startTime:'',endTime:'',visibility:'private',audience:{all:true,groups:[],includeMemberIds:[],excludeMemberIds:[]}});
const ledger=window.ledger=new Map(),events=window.events=[];
for(const[id,title]of[['A-dup','변경 없는 일정'],['A-update','원본 변경 일정'],['A-conflict','충돌 일정']]){const baseline=baseDraft(title);const current={...clone(baseline),id:'event-'+id,schoolId:'s1',authorMemberId:'m1',version:2,updatedAt:now};if(id==='A-conflict'){current.description='사이트에서 고친 설명';current.visibility='school';current.audience.includeMemberIds=['m2']}ledger.set(id,{baseline:clone(baseline),eventId:current.id});events.push(current)}
function transition(r,action,actor,comment){r.status=nextCooperationStatus(action);r.version++;histories[r.id].push({id:'h'+serial++,action,actorMemberId:actor,comment,version:r.version,recordedAt:now})}
const connection={info:()=>({schools:[{id:'s1',name:'합성 학교'}],memberships:members,basisDate:'2026-10-16'}),getIdentity:async()=>({userId:'u1',approved:true,profile:{id:'u1',name:member.name,email:'synthetic@example.invalid',role:'teacher',is_active:true,extra_permissions:[],department_id:null}}),rpcVerified:async(name,args)=>{window.calls.push(clone({name,args}));const key=args.p_request_key,command=args.p_command;
const reject=async(contract,code)=>({...env(contract),ok:false,code,requestKey:key,commandHash:await sha256(canonical(command)),outcome:'rejected'});
if(name==='workhub_cooperation_catalog')return {...coenv(),recipients:[{memberId:'m2',name:other.name,description:'합성 부서'}],sourceTasks:[{id:'task-own-1',title:'공유하지 않을 내 업무',version:2}],nextTaskCursor:null};
if(name==='workhub_cooperation_list'){const f=args.p_filter;return {...coenv(),items:clone(requests.filter(r=>(f.box==='received'?r.recipientMemberId:r.senderMemberId)==='m1'&&(f.status==='all'||r.status===f.status)&&(!f.query||(r.title+' '+r.description).includes(f.query)))),nextCursor:null}}
if(name==='workhub_cooperation_get'){if(window.deniedRead)return {...coenv(),ok:false,code:'FORBIDDEN'};const r=requests.find(r=>r.id===args.p_request_id);return {...coenv(),request:clone(r),history:clone(histories[r.id])}}
if(name==='workhub_cooperation_mutate'){if(window.failBeforeApply){window.failBeforeApply=false;throw Error('접수 전 연결 중단')}if(window.rejectNext){window.rejectNext=false;return reject('cooperation.v1','FORBIDDEN')}if(receipts.has(key))return {...clone(receipts.get(key)),outcome:'replayed'};let r;if(command.kind==='create'){r={id:'r'+serial++,schoolId:'s1',version:1,senderMemberId:'m1',recipientMemberId:command.recipientMemberId,senderName:member.name,recipientName:other.name,title:command.title,description:command.description,dueDate:command.dueDate,status:'requested',createdAt:now,updatedAt:now,taskLink:command.sourceTask?{taskId:command.sourceTask.id,ownerUserId:'u1'}:null};requests.push(r);histories[r.id]=[{id:'h'+serial++,action:'create',actorMemberId:'m1',comment:'',version:1,recordedAt:now}]}else{r=requests.find(r=>r.id===command.requestId);if(window.coConflict){window.coConflict=false;transition(r,'request_completion','m1','다른 창 완료 요청');transition(r,'retract_completion','m1','다른 창 철회')}if(r.version!==command.expectedVersion)return reject('cooperation.v1','CONFLICT');if(!allowedActions(r,member).includes(command.action))return reject('cooperation.v1','FORBIDDEN');transition(r,command.action,'m1',command.comment)}const result={...coenv(),requestKey:key,commandKind:command.kind,entityId:r.id,version:r.version,outcome:'applied',appliedAt:now};receipts.set(key,clone(result));if(window.failOnce){window.failOnce=false;throw Error('응답 유실')}return result}
if(name==='workhub_calendar_batch_prepare'){if(window.batchReadError==='network')throw Error('통신 오류');if(window.batchReadError)return {...batchenv(),ok:false,code:window.batchReadError};const input=args.p_input,rows=input.rows.map(r=>{const link=ledger.get(r.sourceId);const row={key:r.key,line:r.line,sourceId:r.sourceId,sourceHash:r.sourceHash,incoming:clone(r.draft),reason:'',eventId:null,expectedVersion:null,baseline:null,current:null,state:'new'};if(r.sourceId==='A-held')return {...row,state:'held',reason:'현재 권한으로 수정할 수 없는 원본입니다.'};if(!link)return row;const current=events.find(e=>e.id===link.eventId),{id,schoolId,version,authorMemberId,updatedAt,...draft}=current;return {...row,eventId:current.id,expectedVersion:current.version,baseline:clone(link.baseline),current:clone(current),state:canonical(draft)!==canonical(link.baseline)?'conflict':canonical(r.draft)===canonical(link.baseline)?'duplicate':'changed'}});const preview={...batchenv(),prepareId:'prepare-'+serial++,previewHash:await sha256(canonical(rows)),sourceKey:input.sourceKey,fileHash:input.fileHash,expiresAt:'2030-01-01T00:00:00Z',rows};previews.set(preview.prepareId,clone(preview));return preview}
if(name==='workhub_calendar_batch_commit'){if(receipts.has(key))return {...clone(receipts.get(key)),outcome:'replayed'};const preview=previews.get(command.prepareId);if(window.batchConflict){window.batchConflict=false;events.find(e=>e.id===command.selections.find(s=>s.eventId).eventId).version++}for(const s of command.selections)if(s.eventId&&events.find(e=>e.id===s.eventId).version!==s.expectedVersion)return reject('calendar-batch.v1','CONFLICT');const items=command.selections.map(s=>{const row=preview.rows.find(r=>r.key===s.key);let current=events.find(e=>e.id===s.eventId);if(current)Object.assign(current,clone(row.incoming),{version:current.version+1});else {current={...clone(row.incoming),id:'event-new-'+serial++,schoolId:'s1',authorMemberId:'m1',version:1,updatedAt:now};events.push(current)}ledger.set(row.sourceId,{baseline:clone(row.incoming),eventId:current.id});return {key:s.key,sourceId:s.sourceId,eventId:current.id,version:current.version}});const result={...batchenv(),requestKey:key,prepareId:command.prepareId,previewHash:command.previewHash,outcome:'applied',appliedAt:now,items};receipts.set(key,clone(result));if(window.failOnce){window.failOnce=false;throw Error('응답 유실')}return result}
throw Error('unexpected RPC '+name)}};
// CSV 제품 화면에는 직접 대상 선택칸이 없다. 이 회귀만 대상 조건이 있는 이전 비교 입력을 합성한다.
// 실제 어댑터의 새 prepare와 응답 검증을 통과한 결과를 실제 탭 메모리에 보관해 화면·저장 경로를 확인한다.
window.prepareAudienceReview=async(changed=false)=>{
 const baseline=baseDraft('대상 조건 일정');baseline.visibility='school';baseline.audience={all:false,groups:[],includeMemberIds:['m1','m2','m3'],excludeMemberIds:['m2','m3']};
 const event={...clone(baseline),id:'event-audience',schoolId:'s1',authorMemberId:'m1',version:7,updatedAt:now};events.push(event);ledger.set('A-audience',{baseline:clone(baseline),eventId:event.id});
 const incoming=clone(baseline);incoming.audience.includeMemberIds.reverse();incoming.audience.excludeMemberIds=changed?['m2']:['m3','m2'];
 const raw=['원본 ID,제목,시작일,설명','A-audience,대상 조건 일정,2026-10-20,원본 설명'].join(String.fromCharCode(10));
 const input={sourceKey:'audience-2026',sourceLabel:'대상 조건 원본',fileHash:await sha256(raw),omittedColumns:[],rows:[{key:'audience-row',line:2,sourceId:'A-audience',sourceHash:await sha256(canonical(incoming)),draft:incoming}]};
 window.originalAudienceInput=clone(input);window.audienceInput=input;window.audienceRaw=raw;
 const preview=await createCalendarBatchAdapter(connection).prepare(member.id,input),table=parseImportTable(raw);
 window.memory.bind(recoveryScope(member),'calendar-batch').save({raw,sourceKey:input.sourceKey,sourceLabel:input.sourceLabel,visibility:'school',table,mapping:suggestImportMapping(table.headers),omissionsConfirmed:false,preview,held:[],selected:[],confirmedConflicts:[],confirmed:false});
 window.remountBatch();return preview.rows[0].state;
};
function App(){const[revision,setRevision]=useState(0),[batchMount,setBatchMount]=useState(0),[locked,setLocked]=useState(false),[closed,setClosed]=useState(false);window.refresh=()=>setRevision(x=>x+1);window.remountBatch=()=>window.remountDelay?setTimeout(()=>setBatchMount(x=>x+1),window.remountDelay):setBatchMount(x=>x+1);return <><button disabled={locked}>다른 화면</button><EditDraftsProvider store={window.memory}><PendingRequestsProvider store={window.pending}>{closed?<p>닫기 완료</p>:location.pathname==='/batch'?<CalendarBatchImport key={batchMount} connection={connection} member={member} members={members} date="2026-10-16" revision={revision} onClose={()=>setClosed(true)} onSaved={r=>window.saved.push(r)} onNavigationLockChange={setLocked}/>:<CooperationWorkspace connection={connection} member={member} date="2026-10-16" revision={revision} onNavigationLockChange={setLocked} onOpenTask={id=>{window.openedTask=id}}/>}</PendingRequestsProvider></EditDraftsProvider></>};createRoot(document.getElementById('root')).render(<React.StrictMode><App/></React.StrictMode>);
`,resolveDir:fileURLToPath(new URL('../../',import.meta.url)),loader:'tsx'},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.env':'{}','process.env.NODE_ENV':'"development"'},logLevel:'silent'})
const browser=await launchBrowser(),context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage(),passed=[],errors=[],external=[],output=process.env.WORKHUB_QA_OUTPUT
page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));await context.route('**/*',route=>{if(!route.request().url().startsWith('http://127.0.0.1:5179/')){external.push(route.request().url());return route.abort()}return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:12px"><div id="root"></div></body></html>'})})
async function start(path='cooperation'){await page.goto('http://127.0.0.1:5179/'+path);await page.addScriptTag({content:bundle.outputFiles[0].text});await page.getByRole('heading',{name:path==='batch'?'일정 일괄 가져오기':'협업 요청',exact:true}).waitFor();if(path!=='batch')await page.getByRole('button',{name:/받은 협의 자료 요청/}).waitFor()}
async function check(name,fn,path='cooperation'){await start(path);try{await fn()}catch(e){console.error('실패 화면',await page.locator('body').innerText(),errors);throw e}passed.push(name);console.log('  ✓ '+name)}
async function openReceived(){await page.getByRole('button',{name:/받은 협의 자료 요청/}).click();await page.getByRole('button',{name:'수락',exact:true}).waitFor()}
async function applyAction(action,comment=''){await page.getByRole('button',{name:action,exact:true}).click();if(comment)await page.getByLabel('처리 내용·사유',{exact:true}).fill(comment);await page.getByLabel('현재 요청 상태와 처리 내용을 확인했습니다.',{exact:true}).check();await page.getByRole('button',{name:'확인한 처리 저장',exact:true}).click();await page.getByText('서버에 저장했습니다.',{exact:true}).waitFor()}
const csv='원본 ID,제목,시작일,설명\nA-new,새 일정,2026-10-20,새 설명\nA-dup,변경 없는 일정,2026-10-20,원본 설명\nA-update,원본 변경 일정,2026-10-20,바꾼 원본 설명\nA-conflict,충돌 일정,2026-10-20,새 충돌 원본\nA-held,접근 제한 일정,2026-10-20,내용'
async function prepareCsv(raw=csv){await page.getByLabel('원본 묶음 ID',{exact:true}).fill('annual-2026');await page.getByLabel('원본 묶음 이름',{exact:true}).fill('연간 계획');await page.getByLabel('원본 표 붙여넣기',{exact:true}).fill(raw);await page.getByRole('button',{name:'열 연결 확인',exact:true}).click();await page.getByRole('button',{name:'서버 원본과 비교',exact:true}).click();await page.getByRole('heading',{name:'저장 전 전체 비교',exact:true}).waitFor()}
try{
await check('협업 이력은 한국시간으로 표시하고 원래 접수 시각과 상태를 보존한다',async()=>{
 await openReceived();
 await page.getByText('처리 이력 1건',{exact:true}).click();
 const detail=page.getByRole('article',{name:'선택한 협업 요청',exact:true});
 await detail.getByText('한국시간 기준',{exact:true}).waitFor();
 const due = detail.locator('.cooperation-detail-heading time')
 assert.equal(await due.textContent(),'희망 기한 '+await page.evaluate(()=>window.requests[0].dueDate))
 const recorded = detail.locator('.cooperation-history time')
 assert.equal(await recorded.textContent(),'2026-10-16 09:00:00');
 assert.equal(await recorded.getAttribute('datetime'),'2026-10-16T00:00:00Z');
 if(output){mkdirSync(output,{recursive:true});await page.screenshot({path:join(output,'cooperation-history-kst.png'),fullPage:true})}
 assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='workhub_cooperation_mutate').length),0);
 assert.equal(await page.getByRole('button',{name:'수락',exact:true}).isEnabled(),true);
});
await check('같은 검색 조건으로 다시 조회하면 도착한 요청과 열린 상세를 새로 확인한다',async()=>{
 await openReceived();
 await page.evaluate(()=>{const r=window.requests[0];r.status='accepted';r.version=2;window.histories.r1.push({id:'h-new',action:'accept',actorMemberId:'m1',comment:'다른 창 수락',version:2,recordedAt:r.updatedAt});window.requests.push({...r,id:'r-new',title:'다른 창에서 도착한 요청',status:'requested',version:1})});
 const before=await page.evaluate(()=>window.calls.filter(c=>c.name==='workhub_cooperation_list').length);
 await page.getByRole('button',{name:'검색',exact:true}).click();
 await page.getByRole('button',{name:/다른 창에서 도착한 요청/}).waitFor();
 await page.getByRole('button',{name:'완료 확인 요청',exact:true}).waitFor();
 assert.equal(await page.getByRole('article',{name:'선택한 협업 요청'}).getByRole('heading',{name:'받은 협의 자료 요청',exact:true}).isVisible(),true);
 assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='workhub_cooperation_list').length),before+1);
 assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='workhub_cooperation_mutate').length),0);
 await page.getByLabel('제목·내용 검색',{exact:true}).fill('다른 창에서 도착한 요청');await page.getByRole('button',{name:'검색',exact:true}).click();
 await page.getByRole('heading',{name:'요청을 선택해 주세요',exact:true}).waitFor();
 assert.equal(await page.getByRole('article',{name:'선택한 협업 요청'}).count(),0);
});
await check('받은 요청 수락·완료요청과 발신자의 완료확인을 구별한다',async()=>{await openReceived();assert.equal(await page.getByRole('button',{name:'완료 확인',exact:true}).count(),0);await applyAction('수락');await applyAction('완료 확인 요청','요청한 자료를 준비했습니다.');assert.equal(await page.evaluate(()=>window.requests[0].status),'completion_requested');await page.getByLabel('요청함',{exact:true}).selectOption('sent');await page.getByRole('button',{name:/보낸 실험 자료 요청/}).click();await page.getByRole('button',{name:'연결된 내 업무 열기',exact:true}).click();assert.equal(await page.evaluate(()=>window.openedTask),'task-owned-2');await applyAction('완료 확인','자료를 확인했습니다.');assert.equal(await page.evaluate(()=>window.requests[1].status),'completed')})
await check('요청 작성 입력은 배경 재조회에서 보존되고 실제 상대·내용 확인 뒤 전송한다',async()=>{await page.getByRole('button',{name:'새 협업 요청',exact:true}).click();await page.getByLabel('받는 선생님',{exact:true}).selectOption('m2');await page.getByLabel('요청 제목',{exact:true}).fill('새 자료 공유 요청');const field=page.getByLabel('요청 내용',{exact:true});await field.fill('아직 저장하지 않은 전달 내용');await field.evaluate(e=>{e.focus();e.setSelectionRange(2,5)});await page.evaluate(()=>window.refresh());await page.waitForFunction(()=>window.calls.filter(c=>c.name==='workhub_cooperation_catalog').length>=3);assert.equal(await field.inputValue(),'아직 저장하지 않은 전달 내용');assert.deepEqual(await field.evaluate(e=>[e.selectionStart,e.selectionEnd]),[2,5]);assert.equal(await page.getByRole('button',{name:'확인한 요청 보내기',exact:true}).isDisabled(),true);await page.getByText('내 업무와 연결 · 선택',{exact:true}).click();await page.getByLabel('내 원본 업무 · 선택',{exact:true}).selectOption('task-own-1');await page.getByLabel('합성 교사 나에게 보낼 내용과 기한을 확인했습니다.',{exact:true}).check();await page.getByRole('button',{name:'확인한 요청 보내기',exact:true}).click();await page.getByText('서버에 저장했습니다.',{exact:true}).waitFor();const c=await page.evaluate(()=>window.calls.find(c=>c.name==='workhub_cooperation_mutate').args.p_command);assert.equal(c.recipientMemberId,'m2');assert.deepEqual(c.sourceTask,{id:'task-own-1',expectedVersion:2});assert.equal(c.description,'아직 저장하지 않은 전달 내용')})
await check('협업 저장 응답 유실은 공유 pending에 남고 원래 요청으로만 재시도한다',async()=>{await openReceived();await page.getByRole('button',{name:'반려',exact:true}).click();await page.getByLabel('처리 내용·사유',{exact:true}).fill('기한 내 수행할 수 없어 조율 요청');await page.getByLabel('현재 요청 상태와 처리 내용을 확인했습니다.',{exact:true}).check();await page.evaluate(()=>window.failOnce=true);await page.getByRole('button',{name:'확인한 처리 저장',exact:true}).click();await page.getByRole('button',{name:'같은 요청으로 결과 다시 확인',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.pending.count()),1);assert.equal(await page.getByLabel('처리 내용·사유',{exact:true}).inputValue(),'기한 내 수행할 수 없어 조율 요청');await page.getByRole('button',{name:'같은 요청으로 결과 다시 확인',exact:true}).click();await page.getByText('이전 요청이 저장된 것을 확인했습니다.',{exact:true}).waitFor();const c=await page.evaluate(()=>window.calls.filter(c=>c.name==='workhub_cooperation_mutate'));assert.deepEqual(c[0],c[1]);assert.equal(await page.evaluate(()=>window.histories.r1.length),2);assert.equal(await page.evaluate(()=>window.pending.count()),0)})
await check('협업 충돌은 내 사유를 보관하며 최신 버전을 명시적으로 채택한다',async()=>{await openReceived();await applyAction('수락');await page.getByRole('button',{name:'완료 확인 요청',exact:true}).click();await page.getByLabel('처리 내용·사유',{exact:true}).fill('이 창에서 정리한 완료 내용');await page.getByLabel('현재 요청 상태와 처리 내용을 확인했습니다.',{exact:true}).check();await page.evaluate(()=>window.coConflict=true);await page.getByRole('button',{name:'확인한 처리 저장',exact:true}).click();await page.getByRole('button',{name:'최신 상태 확인 · 내 입력 다시 검토',exact:true}).waitFor();assert.equal(await page.getByLabel('처리 내용·사유',{exact:true}).inputValue(),'이 창에서 정리한 완료 내용');assert.equal(await page.evaluate(()=>window.pending.count()),0);await page.getByRole('button',{name:'최신 상태 확인 · 내 입력 다시 검토',exact:true}).click();await page.getByLabel('현재 요청 상태와 처리 내용을 확인했습니다.',{exact:true}).check();await page.getByRole('button',{name:'확인한 처리 저장',exact:true}).click();await page.getByText('서버에 저장했습니다.',{exact:true}).waitFor();const c=await page.evaluate(()=>window.calls.filter(c=>c.name==='workhub_cooperation_mutate'));assert.equal(c.at(-1).args.p_command.expectedVersion,4);assert.notEqual(c.at(-1).args.p_request_key,c.at(-2).args.p_request_key)})

await check('조회 권한이 없어지면 이전 요청·입력을 숨기고 다시 검증한 뒤 복구한다',async()=>{await openReceived();await page.getByRole('button',{name:'반려',exact:true}).click();await page.getByLabel('처리 내용·사유',{exact:true}).fill('권한 재확인 전 숨길 임시 입력');await page.evaluate(()=>{window.deniedRead=true;window.refresh()});await page.getByRole('heading',{name:'협업 요청 연결을 다시 확인해 주세요',exact:true}).waitFor();assert.equal(await page.getByLabel('처리 내용·사유',{exact:true}).count(),0);assert.equal(await page.getByText('권한 재확인 전 숨길 임시 입력',{exact:true}).count(),0);await page.evaluate(()=>window.deniedRead=false);await page.getByRole('button',{name:'연결과 자료 다시 확인',exact:true}).click();await page.getByLabel('처리 내용·사유',{exact:true}).waitFor();assert.equal(await page.getByLabel('처리 내용·사유',{exact:true}).inputValue(),'권한 재확인 전 숨길 임시 입력')})
await check('미확정 재시도에서 정확한 기존 명령의 확정 거절이면 pending을 안전하게 해제한다',async()=>{await openReceived();await page.getByRole('button',{name:'반려',exact:true}).click();await page.getByLabel('처리 내용·사유',{exact:true}).fill('접수 여부 확인할 임시 사유');await page.getByLabel('현재 요청 상태와 처리 내용을 확인했습니다.',{exact:true}).check();await page.evaluate(()=>window.failBeforeApply=true);await page.getByRole('button',{name:'확인한 처리 저장',exact:true}).click();await page.getByRole('button',{name:'같은 요청으로 결과 다시 확인',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.pending.count()),1);await page.evaluate(()=>window.rejectNext=true);await page.getByRole('button',{name:'같은 요청으로 결과 다시 확인',exact:true}).click();await page.getByRole('heading',{name:'협업 요청 연결을 다시 확인해 주세요',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.pending.count()),0);assert.equal(await page.evaluate(()=>window.histories.r1.length),1);await page.getByRole('button',{name:'연결과 자료 다시 확인',exact:true}).click();await page.getByLabel('처리 내용·사유',{exact:true}).waitFor();assert.equal(await page.getByLabel('처리 내용·사유',{exact:true}).inputValue(),'접수 여부 확인할 임시 사유')})
await check('일괄 비교는 신규·중복·변경·충돌·보류를 구별하고 충돌 전체항목을 보여 준다',async()=>{await prepareCsv();for(const state of ['신규 1행','중복 · 변경 없음 1행','원본 변경 1행','사이트 변경과 충돌 1행','보류 1행'])await page.getByText(state,{exact:true}).waitFor();const conflict=page.getByRole('article',{name:'원본 5행 충돌 일정',exact:true});await conflict.getByText('사이트에서 고친 설명',{exact:true}).waitFor();await conflict.getByText('학교 공개',{exact:true}).waitFor();assert.equal(await conflict.getByRole('heading',{name:'대상 조건',exact:true}).count(),1);assert.equal(await page.getByLabel('충돌 일정 저장 대상으로 선택',{exact:true}).isDisabled(),true);await page.getByLabel('충돌 일정: 현재 사이트 변경과 공개 범위를 확인했고 이번 원본 전체로 교체합니다.',{exact:true}).check();assert.equal(await page.getByLabel('충돌 일정 저장 대상으로 선택',{exact:true}).isEnabled(),true);assert.equal(await page.getByRole('checkbox',{name:'변경 없는 일정 저장 대상으로 선택',exact:true}).count(),0);assert.equal(await page.getByRole('checkbox',{name:'접근 제한 일정 저장 대상으로 선택',exact:true}).count(),0)},'batch')
await check('대상 순서만 다른 실제 어댑터 비교를 탭 메모리에서 열면 중복이며 원본 보존·저장 차단된다',async()=>{
 assert.equal(await page.evaluate(()=>window.prepareAudienceReview()),'duplicate');
 await page.getByText('중복 · 변경 없음 1행',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('대상 조건 일정 저장 대상으로 선택',{exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'선택한 일정 한 번에 저장',exact:true}).isDisabled(),true);
 const before=await page.evaluate(()=>({input:window.audienceInput,original:window.originalAudienceInput,raw:window.audienceRaw,calls:window.calls}));
 assert.deepEqual(before.input,before.original);
 assert.deepEqual(before.calls[0].args.p_input.rows[0].draft.audience.includeMemberIds,['m1','m2','m3']);
 assert.deepEqual(before.calls[0].args.p_input.rows[0].draft.audience.excludeMemberIds,['m2','m3']);
 assert.notEqual(before.calls[0].args.p_input.rows[0].sourceHash,before.original.rows[0].sourceHash);
 assert.equal(await page.getByLabel('원본 표 붙여넣기',{exact:true}).inputValue(),before.raw);
 await page.evaluate(()=>window.refresh());
 await page.getByText('중복 · 변경 없음 1행',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('원본 표 붙여넣기',{exact:true}).inputValue(),before.raw);
 assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='workhub_calendar_batch_commit').length),0);
 assert.equal(await page.evaluate(()=>window.events.find(e=>e.id==='event-audience').version),7);
},'batch');
await check('실제 제외 대상 변경은 중복으로 숨기지 않고 사용자 확인 후 동일 요청으로 저장 결과를 복구한다',async()=>{
 assert.equal(await page.evaluate(()=>window.prepareAudienceReview(true)),'changed');
 await page.getByText('원본 변경 1행',{exact:true}).waitFor();
 const row=page.getByRole('article',{name:'원본 2행 대상 조건 일정',exact:true});
 await row.getByText('전체 항목 비교',{exact:true}).click();
 await row.getByRole('heading',{name:'대상 조건',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'선택한 일정 한 번에 저장',exact:true}).isDisabled(),true);
 await page.getByLabel('대상 조건 일정 저장 대상으로 선택',{exact:true}).check();
 await page.getByLabel('선택한 1개 일정의 내용·공개 범위와 보류 행을 확인했습니다.',{exact:true}).check();
 await page.evaluate(()=>window.failOnce=true);
 await page.getByRole('button',{name:'선택한 일정 한 번에 저장',exact:true}).click();
 await page.getByRole('button',{name:'같은 일괄 요청으로 결과 다시 확인',exact:true}).waitFor();
 assert.equal(await page.getByLabel('원본 표 붙여넣기',{exact:true}).inputValue(),await page.evaluate(()=>window.audienceRaw));
 assert.equal(await page.evaluate(()=>window.pending.count()),1);
 await page.getByRole('button',{name:'같은 일괄 요청으로 결과 다시 확인',exact:true}).click();
 await page.getByRole('heading',{name:'1개 일정 저장 확인',exact:true}).waitFor();
 const calls=await page.evaluate(()=>window.calls.filter(c=>c.name==='workhub_calendar_batch_commit'));
 assert.deepEqual(calls[0],calls[1]);
 assert.equal(await page.evaluate(()=>window.events.find(e=>e.id==='event-audience').version),8);
 assert.deepEqual(await page.evaluate(()=>window.events.find(e=>e.id==='event-audience').audience.excludeMemberIds),['m2']);
 assert.equal(await page.evaluate(()=>window.pending.count()),0);
},'batch');
await check('일괄 저장 응답 유실은 선택행·원본버전·요청번호를 보존하고 중복 생성하지 않는다',async()=>{await prepareCsv();await page.getByLabel('새 일정 저장 대상으로 선택',{exact:true}).check();await page.getByLabel('원본 변경 일정 저장 대상으로 선택',{exact:true}).check();await page.getByLabel('선택한 2개 일정의 내용·공개 범위와 보류 행을 확인했습니다.',{exact:true}).check();await page.evaluate(()=>window.failOnce=true);await page.getByRole('button',{name:'선택한 일정 한 번에 저장',exact:true}).click();await page.getByRole('button',{name:'같은 일괄 요청으로 결과 다시 확인',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.pending.count()),1);assert.equal(await page.getByLabel('새 일정 저장 대상으로 선택',{exact:true}).isChecked(),true);assert.equal(await page.getByRole('button',{name:'검토 마치기',exact:true}).isDisabled(),true);await page.getByRole('button',{name:'같은 일괄 요청으로 결과 다시 확인',exact:true}).click();await page.getByRole('heading',{name:'2개 일정 저장 확인',exact:true}).waitFor();const c=await page.evaluate(()=>window.calls.filter(c=>c.name==='workhub_calendar_batch_commit'));assert.deepEqual(c[0],c[1]);assert.equal(await page.evaluate(()=>window.events.length),4);assert.equal(await page.evaluate(()=>window.events.find(e=>e.title==='원본 변경 일정').version),3);assert.equal(await page.evaluate(()=>window.pending.count()),0);assert.equal(await page.evaluate(()=>window.saved.length),1)},'batch')
for(const remountDelay of [0,300])for(const recover of [false,true])await check(`일괄 ${recover?'응답 복구':'정상 저장'} 뒤 ${remountDelay?'지연':'즉시'} 재진입한 다른 원본은 이전 접수증·비교를 지우고 새 번호로 저장한다`,async()=>{
 await prepareCsv();
 await page.getByLabel('새 일정 저장 대상으로 선택',{exact:true}).check();
 await page.getByLabel('선택한 1개 일정의 내용·공개 범위와 보류 행을 확인했습니다.',{exact:true}).check();
 if(recover)await page.evaluate(()=>window.failOnce=true);
 await page.getByRole('button',{name:'선택한 일정 한 번에 저장',exact:true}).click();
 if(recover){await page.getByRole('button',{name:'같은 일괄 요청으로 결과 다시 확인',exact:true}).waitFor();await page.getByRole('button',{name:'같은 일괄 요청으로 결과 다시 확인',exact:true}).click()}
 await page.getByRole('heading',{name:'1개 일정 저장 확인',exact:true}).waitFor();
 await page.getByRole('button',{name:'다른 원본 가져오기',exact:true}).click();
 assert.equal(await page.getByLabel('원본 묶음 ID',{exact:true}).isEnabled(),true);
 assert.equal(await page.getByLabel('원본 표 붙여넣기',{exact:true}).inputValue(),'');
 assert.equal(await page.getByRole('heading',{name:'1개 일정 저장 확인',exact:true}).count(),0);
 assert.equal(await page.getByRole('heading',{name:'저장 전 전체 비교',exact:true}).count(),0);
 assert.equal(await page.getByLabel('일괄 원본 ID 열',{exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'열 연결 확인',exact:true}).isDisabled(),true);
 assert.equal(await page.getByRole('button',{name:'다른 화면',exact:true}).isEnabled(),true);
 assert.equal(await page.evaluate(()=>window.pending.count()),0);
 // 같은 제목은 이전 화면에도 있다. React가 이전 입력 요소를 제거한 뒤 새 화면을 확인한다.
 const previousInput=await page.getByLabel('원본 묶음 ID',{exact:true}).elementHandle();assert(previousInput)
 try{
  await page.evaluate(delay=>{window.remountDelay=delay;window.remountBatch()},remountDelay)
  await page.waitForFunction(input=>!input.isConnected,previousInput)
 }finally{await previousInput.dispose()}
 await page.getByRole('heading',{name:'일정 일괄 가져오기',exact:true}).waitFor();
 // 새로 읽은 탭 메모리에도 이전 완료 상태가 없어야 한다. 입력을 시작하기 전에 확인한다.
 assert.equal(await page.getByLabel('원본 묶음 ID',{exact:true}).inputValue(),'')
 assert.equal(await page.getByLabel('원본 표 붙여넣기',{exact:true}).inputValue(),'')
 assert.equal(await page.getByRole('heading',{name:'1개 일정 저장 확인',exact:true}).count(),0)
 assert.equal(await page.getByRole('heading',{name:'저장 전 전체 비교',exact:true}).count(),0)
 await prepareCsv('원본 ID,제목,시작일,설명\nA-next,다음 원본 일정,2026-10-21,새 묶음의 설명');
 await page.getByLabel('다음 원본 일정 저장 대상으로 선택',{exact:true}).check();
 await page.getByLabel('선택한 1개 일정의 내용·공개 범위와 보류 행을 확인했습니다.',{exact:true}).check();
 await page.getByRole('button',{name:'선택한 일정 한 번에 저장',exact:true}).click();
 await page.getByRole('heading',{name:'1개 일정 저장 확인',exact:true}).waitFor();
 const calls=await page.evaluate(()=>window.calls.filter(c=>c.name==='workhub_calendar_batch_commit'));
 assert.equal(calls.length,recover?3:2);
 assert.notEqual(calls.at(-1).args.p_request_key,calls[0].args.p_request_key);
 assert.notEqual(calls.at(-1).args.p_command.prepareId,calls[0].args.p_command.prepareId);
 assert.equal(await page.evaluate(()=>window.events.filter(e=>e.title==='새 일정').length),1);
 assert.equal(await page.evaluate(()=>window.events.filter(e=>e.title==='다음 원본 일정').length),1);
 assert.equal(await page.evaluate(()=>window.saved.length),2);
},'batch');
for(const code of ['FORBIDDEN','network'])await check('일괄 재비교 실패 후 재장착해도 이전 원본·교체 동의를 복원하지 않는다 · '+code,async()=>{
 await prepareCsv()
 const consent=page.getByLabel(/충돌 일정: 현재 사이트 변경/)
 await consent.check()
 await page.getByLabel('충돌 일정 저장 대상으로 선택',{exact:true}).check()
 await page.evaluate(code=>window.batchReadError=code,code)
 await page.getByRole('button',{name:'서버와 다시 비교',exact:true}).click()
 await page.getByRole('alert').first().waitFor()
 await page.evaluate(()=>window.remountBatch())
 await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
 assert.equal(await page.getByText('사이트에서 고친 설명',{exact:true}).count(),0)
 assert.equal(await page.getByRole('button',{name:'선택한 일정 한 번에 저장'}).count(),0)
 await page.evaluate(()=>window.batchReadError=null)
 await page.getByRole('button',{name:code==='network'?'서버 원본과 비교':'연결과 원본 다시 확인',exact:true}).click()
 await consent.waitFor()
 assert.equal(await consent.isChecked(),false)
 assert.equal(await page.getByLabel('충돌 일정 저장 대상으로 선택',{exact:true}).isDisabled(),true)
 assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='workhub_calendar_batch_commit').length),0)
},'batch')
await check('비교 후 다른 창 변경은 전체 저장을 중지하고 원본 입력을 보존한다',async()=>{await prepareCsv();await page.getByLabel('새 일정 저장 대상으로 선택',{exact:true}).check();await page.getByLabel('원본 변경 일정 저장 대상으로 선택',{exact:true}).check();await page.getByLabel('선택한 2개 일정의 내용·공개 범위와 보류 행을 확인했습니다.',{exact:true}).check();await page.evaluate(()=>window.batchConflict=true);await page.getByRole('button',{name:'선택한 일정 한 번에 저장',exact:true}).click();await page.getByRole('alert').filter({hasText:'다른 곳에서 자료가 변경'}).waitFor();assert.equal(await page.evaluate(()=>window.events.length),3);assert.equal(await page.getByLabel('원본 표 붙여넣기',{exact:true}).inputValue(),csv);assert.equal(await page.evaluate(()=>window.pending.count()),0);assert.equal(await page.getByRole('heading',{name:'저장 전 전체 비교',exact:true}).count(),0)},'batch')
await check('CSV 일부 행 보류와 원본 재선택 실패는 기존 동의를 재사용하지 않는다',async()=>{await prepareCsv(csv+'\n,원본 ID 없는 일정,2026-10-21,내용');await page.getByRole('heading',{name:'입력 보류 1행',exact:true}).waitFor();await page.getByLabel('새 일정 저장 대상으로 선택',{exact:true}).check();await page.getByLabel('선택한 1개 일정의 내용·공개 범위와 보류 행을 확인했습니다.',{exact:true}).check();await page.getByLabel('일정 CSV·TSV 파일',{exact:true}).setInputFiles({name:'깨진.csv',mimeType:'text/csv',buffer:Buffer.from([0xff,0xfe,0xfd])});await page.getByRole('alert').filter({hasText:'UTF-8로 읽을 수 없습니다.'}).waitFor();assert.equal(await page.getByRole('heading',{name:'저장 전 전체 비교',exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='workhub_calendar_batch_commit').length),0)},'batch')
for(const layout of [{name:'320px',width:320,height:740,zoom:1},{name:'390px 낮은 화면',width:390,height:420,zoom:1},{name:'640px 중간 화면',width:640,height:900,zoom:1},{name:'200% CSS 확대',width:640,height:960,zoom:2}])await check(layout.name+' 협업 수락·완료 요청의 입력과 확인 버튼에 접근한다',async()=>{
 await page.setViewportSize({width:layout.width,height:layout.height});await page.addStyleTag({content:'body{zoom:'+layout.zoom+'}'});
 await openReceived();await applyAction('수락');await page.getByRole('button',{name:'완료 확인 요청',exact:true}).click();
 const field=page.getByLabel('처리 내용·사유',{exact:true});await field.fill('작은 화면에서 작성한 완료 내용\n줄바꿈 유지');await field.focus();
 await page.getByLabel('현재 요청 상태와 처리 내용을 확인했습니다.',{exact:true}).check();
 const checkLabel=page.locator('.wh-compose-footer .cooperation-check');assert(await checkLabel.evaluate((node,zoom)=>node.getBoundingClientRect().height<=parseFloat(getComputedStyle(node).lineHeight)*4*zoom,layout.zoom),'확인 문구의 가로폭 설정이 세로 빈 공간을 만들지 않아야 한다');
 const save=page.getByRole('button',{name:'확인한 처리 저장',exact:true});await save.focus();await save.scrollIntoViewIfNeeded();
 const box=await save.boundingBox();assert(box&&box.x>=0&&box.x+box.width<=layout.width+1&&box.y>=0&&box.y+box.height<=layout.height+1);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
 if(output){mkdirSync(output,{recursive:true});await page.screenshot({path:join(output,'cooperation-completion-'+layout.width+'.png'),fullPage:true})}
 await page.keyboard.press('Enter');await page.getByText('서버에 저장했습니다.',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.requests[0].status),'completion_requested');
 assert.equal(await page.evaluate(()=>window.histories.r1.at(-1).comment),'작은 화면에서 작성한 완료 내용\n줄바꿈 유지');
 await page.setViewportSize({width:390,height:844});
});
await check('작은 화면의 전체 충돌 비교가 넘치지 않고 원문은 영속 저장되지 않는다',async()=>{await page.setViewportSize({width:320,height:740});await prepareCsv();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);assert.deepEqual(await page.evaluate(()=>({local:localStorage.length,session:sessionStorage.length})),{local:0,session:0});if(output){mkdirSync(output,{recursive:true});await page.screenshot({path:join(output,'calendar-batch-320.png'),fullPage:true})}},'batch')
assert.deepEqual(errors,[]);assert.deepEqual(external,[]);if(output){mkdirSync(output,{recursive:true});writeFileSync(join(output,'cooperation-batch-results.json'),JSON.stringify({passed,pageErrors:errors,externalRequests:external},null,2))}console.log('협업·일정 일괄 브라우저 검사: '+passed.length+'개 통과')
}finally{await browser.close()}
