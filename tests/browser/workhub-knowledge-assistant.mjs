// 실제 학교 자료 서비스·parser와 React를 합성 RPC로 검증한다. 유료 AI 호출은 없다.
import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchBrowser } from './launch-browser.mjs'
const bundle = buildSync({entryPoints:[fileURLToPath(new URL('./workhub-knowledge-assistant-fixture.tsx',import.meta.url))],bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.env':'{}','process.env.NODE_ENV':'"development"'},logLevel:'silent'})
const browser=await launchBrowser(),context=await browser.newContext({viewport:{width:1000,height:850}}),page=await context.newPage(),passed=[],errors=[],external=[]
page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message))
await context.route('**/*',r=>{if(!r.request().url().startsWith('http://127.0.0.1:5179/')){external.push(r.request().url());return r.abort()}return r.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div></html>'})})
const citation=()=>page.getByRole('region',{name:'인용 원문 확인',exact:true})
async function test(name,run){await page.setViewportSize({width:1000,height:850});await page.goto('http://127.0.0.1:5179/knowledge');await page.addScriptTag({content:bundle.outputFiles[0].text});await page.getByRole('heading',{name:'학교 자료 원본',exact:true}).waitFor();try{await run()}catch(e){console.error('실패 화면:',await page.locator('body').innerText());throw e}passed.push(name);console.log('  ✓ '+name)}
async function open(){await page.evaluate(()=>window.qa.open({},true));await citation().getByText('인용한 7판의 확인된 원문',{exact:true}).waitFor()}
try{
await test('게시 원문은 질문 근거만 명시 전달하고 자동 저장이나 AI 요청을 만들지 않는다',async()=>{assert.deepEqual(await page.evaluate(()=>window.qa.asks),[]);await page.getByRole('button',{name:'이 자료로 질문',exact:true}).click();assert.deepEqual(await page.evaluate(()=>window.qa.asks),[{schoolId:'school-one',memberId:'member-one',sourceId:'source-one',sourceVersion:7,title:'학교 자료 원본',locator:'제3조'}]);assert.equal(await page.evaluate(()=>window.qa.calls.filter(c=>c.name.endsWith('_mutate')).length),0)})
for(const state of ['draft','retired','expired','future'])await test('현재 근거로 쓸 수 없는 자료의 질문 전달을 막는다: '+state,async()=>{await page.evaluate(state=>{if(state==='expired')window.qa.source.effectiveThrough='2026-10-18';else if(state==='future')window.qa.source.effectiveFrom='2026-10-20';else window.qa.source.status=state;window.qa.refresh()},state);await page.getByText(state==='draft'?'업무 안내 · 초안 · 7판':state==='retired'?'업무 안내 · 게시 종료 · 7판':state==='expired'?'업무 안내 · 기간 만료 · 7판':'업무 안내 · 시행 예정 · 7판',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'이 자료로 질문',exact:true}).isDisabled(),true);assert.deepEqual(await page.evaluate(()=>window.qa.asks),[])})
await test('인용 번호와 판이 모두 같을 때만 원문을 표시하고 복귀 콜백을 제공한다',async()=>{await open();await citation().getByRole('button',{name:'비서 답변으로 돌아가기'}).click();assert.equal(await page.evaluate(()=>window.qa.returns),1);await citation().getByRole('button',{name:'이 자료로 질문',exact:true}).click();assert.equal(await page.evaluate(()=>window.qa.asks[0].sourceVersion),7)})
await test('비서 전달 실패 뒤 확인한 원문·원본 파일·재시도를 유지하며 원문 조회를 다시 요구하지 않는다',async()=>{
 await open();await page.evaluate(()=>window.qa.askFailure=true)
 const before=await page.evaluate(()=>window.qa.calls.length)
 await citation().getByRole('button',{name:'이 자료로 질문',exact:true}).click()
 await citation().getByRole('alert').getByText(/자료를 비서에게 전달하지 못했습니다/).waitFor()
 assert.equal(await citation().getByText('인용한 7판의 확인된 원문',{exact:true}).isVisible(),true)
 assert.equal(await citation().getByRole('button',{name:'연결된 원본 확인',exact:true}).isEnabled(),true)
 assert.equal(await citation().getByRole('button',{name:'이 자료로 질문',exact:true}).isEnabled(),true)
 await page.evaluate(()=>window.qa.askFailure=false)
 await citation().getByRole('button',{name:'이 자료로 질문',exact:true}).click()
 await page.waitForFunction(()=>window.qa.asks.length===2)
 await citation().getByRole('alert').waitFor({state:'hidden'})
 assert.deepEqual(await page.evaluate(()=>window.qa.asks[0]),await page.evaluate(()=>window.qa.asks[1]))
 assert.equal(await page.evaluate(()=>window.qa.calls.length),before)
 assert.equal(await page.evaluate(()=>window.qa.calls.some(c=>c.name.endsWith('_mutate'))),false)
})
await test('전달 실패 안내가 있어도 원문 재조회 권한 실패는 본문과 재전달 버튼을 숨긴다',async()=>{
 await open();await page.evaluate(()=>window.qa.askFailure=true)
 await citation().getByRole('button',{name:'이 자료로 질문',exact:true}).click()
 await citation().getByRole('alert').getByText(/자료를 비서에게 전달하지 못했습니다/).waitFor()
 // 이전 전달 오류 alert를 재조회 완료로 오인하지 않도록 커밋 직후와 새 오류 응답을 따로 확인한다.
 const committed=await page.evaluate(()=>{window.qa.readError='FORBIDDEN';return window.qa.syncChange('revision')})
 assert.doesNotMatch(committed,/인용한 7판의 확인된 원문|원문은 그대로 유지했습니다/)
 await citation().getByRole('alert').getByText('현재 계정으로 이 자료를 처리할 수 없습니다.',{exact:true}).waitFor()
 assert.doesNotMatch(await citation().innerText(),/인용한 7판의 확인된 원문|원문은 그대로 유지했습니다/)
 assert.equal(await citation().getByRole('button',{name:'이 자료로 질문',exact:true}).count(),0)
})
await test('새 원문 조회 뒤 도착한 옛 전달 실패는 새 본문이나 안내를 덮지 않는다',async()=>{
 await open();await page.evaluate(()=>window.qa.askDeferred=true)
 await citation().getByRole('button',{name:'이 자료로 질문',exact:true}).click()
 await page.waitForFunction(()=>window.qa.askReleases.length===1)
 await page.evaluate(()=>{window.qa.source.body='다시 확인한 같은 판 원문';window.qa.refresh()})
 await citation().getByText('다시 확인한 같은 판 원문',{exact:true}).waitFor()
 await page.evaluate(()=>{window.qa.askFailure=true;window.qa.askReleases.splice(0).forEach(f=>f())})
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
 assert.equal(await citation().getByText('다시 확인한 같은 판 원문',{exact:true}).isVisible(),true)
 assert.equal(await citation().getByRole('alert').count(),0)
})
await test('다른 판 응답은 거절하며 게시 종료한 정확한 과거 원문은 현재 근거와 구분한다',async()=>{await page.evaluate(()=>{window.qa.source.version=8;window.qa.source.body='대체하면 안 되는 8판 본문';window.qa.open({},true)});await citation().getByRole('alert').waitFor();assert.doesNotMatch(await citation().innerText(),/대체하면 안 되는/);await page.evaluate(()=>{window.qa.revisions=[{...window.qa.source,version:7,status:'retired',body:'정확한 과거 종료 원문'}];window.qa.refresh()});await citation().getByText('정확한 과거 종료 원문',{exact:true}).waitFor();await citation().getByText(/과거에 보관한 원문/).waitFor();assert.equal(await citation().getByRole('button',{name:'이 자료로 질문',exact:true}).isDisabled(),true)})
await test('적용 기간 밖의 정확한 인용 원문은 기간을 알리고 현재 질문 근거로 다시 보내지 않는다',async()=>{await page.evaluate(()=>{window.qa.source.effectiveThrough='2026-10-18';window.qa.open({},true)});await citation().getByText('인용한 7판의 확인된 원문',{exact:true}).waitFor();await citation().getByText(/현재 적용 기간 밖/).waitFor();assert.equal(await citation().getByRole('button',{name:'이 자료로 질문',exact:true}).isDisabled(),true)})
await test('현재 목록에 없는 과거 원문도 정확한 ID·판으로 직접 조회한다',async()=>{await page.evaluate(()=>{window.qa.pages={first:{items:[],nextCursor:'second',canManage:false}};window.qa.open({},true)});await citation().getByText('인용한 7판의 확인된 원문',{exact:true}).waitFor();const calls=await page.evaluate(()=>window.qa.calls);assert.ok(calls.some(c=>c.name==='workhub_knowledge_get'&&c.args.p_source_id==='source-one'&&c.args.p_source_version===7));assert.equal(calls.filter(c=>c.args.p_cursor==='second').length,0)})
await test('누락된 RPC 응답도 최신 목록을 대신 원문으로 표시하지 않는다',async()=>{await page.evaluate(()=>{window.qa.fail=true;window.qa.open({},true)});await citation().getByRole('alert').waitFor();assert.doesNotMatch(await citation().innerText(),/인용한 7판의 확인된 원문/);assert.equal(await citation().getByRole('button',{name:'이 자료로 질문',exact:true}).count(),0)})
await test('읽기 실패와 다음 조회 세대는 이전 원문을 즉시 숨기고 늦은 응답을 버린다',async()=>{await open();for(const kind of ['revision','date','connection']){await page.evaluate(()=>window.qa.deferred=true);const text=await page.evaluate(kind=>window.qa.syncChange(kind),kind);assert.doesNotMatch(text,/인용한 7판의 확인된 원문/);await page.waitForFunction(()=>window.qa.releases.length>0);await page.evaluate(()=>{window.qa.fail=true;window.qa.releases.splice(0).forEach(f=>f())});await citation().getByRole('alert').waitFor();assert.doesNotMatch(await citation().innerText(),/인용한 7판의 확인된 원문/);await page.evaluate(()=>{window.qa.fail=false;window.qa.deferred=false})}})
await test('학교·계정 변경 뒤 이전 인용 요청이나 지연 응답을 표시하지 않는다',async()=>{await page.evaluate(()=>{window.qa.deferred=true;window.qa.open({},true)});await page.waitForFunction(()=>window.qa.releases.length>0);await page.evaluate(()=>window.qa.changeMember());await page.getByRole('alert').getByText(/현재 계정·학교와 맞지/).waitFor();await page.evaluate(()=>window.qa.releases.splice(0).forEach(f=>f()));assert.doesNotMatch(await page.locator('body').innerText(),/인용한 7판의 확인된 원문/)})
await test('작성 중 입력과 결과 미상 요청은 인용 열기가 덮어쓰지 않고 같은 키로 복구한다',async()=>{await page.getByRole('button',{name:'자료 초안 등록'}).click();await page.getByLabel('제목',{exact:true}).fill('작성 중 자료');await page.getByLabel('근거 위치',{exact:true}).fill('학교 공문');await page.getByLabel('확인한 원문',{exact:true}).fill('보존할 자료');await page.evaluate(()=>window.qa.open());await page.getByText(/인용 원문 확인을 기다리고/).waitFor();assert.equal(await page.getByLabel('제목',{exact:true}).inputValue(),'작성 중 자료');await page.evaluate(()=>window.qa.writeUnknown=true);await page.getByRole('button',{name:'초안 저장',exact:true}).click();await page.getByRole('button',{name:'원래 요청 결과 확인'}).waitFor();assert.equal(await page.evaluate(()=>window.qa.pending.count()),1);assert.equal(await citation().count(),0);await page.evaluate(()=>window.qa.writeUnknown=false);await page.getByRole('button',{name:'원래 요청 결과 확인'}).click();await citation().getByText('인용한 7판의 확인된 원문',{exact:true}).waitFor();const calls=await page.evaluate(()=>window.qa.calls.filter(c=>c.name.endsWith('_mutate')));assert.deepEqual(calls[0].args,calls[1].args);assert.equal(await page.evaluate(()=>window.qa.pending.count()),0)})
await test('320px 원문과 질문·복귀 버튼은 화면 안에 있고 키보드로 접근한다',async()=>{await page.setViewportSize({width:320,height:740});await page.evaluate(()=>window.qa.open());await citation().getByText('인용한 7판의 확인된 원문',{exact:true}).waitFor();await citation().getByRole('button',{name:'이 자료로 질문',exact:true}).focus();await page.keyboard.press('Enter');await page.waitForFunction(()=>window.qa.asks.length===1);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);if(process.env.WORKHUB_QA_OUTPUT){mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true});await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'knowledge-citation-320.png'),fullPage:true})}})
await test('이전 판 목록에서 과거 원문과 같은 판 HWPX 접근을 열고 최신 근거로 재사용하지 않는다',async()=>{
 await page.evaluate(()=>{window.qa.revisions=[window.qa.source,{...window.qa.source,version:2,title:'예전 학교 규정',body:'오래된 정확한 2판'}]})
 await page.getByText('자료 더보기',{exact:true}).click();await page.getByRole('button',{name:'이전 판 보기',exact:true}).click()
 const history=page.getByRole('region',{name:'학교 자료 이전 판',exact:true})
 await history.getByRole('button',{name:'2판 · 예전 학교 규정',exact:true}).click()
 const original=history.getByRole('region',{name:'선택한 판 원문',exact:true})
 await original.getByText('오래된 정확한 2판',{exact:true}).waitFor()
 assert.equal(await original.getByRole('button',{name:'이 자료로 질문',exact:true}).isDisabled(),true)
 await original.getByRole('button',{name:'연결된 원본 확인',exact:true}).click()
 await page.waitForFunction(()=>window.qa.calls.some(c=>c.name==='workhub_knowledge_original_access'))
 assert.equal(await page.evaluate(()=>window.qa.calls.find(c=>c.name==='workhub_knowledge_original_access').args.p_source_version),2)
 assert.equal(await page.evaluate(()=>window.qa.calls.filter(c=>c.name.endsWith('_mutate')).length),0)
})
await test('50판 뒤 이력도 중복 없이 넘기고 오류가 나면 이전 본문을 숨긴다',async()=>{
 await page.evaluate(()=>{window.qa.source.version=60;window.qa.revisions=Array.from({length:60},(_,n)=>({...window.qa.source,version:60-n,title:'규정 '+(60-n),body:'과거 '+(60-n)+'판 본문'}))})
 await page.getByText('자료 더보기',{exact:true}).click();await page.getByRole('button',{name:'이전 판 보기',exact:true}).click()
 const history=page.getByRole('region',{name:'학교 자료 이전 판',exact:true})
 await history.getByRole('button',{name:'11판 · 규정 11',exact:true}).waitFor()
 await history.getByRole('button',{name:'더 오래된 판',exact:true}).click()
 await history.getByRole('button',{name:'1판 · 규정 1',exact:true}).click()
 await history.getByText('과거 1판 본문',{exact:true}).waitFor()
 assert.equal(await history.getByRole('button',{name:'더 오래된 판',exact:true}).isDisabled(),true)
 await page.evaluate(()=>{window.qa.readError='NOT_READY';window.qa.refresh()})
 await history.getByRole('alert').waitFor()
 assert.doesNotMatch(await history.innerText(),/과거 1판 본문/)
})
for(const code of ['NOT_FOUND','NOT_READY'])await test('권한 또는 미설치로 과거 판을 못 읽어도 최신 자료로 대체하지 않는다: '+code,async()=>{
 await page.evaluate(code=>{window.qa.readError=code;window.qa.open({},true)},code)
 await citation().getByRole('alert').waitFor()
 assert.doesNotMatch(await citation().innerText(),/인용한 7판의 확인된 원문/)
 assert.equal(await citation().getByRole('button',{name:'이 자료로 질문',exact:true}).count(),0)
})
await test('같은 제목의 두 적용 자료만 비교하고 차이가 난 기한만 표시한다',async()=>{
 await page.evaluate(()=>{
  const first={...window.qa.source,body:'대상: 전체\n제출 기한: 7일',locator:'제3조'}
  const second={...first,id:'other',version:2,body:'대상: 전체\n제출 기한: 5일',locator:'제4조'}
  const expired={...first,id:'past',version:10,effectiveThrough:'2026-10-18'}
  const future={...first,id:'future',version:11,effectiveFrom:'2026-10-20'}
  window.qa.pages={first:{items:[first,second,expired,future],nextCursor:null,canManage:false}}
  window.qa.refresh()
 })
 await page.getByText(/현재 적용 자료 비교/).click()
 assert.equal(await page.getByRole('button',{name:'이 자료로 질문',exact:true,disabled:false}).count(),2)
 assert.equal(await page.getByRole('button',{name:'이 자료로 질문',exact:true,disabled:true}).count(),2)
 await page.getByText('업무 안내 · 기간 만료 · 10판',{exact:true}).waitFor()
 await page.getByText('업무 안내 · 시행 예정 · 11판',{exact:true}).waitFor()
 const compare=page.locator('.knowledge-compare')
 assert.equal(await compare.getByLabel('첫째 자료').locator('option').count(),3)
 await compare.getByLabel('첫째 자료').selectOption('source-one')
 await compare.getByLabel('둘째 자료').selectOption('other')
 const difference=compare.locator('.knowledge-difference')
 assert.equal(await difference.count(),1)
 assert.match(await difference.innerText(),/제출 기한[\s\S]+확인 필요[\s\S]+7일[\s\S]+5일/)
 assert.doesNotMatch(await difference.innerText(),/대상/)
 for(const width of [1024,320]){
  await page.setViewportSize({width,height:740})
  await page.evaluate(()=>{const root=document.getElementById('root');root.className='ws-shell';root.dataset.theme='dark';root.dataset.textSize='large'})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  assert.equal(await compare.evaluate(el=>getComputedStyle(el).colorScheme),'dark')
 }
 assert.deepEqual(await page.evaluate(()=>window.qa.asks),[])
 assert.equal(await page.evaluate(()=>window.qa.calls.some(c=>c.name!=='workhub_knowledge_list')),false)
 await page.evaluate(()=>{window.qa.deferred=true;window.qa.syncChange('revision')})
 assert.equal(await page.locator('.knowledge-compare').count(),0)
})
await test('인용 본문 안에서 앞뒤로 일치 위치를 순환하고 검색 입력과 원문을 유지한다',async()=>{
 const body='첫 문단 연수\n둘째 문단 연수\n셋째 문단 연수'
 await page.evaluate(body=>{window.qa.source.body=body;window.qa.open({})},body)
 const panel=citation(),field=panel.getByLabel('원문에서 찾기'),status=panel.locator('.knowledge-find [role=status]')
 await field.fill('연수')
 await field.press('Enter')
 assert.equal(await status.innerText(),'1 / 3')
 assert.equal(await field.evaluate(el=>el===document.activeElement),true)
 await field.press('Shift+Enter')
 assert.equal(await status.innerText(),'3 / 3')
 assert.equal(await panel.locator('mark').evaluate(el=>el.previousSibling.textContent),body.slice(0,-2))
 await panel.getByRole('button',{name:'이전 일치'}).click()
 assert.equal(await status.innerText(),'2 / 3')
 await panel.getByRole('button',{name:'다음 일치'}).click()
 assert.equal(await status.innerText(),'3 / 3')
 await field.fill('셋째')
 assert.equal(await status.count(),0)
 assert.equal(await panel.locator('mark').count(),0)
 assert.equal(await panel.locator('.knowledge-body').textContent(),body)
 assert.deepEqual(await page.evaluate(()=>window.qa.asks),[])
})
await test('정확한 문단 주소로 이동한 뒤 원문 검색 실패와 권한 철회를 구분하고 같은 판으로 복구한다',async()=>{
 const locator='Contents/section0.xml / 문단 3 / 표 2행 1열'
 await page.evaluate(locator=>{window.qa.source.body='첫 줄\n['+locator+'] 합성 규정';window.qa.open({locator})},locator)
 const panel=citation()
 await panel.getByRole('button',{name:'인용 위치로 이동'}).click()
 assert.equal(await panel.locator('mark').innerText(),locator)
 assert.equal(await panel.locator('mark').evaluate(el=>el===document.activeElement),true)
 await panel.getByLabel('원문에서 찾기').fill('누락된 근거')
 await page.keyboard.press('Enter')
 await panel.getByText(/일치하는 문구가 없습니다/).waitFor()
 await panel.getByLabel('원문에서 찾기').fill('합성 규정')
 await page.keyboard.press('Enter')
 assert.equal(await panel.locator('mark').innerText(),'합성 규정')
 await page.evaluate(()=>{window.qa.readError='NOT_FOUND';window.qa.refresh()})
 await panel.getByRole('alert').waitFor()
 assert.doesNotMatch(await panel.innerText(),/합성 규정|문단 3|학교 자료 원본/)
 assert.equal(await panel.getByRole('button',{name:'이 자료로 질문'}).count(),0)
 await page.evaluate(()=>window.qa.readError=null)
 await panel.getByRole('button',{name:'원문 다시 확인'}).click()
 await panel.getByRole('button',{name:'인용 위치로 이동'}).waitFor()
 assert.equal(await panel.locator('mark').count(),0)
 assert.ok(await page.evaluate(()=>window.qa.calls.filter(c=>c.name==='workhub_knowledge_get').every(c=>c.args.p_source_version===7)))
})
for (const [code, origin] of [['NOT_FOUND','citation'],['FORBIDDEN','history'],['INACTIVE_MEMBERSHIP','citation'],['CANCELLED','history']]) {
 await test('원문 재확인 거절 시 목록·비교·이력의 이전 자료를 즉시 숨기고 다시 읽는다 · '+code,async()=>{
  await page.setViewportSize({width:320,height:740})
  await page.evaluate(()=>{
   const qa=window.qa
   qa.source.body='철회될 최신 본문\n기한: 7일'
   qa.revisions=[qa.source,{...qa.source,version:2,title:'이전 자료 제목',body:'철회될 과거 본문'}]
   qa.pages={first:{items:[qa.source,{...qa.source,id:'other',title:'비교 문서',body:'기한: 3일'}],nextCursor:null,canManage:true}}
   qa.refresh()
  })
  await page.getByText(/현재 적용 자료 비교/).click()
  const compare=page.locator('.knowledge-compare')
  await compare.getByLabel('첫째 자료').selectOption('source-one')
  await compare.getByLabel('둘째 자료').selectOption('other')
  await compare.getByText('확인 필요',{exact:true}).waitFor()
  const row=page.locator('.knowledge-list article').first()
  await row.getByText('원문 확인',{exact:true}).click()
  await row.getByText('자료 더보기',{exact:true}).click()
  await row.getByRole('button',{name:'이전 판 보기'}).click()
  const history=page.getByRole('region',{name:'학교 자료 이전 판',exact:true})
  await history.getByRole('button',{name:'2판 · 이전 자료 제목'}).click()
  await history.getByText('철회될 과거 본문',{exact:true}).waitFor()
  if(origin==='citation'){
   await page.evaluate(()=>window.qa.open())
   await citation().getByText(/철회될 최신 본문/).waitFor()
  }
  await page.evaluate(code=>{
   const qa=window.qa
   qa.calls.splice(0);qa.readError=code;qa.deferLists=true
   qa.pages={first:{items:[{...qa.source,id:'allowed',title:'재확인된 공개 자료',body:'새 조회에서 허용된 본문'}],nextCursor:null,canManage:false}}
  },code)
  await (origin==='citation'?citation():history).getByRole('button',{name:'원문 다시 확인'}).click()
  await page.waitForFunction(()=>window.qa.releases.length>=2)
  // 닫힌 details에 들어 있는 본문도 남지 않아야 한다.
  assert.doesNotMatch(await page.locator('body').textContent(),/철회될|이전 자료 제목|학교 자료 원본|비교 문서|기한: 7일/)
  assert.equal(await compare.count(),0)
  assert.equal(await page.getByRole('button',{name:'이 자료로 질문'}).count(),0)
  await page.evaluate(()=>{window.qa.deferLists=false;window.qa.releases.splice(0).forEach(fn=>fn())})
  await page.getByRole('heading',{name:'재확인된 공개 자료'}).waitFor()
  await history.getByRole('alert').waitFor()
  assert.doesNotMatch(await page.locator('body').textContent(),/철회될|이전 자료 제목|학교 자료 원본|비교 문서/)
  assert.deepEqual(await page.evaluate(()=>window.qa.calls.filter(c=>c.name.endsWith('_get')).map(c=>c.args.p_source_version)),[origin==='citation'?7:2])
  assert.equal(await page.evaluate(()=>window.qa.calls.filter(c=>c.name.endsWith('_list')).length),1)
  assert.equal(await page.evaluate(()=>window.qa.calls.filter(c=>c.name.endsWith('_history')).length),1)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  assert.deepEqual(await page.evaluate(()=>window.qa.asks),[])
 })
}
await test('셀 값 안의 주소 언급은 이동 대상으로 만들지 않고 원문 검색을 제공한다',async()=>{
 await page.setViewportSize({width:320,height:740})
 await page.evaluate(()=>{window.qa.source.body='[출장 / A1] 담당자는 [출장 / B1] 참고';window.qa.open({locator:'출장 / B1'})})
 await citation().getByText(/정확한 인용 위치를 찾지 못했습니다/).waitFor()
 assert.equal(await citation().getByRole('button',{name:'인용 위치로 이동'}).count(),0)
 await citation().getByLabel('원문에서 찾기').fill('담당자')
 await page.keyboard.press('Enter')
 assert.equal(await citation().locator('mark').innerText(),'담당자')
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
})
assert.deepEqual(errors,[]);assert.deepEqual(external,[]);if(process.env.WORKHUB_QA_OUTPUT)writeFileSync(join(process.env.WORKHUB_QA_OUTPUT,'knowledge-assistant-results.json'),JSON.stringify({passed,errors,external},null,2));console.log('학교 자료·인용 원문 브라우저 '+passed.length+'건 통과')
}finally{await browser.close()}
