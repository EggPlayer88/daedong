import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {launchBrowser} from './launch-browser.mjs'
const bundle=buildSync({entryPoints:[fileURLToPath(new URL('./workhub-timetable-exchanges-fixture.tsx',import.meta.url))],bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.env':'{}','process.env.NODE_ENV':'"development"'},logLevel:'silent'})
const font=readFileSync(new URL('../../apps/workhub/src/assets/fonts/PretendardVariable.woff2',import.meta.url)).toString('base64')
const html=`<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width,initial-scale=1"><style>@font-face{font-family:Pretendard;src:url(data:font/woff2;base64,${font}) format('woff2');font-weight:45 920;font-display:swap}body{font-family:Pretendard,sans-serif;margin:0;padding:16px}*{box-sizing:border-box}</style><div id="root"></div></html>`
const browser=await launchBrowser(),context=await browser.newContext({viewport:{width:1280,height:900}}),page=await context.newPage(),passed=[],errors=[],external=[]
page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:5187/'))external.push(r.url())});page.setDefaultTimeout(10000)
await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:html}))
async function start(){await page.setViewportSize({width:1280,height:900});await page.goto('http://127.0.0.1:5187/exchanges');await page.addScriptTag({content:bundle.outputFiles[0].text});await page.evaluate(()=>document.fonts.ready);await page.getByRole('heading',{name:'학교가 확정한 수업',exact:true}).waitFor();await page.getByRole('button',{name:/^교환·변경 요청/}).click();await page.getByLabel('변경할 내 수업',{exact:true}).waitFor()}
async function check(name,run){await start();await run();passed.push(name);console.log('  ✓ '+name)}
async function compose(kind='swap'){await page.getByLabel('요청할 변경 종류',{exact:true}).selectOption(kind);await page.getByLabel('변경할 내 수업',{exact:true}).selectOption('one');if(kind==='swap')await page.getByLabel('교환할 상대 수업',{exact:true}).selectOption('two');else await page.getByLabel('이동할 공식 시간',{exact:true}).selectOption({index:2});await page.getByLabel('변경 요청 사유',{exact:true}).fill('학교 연수 일정으로 요청합니다')}
async function preview(){await page.getByRole('button',{name:'변경 전후 미리보기',exact:true}).click();await page.getByRole('region',{name:'수업 변경 미리보기',exact:true}).waitFor()}
async function submit(){await page.getByLabel('변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다',{exact:true}).check();await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).click();await page.waitForFunction(()=>window.pending.count()===0&&window.actualWrites>0);await page.getByRole('button',{name:'요청 상태 새로 확인',exact:true}).waitFor()}
async function request(kind){await page.evaluate(kind=>window.addRequest(kind),kind);await page.getByRole('heading',{name:kind==='own'?'내 교사 · 수업 교환':'상대 교사 · 수업 교환',exact:true}).waitFor()}
async function action(label){await page.getByRole('button',{name:label,exact:true}).click();const panel=page.getByRole('region',{name:'변경 요청 응답 확인',exact:true});await panel.getByLabel('현재 수업과 변경 내용을 확인했습니다',{exact:true}).check();await panel.getByRole('button',{name: /^(승인하고 시간표에 반영|확인한 변경에 동의|확인한 요청 철회|확인한 요청 반려)$/}).click();await page.waitForFunction(()=>window.pending.count()===0&&window.actualWrites>0)}
// 관리실 편집기에서 넘어온 두 수업을 최신 운영표와 대조한다. 작성 화면은 자동으로 열려야 한다.
const editorDraft={kind:'swap',lessonId:'one',expectedVersion:3,otherLessonId:'two',otherExpectedVersion:5,reason:'학급표에서 검토한 국어·과학 교환'}
async function openEditorDraft(staleId){
  await page.goto('http://127.0.0.1:5187/exchanges')
  await page.evaluate(()=>{window.deferTimetableFixture=true})
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  await page.evaluate(({draft,staleId})=>{
    window.initialDate=window.future
    window.initialExchangeDraft=draft
    const [one,two]=window.view.lessons
    one.version=3;two.version=5
    if(staleId)window.view.lessons.find(l=>l.id===staleId).version++
    window.mount()
  },{draft:editorDraft,staleId})
  await page.getByLabel('변경할 내 수업',{exact:true}).waitFor()
}
const exchangeCalls=()=>page.evaluate(()=>window.calls.filter(c=>c.name.endsWith('_exchange_preview')||c.name.endsWith('_execute')))
try{
await openEditorDraft()
await page.waitForFunction(()=>document.querySelector('[aria-label="교환할 상대 수업"]')?.value==='two')
assert.equal(await page.getByLabel('요청할 변경 종류',{exact:true}).inputValue(),'swap')
assert.equal(await page.getByLabel('변경할 내 수업',{exact:true}).inputValue(),'one')
assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),editorDraft.reason)
assert.deepEqual(await exchangeCalls(),[])
await preview()
assert.deepEqual((await exchangeCalls()).map(c=>c.args.p_input),[editorDraft])
assert.equal(await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).isDisabled(),true)
assert.equal(await page.evaluate(()=>window.actualWrites),0)
passed.push('학급표 편집기에서 온 두 교시와 사유는 직접 미리보기를 누르기 전까지 입력만 채운다')
console.log('  ✓ '+passed.at(-1))
for(const staleId of ['one','two']){
  await openEditorDraft(staleId)
  await page.getByRole('alert').filter({hasText:'수업 판이나 허용 시간'}).waitFor()
  assert.equal(await page.getByLabel('변경할 내 수업',{exact:true}).inputValue(),'')
  assert.equal(await page.getByLabel('교환할 상대 수업',{exact:true}).inputValue(),'')
  assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),'')
  assert.equal(await page.getByRole('button',{name:'변경 전후 미리보기',exact:true}).isDisabled(),true)
  assert.deepEqual(await exchangeCalls(),[])
}
passed.push('편집기에서 고른 두 교시 중 한쪽이라도 판이 달라지면 교환 초안을 채우지 않는다')
console.log('  ✓ '+passed.at(-1))
await check('정상 전송 대기와 응답 유실 안내를 구별하고 같은 번호로만 결과를 복구한다',async()=>{
 await compose('move');await preview();await page.evaluate(()=>{window.holdNextExecute=true;window.failOnce=true});
 await page.getByLabel('변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다',{exact:true}).check();await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).click();
 await page.waitForFunction(()=>typeof window.releaseExecute==='function');
 await page.getByRole('heading',{name:'시간표 요청을 처리하고 있습니다',exact:true}).waitFor();
 assert.equal(await page.getByRole('heading',{name:'원래 요청의 결과 확인이 필요합니다',exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'처리 결과 확인 중…',exact:true}).isDisabled(),true);
 assert.equal(await page.evaluate(()=>window.actualWrites),0);
 await page.evaluate(()=>window.releaseExecute());
 await page.getByRole('heading',{name:'원래 요청의 결과 확인이 필요합니다',exact:true}).waitFor();
 await page.getByRole('button',{name:'원래 요청 결과만 다시 확인',exact:true}).click();
 await page.getByText('담당자 승인 대기',{exact:true}).waitFor();
 const calls=await page.evaluate(()=>window.calls.filter(c=>c.name.endsWith('_execute')));
 assert.equal(calls.length,2);assert.equal(calls[0].args.p_request_key,calls[1].args.p_request_key);assert.equal(calls[1].args.p_recover_only,true);
 assert.equal(await page.evaluate(()=>window.actualWrites),1);assert.equal(await page.evaluate(()=>window.pending.count()),0);
});
await check('재조회가 늦어져도 최신 내 수업과 상호 허용되는 미래 교환 후보만 선택한다',async()=>{
  await page.evaluate(()=>{
    const copy=structuredClone(window.view.lessons[1]);copy.id='wrong';copy.label='시간이 맞지 않는 수업';copy.allowedTargets=[];window.view.lessons.push(copy)
    const short=structuredClone(window.view.lessons[1]);short.id='short';short.label='교시 길이가 다른 수업';short.time.endsAt=short.time.endsAt.replace(':45:00.',':30:00.');window.view.lessons[0].allowedTargets.push(structuredClone(short.time));window.view.lessons.push(short)
    const past=structuredClone(window.view.lessons[0]);past.id='past';past.label='지난 수업';const today=new Date().toISOString().slice(0,10);past.time={startsAt:today+'T00:00:00.000Z',endsAt:today+'T00:45:00.000Z'};if(Date.parse(past.time.startsAt)<Date.now())window.view.lessons.push(past)
    window.holdNextRead=true;window.refresh()
  })
  // 응답을 잡아 두어 재조회 중 선택지가 없는 순간을 매번 재현한다. 고정 시간이나 시험 재시도에 기대지 않는다.
  await page.waitForFunction(()=>typeof window.releaseRead==='function')
  await page.getByRole('status').filter({hasText:'시간표 운영 연결을 확인하고 있습니다…'}).waitFor()
  const own=page.getByLabel('변경할 내 수업',{exact:true})
  assert.equal(await own.locator('option').count(),0)
  await page.evaluate(()=>window.releaseRead())
  // 필드의 이전 DOM이 잠깐 보일 수 있으므로 최신 응답의 실제 선택지가 생길 때까지 기다린다.
  await own.locator('option[value="one"]').waitFor({state:'attached'})
  assert.deepEqual(await own.locator('option').evaluateAll(options=>options.map(o=>o.value)),['','one'])
  await own.selectOption('one')
  const other=page.getByLabel('교환할 상대 수업',{exact:true})
  await other.locator('option[value="two"]').waitFor({state:'attached'})
  assert.deepEqual(await other.locator('option').evaluateAll(options=>options.map(o=>o.value)),['','two'])
  await page.getByLabel('요청할 변경 종류',{exact:true}).selectOption('move')
  const targets=page.getByLabel('이동할 공식 시간',{exact:true}).locator('option')
  await targets.nth(2).waitFor({state:'attached'})
  assert.equal(await targets.count(),3)
})
await check('교환 미리보기 뒤 명시 확인을 거쳐 본인 동의와 상대 동의 대기를 기록한다',async()=>{await compose();await preview();const region=page.getByRole('region',{name:'수업 변경 미리보기'});assert.match(await region.innerText(),/국어 수업/);assert.match(await region.innerText(),/과학 수업/);assert.equal(await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).isDisabled(),true);await submit();await page.getByText('관련 교사 동의 대기',{exact:true}).waitFor();const state=await page.evaluate(()=>({request:window.view.requests[0],lessons:window.view.lessons,original:window.originalLessons}));assert.equal(state.request.participants.find(p=>p.id==='m').response,'accepted');assert.equal(state.request.participants.find(p=>p.id==='other').response,'pending');assert.deepEqual(state.lessons,state.original)})
await check('한 교사 수업 이동은 본인 동의 후 담당자 승인 대기이며 실제 수업은 그대로다',async()=>{await compose('move');await preview();await submit();await page.getByText('담당자 승인 대기',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'승인하고 시간표에 반영',exact:true}).count(),0);assert.equal(await page.evaluate(()=>JSON.stringify(window.view.lessons)===JSON.stringify(window.originalLessons)),true)})
await check('사유가 달라지면 이전 미리보기와 확인 동의를 폐기한다',async()=>{await compose();await preview();await page.getByLabel('변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다',{exact:true}).check();await page.getByLabel('변경 요청 사유',{exact:true}).fill('수정한 업무상 사유');assert.equal(await page.getByRole('region',{name:'수업 변경 미리보기'}).count(),0);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('서버가 행사 충돌을 제시하면 요청 제출을 막고 이유를 보여 준다',async()=>{await compose();await page.evaluate(()=>window.blocked=true);await preview();await page.getByText('학교 행사와 시간이 겹칩니다.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('상대 요청에 동의해도 담당자 승인 전에는 수업을 바꾸지 않는다',async()=>{await request('incoming');await action('변경안에 동의');await page.getByText('담당자 승인 대기',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>JSON.stringify(window.view.lessons)===JSON.stringify(window.originalLessons)),true);const call=await page.evaluate(()=>window.calls.find(c=>c.name.endsWith('_execute')).args.p_command);assert.deepEqual(call,{kind:'action',requestId:'request-existing',expectedVersion:1,proposalHash:'a'.repeat(64),action:'accept'})})
await check('동의 거절은 요청만 종료하고 실제 수업은 보존한다',async()=>{await request('incoming');await action('동의하지 않음');await page.getByText('거절됨',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>JSON.stringify(window.view.lessons)===JSON.stringify(window.originalLessons)),true)})
await check('승인 담당자 최종 확인 뒤 두 수업을 함께 반영한다',async()=>{await request('manager');await action('승인하고 시간표에 반영');await page.getByText('시간표 반영 완료',{exact:true}).waitFor();const rows=await page.evaluate(()=>({actual:window.view.lessons,old:window.originalLessons}));assert.deepEqual(rows.actual[0].time,rows.old[1].time);assert.deepEqual(rows.actual[1].time,rows.old[0].time);assert.deepEqual(rows.actual.map(l=>l.version),[2,2])})
await check('승인 거절과 요청자 철회를 구분하며 본인 최종 승인 버튼은 없다',async()=>{await request('manager');await action('승인하지 않음');await page.getByText('거절됨',{exact:true}).waitFor();await page.evaluate(()=>{window.actualWrites=0;window.addRequest('own')});await page.getByRole('button',{name:'요청 철회',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'승인하고 시간표에 반영',exact:true}).count(),0);await action('요청 철회');await page.getByText('요청 철회',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>JSON.stringify(window.view.lessons)===JSON.stringify(window.originalLessons)),true)})
await check('요청의 판과 해시가 바뀌면 기존 응답 확인을 다시 사용하지 못한다',async()=>{await request('incoming');await page.getByRole('button',{name:'변경안에 동의',exact:true}).click();await page.getByLabel('현재 수업과 변경 내용을 확인했습니다',{exact:true}).check();await page.evaluate(()=>{window.view.requests[0].version=2;window.view.requests[0].proposalHash='b'.repeat(64);window.refresh()});await page.getByRole('region',{name:'변경 요청 응답 확인'}).waitFor({state:'detached'});await page.getByRole('button',{name:'변경안에 동의',exact:true}).waitFor();assert.equal(await page.getByRole('region',{name:'변경 요청 응답 확인'}).count(),0);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('배경 조회 오류는 입력을 숨겼다가 복구하며 두 단계 입력 폐기로 이동 잠금을 푼다',async()=>{await compose();await page.evaluate(()=>{window.failRead=true;window.refresh()});await page.getByRole('heading',{name:'시간표 운영 자료를 불러오지 못했습니다',exact:true}).waitFor();assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.locked),true);await page.evaluate(()=>window.failRead=false);await page.getByRole('button',{name:'운영 연결 다시 확인',exact:true}).click();await page.getByLabel('변경 요청 사유',{exact:true}).waitFor();assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),'학교 연수 일정으로 요청합니다');await page.evaluate(()=>{window.failRead=true;window.refresh()});await page.getByRole('button',{name:'보관한 입력 정리',exact:true}).click();await page.getByRole('button',{name:'입력 버리고 메뉴 잠금 해제',exact:true}).click();await page.waitForFunction(()=>window.locked===false)})
await check('응답이 끊긴 요청은 단일 잠금과 원래 키를 보존하고 재연결 후 조회만 한다',async()=>{
// 확정과 교환을 모두 할 수 있는 담당자에게서 두 작업의 공통 잠금을 검사한다.
// 일반 교사에게는 확정 탭 자체가 표시되지 않으므로 먼저 서버 권한을 명시한다.
await page.evaluate(()=>{window.view.canPublish=true;window.refresh()});
const publication=page.getByRole('button',{name:/^시간표 확정/});await publication.waitFor();assert.equal(await publication.isDisabled(),false);
await compose();await preview();await page.evaluate(()=>window.failOnce=true);await page.getByLabel('변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다',{exact:true}).check();await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).click();await page.getByRole('button',{name:'원래 요청 결과만 다시 확인',exact:true}).waitFor();assert.equal(await publication.isDisabled(),true);assert.equal(await page.getByRole('button',{name:'공유 시간표',exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'보관한 입력 정리',exact:true}).count(),0);
await page.evaluate(()=>{window.root.unmount();window.mount()});await page.getByRole('button',{name:'원래 요청 결과만 다시 확인',exact:true}).waitFor();assert.equal(await publication.isDisabled(),true);await page.getByRole('button',{name:'원래 요청 결과만 다시 확인',exact:true}).click();await page.waitForFunction(()=>window.pending.count()===0);await page.getByText('관련 교사 동의 대기',{exact:true}).waitFor();assert.equal(await publication.isDisabled(),false);
const calls=await page.evaluate(()=>window.calls.filter(c=>c.name.endsWith('_execute')));assert.equal(calls.length,2);assert.equal(calls[0].args.p_recover_only,false);assert.equal(calls[1].args.p_recover_only,true);assert.equal(calls[0].args.p_request_key,calls[1].args.p_request_key);assert.deepEqual(calls[0].args.p_command,calls[1].args.p_command);assert.equal(await page.evaluate(()=>window.actualWrites),1)
})
await check('복구 권한 거절은 기존 요청을 지우거나 새 요청을 만들지 않는다',async()=>{await compose();await preview();await page.evaluate(()=>window.failOnce=true);await page.getByLabel('변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다',{exact:true}).check();await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).click();await page.getByRole('button',{name:'원래 요청 결과만 다시 확인',exact:true}).waitFor();await page.evaluate(()=>window.recoverDenied=true);await page.getByRole('button',{name:'원래 요청 결과만 다시 확인',exact:true}).click();await page.getByRole('alert').filter({hasText:'현재 계정으로'}).waitFor();assert.equal(await page.evaluate(()=>window.pending.count()),1);assert.equal(await page.getByRole('button',{name:'보관한 입력 정리',exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.actualWrites),1)})
await check('재조회 뒤 늦게 도착한 미리보기는 새 자료에 표시하지 않는다',async()=>{await compose();await page.evaluate(()=>window.delayPreview=true);await page.getByRole('button',{name:'변경 전후 미리보기',exact:true}).click();await page.waitForFunction(()=>Boolean(window.releasePreview));await page.evaluate(()=>{window.view.lessons[0].version=2;window.refresh()});await page.getByLabel('변경 요청 사유',{exact:true}).waitFor();await page.evaluate(()=>window.releasePreview());await page.waitForFunction(()=>!document.querySelector('fieldset[disabled]'));assert.equal(await page.getByRole('region',{name:'수업 변경 미리보기'}).count(),0);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('교환 가능한 후보가 없으면 이유를 안내하고 미리보기를 비활성화한다',async()=>{await page.evaluate(()=>{window.view.lessons[1].allowedTargets=[];window.refresh()});await page.getByLabel('변경할 내 수업',{exact:true}).selectOption('one');await page.getByText('현재 기간에 시간이 맞는 교환 후보가 없습니다. 조회 기간이나 담당자가 정한 허용 시간을 확인해 주세요.',{exact:true}).waitFor();await page.getByLabel('변경 요청 사유',{exact:true}).fill('연수');assert.equal(await page.getByRole('button',{name:'변경 전후 미리보기',exact:true}).isDisabled(),true)})
await check('요청 권한이 회수되면 기존 미리보기와 입력은 숨기고 복귀 뒤에는 다시 검토한다',async()=>{await compose();await preview();await page.evaluate(()=>{window.view.canRequest=false;window.view.lessons[0].canRequest=false;window.refresh()});await page.getByText('새 변경 요청 권한이 없습니다.',{exact:true}).waitFor();assert.equal(await page.getByRole('region',{name:'수업 변경 미리보기'}).count(),0);assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).count(),0);await page.evaluate(()=>{window.view.canRequest=true;window.view.lessons[0].canRequest=true;window.refresh()});await page.getByLabel('변경 요청 사유',{exact:true}).waitFor();assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),'학교 연수 일정으로 요청합니다');assert.equal(await page.getByRole('region',{name:'수업 변경 미리보기'}).count(),0);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('미리보기 확인 기한이 지나면 새 요청을 보내지 못한다',async()=>{await compose();await preview();await page.getByLabel('변경되는 수업·시간·관련 교사를 확인했으며 나는 이 변경안에 동의합니다',{exact:true}).check();await page.evaluate(()=>{const future=Date.now()+600001;Date.now=()=>future});await page.getByText('확인 기한이나 입력이 달라졌습니다. 변경 전후를 다시 확인해 주세요.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('만료된 요청은 동의뿐 아니라 거절·철회도 새 명령을 보내지 않는다',async()=>{await request('incoming');await page.getByRole('button',{name:'동의하지 않음',exact:true}).click();await page.getByLabel('현재 수업과 변경 내용을 확인했습니다',{exact:true}).check();await page.evaluate(()=>{const future=Date.now()+600001;Date.now=()=>future});await page.getByText('요청의 판 또는 기한이 바뀌었습니다. 최신 요청을 다시 확인해 주세요.',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name: /^(승인하고 시간표에 반영|확인한 변경에 동의|확인한 요청 철회|확인한 요청 반려)$/}).isDisabled(),true);assert.equal(await page.getByRole('button',{name:'동의하지 않음',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('요청자 철회 버튼도 확인 기한이 지나면 비활성화한다',async()=>{await request('own');await page.evaluate(()=>{const future=Date.now()+600001;Date.now=()=>future});await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(button=>button.textContent==='요청 철회'&&button.disabled));assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('320px에서 전후 비교가 넘치지 않고 입력·요청을 영속 저장하지 않는다',async()=>{await compose();await preview();await page.setViewportSize({width:320,height:740});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);assert.deepEqual(await page.evaluate(()=>({local:localStorage.length,session:sessionStorage.length})),{local:0,session:0});if(process.env.WORKHUB_QA_OUTPUT){mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true});await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'timetable-exchanges-320.png'),fullPage:true});await page.setViewportSize({width:1280,height:900});await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'timetable-exchanges-1280.png'),fullPage:true})}})
await check('내 수업·상대 검색은 학급과 식별 번호를 찾고 검색 밖 선택도 보존한다',async()=>{
  await page.evaluate(()=>{const copy=structuredClone(window.view.lessons[0]);copy.id='one-more';copy.groupNames=['2학년 3반'];window.view.lessons.push(copy);window.refresh()})
  await page.getByLabel('변경할 내 수업',{exact:true}).locator('option[value="one-more"]').waitFor({state:'attached'});
  await page.getByLabel('내 수업 찾기',{exact:true}).fill('２학년 one-more');const own=page.getByLabel('변경할 내 수업',{exact:true});assert.deepEqual(await own.locator('option').evaluateAll(rows=>rows.map(row=>row.value)),['','one-more']);assert.match(await own.locator('option[value="one-more"]').innerText(),/국어 수업 \[one-more\].*2학년 3반/)
  await own.selectOption('one-more');await page.getByLabel('내 수업 찾기',{exact:true}).fill('없는학급');assert.equal(await own.inputValue(),'one-more');assert.equal(await own.locator('option[value="one-more"]').count(),1)
  await page.getByLabel('교환할 상대 수업',{exact:true}).selectOption('two');await page.getByLabel('교환 상대 찾기',{exact:true}).fill('없는교사');assert.equal(await page.getByLabel('교환할 상대 수업',{exact:true}).inputValue(),'two');await page.getByText(/검색 밖의 선택한 수업도 유지합니다/).waitFor();assert.equal(await page.evaluate(()=>window.actualWrites),0)
})
await check('검색 입력은 승인 미리보기와 요청 대상을 바꾸거나 RPC를 보내지 않는다',async()=>{
  await compose();await preview();const before=await page.evaluate(()=>window.calls.length);await page.getByLabel('교환 상대 찾기',{exact:true}).fill('없는사람');await page.getByLabel('내 수업 찾기',{exact:true}).fill('다른날짜');assert.equal(await page.getByLabel('변경할 내 수업',{exact:true}).inputValue(),'one');assert.equal(await page.getByLabel('교환할 상대 수업',{exact:true}).inputValue(),'two');assert.equal(await page.getByRole('region',{name:'수업 변경 미리보기',exact:true}).count(),1);assert.equal(await page.evaluate(()=>window.calls.length),before)
})
await check('교환 상대가 최신 조건에서 사라지면 이전 ID를 표시하고 사유를 보존한다',async()=>{
  await compose();await page.evaluate(()=>{window.view.lessons[1].allowedTargets=[];window.refresh()});await page.getByText('선택했던 상대 수업의 현재 시간·판·허용 조건을 다시 확인해야 합니다. 사유와 기존 선택은 보관했습니다.',{exact:true}).waitFor();assert.equal(await page.getByLabel('교환할 상대 수업',{exact:true}).inputValue(),'two');assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),'학교 연수 일정으로 요청합니다');assert.equal(await page.getByRole('button',{name:'변경 전후 미리보기',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.actualWrites),0)
})
assert.deepEqual(errors,[]);assert.deepEqual(external,[]);if(process.env.WORKHUB_QA_OUTPUT){mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true});writeFileSync(join(process.env.WORKHUB_QA_OUTPUT,'timetable-exchanges-results.json'),JSON.stringify({passed,errors,external},null,2))}console.log('시간표 교환 브라우저 검사: '+passed.length+'개 통과')
}catch(error){console.log(await page.locator('body').innerText());throw error}finally{await browser.close()}
