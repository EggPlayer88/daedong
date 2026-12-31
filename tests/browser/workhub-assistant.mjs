// 실제 비서 화면의 요청 보존·확인·초안 전달을 합성 서버로 검사한다.
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { launchBrowser } from './launch-browser.mjs'
const bundle=buildSync({stdin:{contents:`
import React,{useState}from'react';import{createRoot}from'react-dom/client';import{AssistantPanel}from'./apps/workhub/src/assistant/AssistantPanel';import{AssistantError,ASSISTANT_ROUTING}from'./apps/workhub/src/assistant/contracts';import{createAssistantServer}from'./apps/workhub/src/assistant/server';import{createTabCheckpoint}from'./apps/workhub/src/app/tab-checkpoint';import{createEditDrafts,EditDraftsProvider}from'./apps/workhub/src/app/edit-drafts';import{createPendingRequests,PendingRequestsProvider,recoveryScope}from'./apps/workhub/src/app/pending-requests';
const member={id:'member-one',userId:'user-one',schoolId:'school-one',name:'검증 교사',role:'teacher',active:true,validFrom:'2026-03-01',validThrough:'2027-02-28',departmentIds:[],gradeIds:[],subjectIds:[]};
window.calls=[];window.aiCalls=0;window.tasks=0;window.pendingOnce=false;window.deferAsk=false;window.releaseAsk=null;window.proposalInput=null;window.badTaskReceipt=false;window.deferTask=false;window.releaseTask=null;window.taskUnknown=false;window.readFail=false;window.updated=0;window.openedTasks=[];window.openTaskFail=false;window.drafts=[];window.messageDrafts=[];window.listCalls=0;window.context=null;window.pending=createPendingRequests();window.memory=createEditDrafts();const receipts=new Map(),taskReceipts=new Map();
const ref={kind:'knowledge',id:'rule-one',version:3},citation={reference:ref,title:'학교 안내',locator:'제3항'};
function thread(input,key){const student=input.studentContext;return{id:'thread-one',mode:input.mode,version:1,title:'제출 절차 확인',exchanges:[{id:'exchange-one',requestKey:key,intent:input.intent,prompt:input.prompt,segments:window.answerSegments??[{text:'담당자에게 제출해 주세요.',citations:student?student.evidence.map(reference=>({reference,title:'확인한 학습 기록',locator:'선택 구간'})):[citation]}],proposal:input.intent==='personal_assistant'?{id:'proposal-one',version:1,kind:'create_personal_task',input:window.proposalInput??{title:'제출 자료 확인',notes:'근거 확인 후 담당자에게 제출',dueDate:'2026-10-20'},status:'pending',resourceId:null}:null,createdAt:'2026-10-16T10:00:00+09:00',studentContext:student,...(input.quality?{execution:{quality:input.intent==='student_record_draft'?'review':input.quality,model:ASSISTANT_ROUTING.models[input.intent==='student_record_draft'?'review':input.quality].id,reviewOf:input.reviewOf}}:{})}],nextCursor:null}}
const server={async readiness(){if(window.scenario==='notready')return{available:false,reason:'not_configured'};if(window.readFail)throw new AssistantError('QUERY_FAILED');return{available:true}},async list(memberId,mode){window.listCalls++;return{items:[{id:'prior-thread',mode,version:1,title:mode==='school'?'이전 학교 안내':'이전 개인 업무',updatedAt:'2026-10-16T10:00:00+09:00'}],nextCursor:null}},async get(memberId,id){const saved=[...receipts.values()].find(row=>row.thread.id===id);if(saved)return structuredClone(saved.thread);const value=thread({mode:'school',intent:'school_advice',prompt:'이전 질문',studentContext:null},'prior-request');return{...value,id}},async ask(memberId,input,key){window.calls.push(structuredClone({kind:'ask',memberId,input,key}));if(receipts.has(key))return receipts.get(key);window.aiCalls++;const receipt={state:'completed',requestKey:key,thread:thread(input,key)};receipts.set(key,receipt);const answer=window.pendingOnce?{state:'pending',requestKey:key,reason:'provider_unknown'}:receipt;window.pendingOnce=false;if(window.deferAsk){window.deferAsk=false;return await new Promise(resolve=>window.releaseAsk=()=>resolve(answer))}return answer},async confirmTask(memberId,input,key){window.calls.push(structuredClone({kind:'confirmTask',memberId,input,key}));if(taskReceipts.has(key))return taskReceipts.get(key);window.tasks++;const result={requestKey:key,proposalId:input.proposalId,proposalVersion:input.expectedVersion+1,taskId:'task-one',taskVersion:1,threadVersion:2};taskReceipts.set(key,result);for(const saved of receipts.values()){if(saved.thread.id===input.threadId){saved.thread.version=result.threadVersion;saved.thread.exchanges=saved.thread.exchanges.map(row=>row.proposal?.id===input.proposalId?{...row,proposal:{...row.proposal,status:'applied',version:result.proposalVersion,resourceId:result.taskId}}:row)}}if(window.deferTask){window.deferTask=false;return await new Promise(resolve=>window.releaseTask=()=>resolve(result))}if(window.badTaskReceipt){window.badTaskReceipt=false;return{unexpected:true}}if(window.taskUnknown){window.taskUnknown=false;throw new AssistantError('RESULT_UNKNOWN')}return result}};
const envelope=data=>({contract:'assistant.v1',schoolId:member.schoolId,memberId:member.id,data});
const connection={info:()=>({schools:[{id:member.schoolId}],memberships:[member],basisDate:'2026-10-16'}),getIdentity:async()=>({userId:member.userId,approved:true}),rpcVerified:async(name,args)=>envelope(await(name==='workhub_ai_policy_threads_list'?server.list(args.p_member_id,args.p_mode):name==='workhub_ai_policy_thread_get'?server.get(args.p_member_id,args.p_thread_id):server.confirmTask(args.p_member_id,args.p_input,args.p_request_key)))};
const adapter=createAssistantServer(connection,{send:async payload=>envelope(await(payload.action==='readiness'?server.readiness():server.ask(payload.memberId,payload.input,payload.requestKey)))},{policyReads:true});
window.seedPending=command=>window.pending.put(recoveryScope(member),'assistant',{key:'legacy-task-key-123',command});
window.changeProposal = kind => {
  if (kind === 'legacy') {
    const saved = window.memory.bind(recoveryScope(member), 'assistant')
    const { proposalThreadId, ...old } = saved.initial
    saved.save(old)
    return
  }
  const original = [...receipts.values()][0].thread.exchanges[0].proposal
  if (kind === 'other') original.id = 'other-proposal'
  if (kind === 'version') original.version++
  if (kind === 'applied') Object.assign(original, {status:'applied', resourceId:'existing-task', version:2})
};
// 운영 체크포인트가 대화 본문을 제외하는 직렬화와 명시 복원을 그대로 거친다.
window.restoreCheckpoint=()=>{const scope=recoveryScope(member),checkpoint=createTabCheckpoint(member.userId);checkpoint.write('drafts',scope,[{slot:'assistant',warn:true,value:window.memory.bind(scope,'assistant').initial}]);checkpoint.write('pending',scope,[{slot:'assistant',warn:true,value:window.pending.get(scope,'assistant')}]);window.memory=createEditDrafts(true,checkpoint);window.pending=createPendingRequests(checkpoint);window.memory.activate(scope);window.pending.retainScopes([scope]);const result={drafts:window.memory.restoreCount(scope),pending:window.pending.restoreCount(scope),threadSaved:!!checkpoint.read('drafts',scope)?.[0]?.value.thread};window.memory.restore(scope);window.pending.restore(scope);return result};

function App(){const[show,setShow]=useState(true),[revision,setRevision]=useState(0),[context,setContext]=useState(null);window.setShow=setShow;window.refresh=()=>setRevision(x=>x+1);window.setContext=setContext;return<EditDraftsProvider store={window.memory}><PendingRequestsProvider store={window.pending}>{show&&<AssistantPanel settingsServer={{status:async()=>{throw new AssistantError('NOT_READY')}}} server={adapter} connection={connection} member={member} date="2026-10-16" revision={revision} contextRequest={context??undefined} onDraftReady={draft=>window.drafts.push(draft)} onComposeMessage={draft=>window.messageDrafts.push(draft)} onUpdated={()=>window.updated++} onOpenTask={id=>{if(window.openTaskFail)throw Error('synthetic task navigation blocked');window.openedTasks.push(id)}} onNavigationLockChange={locked=>window.locked=locked}/>}</PendingRequestsProvider></EditDraftsProvider>}
createRoot(document.getElementById('root')).render(<React.StrictMode><App/></React.StrictMode>);
`,resolveDir:fileURLToPath(new URL('../../',import.meta.url)),loader:'tsx'},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.env':JSON.stringify({MODE:'test',VITE_SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',VITE_SUPABASE_ANON_KEY:'synthetic-test-key'}),'process.env.NODE_ENV':'"development"'},logLevel:'silent'})
const browser=await launchBrowser(),context=await browser.newContext({viewport:{width:1100,height:900}}),page=await context.newPage(),errors=[],external=[];let passed=0
page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));await context.route('**/*',route=>{if(!route.request().url().startsWith('http://127.0.0.1:5179/')){external.push(route.request().url());return route.abort()}return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>'})})
async function settle(){await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))}
async function start(scenario=''){await page.setViewportSize({width:1100,height:900});await page.goto('http://127.0.0.1:5179/assistant');await page.evaluate(value=>window.scenario=value,scenario);await page.addScriptTag({content:bundle.outputFiles[0].text});if(scenario==='notready')await page.getByRole('heading',{name:'AI 비서 연결 준비 중',exact:true}).waitFor();else await page.waitForFunction(()=>window.listCalls>0);await settle()}
async function test(name,run,scenario=''){await start(scenario);try{await run()}catch(e){console.error('실패 화면:',await page.locator('body').innerText());throw e}passed++;console.log('  ✓ '+name)}
async function ask(text='학교 제출 절차를 확인해 주세요.'){await page.getByLabel('질문 또는 부탁할 일',{exact:true}).fill(text);await page.getByRole('button',{name:'AI에게 요청',exact:true}).click();await settle()}
async function personal(){await page.getByText('자료 범위 변경',{exact:true}).click();await page.getByRole('button',{name:'내 개인 비서',exact:true}).click();await settle();await ask('제출 자료 확인을 할 일로 정리해 주세요.');await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).waitFor()}
try{
 await test('할 일 제안의 대화 수정은 같은 제안 판을 보존하고 오류·미확정 상태에서 새 유료 요청을 만들지 않는다',async()=>{
  await personal();await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();
  const prompt=page.getByLabel('질문 또는 부탁할 일',{exact:true});
  for(const text of ['제목은 준비 자료 점검으로 바꿔줘','메모: 확인해 주세요.\n그리고 회의도 준비해 주세요','기한만 내일로']){
   await prompt.fill(text);
   assert.equal(await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).isDisabled(),true);
   await page.getByRole('button',{name:'할 일 초안 수정',exact:true}).click();
   assert.equal(await prompt.inputValue(),'');assert.equal(await page.evaluate(()=>window.aiCalls),1);
   assert.equal(await page.evaluate(()=>window.tasks),0);
  }
  assert.equal(await page.getByLabel('할 일 제목',{exact:true}).inputValue(),'준비 자료 점검');
  assert.equal(await page.getByLabel('할 일 메모',{exact:true}).inputValue(),'확인해 주세요.\n그리고 회의도 준비해 주세요');
  assert.equal(await page.getByLabel('할 일 마감일',{exact:true}).inputValue(),'2026-10-17');
  await prompt.fill('기한만 2026-02-30로');await page.getByRole('button',{name:'할 일 초안 수정',exact:true}).click();
  assert.equal(await prompt.inputValue(),'기한만 2026-02-30로');assert.equal(await page.evaluate(()=>window.aiCalls),1);
  await prompt.fill('');await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();
  assert.equal(await prompt.isDisabled(),true);
  await page.evaluate(()=>window.taskUnknown=true);
  await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).click();
  await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).waitFor();
  assert.equal(await prompt.isDisabled(),true);
  const original=await page.evaluate(()=>window.calls.find(row=>row.kind==='confirmTask'));
  assert.equal(original.input.proposalId,'proposal-one');assert.equal(original.input.expectedVersion,1);
  assert.equal(original.input.input.title,'준비 자료 점검');
  await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).click();
  await page.getByText('개인 할 일에 추가했습니다.',{exact:true}).waitFor();
  const saved=await page.evaluate(()=>window.calls.filter(row=>row.kind==='confirmTask'));
  assert.deepEqual(saved,[original,original]);assert.equal(await page.evaluate(()=>window.tasks),1);
  assert.equal(await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).count(),0);
 });
 for(const unknown of [false,true])await test(`AI 정상 대기와 ${unknown?'결과 불명 상태':'완료'}를 구분하고 원요청 잠금을 유지한다`,async()=>{
  await page.evaluate(value=>{window.deferAsk=true;window.pendingOnce=value},unknown);
  await ask('시험용 질문을 그대로 유지합니다.');
  await page.waitForFunction(()=>typeof window.releaseAsk==='function');
  await page.getByRole('status',{name:'요청 처리 중',exact:true}).waitFor();
  assert.equal(await page.getByRole('region',{name:'미확정 요청',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'새 호출 없이 요청 닫기',exact:true}).count(),0);
  assert.equal(await page.getByLabel('질문 또는 부탁할 일',{exact:true}).isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:'질문 비우기',exact:true}).isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.pending.count()),1);
  assert.equal(await page.evaluate(()=>window.calls.length),1);
  const original=await page.evaluate(()=>window.calls[0]);
  await page.evaluate(()=>window.releaseAsk());
  if(unknown){
   await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).waitFor();
   assert.equal(await page.getByRole('status',{name:'요청 처리 중',exact:true}).count(),0);
   await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).click();
   assert.deepEqual(await page.evaluate(()=>window.calls[1]),original);
  }
  await page.getByRole('heading',{name:'AI 답변',exact:true}).waitFor();
  assert.equal(await page.getByRole('status',{name:'요청 처리 중',exact:true}).count(),0);
  assert.equal(await page.getByRole('region',{name:'미확정 요청',exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.pending.count()),0);
  assert.equal(await page.evaluate(()=>window.aiCalls),1);
 });
 await test('정상 할 일 저장 대기는 결과 불명 패널을 띄우지 않고 저장 버튼을 잠근다',async()=>{
  await personal();await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();
  await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();
  await page.evaluate(()=>window.deferTask=true);
  await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).click();
  await page.waitForFunction(()=>typeof window.releaseTask==='function');
  await page.getByRole('status',{name:'요청 처리 중',exact:true}).waitFor();
  assert.match(await page.getByRole('status',{name:'요청 처리 중',exact:true}).innerText(),/할 일 저장 결과/);
  assert.equal(await page.getByRole('region',{name:'미확정 요청',exact:true}).count(),0);
  assert.equal(await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:'제안 검토 닫기',exact:true}).isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.pending.count()),1);
  await page.evaluate(()=>window.releaseTask());
  await page.getByText('개인 할 일에 추가했습니다.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>window.tasks),1);
  assert.equal(await page.evaluate(()=>window.calls.filter(row=>row.kind==='confirmTask').length),1);
  assert.equal(await page.evaluate(()=>window.pending.count()),0);
 });
 for (const reviewed of [false, true]) await test(`할 일 ${reviewed ? '최종 확인' : '편집'} 중 복구하면 대화 원문 저장 없이 원래 제안을 이어서 한 번만 저장한다`, async () => {
  const button = name => page.getByRole('button', {name, exact: true})
  const title = page.getByLabel('할 일 제목', {exact: true})
  await personal()
  await button('할 일 제안 검토').click()
  await title.fill('새로고침 전에 수정한 제목')
  if (reviewed) await button('추가할 내용 확인').click()
  await page.evaluate(() => window.setShow(false))
  await settle()
  assert.deepEqual(await page.evaluate(() => window.restoreCheckpoint()), {drafts: 1, pending: 0, threadSaved: false})
  await page.evaluate(blocked => { window.readFail = blocked; window.setShow(true) }, reviewed)
  await title.waitFor()
  if (reviewed) {
    await page.getByText('대화를 불러오지 못했습니다. 입력은 유지됩니다.', {exact: true}).waitFor()
    assert.equal(await button('확인한 할 일 추가').isDisabled(), true)
    await page.evaluate(() => window.readFail = false)
    await button('연결 다시 확인').click()
  }
  await page.getByRole('heading', {name: 'AI 답변', exact: true}).waitFor()
  assert.equal(await title.inputValue(), '새로고침 전에 수정한 제목')
  assert.equal(await page.getByText('할 일 제목·메모의 문자와 날짜를 확인해 주세요.', {exact: true}).count(), 0)
  assert.equal(await page.evaluate(() => window.calls.length), 1)
  if (!reviewed) await button('추가할 내용 확인').click()
  await button('확인한 할 일 추가').dblclick()
  await page.getByText('개인 할 일에 추가했습니다.', {exact: true}).waitFor()
  const writes = await page.evaluate(() => window.calls.filter(c => c.kind === 'confirmTask'))
  assert.equal(writes.length, 1)
  assert.deepEqual(writes[0].input, {threadId: 'thread-one', proposalId: 'proposal-one', expectedVersion: 1,
    input: {title: '새로고침 전에 수정한 제목', notes: '근거 확인 후 담당자에게 제출', dueDate: '2026-10-20'}})
  assert.equal(await page.evaluate(() => window.aiCalls), 1)
 })
 for (const change of ['legacy', 'other', 'version', 'applied']) await test(`원래 제안과 일치하지 않는 복원 초안(${change})은 제목을 보존하고 저장을 막는다`, async () => {
  const button = name => page.getByRole('button', {name, exact: true})
  await personal()
  await button('할 일 제안 검토').click()
  await page.getByLabel('할 일 제목', {exact: true}).fill('보존해야 할 사용자 입력')
  await button('추가할 내용 확인').click()
  await page.evaluate(() => window.setShow(false))
  await settle()
  await page.evaluate(kind => { window.changeProposal(kind); window.restoreCheckpoint(); window.setShow(true) }, change)
  const warning = change === 'legacy' ? '원래 대화를 찾을 수 없습니다.' :
    change === 'applied' ? '이미 추가한 할 일입니다.' : '원래 제안이 변경됐습니다.'
  await page.getByRole('alert').filter({hasText: warning}).waitFor()
  assert.equal(await button('확인한 할 일 추가').isDisabled(), true)
  assert.equal(await page.getByLabel('할 일 제목', {exact: true}).inputValue(), '보존해야 할 사용자 입력')
  assert.equal(await page.evaluate(() => window.calls.length), 1)
  await button('제안 검토 닫기').click()
  assert.equal(await page.evaluate(() => window.tasks), 0)
 })
 await test('미확정 할 일은 실제 체크포인트의 대화 본문 제외 뒤에도 입력 오류로 안내하지 않는다',async()=>{
  await personal();await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();
  await page.getByLabel('할 일 제목',{exact:true}).fill('복구할 정상 제목');
  await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();
  await page.evaluate(()=>window.taskUnknown=true);
  await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).click();
  await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).waitFor();
  const original=await page.evaluate(()=>window.calls[1]);
  await page.evaluate(()=>window.setShow(false));await settle();
  assert.deepEqual(await page.evaluate(()=>window.restoreCheckpoint()),{drafts:1,pending:1,threadSaved:false});
  await page.evaluate(()=>window.setShow(true));
  await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).waitFor();
  assert.equal(await page.getByText('할 일 제목·메모의 문자와 날짜를 확인해 주세요.',{exact:true}).count(),0);
  await page.getByText('이전 요청 결과를 먼저 확인합니다.',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('할 일 제목',{exact:true}).inputValue(),'복구할 정상 제목');
  assert.equal(await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).isDisabled(),true);
  assert.equal(await page.getByRole('button',{name:'제안 검토 닫기',exact:true}).isDisabled(),true);
  assert.equal(await page.evaluate(()=>window.calls.length),2);
  const requestDetails=page.locator('.assistant-pending .assistant-request-details');
  assert.equal(await requestDetails.evaluate(element=>element.open),false);
  await requestDetails.locator('summary').click();
  assert.match(await requestDetails.innerText(),new RegExp(original.key));
  assert.equal(await page.evaluate(()=>window.calls.length),2);
  await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).click();
  await page.getByText('개인 할 일에 추가했습니다.',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(()=>window.calls[2]),original);
  assert.equal(await page.evaluate(()=>window.tasks),1);
  assert.equal(await page.evaluate(()=>window.pending.count()),0);
 });
 await test('질문 초안은 메뉴 이동을 막지 않고 재마운트해도 보존한다',async()=>{
  await page.getByLabel('질문 또는 부탁할 일',{exact:true}).fill('다른 업무를 보고 이어 쓸 질문');await settle();
  assert.equal(await page.evaluate(()=>window.locked),false);
  assert.equal(await page.evaluate(()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented}),true);
  await page.evaluate(()=>window.setShow(false));await settle();await page.evaluate(()=>window.setShow(true));
  await page.getByLabel('질문 또는 부탁할 일',{exact:true}).waitFor();
  assert.equal(await page.getByLabel('질문 또는 부탁할 일',{exact:true}).inputValue(),'다른 업무를 보고 이어 쓸 질문');
  assert.equal(await page.evaluate(()=>window.calls.length),0);
  assert.equal(await page.getByRole('button',{name:'새 대화',exact:true}).isDisabled(),true);
 });
 await test('자료판 2판과 인용 줄바꿈을 실제 CSS로 표시하고 같은 접수증 복구 뒤에도 보존한다',async()=>{
  await page.addStyleTag({content:readFileSync(new URL('../../apps/workhub/src/assistant/assistant.css',import.meta.url),'utf8')})
  const source={reference:{kind:'knowledge',id:'rule-one',version:2},title:'가져온 파일 v1',locator:'HWPX 원문 문단 3개'}
  const answer='출처: 가져온 파일 v1 · 2판\n"질문형 양식 생성 확인입니다.\n두 번째 줄도 정상적으로 표시되는지 확인합니다."'
  const literal='문자 그대로의 예시: "C:\\new\\notes.hwpx"'
  await page.evaluate(segments=>{window.answerSegments=segments;window.pendingOnce=true},[{text:answer,citations:[source]},{text:literal,citations:[]}])
  await ask('자료의 판과 마지막 문단을 확인해 주세요.')
  await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).click()
  const paragraph=page.locator('.assistant-answer .assistant-text').first()
  await paragraph.waitFor()
  assert.equal(await paragraph.innerText(),answer)
  assert.equal(await paragraph.evaluate(el=>getComputedStyle(el).whiteSpace),'pre-wrap')
  assert.equal(await page.locator('.assistant-answer .assistant-text').nth(1).innerText(),literal)
  await page.getByText('근거 1개',{exact:true}).click()
  assert.match(await page.locator('.assistant-citations').innerText(),/가져온 파일 v1[\s\S]*판 2/)
  assert.equal(await page.evaluate(()=>window.aiCalls),1)
  const requests=await page.evaluate(()=>window.calls)
  assert.deepEqual(requests[0],requests[1])
 })
 await test('미설정 상태는 입력만 보관하고 AI 호출·가짜 성공을 만들지 않는다',async()=>{await page.getByLabel('질문 또는 부탁할 일',{exact:true}).fill('준비되면 물어볼 내용');assert.equal(await page.getByRole('button',{name:'AI에게 요청',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.calls.length),0);assert.equal(await page.evaluate(()=>window.locked),false)},'notready')
 await test('명시적으로 요청한 뒤 답변과 실제 출처 판·위치를 읽을 수 있다',async()=>{await ask();await page.getByRole('heading',{name:'AI 답변',exact:true}).waitFor();assert.equal(await page.getByLabel('질문 또는 부탁할 일',{exact:true}).inputValue(),'');await page.getByText('근거 1개',{exact:true}).click();assert.match(await page.locator('.assistant-answer').innerText(),/학교 안내[\s\S]*판 3[\s\S]*제3항/);assert.equal(await page.evaluate(()=>window.aiCalls),1);assert.equal(await page.evaluate(()=>window.pending.count()),0)})
 await test('처리 결과 미확정 뒤 재마운트해도 같은 질문·요청 번호만 확인한다',async()=>{await page.evaluate(()=>window.pendingOnce=true);await ask('원 요청 보존');await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).waitFor();const first=await page.evaluate(()=>window.calls[0]);assert.equal(await page.getByLabel('질문 또는 부탁할 일',{exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'질문 비우기',exact:true}).isDisabled(),true);await page.evaluate(()=>window.setShow(false));await settle();await page.evaluate(()=>window.setShow(true));await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).waitFor();assert.equal(await page.getByLabel('질문 또는 부탁할 일',{exact:true}).inputValue(),'원 요청 보존');assert.equal(await page.evaluate(()=>window.calls.length),1);await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).click();await page.getByRole('heading',{name:'AI 답변',exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.calls[1]),first);assert.equal(await page.evaluate(()=>window.aiCalls),1);assert.equal(await page.evaluate(()=>window.pending.count()),0)})
 await test('내 개인 비서의 할 일 제안은 검토·최종 확인 뒤에만 실제 저장한다',async()=>{await personal();assert.equal(await page.evaluate(()=>window.tasks),0);await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();await page.getByLabel('할 일 제목',{exact:true}).fill('교사가 고친 제목');await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();assert.equal(await page.evaluate(()=>window.tasks),0);assert.equal(await page.getByLabel('할 일 제목',{exact:true}).isDisabled(),true);await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).click();await page.getByText('개인 할 일에 추가했습니다.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.tasks),1);assert.equal(await page.evaluate(()=>window.calls[1].input.input.title),'교사가 고친 제목');assert.equal(await page.evaluate(()=>window.updated),1)})
 await test('할 일 저장 응답이 사라져도 제안·원 요청을 보존하며 중복 저장하지 않는다',async()=>{await personal();await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();await page.evaluate(()=>window.taskUnknown=true);await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).click();await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'제안 검토 닫기',exact:true}).isDisabled(),true);await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).click();await page.getByText('개인 할 일에 추가했습니다.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.tasks),1);assert.deepEqual(await page.evaluate(()=>window.calls[1]),await page.evaluate(()=>window.calls[2]))})

 await test('확인된 할 일만 원본 번호로 열고 이동 중 추가 저장이나 AI 호출을 하지 않는다',async()=>{await personal();assert.equal(await page.getByRole('button',{name:'추가한 할 일 열기',exact:true}).count(),0);await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).click();const open=page.getByRole('button',{name:'추가한 할 일 열기',exact:true});await open.waitFor();await open.click();assert.deepEqual(await page.evaluate(()=>window.openedTasks),['task-one']);assert.equal(await page.evaluate(()=>window.tasks),1);assert.equal(await page.evaluate(()=>window.aiCalls),1);assert.equal(await page.evaluate(()=>window.calls.length),2);await page.getByLabel('질문 또는 부탁할 일',{exact:true}).fill('다음에 물어볼 입력');assert.equal(await open.isDisabled(),true);assert.equal(await page.getByLabel('질문 또는 부탁할 일',{exact:true}).inputValue(),'다음에 물어볼 입력');await page.getByRole('button',{name:'질문 비우기',exact:true}).click();assert.equal(await open.isEnabled(),true)})
 await test('할 일 저장 미상 동안 원본 링크가 없고 같은 요청 복구 뒤에만 열 수 있다',async()=>{await personal();await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();await page.evaluate(()=>window.taskUnknown=true);await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).click();await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'추가한 할 일 열기',exact:true}).count(),0);await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).click();await page.getByRole('button',{name:'추가한 할 일 열기',exact:true}).click();assert.deepEqual(await page.evaluate(()=>window.openedTasks),['task-one']);assert.deepEqual(await page.evaluate(()=>window.calls[1]),await page.evaluate(()=>window.calls[2]));assert.equal(await page.evaluate(()=>window.tasks),1)})
 await test('원본 이동 거부는 답변을 보존하고 조회 실패 뒤 이전 링크를 노출하지 않는다',async()=>{await personal();await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).click();await page.evaluate(()=>window.openTaskFail=true);await page.getByRole('button',{name:'추가한 할 일 열기',exact:true}).click();await page.getByText('추가한 할 일을 열지 못했습니다. 답변과 작성 중인 입력은 그대로 유지했습니다.',{exact:true}).waitFor();assert.equal(await page.getByText('개인 할 일에 추가된 제안입니다.',{exact:true}).count(),1);assert.equal(await page.evaluate(()=>window.tasks),1);assert.deepEqual(await page.evaluate(()=>window.openedTasks),[]);await page.evaluate(()=>{window.readFail=true;window.refresh()});await page.getByText('대화를 불러오지 못했습니다. 입력은 유지됩니다.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'추가한 할 일 열기',exact:true}).count(),0)})

 for(const unavailable of ['notready','readFailure'])await test('전송 전 제안은 '+unavailable+'에서도 닫고 메뉴 잠금을 해제한다',async()=>{await personal();await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();await page.getByLabel('할 일 제목',{exact:true}).fill('검토 중 제목');await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();assert.equal(await page.evaluate(()=>window.locked),true);await page.evaluate(value=>{if(value==='notready')window.scenario='notready';else window.readFail=true;window.refresh()},unavailable);if(unavailable==='notready')await page.getByRole('heading',{name:'AI 비서 연결 준비 중',exact:true}).waitFor();else await page.getByText('대화를 불러오지 못했습니다. 입력은 유지됩니다.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).isDisabled(),true);const close=page.getByRole('button',{name:'제안 검토 닫기',exact:true});assert.equal(await close.isDisabled(),false);assert.equal(await page.evaluate(()=>window.tasks),0);await close.click();await page.waitForFunction(()=>window.locked===false);assert.equal(await page.getByRole('heading',{name:'개인 할 일 확인',exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.calls.length),1);assert.equal(await page.evaluate(()=>window.pending.count()),0)})
 await test('미확정 할 일 요청은 연결 실패 뒤에도 닫지 않고 같은 키와 수정 입력을 보존한다',async()=>{await personal();await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();await page.getByLabel('할 일 제목',{exact:true}).fill('보관할 수정 제목');await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();await page.evaluate(()=>window.taskUnknown=true);await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).click();await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).waitFor();const sent=await page.evaluate(()=>window.calls[1]);await page.evaluate(()=>{window.readFail=true;window.refresh()});await page.getByText('대화를 불러오지 못했습니다. 입력은 유지됩니다.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'제안 검토 닫기',exact:true}).isDisabled(),true);assert.equal(await page.getByLabel('할 일 제목',{exact:true}).inputValue(),'보관할 수정 제목');assert.equal(await page.evaluate(()=>window.pending.count()),1);assert.equal(await page.evaluate(()=>window.locked),true);await page.evaluate(()=>window.readFail=false);await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).click();await page.getByText('개인 할 일에 추가했습니다.',{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.calls[2]),sent);assert.equal(await page.evaluate(()=>window.tasks),1)})
 await test('다른 화면에서 온 학생 근거를 자동 전송하지 않고 무손실 초안으로 돌려준다',async()=>{const evidence={kind:'observation',id:'record-one',revisionId:'revision-3',sourceHash:'a'.repeat(64),epoch:4,start:0,end:8};const studentContext={studentId:'student-one',courseId:'course-one',evidence:[evidence]};await page.evaluate(studentContext=>window.setContext({id:'context-one',request:{mode:'personal',intent:'student_record_draft',prompt:'선택한 관찰로 초안을 만들어 주세요.',references:[],studentContext}}),studentContext);await page.getByRole('button',{name:'전달받은 요청 사용',exact:true}).click();await settle();assert.equal(await page.evaluate(()=>window.calls.length),0);assert.equal(await page.getByLabel('요청 종류',{exact:true}).inputValue(),'student_record_draft');await page.getByRole('button',{name:'AI에게 요청',exact:true}).click();await page.getByRole('button',{name:'이 초안을 작성 화면으로 보내기',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.drafts.length),0);await page.getByRole('button',{name:'이 초안을 작성 화면으로 보내기',exact:true}).click();const draft=await page.evaluate(()=>window.drafts[0]);assert.equal(await page.getByRole('button',{name:'메시지 초안으로 사용',exact:true}).count(),0);assert.deepEqual(draft.studentContext,studentContext);assert.deepEqual(draft.segments[0].citations[0].reference,evidence)})
 await test('입력 중 모드·이전 대화·전달 요청 전환은 질문을 조용히 덮어쓰지 않는다',async()=>{await page.getByLabel('질문 또는 부탁할 일',{exact:true}).fill('현재 입력 보존');await page.evaluate(()=>window.setContext({id:'next',request:{mode:'school',intent:'school_advice',prompt:'다른 입력',references:[],studentContext:null}}));await page.getByRole('button',{name:'전달받은 요청 사용',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'전달받은 요청 사용',exact:true}).isDisabled(),true);await page.getByText('자료 범위 변경',{exact:true}).click();assert.equal(await page.getByRole('button',{name:'내 개인 비서',exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'새 대화',exact:true}).isDisabled(),true);assert.equal(await page.getByLabel('질문 또는 부탁할 일',{exact:true}).inputValue(),'현재 입력 보존')})
 await test('연결 재조회 실패와 복구 뒤에도 질문·커서를 보존한다',async()=>{const field=page.getByLabel('질문 또는 부탁할 일',{exact:true});await field.fill('재연결에도 남을 질문');await field.evaluate(node=>{node.focus();node.setSelectionRange(2,5)});await page.evaluate(()=>{window.readFail=true;window.refresh()});await page.getByText('대화를 불러오지 못했습니다. 입력은 유지됩니다.',{exact:true}).waitFor();assert.equal(await field.inputValue(),'재연결에도 남을 질문');assert.deepEqual(await field.evaluate(node=>[node.selectionStart,node.selectionEnd]),[2,5]);const retry=page.getByRole('button',{name:'연결 다시 확인',exact:true})
  assert.equal(await retry.count(),1)
  assert.ok((await retry.boundingBox()).y < (await field.boundingBox()).y)
  await page.evaluate(()=>window.readFail=false)
  await retry.click()
  await settle()
  assert.equal(await field.inputValue(),'재연결에도 남을 질문')
  assert.equal(await page.locator('.assistant-tools .assistant-reconnect').count(),1)})
 await test('문서 내용 초안은 검토용 텍스트로 내려받고 자동 파일 제출하지 않는다',async()=>{await page.locator('.assistant-request-settings summary').click();await page.getByLabel('요청 종류',{exact:true}).selectOption('document_draft');await ask('문서 내용을 초안으로 정리해 주세요.');const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'내용 초안 내려받기',exact:true}).click();const download=await downloadPromise;assert.equal(download.suggestedFilename(),'검토용-내용초안.txt');assert.equal(await page.evaluate(()=>window.tasks),0);assert.equal(await page.evaluate(()=>window.drafts.length),0)})
 await test('재조회 실패 뒤 이전 답변과 초안 전달은 다시 검증할 때까지 숨긴다',async()=>{await ask();await page.getByRole('heading',{name:'AI 답변',exact:true}).waitFor();await page.evaluate(()=>{window.readFail=true;window.refresh()});await page.getByText('대화를 불러오지 못했습니다. 입력은 유지됩니다.',{exact:true}).waitFor();assert.equal(await page.getByRole('heading',{name:'AI 답변',exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'이 초안을 작성 화면으로 보내기',exact:true}).count(),0)})
 await test('AI 답변은 메신저 초안으로만 전달하고 입력 중 전환과 학생 초안 전송을 막는다',async()=>{await ask();const button=page.getByRole('button',{name:'메시지 초안으로 사용',exact:true});await button.waitFor();assert.equal(await page.evaluate(()=>window.messageDrafts.length),0);await page.getByLabel('질문 또는 부탁할 일',{exact:true}).fill('작성 중 질문');assert.equal(await button.isDisabled(),true);await page.getByRole('button',{name:'질문 비우기',exact:true}).click();await button.click();const draft=await page.evaluate(()=>window.messageDrafts[0]);assert.equal(draft.body,'담당자에게 제출해 주세요.');assert.equal(draft.requestId,await page.evaluate(()=>window.calls[0].key));assert.equal(await page.evaluate(()=>window.calls.length),1);assert.equal(await page.evaluate(()=>window.tasks),0)})
 await test('320px 화면에서 긴 질문·미확정 요청 번호도 가로로 넘치지 않는다',async()=>{await page.setViewportSize({width:320,height:740});await page.evaluate(()=>window.pendingOnce=true);await ask('긴질문'.repeat(300));await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)})

 await test('긴 과거 제안은 원문을 자르지 않고 120·2000자 경계를 수정한 뒤 확정한다',async()=>{await page.evaluate(()=>window.proposalInput={title:'😀'.repeat(200),notes:'메'.repeat(4000),dueDate:''});await personal();await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();const title=page.getByLabel('할 일 제목',{exact:true}),notes=page.getByLabel('할 일 메모',{exact:true}),review=page.getByRole('button',{name:'추가할 내용 확인',exact:true});assert.equal(await title.inputValue(),'😀'.repeat(200));assert.equal(await notes.inputValue(),'메'.repeat(4000));assert.equal(await review.isDisabled(),true);assert.match(await page.getByRole('alert').innerText(),/제목은 120자/);await title.fill('😀'.repeat(120));assert.equal(await title.inputValue(),'😀'.repeat(120));assert.match(await page.getByRole('alert').innerText(),/메모는 2000자/);await notes.fill('😀'.repeat(2001));assert.equal(await notes.inputValue(),'😀'.repeat(2001));assert.equal(await review.isDisabled(),true);assert.equal(await page.evaluate(()=>window.tasks),0);await notes.fill('😀'.repeat(2000));assert.equal(await review.isDisabled(),false);await review.click();await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).click();await page.getByText('개인 할 일에 추가했습니다.',{exact:true}).waitFor();const sent=await page.evaluate(()=>window.calls[1]);assert.equal(sent.input.input.title,'😀'.repeat(120));assert.equal(sent.input.input.notes,'😀'.repeat(2000));assert.equal(await page.evaluate(()=>window.tasks),1)})
 await test('확인 화면은 앞뒤 공백을 정리한 실제 저장 내용과 같고 다시 수정할 수 있다',async()=>{await personal();await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();await page.getByLabel('할 일 제목',{exact:true}).fill('  확인할 일  ');await page.getByLabel('할 일 메모',{exact:true}).fill('\n 수정한 메모 \n');await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();assert.equal(await page.getByLabel('할 일 제목',{exact:true}).inputValue(),'확인할 일');assert.equal(await page.getByLabel('할 일 메모',{exact:true}).inputValue(),'수정한 메모');await page.getByRole('button',{name:'다시 수정',exact:true}).click();await page.getByLabel('할 일 제목',{exact:true}).fill('두 번째 수정');await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).click();await page.getByText('개인 할 일에 추가했습니다.',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.calls[1].input.input.title),'두 번째 수정')})
 await test('빈 제목은 입력 안내와 함께 확정을 막고 수정값을 재마운트 후 보존한다',async()=>{await personal();await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();await page.getByLabel('할 일 제목',{exact:true}).fill('   ');await page.getByLabel('할 일 메모',{exact:true}).fill('남겨둘 메모');assert.equal(await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).isDisabled(),true);assert.match(await page.getByRole('alert').innerText(),/제목을 입력/);assert.equal(await page.evaluate(()=>window.tasks),0);await page.evaluate(()=>window.setShow(false));await settle();await page.evaluate(()=>window.setShow(true));await page.getByRole('heading',{name:'개인 할 일 확인',exact:true}).waitFor();assert.equal(await page.getByLabel('할 일 제목',{exact:true}).inputValue(),'   ');assert.equal(await page.getByLabel('할 일 메모',{exact:true}).inputValue(),'남겨둘 메모')})
 await test('깨진 서버 저장 응답은 입력 오류로 오인하지 않고 실제 어댑터가 같은 요청만 복구한다',async()=>{await personal();await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();await page.getByLabel('할 일 제목',{exact:true}).fill('원번호 보존');await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();await page.evaluate(()=>window.badTaskReceipt=true);await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).click();await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).waitFor();assert.match(await page.getByRole('alert').innerText(),/결과를 확인하지 못했습니다/);const original=await page.evaluate(()=>window.calls[1]);await page.evaluate(()=>window.setShow(false));await settle();await page.evaluate(()=>window.setShow(true));await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).click();await page.getByText('개인 할 일에 추가했습니다.',{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.calls[2]),original);assert.equal(await page.evaluate(()=>window.tasks),1)})
 await test('과거 한도 초과의 미확정 명령은 번호와 원문을 보존하고 자동 수정해 보내지 않는다',async()=>{await page.evaluate(()=>{window.setShow(false);window.seedPending({kind:'confirmTask',input:{threadId:'thread-one',proposalId:'proposal-one',expectedVersion:1,input:{title:'가'.repeat(200),notes:'원명령',dueDate:''}}})});await settle();await page.evaluate(()=>window.setShow(true));await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).isDisabled(),true);const details=page.locator('.assistant-pending .assistant-request-details');assert.equal(await details.evaluate(element=>element.open),false);await details.locator('summary').click();assert.match(await details.innerText(),/legacy-task-key-123/);assert.equal(await page.evaluate(()=>window.pending.count()),1);assert.equal(await page.evaluate(()=>window.calls.length),0);assert.equal(await page.evaluate(()=>window.tasks),0)})

 await test('저장 완료가 늦게 와도 재마운트 복구와 새 입력을 덮어쓰지 않는다',async()=>{await personal();await page.getByRole('button',{name:'할 일 제안 검토',exact:true}).click();await page.getByLabel('할 일 제목',{exact:true}).fill('지연 응답의 원제목');await page.getByRole('button',{name:'추가할 내용 확인',exact:true}).click();await page.evaluate(()=>window.deferTask=true);await page.getByRole('button',{name:'확인한 할 일 추가',exact:true}).click();await page.waitForFunction(()=>typeof window.releaseTask==='function');const original=await page.evaluate(()=>window.calls[1]);await page.evaluate(()=>window.setShow(false));await settle();await page.evaluate(()=>window.setShow(true));await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).click();await page.getByText('개인 할 일에 추가했습니다.',{exact:true}).waitFor();assert.deepEqual(await page.evaluate(()=>window.calls[2]),original);await page.getByLabel('질문 또는 부탁할 일',{exact:true}).fill('늦은 응답 이후의 새 입력');await page.evaluate(()=>window.releaseTask());await settle();assert.equal(await page.getByLabel('질문 또는 부탁할 일',{exact:true}).inputValue(),'늦은 응답 이후의 새 입력');assert.equal(await page.evaluate(()=>window.updated),1);assert.equal(await page.evaluate(()=>window.tasks),1);assert.equal(await page.evaluate(()=>window.pending.count()),0)})
 await test('과거 공백 포함 미확정 명령은 동일 키의 내용을 바꾸어 재전송하지 않는다',async()=>{const original={kind:'confirmTask',input:{threadId:'thread-one',proposalId:'proposal-one',expectedVersion:1,input:{title:' 원 제목 ',notes:' 원 메모 ',dueDate:''}}};await page.evaluate(command=>{window.setShow(false);window.seedPending(command)},original);await settle();await page.evaluate(()=>window.setShow(true));await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'같은 요청으로 결과 확인',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.pending.count()),1);assert.equal(await page.evaluate(()=>window.calls.length),0);assert.match(await page.locator('.assistant-pending').innerText(),/원 요청을 유지/);assert.equal(await page.evaluate(()=>window.tasks),0)})

 await test('질문도 코드포인트로 세고 붙여넣은 초과 입력을 자르지 않고 전송을 막는다',async()=>{const field=page.getByLabel('질문 또는 부탁할 일',{exact:true}),send=page.getByRole('button',{name:'AI에게 요청',exact:true});await field.fill('😀'.repeat(4001));assert.equal(await field.inputValue(),'😀'.repeat(4001));assert.equal(await send.isDisabled(),true);assert.match(await page.getByRole('alert').innerText(),/질문은 4000자/);assert.equal(await page.evaluate(()=>window.calls.length),0);await field.fill('😀'.repeat(4000));assert.equal(await field.inputValue(),'😀'.repeat(4000));assert.equal(await send.isDisabled(),false);await send.click();await page.getByRole('heading',{name:'AI 답변',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.calls[0].input.prompt),'😀'.repeat(4000))})
 for (const recoverFirst of [false, true]) await test(`할 일 ${recoverFirst ? '원키 복구' : '최초 접수'} 뒤 화면 갱신 실패는 저장 성공을 미확정으로 바꾸지 않는다`, async () => {
  await personal()
  await page.getByRole('button', { name: '할 일 제안 검토', exact: true }).click()
  await page.getByRole('button', { name: '추가할 내용 확인', exact: true }).click()
  await page.evaluate(recover => { window.taskUnknown = recover; Object.defineProperty(window, 'updated', { configurable: true, get() { throw new Error('합성 후속 화면 갱신 실패') } }) }, recoverFirst)
  await page.getByRole('button', { name: '확인한 할 일 추가', exact: true }).click()
  if (recoverFirst) {
    await page.getByRole('button', { name: '같은 요청으로 결과 확인', exact: true }).click()
    assert.deepEqual(await page.evaluate(() => window.calls[1]), await page.evaluate(() => window.calls[2]))
  }
  await page.getByText('개인 할 일에 추가했습니다.', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.tasks), 1)
  assert.equal(await page.evaluate(() => window.pending.count()), 0)
  assert.match(await page.getByRole('alert').innerText(), /저장은 확인했지만 후속 화면을 갱신하지 못했습니다/)
  assert.doesNotMatch(await page.getByRole('alert').innerText(), /결과를 확인하지 못했습니다/)
  assert.equal(await page.getByRole('button', { name: '같은 요청으로 결과 확인', exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '할 일 제안 검토', exact: true }).count(), 0)
  await page.getByRole('button', { name: '추가한 할 일 열기', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.openedTasks), ['task-one'])
  assert.equal(await page.evaluate(() => window.calls.filter(row => row.kind === 'confirmTask').length), recoverFirst ? 2 : 1)
  assert.equal(await page.evaluate(() => window.aiCalls), 1)
 })
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log('AI 비서 브라우저: '+passed+'개 통과')
}finally{await browser.close()}
