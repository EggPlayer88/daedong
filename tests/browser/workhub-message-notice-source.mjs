// 실제 관리자·참여자 셸과 메신저를 사용한다. NT1 모양의 합성 알림만 조회하며 외부 요청은 차단한다.
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './launch-browser.mjs'
import { clickWorkspaceMenu } from '../helpers/workspace-menu.mjs'

const bundle = buildSync({stdin:{contents:`
import './tests/browser/reset-fixture-checkpoint';
import React from 'react';import{createRoot}from'react-dom/client';
import{ConnectedWorkspace}from'./apps/workhub/src/app/ConnectedWorkspace';
import{ParticipantWorkspace}from'./apps/workhub/src/participation/ParticipantWorkspace';
import{ContractError}from'./apps/workhub/src/contracts';
import{createMemoryAdapter}from'./apps/workhub/src/preview/memory-adapter';
import{fixtureData,relationLabels}from'./apps/workhub/src/preview/fixtures';
import{createWorkflowStore}from'./apps/workhub/src/workflows/store';
const data=structuredClone(fixtureData),calendar=createMemoryAdapter(data,0),tasks=createWorkflowStore({members:data.memberships,date:data.basisDate});
const now='2026-11-16T00:00:00Z',member='gaon-soyeon',school='fixture-school-gaon';
const base=calendar.info(),ctx={...base,schools:base.schools.filter(s=>s.id===school),memberships:base.memberships.filter(m=>m.schoolId===school),schoolLabels:{[school]:relationLabels},relationLabels};
const identity={userId:'fixture-soyeon',approved:true,profile:{id:'fixture-soyeon',name:'합성 교사',email:'test@example.invalid',role:window.mode==='participant'?'teacher':'superadmin',extra_permissions:[],department_id:null,is_active:true}};
let identityChanged=()=>{},invalidated=()=>{};
const recipient={memberId:'gaon-minjun',schoolId:school,name:'이민준',department:'교무부',version:1};
const thread=id=>({id,schoolId:school,kind:'direct',title:id==='notice-thread'?'알림의 정확한 대화':'다른 대화',participants:[{memberId:member,schoolId:school,name:'한소연',department:'',version:1},recipient],version:1,latestSequence:2,readSequence:0,unreadCount:2,updatedAt:now,canSend:true});
const message=id=>({id:'message-'+id,schoolId:school,threadId:id,senderMemberId:recipient.memberId,senderName:recipient.name,sequence:2,body:id==='notice-thread'?'알림에서 연 정확한 메시지입니다.':'다른 대화의 메시지입니다.',createdAt:now,attachments:[]});
const notices=[1,2].map(n=>({id:'notice-'+n,schoolId:school,ownerMemberId:member,title:n===1?'새 메시지 도착':'같은 대화의 새 답장',body:'받은 메시지 원본을 확인해 주세요.',createdAt:now,readAt:null,version:1,source:{module:'messages',id:'notice-thread'}}));
window.qa={calls:[],writes:[],fail:null,hold:false,releases:[],invalidate(){identity.approved=false;if(window.mode==='participant')invalidated(new ContractError('FORBIDDEN'));else identityChanged()},release(){window.qa.releases.splice(0).forEach(r=>r())}};
const env=(value,ok=true)=>({contractVersion:1,schoolId:school,memberId:member,userId:identity.userId,ok,...(ok?{data:value}:{error:{code:value}})});
const connection={async getIdentity(){return structuredClone(identity)},async loadContext(){return structuredClone(ctx)},info(){return structuredClone(ctx)},subscribeIdentity(f){identityChanged=f;return()=>{}},subscribeInvalidation(f){invalidated=f;return()=>{}},async checkReadiness(){return{stage:'ready',code:'READY',checkedAt:now,readySchoolCount:1}},async rpcVerified(name,args){window.qa.calls.push({name,args:structuredClone(args)});
if(name==='workhub_calendar_list')return calendar.list(args.p_member_id);
if(name==='workhub_task_list')return tasks.listTasks(args.p_member_id);
if(name==='workhub_messaging_readiness')return env({available:true,reason:'ready',limits:{bodyCharacters:5000,titleCharacters:100,recipients:100},attachments:'not_configured',...(window.qa.extended?{search:'message_search_v1'}:{})});
if(name==='workhub_message_threads')return env({items:window.qa.mixed?[thread('other-thread'),thread('notice-thread')]:[thread('other-thread')],nextCursor:null});
if(name==='workhub_message_recipients')return env({items:[recipient],nextCursor:null});
if(name==='workhub_inbox_list'){
  const items=structuredClone(notices)
  if(window.qa.extra)for(const module of ['messages','collections'])items.push({...notices[1],id:'other-'+module,title:'별도 알림 '+module,source:{module,id:'other-thread'}})
  return env({items,nextCursor:null})
}
if(name==='workhub_message_mutate'&&window.qa.extra){
  const cmd=args.p_command
  window.qa.writes.push(cmd)
  if(cmd.kind==='read_notice'){
    const item=notices.find(n=>n.id===cmd.noticeId)
    item.readAt=now;item.version++
    return env({kind:cmd.kind,requestKey:args.p_request_key,recordedAt:now,deliveries:[],threadId:null,throughSequence:null,noticeId:item.id,version:item.version})
  }
  if(cmd.kind==='read_thread')return env({...cmd,requestKey:args.p_request_key,recordedAt:now,deliveries:[],noticeId:null,version:null})
  throw Error('예상하지 않은 발송')
}
if(window.qa.extended&&(name==='workhub_message_search'||name==='workhub_message_get')){
  const query=name==='workhub_message_search', old=query?args.p_cursor==='second':args.p_before_cursor==='old-page'
  const target={...thread('archive'),latestSequence:80}
  const row={...message('archive'),id:old?'past':'recent',sequence:old?3:80,body:old?'이전 원문':'학급 활동 '.repeat(30)+'회의 결정 사항',createdAt:'2026-12-18T01:00:00Z',
    attachments:[{id:old?'f1':'f2',name:old?'회의 안건.pdf':'회의 결과.pdf',bytes:55,sha256:'a'.repeat(64),profile:'pdf_structure_v1'}]}
  if(query)return env({items:[{message:row,thread:target,before:old?'old-page':null}],nextCursor:old?null:'second'})
  return env({thread:target,items:[row],nextCursor:'older'})
}
if(name==='workhub_message_get'&&window.qa.search){
  if(window.qa.mixed&&args.p_thread_id==='notice-thread')return env({thread:thread('notice-thread'),
    items:[{...message('notice-thread'),body:'회의록을 그대로 볼 수 있는 대화'}],nextCursor:null})
  if(args.p_thread_id!=='other-thread')throw Error('목록 밖 대화 조회')
  if(window.qa.fail)return env(window.qa.fail,false)
  const sequence=Number(args.p_before_cursor||7)
  const row={...message('other-thread'),sequence,id:'hit-'+sequence,
    createdAt:sequence===2?'2026-12-18T15:00:00Z':'2026-12-17T15:00:00Z',
    body:sequence===1?'첨부만 일치하는 과거 원문':'회의록 검색 대상 '+sequence,
    attachments:sequence===1?[{id:'file-hit',name:'회의록_DEC.HWPX',bytes:55,sha256:'a'.repeat(64),profile:'hwpx_basic_v1'}]:[]}
  return env({thread:{...thread('other-thread'),latestSequence:7},items:[row],nextCursor:sequence>1?String(sequence-1):null})
}
if(name==='workhub_message_get'){const id=args.p_thread_id;if(window.qa.hold&&id==='notice-thread')await new Promise(resolve=>window.qa.releases.push(resolve));if(window.qa.fail)return env(window.qa.fail,false);return env({thread:thread(id),items:[message(id)],nextCursor:null})}
if(/(?:_mutate|_execute|_commit|_ask|_confirm|_apply)$/.test(name)){window.qa.writes.push({name,args});throw new Error('자동 기록 금지: '+name)}
throw new ContractError('QUERY_FAILED');}};
createRoot(document.getElementById('root')).render(window.mode==='participant'?<ParticipantWorkspace access={{userId:identity.userId,schoolId:school,memberId:member,scopes:['messages'],expiresAt:'2099-12-31T00:00:00Z',revision:1}} connection={connection}/>:<ConnectedWorkspace expectedUserId={identity.userId} legacyHomeHref="/legacy" connection={connection}/>);
`,resolveDir:fileURLToPath(new URL('../../',import.meta.url)),loader:'tsx'},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.env':JSON.stringify({MODE:'test',VITE_SUPABASE_URL:'http://localhost.invalid',VITE_SUPABASE_ANON_KEY:'synthetic'}),'process.env.NODE_ENV':'"production"'},logLevel:'silent'}).outputFiles[0].text

const browser=await launchBrowser(),context=await browser.newContext({viewport:{width:1280,height:950}}),page=await context.newPage()
const errors=[],external=[],origin='http://127.0.0.1:5294/'
let passed=0
page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message))
await context.route('**/*',route=>{if(!route.request().url().startsWith(origin)){external.push(route.request().url());return route.abort()}return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div></body></html>'})})
const button=name=>page.getByRole('button',{name,exact:true}),detail=()=>page.getByRole('region',{name:'선택한 대화',exact:true})
const notice=title=>page.locator('.messaging-notice').filter({has:page.getByRole('heading',{name:title,exact:true})})
async function noWrite(){assert.deepEqual(await page.evaluate(()=>window.qa.writes),[])}
async function inbox(mode){
  if(mode==='assistant'){
    await button('AI 비서').first().click();const input=page.getByLabel('질문 또는 부탁할 일',{exact:true});await input.and(page.locator(':enabled')).waitFor();await input.fill('업무 알림 보여줘');await button('확인하기').click()
  }else{if(mode==='admin')await clickWorkspaceMenu(page,'메시지와 알림');await button('업무 알림').click()}
  await notice('새 메시지 도착').getByRole('button',{name:'메시지 원본 열기',exact:true}).waitFor()
}
async function boot(mode){await page.goto(origin+'notice-source');await page.evaluate(value=>window.mode=value,mode);await page.addScriptTag({content:bundle});if(mode==='participant')await page.getByRole('heading',{name:'메시지와 알림',level:2,exact:true}).waitFor();else await button('AI 비서').first().waitFor();await inbox(mode)}
async function test(mode,label,run){try{await boot(mode);await run();await noWrite();passed++;console.log('  ✓ '+mode+' · '+label)}catch(error){console.error(await page.locator('body').innerText());console.error(await page.evaluate(()=>window.qa.calls));console.error(errors);throw error}}
async function open(title='새 메시지 도착'){await notice(title).getByRole('button',{name:'메시지 원본 열기',exact:true}).click()}
async function returnInbox(mode){
  assert.equal(await button('홈으로 돌아가기').count(),0,'알림 출처를 홈 출처로 잘못 표시하지 않아야 합니다')
  if(mode==='assistant'){
    assert.equal(await button('발송 결과로 돌아가기').count(),0,'AI 알림에서 연 대화를 닫아 빈 작성 화면으로 보내지 않아야 합니다')
    assert.equal(await page.getByRole('heading',{name:'대화 확인',exact:true}).count(),1)
  }
  const back=button('업무 알림으로 돌아가기');assert.equal(await back.count(),1,'같은 복귀 버튼을 중복 표시하지 않아야 합니다');await back.click();await notice('새 메시지 도착').waitFor()
  assert.equal(await page.getByText('알림에서 연 정확한 메시지입니다.',{exact:true}).count(),0)
  assert.equal(await button('홈으로 돌아가기').count(),0)
  if(mode==='assistant')assert.equal(new URL(page.url()).searchParams.get('view'),'assistant','AI에서 연 알림은 AI 업무 안으로 돌아와야 합니다')
  else if(mode==='admin')assert.equal(new URL(page.url()).searchParams.get('view'),'messages')
  else assert.equal(new URL(page.url()).searchParams.get('view')??'messages','messages')
}
async function exactThread(){await detail().getByText('알림에서 연 정확한 메시지입니다.',{exact:true}).waitFor();assert.equal(await detail().getByText('다른 대화의 메시지입니다.',{exact:true}).count(),0);assert.equal(await detail().getByRole('heading',{name:'알림의 정확한 대화',exact:true}).count(),1)}
try{
 for(const mode of ['admin','assistant','participant']){
  await test(mode,'알림 목록 밖의 정확한 대화를 열고 같은 대화의 두 번째 알림도 재조회한다',async()=>{
    assert.equal(await page.locator('.messaging-notice-group').count(),1)
    await page.getByText('알림 2건 · 읽지 않은 알림 2건',{exact:true}).waitFor()
    assert.equal(await page.locator('.messaging-notice:visible').count(),1)
    await open();await exactThread();assert.deepEqual(await page.evaluate(()=>window.qa.calls.filter(c=>c.name==='workhub_message_get').map(c=>c.args.p_thread_id)),['notice-thread'])
    // 원본 열기는 읽음 표시와 다르다. 알림 2건 모두 미읽음 상태를 유지한다.
    await returnInbox(mode);assert.deepEqual(await page.locator('.messaging-notice').evaluateAll(items=>items.map(item=>item.dataset.read)),['false','false']);await page.getByText('이전 알림 1건 보기',{exact:true}).click();await open('같은 대화의 새 답장');await exactThread()
    assert.deepEqual(await page.evaluate(()=>window.qa.calls.filter(c=>c.name==='workhub_message_get').map(c=>c.args.p_thread_id)),['notice-thread','notice-thread'])
    // AI 비서 안에서는 원본을 새 작업으로 열고, 일반 메신저는 출발한 알림까지 복귀한다.
    if(mode!=='assistant'){
      await returnInbox(mode)
      await notice('같은 대화의 새 답장').locator('.messaging-notice-open:focus').waitFor()
    }
  })
  for(const code of ['NOT_FOUND','FORBIDDEN'])await test(mode,code+'면 다른 대화를 대신 열거나 읽음을 기록하지 않는다',async()=>{
    await page.evaluate(value=>window.qa.fail=value,code);await open();await (code==='FORBIDDEN'?page.getByText('현재 학교의 메시지 이용 권한을 다시 확인해 주세요.',{exact:true}):button('요청한 대화 다시 확인')).waitFor();assert.equal(await page.getByText('알림에서 연 정확한 메시지입니다.',{exact:true}).count(),0);assert.equal(await page.getByText('다른 대화의 메시지입니다.',{exact:true}).count(),0)
  })
  await test(mode,'늦은 원본 응답은 이후에 선택한 대화를 덮지 않는다',async()=>{
    await page.evaluate(()=>window.qa.hold=true);await open();await page.waitForFunction(()=>window.qa.releases.length===1)
    // AI 원본을 불러오는 동안에도 일반 메시지 목록으로 이동할 수 있으며 늦은 응답은 새 선택을 덮지 않는다.
    if(mode==='assistant')await clickWorkspaceMenu(page,'메시지와 알림');await page.getByRole('button',{name:/다른 대화.*읽지/}).click();await detail().getByText('다른 대화의 메시지입니다.',{exact:true}).waitFor();await page.evaluate(()=>window.qa.release());await page.waitForTimeout(40)
    assert.equal(await detail().getByText('알림에서 연 정확한 메시지입니다.',{exact:true}).count(),0)
  })
  await test(mode,'조회 도중 신원·참여 권한이 무효화되면 늦은 원본을 다시 노출하지 않는다',async()=>{
    await page.evaluate(()=>window.qa.hold=true);await open();await page.waitForFunction(()=>window.qa.releases.length===1);await page.evaluate(()=>window.qa.invalidate());await page.getByText(mode==='participant'?'현재 참여 허용과 학교 소속을 다시 확인해 주세요.':/현재 로그인 계정으로 신축 시험 화면을 이용할 수 없습니다/).waitFor();await page.evaluate(()=>window.qa.release());await page.waitForTimeout(40);assert.equal(await page.getByText('알림에서 연 정확한 메시지입니다.',{exact:true}).count(),0)
  })
  await test(mode,'원본 조회 중 알림으로 돌아온 뒤 늦은 응답이 대화를 다시 열지 않는다',async()=>{
    await page.evaluate(()=>window.qa.hold=true);await open();await page.waitForFunction(()=>window.qa.releases.length===1);await returnInbox(mode);await page.evaluate(()=>window.qa.release());await page.waitForTimeout(40)
    assert.equal(await page.getByText('알림에서 연 정확한 메시지입니다.',{exact:true}).count(),0);assert.deepEqual(await page.locator('.messaging-notice').evaluateAll(items=>items.map(item=>item.dataset.read)),['false','false'])
    assert.equal(await page.evaluate(()=>window.qa.calls.filter(c=>c.name==='workhub_message_get').length),1,'복귀한 원래 요청을 다시 자동 조회하지 않아야 합니다')
  })
  await test(mode,'답장 작성 중에는 복귀를 막고 입력을 접은 뒤 알림으로 돌아와도 답장을 보존한다',async()=>{
    await open();await exactThread();await button('답장').click();const input=page.getByRole('form',{name:'답장 작성',exact:true}).getByLabel('메시지',{exact:true});await input.fill('알림 복귀 후에도 보존할 답장\n두 번째 줄')
    const back=button('업무 알림으로 돌아가기');await back.and(page.locator(':disabled')).waitFor();assert.equal(await back.isDisabled(),true);assert.equal(await button('홈으로 돌아가기').count(),0)
    await button(mode==='assistant'?'입력 보관하고 접기':'입력 접고 목록 보기').click();await back.and(page.locator(':enabled')).waitFor();await returnInbox(mode)
    await button('작성 계속하기').click();assert.equal(await page.getByRole('form',{name:'답장 작성',exact:true}).getByLabel('메시지',{exact:true}).inputValue(),'알림 복귀 후에도 보존할 답장\n두 번째 줄')
  })
  if(mode!=='assistant')await test(mode,'알림에서 들어온 뒤 다른 대화를 선택해도 처음 알림으로 돌아간다',async()=>{
    await open();await exactThread();await page.getByRole('button',{name:/다른 대화.*읽지/}).click();await detail().getByText('다른 대화의 메시지입니다.',{exact:true}).waitFor();await returnInbox(mode)
    assert.equal(await page.getByText('다른 대화의 메시지입니다.',{exact:true}).count(),0);assert.deepEqual(await page.locator('.messaging-notice').evaluateAll(items=>items.map(item=>item.dataset.read)),['false','false'])
  })
 }
 await test('participant','원문을 열 수 없는 대화의 발췌와 검색 대기만 지우고 다른 대화와 조건을 유지한다',async()=>{
   await page.evaluate(()=>{window.qa.search=true;window.qa.mixed=true})
   await button('대화').click()
   await button('새로고침').click()
   await page.getByRole('button',{name:/알림의 정확한 대화.*읽지/}).waitFor()
   await page.getByText('본문·첨부 파일명·기간 검색',{exact:true}).click()
   const search=page.locator('.messaging-content-search')
   const field=search.getByLabel('본문 또는 첨부 파일명')
   await field.fill('회의록')
   await button('메시지 찾기').click()
   await search.getByText(/6건 중 6건 일치.*일부만/).waitFor()
   await page.evaluate(()=>window.qa.fail='NOT_FOUND')
   await search.getByText('회의록 검색 대상 7',{exact:true}).click()
   await button('요청한 대화 다시 확인').waitFor()
   await search.getByText(/1건 중 1건 일치/).waitFor()
   assert.equal(await search.locator('li').count(),1)
   assert.equal(await search.getByText(/회의록 검색 대상/).count(),0)
   assert.equal(await button('이어서 더 검색').count(),0)
   assert.equal(await field.inputValue(),'회의록')
   await search.getByText('회의록을 그대로 볼 수 있는 대화',{exact:true}).click()
   await detail().getByText('회의록을 그대로 볼 수 있는 대화',{exact:true}).waitFor()
   assert.deepEqual(await page.evaluate(()=>window.qa.writes),[])
 })
 await test('participant','전체 검색은 목록 밖의 과거 원문으로 바로 이동하고 보낸 사람·첨부 조건과 초점을 되돌린다',async()=>{
   await page.setViewportSize({width:360,height:760})
   await page.evaluate(()=>window.qa.extended=true)
   await button('새로고침').click()
   await button('대화').click()
   await page.getByText('본문·첨부 파일명·기간 검색',{exact:true}).click()
   const search=page.locator('.messaging-content-search')
   await search.getByText(/참여한 모든 대화/).waitFor()
   await search.getByLabel('본문 또는 첨부 파일명').fill('회의')
   await search.getByLabel('보낸 사람').fill('민준')
   await search.getByLabel('첨부 유형').selectOption('pdf')
   await search.getByLabel('시작일').fill('2026-12-18')
   const calls=()=>page.evaluate(()=>window.qa.calls.filter(c=>['workhub_message_search','workhub_message_get'].includes(c.name)).map(c=>c.args))
   assert.deepEqual(await calls(),[])
   await button('메시지 찾기').click()
   await search.getByText(/검색 결과 1건.*다음 결과/).waitFor()
   await search.getByText(/^….*회의 결정 사항$/).waitFor()
   await button('이어서 더 검색').click()
   await search.getByText(/검색 결과 2건.*끝까지/).waitFor()
   const hit=search.getByRole('button',{name:/회의 안건/})
   assert(await search.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
   await hit.click()
   await detail().locator('li[aria-current=true]').getByText('이전 원문',{exact:true}).waitFor()
   const requests=await calls()
   assert.equal(requests.length,3)
   assert.deepEqual(requests[0].p_filter,{sender:'민준',text:'회의',from:'2026-12-18',to:'',file:'pdf'})
   assert.equal(requests[1].p_cursor,'second')
   assert.equal(requests[2].p_thread_id,'archive')
   assert.equal(requests[2].p_before_cursor,'old-page')
   assert.equal(await detail().getByRole('button',{name:/검색 결과로/}).count(),1)
   await button('검색 결과로 복귀').click()
   await hit.and(page.locator(':focus')).waitFor()
   assert.equal(await search.getByLabel('보낸 사람').inputValue(),'민준')
   assert.equal(await search.getByLabel('첨부 유형').inputValue(),'pdf')
   await button('조건 지우기').click()
   assert.equal(await hit.count(),0)
   assert.equal(await button('메시지 찾기').isDisabled(),true)
 })
 await test('participant','좁은 화면에서 본문·첨부·한국 날짜 검색, 이전 쪽 원본과 위치 복귀, 실패 후 재검색',async()=>{
   await page.setViewportSize({width:360,height:760})
   await page.evaluate(()=>window.qa.search=true)
   await button('대화').click()
   await page.getByText('본문·첨부 파일명·기간 검색',{exact:true}).click()
   const search=page.locator('.messaging-content-search')
   const field=search.getByLabel('본문 또는 첨부 파일명')
   await field.fill('회의록')
   await search.getByLabel('시작일').fill('2026-12-18')
   await search.getByLabel('종료일').fill('2026-12-17')
   await button('메시지 찾기').click()
   await search.getByRole('alert').waitFor()
   assert.equal(await page.evaluate(()=>window.qa.calls.filter(c=>c.name==='workhub_message_get').length),0)
   await search.getByLabel('종료일').fill('2026-12-18')
   await button('메시지 찾기').click()
   await search.getByText(/6건 중 5건 일치.*일부만/).waitFor()
   assert.equal(await search.getByText('회의록 검색 대상 2',{exact:true}).count(),0)
   assert.equal(await page.evaluate(()=>window.qa.calls.filter(c=>c.name==='workhub_message_get').length),6)
   await button('이어서 더 검색').click()
   await search.getByText(/7건 중 6건 일치/).waitFor()
   const hit=search.getByRole('button',{name:/회의록_DEC/})
   await hit.evaluate(el=>el.scrollIntoView({block:'center'}))
   const position=()=>hit.evaluate(el=>({top:el.getBoundingClientRect().top,list:el.closest('ul').scrollTop}))
   const before=await position()
   assert(before.list>0)
   await hit.click()
   const original=detail().locator('li[aria-current=true]')
   await original.getByText('첨부만 일치하는 과거 원문',{exact:true}).waitFor()
   await original.and(page.locator(':focus')).waitFor()
   assert.equal(await original.evaluate(el=>el.getRootNode().activeElement===el),true)
   await button('검색 결과로 복귀').click()
   await hit.and(page.locator(':focus')).waitFor()
   assert.equal(await field.inputValue(),'회의록')
   assert.equal(await search.getByLabel('종료일').inputValue(),'2026-12-18')
   const after=await position()
   assert.equal(after.list,before.list)
   assert(Math.abs(after.top-before.top)<4,'검색 위치 '+JSON.stringify({before,after}))
   assert(await search.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
   await field.fill('dec.hwpx')
   await page.evaluate(()=>window.qa.fail='NOT_FOUND')
   await button('메시지 찾기').click()
   await search.getByRole('alert').waitFor()
   assert.equal(await search.locator('li').count(),0)
   await page.evaluate(()=>window.qa.fail=null)
   await button('메시지 찾기').click()
   await button('이어서 더 검색').click()
   await search.getByText(/7건 중 1건 일치/).waitFor()
   await hit.waitFor()
   await page.evaluate(()=>window.qa.fail='NOT_FOUND')
   await hit.click()
   await button('요청한 대화 다시 확인').waitFor()
   await hit.waitFor({state:'detached'})
   assert.equal(await search.locator('li').count(),0)
   assert.equal(await field.inputValue(),'dec.hwpx')
   assert.equal(await page.evaluate(()=>window.qa.calls.some(c=>c.name.includes('search')||c.name.includes('download'))),false)
   await page.setViewportSize({width:1280,height:950})
 })
 await test('participant','불러온 알림 안에서 접힌 답장을 찾아 원본을 보고 돌아와도 검색어와 위치를 유지한다',async()=>{
   await page.setViewportSize({width:320,height:620})
   const field=page.getByLabel('불러온 알림 검색',{exact:true})
   const reads=()=>page.evaluate(()=>window.qa.calls.filter(call=>call.name==='workhub_inbox_list').length)
   const before=await reads()
   await field.fill('새   답장')
   await page.getByText('불러온 알림 2건 중 1건 일치',{exact:true}).waitFor()
   assert.equal(await notice('새 메시지 도착').count(),0)
   assert.equal(await reads(),before)
   await open('같은 대화의 새 답장');await exactThread()
   await button('업무 알림으로 돌아가기').click()
   await notice('같은 대화의 새 답장').locator('.messaging-notice-open:focus').waitFor()
   assert.equal(await field.inputValue(),'새   답장')
   await field.fill('없는 알림')
   await page.getByText('불러온 알림 2건 중 0건 일치',{exact:true}).waitFor()
   assert.equal(await page.locator('.messaging-notice').count(),0)
   await button('알림 검색 지우기').click()
   await field.and(page.locator(':focus')).waitFor()
   assert.equal(await page.locator('.messaging-notice').count(),2)
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
   await page.setViewportSize({width:1280,height:950})
 })
 await boot('participant')
 await page.evaluate(()=>window.qa.extra=true)
 await button('새로고침').click()
 await notice('별도 알림 collections').waitFor()
 await notice('새 메시지 도착').getByRole('button',{name:'읽음으로 표시'}).click()
 await page.getByText('알림 2건 · 읽지 않은 알림 1건',{exact:true}).waitFor()
 await page.locator('.messaging-notice-group summary').getByText('읽지 않음 1건',{exact:true}).waitFor()
 const readOne={kind:'read_notice',noticeId:'notice-1',expectedVersion:1}
 assert.deepEqual(await page.evaluate(()=>window.qa.writes),[readOne])
 await open();await exactThread()
 await button('화면에 연 메시지까지 읽음 표시').click()
 await page.waitForFunction(()=>window.qa.writes.length===2)
 await returnInbox('participant')
 await notice('별도 알림 collections').waitFor()
 assert.deepEqual(await page.evaluate(()=>window.qa.writes),[readOne,{kind:'read_thread',threadId:'notice-thread',throughSequence:2}])
 assert.deepEqual(await page.locator('.messaging-notice').evaluateAll(items=>items.map(item=>item.dataset.read)),['true','false','false','false'])
 passed++;console.log('  ✓ 알림 한 건과 대화 읽음은 독립적이며 순번 미상·다른 대화·수합 알림 보존')
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log('메시지 알림 원본 연결 '+passed+'건 통과 · 운영 DB·유료 AI 호출 없음')
}finally{await browser.close()}
