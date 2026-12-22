// 실제 React 화면의 이동·입력·표·좁은 화면을 검사한다. DB·저장소·AI 응답만 합성한다.
import assert from 'node:assert/strict'
import {build} from 'esbuild'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {launchBrowser} from './launch-browser.mjs'
const root=fileURLToPath(new URL('../../',import.meta.url)), origin='http://127.0.0.1:5197'
const bundle=(await build({entryPoints:[join(root,'tests/browser/site-ui-finish-fixture.jsx')],bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.env':JSON.stringify({MODE:'test',VITE_SUPABASE_URL:'https://example.invalid',VITE_SUPABASE_ANON_KEY:'synthetic'}),'process.env.NODE_ENV':'"production"'},plugins:[{name:'synthetic-service',setup(build){
 build.onLoad({filter:/lib[\\/]submissions\.js$/},args=>{let text=readFileSync(args.path,'utf8');const names=['listMine','listAll','submit','cancelSubmission','downloadUrl','removeFile'];for(const name of names)text=text.replace('export async function '+name+'(', 'async function unused_'+name+'(');return{contents:text+'\n'+names.map(name=>`export const ${name}=(...args)=>window.qa.submissions.${name}(...args)`).join('\n'),loader:'js'}})
 build.onLoad({filter:/lib[\\/]docAiStore\.js$/},()=>({contents:['listConversations','loadConversation','saveConversation','deleteConversation','markCompleted','newConversationId'].map(name=>`export const ${name}=(...args)=>window.qa.store.${name}(...args)`).join('\n'),loader:'js'}))
}}],logLevel:'silent'})).outputFiles[0].text
const css=readFileSync(join(root,'apps/main/src/styles.css'),'utf8'),font=readFileSync(join(root,'apps/workhub/src/assets/fonts/PretendardVariable.woff2')).toString('base64')
const browser=await launchBrowser(), context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),results=[],errors=[],external=[]
page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message))
await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==origin){external.push(url.href);return route.abort()}return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div></html>'})})
const output=process.env.WORKHUB_QA_OUTPUT
async function start(config={}){await page.setViewportSize({width:1440,height:1000});await page.goto(origin+'/');await page.evaluate(config=>window.siteConfig=config,config);await page.addStyleTag({content:css+`@font-face{font-family:'Pretendard Variable';src:url(data:font/woff2;base64,${font});font-weight:45 920}`});await page.addScriptTag({content:bundle});await page.locator('h1,h2').first().waitFor();await page.evaluate(()=>document.fonts.ready)}
const button=name=>page.getByRole('button',{name,exact:true}),field=name=>page.getByLabel(name,{exact:true})
async function test(name,config,run){await start(config);try{await run()}catch(error){await capture('failure');throw error}results.push(name);console.log('  ✓ '+name)}
async function fits(){assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'페이지 가로 넘침')}
async function capture(name){if(output){mkdirSync(output,{recursive:true});await page.screenshot({path:join(output,name+'.png'),fullPage:true})}}
try{
 await test('대시보드 바로가기는 현재 일반 교사의 허용 메뉴와 같고 개발 문구가 없다',{role:'teacher'},async()=>{
  const targets=await page.locator('.site-shortcuts a').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('href')));assert.deepEqual(targets,await page.evaluate(()=>window.qa.allowed.filter(to=>to!=='/')));assert(!targets.includes('/workhub'));assert(!targets.includes('/admin/users'));assert.doesNotMatch(await page.locator('body').innerText(),/Phase 0|Phase 1/);await capture('01-dashboard')
 })
 await test('관리자 바로가기와 상단 메뉴는 같은 공개 목록을 사용한다',{},async()=>{assert.deepEqual(await page.locator('.site-shortcuts a').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('href'))),await page.evaluate(()=>window.qa.allowed.filter(to=>to!=='/')));assert.deepEqual(await page.evaluate(()=>window.qa.writes),[])})
 await test('기존 화면 이동 뒤 초점은 새 제목이고 대시보드 복귀도 같은 규칙을 따른다',{role:'teacher'},async()=>{
  const focused = heading => heading.evaluate(el => {
    let active = document.activeElement
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement
    return active === el
  })
  await page.locator('.site-shortcuts').getByRole('link',{name:'평가계획서 제출'}).click()
  const submissions = page.getByRole('heading',{name:'평가계획 제출',exact:true})
  await submissions.waitFor()
  assert.equal(await focused(submissions), true)
  const home = page.locator('.ws-navigation').getByRole('link',{name:'홈',exact:true})
  assert.equal(await home.getAttribute('href'), '/')
  await home.click()
  // 홈 링크에 잠시 머무는 초점 대신 합성 홈 화면의 실제 제목이 나타난 뒤 확인한다.
  const dashboard = page.locator('.dashboard-page .site-page-heading h2')
  await dashboard.waitFor()
  assert.equal(await home.getAttribute('aria-current'), 'page')
  assert.equal(await dashboard.textContent(), '내 계정')
  assert.equal(await focused(dashboard), true)
 })
 await test('본문 바로가기는 키보드로 메뉴를 건너뛰며 쓰기 요청을 만들지 않는다',{},async()=>{await page.keyboard.press('Tab');assert.equal(await page.locator('.site-skip-link').evaluate(el=>el===el.getRootNode().activeElement),true);await page.keyboard.press('Enter');assert.equal(await page.locator('#site-main').evaluate(el=>el===el.getRootNode().activeElement),true);assert.deepEqual(await page.evaluate(()=>window.qa.writes),[])})
 await test('긴 이름·이메일과 일반 교사 메뉴는 320px와 200% 확대에서 잘리지 않는다',{role:'teacher',long:true},async()=>{
  const account = page.locator('.ws-header-actions > .ws-account.ws-member')
  await account.waitFor()
  await page.setViewportSize({width:320,height:820})
  // 화면 전환 직후와 모바일 메뉴가 그려진 뒤를 모두 확인한다.
  await fits()
  await button('전체 메뉴').waitFor()
  await fits()
  await button('전체 메뉴').click()
  const menu = page.getByRole('dialog',{name:'더보기',exact:true})
  await menu.getByRole('button',{name:'로그아웃',exact:true}).waitFor()
  await fits()
  await menu.getByRole('button',{name:'더보기 닫기',exact:true}).click()
  await page.setViewportSize({width:1280,height:900})
  await account.waitFor()
  await page.evaluate(()=>document.body.style.zoom='2')
  await fits()
  await capture('02-dashboard-large-text')
 })
 await test('로그인은 Google 방식과 별도 이메일 주소를 유지하고 오류 없는 320px 레이아웃을 제공한다',{view:'login'},async()=>{assert.equal(await page.locator('input[type=password]').count(),0);await page.setViewportSize({width:320,height:800});await fits();await capture('03-login');await start({view:'login',path:'/?login=email'});await field('이메일').fill('synthetic@example.invalid');await field('비밀번호').fill('synthetic');await page.setViewportSize({width:320,height:800});await fits();assert.equal(await field('이메일').inputValue(),'synthetic@example.invalid')})
 await test('승인 대기는 긴 계정 주소가 있어도 로그아웃 외 업무 진입을 표시하지 않는다',{view:'pending',long:true},async()=>{await page.setViewportSize({width:320,height:800});await fits();assert.equal(await page.locator('nav,a').count(),0);assert.deepEqual(await page.getByRole('button').allTextContents(),['로그아웃']);await capture('04-pending')})
 await test('제출 화면 안의 왕복은 파일·교과·학년·메모를 그대로 유지하고 제출하지 않는다',{path:'/submissions'},async()=>{
  await page.locator('#subm-file').setInputFiles({name:'수학_2학년.hwpx',mimeType:'application/zip',buffer:Buffer.from('synthetic')});await field('교과').fill('수학');await field('학년').selectOption('2');await field('메모 (선택)').fill('저장 전 입력을 보존합니다.');await page.getByRole('link',{name:'전체 제출 현황'}).click();assert.equal(await page.locator('#submission-overview').evaluate(el=>el===el.getRootNode().activeElement),true);await page.getByRole('link',{name:'파일 제출',exact:false}).click();assert.equal(await field('메모 (선택)').inputValue(),'저장 전 입력을 보존합니다.');assert.equal(await page.locator('#subm-file').evaluate(el=>el.files[0].name),'수학_2학년.hwpx');assert.deepEqual(await page.evaluate(()=>window.qa.writes),[]);await capture('05-submissions')
 })
 await test('실패한 제출은 입력을 보존하고 경고가 작은 화면에서도 보인다',{path:'/submissions',role:'teacher'},async()=>{await page.locator('#subm-file').setInputFiles({name:'국어_1학년.hwpx',mimeType:'application/zip',buffer:Buffer.from('synthetic')});await field('교과').fill('국어');await field('학년').selectOption('1');await field('메모 (선택)').fill('실패 후 남길 메모');await button('제출').click();await page.getByRole('alert').waitFor();assert.equal(await field('메모 (선택)').inputValue(),'실패 후 남길 메모');assert.equal(await page.evaluate(()=>window.qa.writes.length),1);assert.equal(await page.locator('#subm-file').evaluate(el=>el.files.length),1);await page.setViewportSize({width:320,height:820});await fits();assert.equal(await page.getByRole('link',{name:'전체 제출 현황'}).count(),0)})
 await test('긴 파일 48건과 이전·취소 이력은 표 안에서만 스크롤하고 삭제 확인을 유지한다',{path:'/submissions',long:true},async()=>{await page.getByRole('region',{name:'내 제출 목록',exact:true}).waitFor();const table=page.getByRole('region',{name:'내 제출 목록',exact:true});assert.equal(await table.locator('tbody tr').count(),48);await page.setViewportSize({width:320,height:820});await fits();await table.focus();await page.keyboard.press('ArrowRight');await page.waitForFunction(()=>(()=>{const find=root=>root.querySelector('[aria-label="내 제출 목록"]')||[...root.querySelectorAll('*')].filter(e=>e.shadowRoot).map(e=>find(e.shadowRoot)).find(Boolean);return find(document)?.scrollLeft>0})());let asked=false;page.once('dialog',async dialog=>{asked=true;await dialog.dismiss()});await table.getByRole('button',{name:'제출 취소',exact:true}).first().click();assert.equal(asked,true);assert.deepEqual(await page.evaluate(()=>window.qa.writes),[]);await capture('06-submissions-mobile')})
 await test('회원 60명의 긴 이메일은 표 안에서 표시하고 가입 대기·활성 이동은 승인하지 않는다',{path:'/admin/users',long:true},async()=>{await page.getByRole('region',{name:'활성 사용자 목록'}).waitFor();await page.getByRole('link',{name:'활성 사용자 59명'}).click();assert.equal(await page.locator('#users-active').evaluate(el=>el===el.getRootNode().activeElement),true);assert.equal(await page.getByRole('region',{name:'활성 사용자 목록'}).locator('tbody tr').count(),59);await page.setViewportSize({width:320,height:820});await fits();assert.deepEqual(await page.evaluate(()=>window.qa.writes),[]);await capture('07-members-mobile')})
 await test('작성 입력·정밀 방식 선택은 화면 안 왕복과 크기 변경에도 보존하며 유료 호출하지 않는다',{path:'/doc-ai'},async()=>{assert.equal(await page.getByRole('region',{name:'평가계획 작성 대화'}).count(),0);assert.equal(await page.locator('.composer input[type=file]').isVisible(),false);assert.ok((await page.getByRole('radio',{name:'기본 작성 · Haiku'}).boundingBox()).width<=24,'라디오 입력이 본문 폭으로 늘어나지 않는다');await field('평가계획 메시지').fill('수학 평가계획을 이어서 작성합니다.');await page.getByRole('radio',{name:'정밀 검토 · Sonnet'}).check();await page.getByRole('link',{name:'저장된 대화'}).click();assert.equal(await page.locator('#docai-history').evaluate(el=>el===el.getRootNode().activeElement),true);await page.getByRole('link',{name:'메시지 작성'}).click();assert.equal(await field('평가계획 메시지').evaluate(el=>el===el.getRootNode().activeElement),true);await page.setViewportSize({width:320,height:820});await fits();assert.equal(await field('평가계획 메시지').inputValue(),'수학 평가계획을 이어서 작성합니다.');assert.equal(await page.getByRole('radio',{name:'정밀 검토 · Sonnet'}).isChecked(),true);assert.deepEqual(await page.evaluate(()=>window.qa.writes),[]);await capture('08-docai-mobile')})
 await test('저장 대화 36건·긴 답변도 입력과 전체 제목에 접근하고 조회는 선택한 번호로 한다',{path:'/doc-ai',long:true},async()=>{await page.locator('.conv-open').last().waitFor();await page.locator('.conv-open').nth(2).click();await page.locator('.msg.assistant').waitFor();assert.deepEqual(await page.evaluate(()=>window.qa.loads),['conv-2']);await page.setViewportSize({width:320,height:820});await fits();assert.equal(await page.locator('.conv-open').count(),36);assert(await page.locator('.chat').evaluate(el=>el.scrollHeight>el.clientHeight));await field('평가계획 메시지').fill('긴 대화 뒤 새 입력');assert.equal(await field('평가계획 메시지').inputValue(),'긴 대화 뒤 새 입력');await page.setViewportSize({width:1440,height:1000});await capture('09-docai')})
 await test('확대해도 입력·전송·참고자료 버튼은 서로 겹치지 않는다',{path:'/doc-ai'},async()=>{await page.evaluate(()=>document.body.style.zoom='2');await fits();const input=await field('평가계획 메시지').boundingBox(),send=await button('전송').boundingBox();assert(send.y>=input.y+input.height-1||send.x>=input.x+input.width-1);assert(await button('📎 참고자료').isVisible())})
 await test('본문·보조 설명·역할 배지는 밝은 바탕에서 4.5 이상 대비를 유지한다',{},async()=>{
  const values=await page.locator('.site-page-heading h2,.site-page-heading .muted,.site-account .badge,.site-account .k,.site-account .v').evaluateAll(nodes=>nodes.map(el=>({text:el.textContent,color:getComputedStyle(el).color})))
  const luminance=color=>{const rgb=color.match(/[\d.]+/g).slice(0,3).map(Number).map(v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]}
  for(const row of values)assert((luminance('rgb(245,246,248)')+.05)/(luminance(row.color)+.05)>=4.5,row.text)
 })
 await test('줄인 대화 제목도 선택 뒤에는 전체 제목을 보여 주고 저장 목록을 바꾸지 않는다',{path:'/doc-ai'},async()=>{await page.locator('.conv-open').first().click();await page.locator('.docai-current-title').waitFor();assert.match(await page.locator('.docai-current-title').innerText(),/1학년 수학 평가계획/);assert.equal(await page.locator('.conv-open').count(),3);await field('평가계획 메시지').fill('수행평가 계획을 이어서 정리해 주세요.');await capture('10-docai-writing')})
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);if(output)writeFileSync(join(output,'site-ui-results.json'),JSON.stringify({results,errors,external},null,2));console.log(`전체 화면 마감 ${results.length}건 통과 · 외부 요청 0`)
}finally{await browser.close()}
