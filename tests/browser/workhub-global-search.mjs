import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {launchBrowser} from './launch-browser.mjs'
const bundle=buildSync({entryPoints:[fileURLToPath(new URL('./workhub-global-search-fixture.tsx',import.meta.url))],bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.env':JSON.stringify({MODE:'test',VITE_SUPABASE_URL:'https://example.supabase.co',VITE_SUPABASE_ANON_KEY:'synthetic'}),'process.env.NODE_ENV':'"production"'},logLevel:'silent'})
const browser=await launchBrowser(),context=await browser.newContext({viewport:{width:1100,height:900}}),page=await context.newPage(),errors=[],external=[],passed=[]
page.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message))
await context.route('**/*',route=>{if(!route.request().url().startsWith('http://127.0.0.1:5179/')){external.push(route.request().url());return route.abort()}return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><div id="root"></div></body></html>'})})
const dialog=()=>page.getByRole('dialog',{name:'업무 찾기',exact:true})
async function open(query=''){await page.getByRole('button',{name:'업무 찾기',exact:true}).click();await dialog().getByLabel('검색어',{exact:true}).fill(query);await page.waitForFunction(()=>!document.querySelector('#root')?.querySelector('div')?.shadowRoot?.querySelector('.ws-search-source-loading'))}
async function test(name,run){await page.goto('http://127.0.0.1:5179/global-search');await page.addScriptTag({content:bundle.outputFiles[0].text});await page.getByRole('button',{name:'업무 찾기',exact:true}).waitFor();try{await run();passed.push(name);console.log('  ✓ '+name)}catch(e){console.error(await page.locator('.workhub-connected').innerText());throw e}}
try{
 await test('가상 교사 36명 환경에서 기존 전체 메뉴 12개와 9개 검색 범위를 제공한다',async()=>{await open();assert.equal(await page.evaluate(()=>window.qa.teachers.length),36);assert.equal(await dialog().getByLabel('검색 범위',{exact:true}).locator('option').count(),10);await dialog().getByLabel('검색 범위',{exact:true}).selectOption('menu');assert.equal(await dialog().locator('.ws-search-result').count(),12);assert.match(await dialog().innerText(),/시간표|AI 비서|학교 관리/);assert.equal(await page.evaluate(()=>window.qa.calls.some(c=>/mutate|assistant_start|claude/.test(c.name))),false)})
 await test('준비되지 않은 자료원은 성공 메뉴·문서 결과와 분리하고 전체 0건으로 오인시키지 않는다',async()=>{await open();await dialog().getByLabel('검색 범위',{exact:true}).selectOption('collection');assert.match(await dialog().innerText(),/연결 또는 이용 권한 확인 필요/);assert.match(await dialog().innerText(),/전체 보관 자료 수가 아닙니다/);await dialog().getByLabel('검색 범위',{exact:true}).selectOption('document');assert.equal(await dialog().locator('.ws-search-result').count(),50);await dialog().getByRole('button',{name:'조회한 결과 더 보기',exact:true}).click();assert.equal(await dialog().locator('.ws-search-result').count(),60)})
 await test('낮은 화면에서 검색한 뒤 결과·추가 목록·검색어 사이를 조회 중복 없이 오간다',async()=>{
  await page.setViewportSize({width:360,height:344})
  try {
   await open()
   const field=dialog().getByLabel('검색어',{exact:true})
   await dialog().getByLabel('검색 범위',{exact:true}).selectOption('document')
   await field.fill('학교 행사 문서')
   await field.press('Enter')
   const results=dialog().locator('.ws-search-result')
   await results.nth(49).waitFor()
   assert(await dialog().locator('.ws-search-count').evaluate(el=>el.getRootNode().activeElement===el))
   const calls=await page.evaluate(()=>window.qa.calls.length)
   await dialog().getByRole('button',{name:'조회한 결과 더 보기',exact:true}).click()
   assert(await results.nth(50).evaluate(el=>el.getRootNode().activeElement===el))
   const edit=dialog().getByRole('button',{name:'검색어 수정'})
   await edit.waitFor()
   const bar=dialog().locator('.ws-panel-bar')
   assert(await bar.evaluate(el=>el.getBoundingClientRect().top>=0 && el.getBoundingClientRect().bottom<innerHeight))
   assert(await dialog().evaluate(el=>el.scrollWidth<=el.clientWidth+1))
   await edit.click()
   assert(await field.evaluate(el=>el.getRootNode().activeElement===el))
   assert.equal(await field.inputValue(),'학교 행사 문서')
   assert.equal(await dialog().getByLabel('검색 범위',{exact:true}).inputValue(),'document')
   assert.equal(await page.evaluate(()=>window.qa.calls.length),calls)
  } finally {await page.setViewportSize({width:1100,height:900})}
 })
 await test('다음 목록 실패는 이전 결과를 남기고 같은 커서 재시도로 추가한다',async()=>{await open();await dialog().getByLabel('검색 범위',{exact:true}).selectOption('document');await page.evaluate(()=>window.qa.failNext=true);await dialog().getByRole('button',{name:'문서함 자료 더 조회',exact:true}).click();await dialog().getByText(/추가 조회 실패/).waitFor();assert.equal(await dialog().locator('.ws-search-result').count(),50);await dialog().getByRole('button',{name:'문서함 자료 더 조회',exact:true}).click();await dialog().getByText(/현재 확인한 결과 61건/).waitFor();const calls=await page.evaluate(()=>window.qa.calls.filter(c=>c.name==='workhub_document_list'&&c.args.p_cursor));assert.equal(calls.length,2);assert.deepEqual(calls[0].args,calls[1].args)})
 await test('로컬 요약 밖 본문도 명시 검색으로 찾고 입력 중에는 서버를 재호출하지 않는다',async()=>{await open();const before=await page.evaluate(()=>window.qa.calls.length);await dialog().getByLabel('검색어',{exact:true}).fill('멀리숨은문장');assert.equal(await dialog().locator('.ws-search-result').count(),0);assert.equal(await page.evaluate(()=>window.qa.calls.length),before);await dialog().getByRole('button',{name:'자료 검색',exact:true}).click();await dialog().locator('.ws-search-result').filter({hasText:'학교 행사 문서 01'}).waitFor();assert.match(await dialog().innerText(),/멀리숨은문장/);assert.equal(await page.evaluate(()=>window.qa.calls.some(c=>c.name==='workhub_document_list'&&c.args.p_query==='멀리숨은문장')),true)})
 await test('문서 검색 결과는 최신판 대신 선택한 문서 ID와 2판을 바로 연다',async()=>{await open('학교 행사 문서 02');await dialog().locator('.ws-search-result').filter({hasText:'학교 행사 문서 02'}).click();const panel=page.getByRole('region',{name:'선택한 문서',exact:true});await panel.getByText('검색한 2번 문서의 정확한 2판',{exact:true}).waitFor();const read=await page.evaluate(()=>window.qa.calls.find(c=>c.name==='workhub_document_get'));assert.equal(read.args.p_document_id,'doc-2');assert.equal(read.args.p_version,2);assert.equal(await dialog().count(),0)})
 await test('과거 학교 자료는 정확한 2판을 열고 AI 현재 근거로 보내지 않으며 이전 화면으로 돌아온다',async()=>{await open('지난 학년도');await dialog().locator('.ws-search-result').click();const panel=page.getByRole('region',{name:'인용 원문 확인',exact:true});await panel.getByText('과거 원문 2판의 확정 내용',{exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'이 자료로 질문',exact:true}).isDisabled(),true);await panel.getByRole('button',{name:'이전 화면으로 돌아가기',exact:true}).click();await page.getByRole('heading',{name:'내 할 일',exact:true}).waitFor();const read=await page.evaluate(()=>window.qa.calls.find(c=>c.name==='workhub_knowledge_get'));assert.equal(read.args.p_source_version,2)})
 await test('수업 검색은 학생·상담을 조회하지 않고 선택 후 해당 수업만 연다',async()=>{await open('가상 1학년 국어');assert.equal(await page.evaluate(()=>window.qa.calls.some(c=>/teaching_(student|counseling|course)$/.test(c.name))),false);await dialog().locator('.ws-search-result').click();await page.waitForFunction(()=>window.qa.calls.some(c=>c.name==='workhub_teaching_course'));const read=await page.evaluate(()=>window.qa.calls.find(c=>c.name==='workhub_teaching_course'));assert.equal(read.args.p_course_id,'course-one');assert.equal(await page.evaluate(()=>window.qa.calls.some(c=>/counseling/.test(c.name))),false)})
 await test('메뉴 검색은 원래 시간표 메뉴로 이동하고 자동 저장·AI 실행을 하지 않는다',async()=>{await open('시간표');await dialog().getByLabel('검색 범위',{exact:true}).selectOption('menu');await dialog().locator('.ws-search-result').click();await page.getByRole('heading',{name:/시간표/,level:1}).waitFor();assert.equal(await page.evaluate(()=>window.qa.calls.some(c=>/mutate|assistant_start/.test(c.name))),false)})
 await test('닫힌 검색의 늦은 응답은 다시 열어 둔 검색과 학교 권한 오류 화면에 나타나지 않는다',async()=>{await page.evaluate(()=>window.qa.defer=true);await page.getByRole('button',{name:'업무 찾기',exact:true}).click();await page.waitForFunction(()=>window.qa.releases.length===1);await page.keyboard.press('Escape');await open('이전에없던검색');await page.evaluate(()=>window.qa.releases.splice(0).forEach(release=>release()));assert.equal(await dialog().getByLabel('검색어',{exact:true}).inputValue(),'이전에없던검색');assert.equal(await dialog().locator('.ws-search-result').count(),0);await page.evaluate(()=>window.qa.deny());await page.getByRole('heading',{name:'학교 연결을 완료하지 못했습니다',exact:true}).waitFor();assert.equal(await dialog().count(),0);assert.doesNotMatch(await page.locator('.workhub-connected').innerText(),/과거 원문 2판|학교 행사 문서/);})
 await test('390px 화면에서 검색 범위와 결과가 넘치지 않고 키보드 닫기와 저장소 비사용을 지킨다',async()=>{await page.setViewportSize({width:390,height:844});await open('학사');assert.equal(await dialog().evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);assert(!page.url().includes('학사'));if(process.env.WORKHUB_QA_OUTPUT){mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true});await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'global-search-mobile.png'),fullPage:true})}await page.keyboard.press('Escape');assert.equal(await dialog().count(),0);assert.equal(await page.getByRole('button',{name:'업무 찾기',exact:true}).evaluate(el=>el.getRootNode().activeElement===el),true)})
 await test('좁은 화면·200% 글자와 확대에서도 검색·사용 안내 버튼이 겹치지 않는다',async()=>{
  for(const condition of [{width:390,large:false,zoom:false},{width:320,large:false,zoom:false},{width:320,large:true,zoom:false},{width:1280,large:false,zoom:true}]){
   await page.setViewportSize({width:condition.width,height:900})
   await page.locator('.ws-shell').evaluate((el,condition)=>{el.style.zoom=condition.zoom?'2':'';el.style.setProperty('--ui-font-size',condition.large?'28px':'14px');el.style.setProperty('--ui-font-small',condition.large?'24px':'12px')},condition)
   const trigger=page.getByRole('button',{name:'업무 찾기',exact:true}),help=page.getByRole('button',{name:'사용 안내',exact:true})
   const a=await trigger.boundingBox(),b=await help.boundingBox();assert(a&&b);assert(a.x+a.width<=b.x+1||b.x+b.width<=a.x+1||a.y+a.height<=b.y+1||b.y+b.height<=a.y+1)
   assert.equal(await trigger.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true)
   await open('학사');assert.equal(await dialog().evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);await page.keyboard.press('Escape');await help.click();await page.getByRole('dialog').waitFor();await page.keyboard.press('Escape')
  }
 })
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log(`전체 메뉴·자료 검색 ${passed.length}건 통과, 외부 요청 0`)
}finally{await browser.close()}
