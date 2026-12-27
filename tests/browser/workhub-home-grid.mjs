// 실제 연결 홈을 합성 응답으로 렌더한다. 카드·표시 설정·비서 진입을 확인하며 운영 요청은 없다.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { launchBrowser } from './launch-browser.mjs'
const root=fileURLToPath(new URL('../../',import.meta.url))
const output=process.env.WORKHUB_QA_OUTPUT
if(output)mkdirSync(output,{recursive:true})
const bundle=await build({entryPoints:[join(root,'tests/browser/workhub-cross-module-fixture.tsx')],bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.env':JSON.stringify({MODE:'test',VITE_SUPABASE_URL:'https://example.invalid',VITE_SUPABASE_ANON_KEY:'synthetic'}),'process.env.NODE_ENV':'"production"'},logLevel:'silent',plugins:[{name:'home-grid-fixture',setup(builder){
 builder.onLoad({filter:/assistant[\\/]legacy-http\.ts$/},()=>({contents:'export const legacyAssistantHttp={send:payload=>window.cross.assistantHttp(payload)};export const legacySchoolAiHttp={send:async()=>{throw Error("synthetic settings unavailable")}};export const legacySchoolAiOperationsHttp={send:async()=>{throw Error("synthetic operations unavailable")}}',loader:'ts'}))
 builder.onLoad({filter:/workhub-cross-module-fixture\.tsx$/},args=>{let contents=readFileSync(args.path,'utf8');contents=contents.replace('const calendar=createMemoryAdapter',"data.events=data.events.map((e,i)=>({...e,startDate:offset(data.basisDate,i<3?0:2),endDate:offset(data.basisDate,i<3?0:2)}));\nconst calendar=createMemoryAdapter");contents=contents.replace("label:'안 읽은 메시지 1개'}]","label:'안 읽은 메시지 1개'},{id:'urgent',kind:'collection',title:'다음 주 수업 자료 제출',dueDate:data.basisDate,sourceId:'collection-source',priority:'urgent',label:'오늘까지 제출'},{id:'review',kind:'cooperation',title:'학년 협의 자료 확인',dueDate:null,sourceId:'cooperation-source',priority:'normal',label:'검토 요청'}]");contents=contents.replace('counts:{collection:0,supplement:0,message:','counts:{collection:1,supplement:0,message:').replace('student_followup:0,cooperation:0}','student_followup:0,cooperation:1}');// 화면에 표시할 합성 교과·학급은 시험 응답에서만 구성한다. 앱이나 운영 자료에는 추가하지 않는다.
 contents=contents.replace(/^const lesson=.*$/m,`const lesson=(member:any,day:string,index=0)=>{const groups=['1학년 1반','1학년 2반','2학년 1반','1학년 1반'];const hours=[0,1,3,5];return{id:member.id+'-'+day+(index?'-'+index:''),version:1,label:index===3?'자율활동':'국어',time:span(day,hours[index]),teachers:[{id:member.id,name:member.name}],groupNames:[groups[index]],roomNames:[groups[index]+' 교실'],state:'scheduled',canRequest:true,allowedTargets:[span(day,hours[index]),span(day,hours[index]+1)]}}`)
 contents=contents.replace('lessons.push(lesson(member,date))','lessons.push(...Array.from({length:4},(_,i)=>lesson(member,date,i)))')
 contents=contents.replace(/^ if\(name==='workhub_timetable_operations_references'\).*$/m,` if(name==='workhub_timetable_operations_references')return envelope(member,'timetable-operations.next.v1',{asOf:args.p_source_as_of,from:args.p_from,until:args.p_until,lessons:Array.from({length:(Date.parse(args.p_until)-Date.parse(args.p_from))/86400000},(_,day)=>Array.from({length:4},(_,i)=>{const l=lesson(member,offset(args.p_from,day),i);return{lessonId:l.id,version:1,groups:[{id:'class-'+member.id+'-'+i,name:l.groupNames[0]}],rooms:[{id:'room-'+member.id+'-'+i,name:l.roomNames[0]}]}})).flat()})`)
 return{contents,loader:'tsx'}})
}}]})
const browser=await launchBrowser(),context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage(),errors=[],external=[],passed=[]
page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(15000)
await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!=='http://127.0.0.1:5187'){external.push(url.href);return route.abort()}const match=url.pathname.match(/(PretendardVariable|TossFaceFontMac-0[789])\.woff2$/);if(match)return route.fulfill({contentType:'font/woff2',body:readFileSync(join(root,'apps/workhub/src/assets/fonts',match[1].startsWith('Toss')?'tossface':'',match[0]))});return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><div id="root"></div></body></html>'})})
async function check(name,action){await action();passed.push(name);console.log('  ✓ '+name)}
async function screenshot(name){
 if(!output)return
 await page.screenshot({path:join(output,name+'.png'),fullPage:true})
 await page.screenshot({path:join(output,name+'-viewport.png'),fullPage:false})
}
async function boxes(){return page.locator('.home-dashboard-grid').evaluate(el=>['.home-priority','.home-timetable-section','.home-today','.home-work-column'].map(selector=>{const rect=el.querySelector(selector).getBoundingClientRect();return{x:rect.x,y:rect.y,w:rect.width,h:rect.height}}))}
try{
 await page.goto('http://127.0.0.1:5187/home-grid');await page.addStyleTag({content:readFileSync(join(root,'apps/workhub/src/typography.css'),'utf8')+readFileSync(join(root,'apps/workhub/src/assets/fonts/tossface/tossface.css'),'utf8')});await page.addScriptTag({content:bundle.outputFiles[0].text});await page.getByRole('button',{name:/다음 주 수업 자료 제출/}).waitFor();await page.locator('.home-timetable-section .ttagenda li').nth(1).waitFor();await page.waitForFunction(()=>!document.querySelector('.task-loading,.loading-state'));await page.evaluate(async()=>{await document.fonts.load('24px Tossface','🏠📋💬');await document.fonts.ready})
 await check('확인할 일·오늘 수업·일정·내 할 일을 동등한 네 카드의 2×2로 배치한다',async()=>{const b=await boxes();assert(Math.abs(b[0].y-b[1].y)<2);assert(Math.abs(b[2].y-b[3].y)<2);assert(b[1].x>b[0].x+b[0].w);assert(b[2].y>=b[0].y+b[0].h);assert(Math.abs(b[0].w-b[1].w)<2);assert(Math.abs(b[2].w-b[3].w)<2);assert.equal(await page.locator('.home-dashboard-card').count(),4);assert.equal(await page.locator('.home-timetable-section .ttagenda li').count(),2);await screenshot('01-home-desktop')})
 await check('홈의 네 제목과 확인된 건수는 공통 글자·테마를 따르고 수업 시각은 표시하지 않는다',async()=>{
  const shell=page.locator('.ws-shell'),cards=page.locator('.home-dashboard-card')
  const headings=cards.locator('.dd-head h2'),counts=cards.locator('.dd-head .dd-count')
  await counts.nth(3).waitFor()
  assert.deepEqual(await counts.allTextContents(),['3','4','3','1'])
  const deadlines=await cards.locator('.task-due-tile').evaluateAll(tiles=>tiles.map(tile=>({
   count:parseInt(tile.querySelector('strong').textContent,10),emphasized:tile.hasAttribute('data-has-work'),
  })))
  assert.equal(deadlines.length,4)
  assert.equal(deadlines.filter(item=>item.emphasized).length,1)
  assert.ok(deadlines.every(item=>item.emphasized===(item.count>0)))
  assert.match(await headings.nth(1).innerText(),/오늘 수업/)
  const lessons=await page.locator('.home-timetable-section .ttagenda').innerText()
  assert.match(lessons,/학년 [1-2]반/);assert.match(lessons,/교실/);assert.doesNotMatch(lessons,/\d{1,2}:\d{2}/)
  const complete=cards.getByRole('button',{name:'완료',exact:true})
  const hit=await complete.boundingBox()
  assert(hit && hit.width>=44 && hit.height>=44)
  const original=await shell.evaluate(el=>({theme:el.dataset.theme,textSize:el.dataset.textSize}))
  const paint=()=>cards.evaluateAll(list=>list.map(card=>({
   size:parseFloat(getComputedStyle(card.querySelector('.dd-head h2')).fontSize),
   count:getComputedStyle(card.querySelector('.dd-head .dd-count')).color,
   paper:getComputedStyle(card).backgroundColor,
  })))
  const before=await paint()
  assert(before.every(row=>row.size>=20 && row.size===before[0].size && row.count===before[0].count))
  try {
   await shell.evaluate(async el=>{
    Object.assign(el.dataset,{theme:'dark',textSize:'large'})
    // 표시 설정을 바꾼 직후의 중간 색이 캡처되지 않게 CSS 전환만 기다린다.
    await Promise.allSettled(el.getAnimations({subtree:true}).filter(a=>a instanceof CSSTransition).map(a=>a.finished))
   })
   const after=await paint()
   assert(after.every((row,i)=>row.size>before[i].size && row.paper!==before[i].paper && row.count!==before[i].count))
   await screenshot('03-home-dark-large')
  } finally { await shell.evaluate((el,settings)=>{Object.assign(el.dataset,settings)},original) }
 })
 await check('시간표에서 바로 펼쳐 마지막 수업까지 확인한 뒤 요약으로 돌아간다',async()=>{
  const card=page.locator('.home-timetable-section')
  await card.getByRole('button',{name:'오늘 4건 펼치기'}).click()
  assert.equal(await card.locator('.ttagenda li').count(),4)
  assert(await card.getByRole('button',{name:/자율활동/}).isVisible())
  await card.getByRole('button',{name:'간단히 보기'}).click()
  assert.equal(await card.locator('.ttagenda li').count(),2)
 })
 await check('홈의 공통 네 영역과 급식 보조 영역은 제목을 중복하지 않고 나뉜다',async()=>{
  const overview=page.locator('[data-daily-presentation="home"]')
  assert.deepEqual(await overview.locator('[data-daily-slot]').evaluateAll(els=>els.map(el=>el.dataset.dailySlot)),['attention','lessons','calendar','tasks'])
  assert.equal(await overview.locator('.daily-overview-supplementary .neis-meals').count(),1)
  assert.equal(await overview.locator('[data-daily-slot] .neis-meals').count(),0)
  assert.deepEqual(await overview.locator('.home-today>.home-calendar-section').evaluate(el=>{const css=getComputedStyle(el);return{padding:css.padding,border:css.borderTopWidth}}),{padding:'0px',border:'0px'})
  assert.equal(await overview.locator('[data-daily-slot="calendar"]').getByRole('heading',{name:'오늘의 일정',exact:true}).count(),1)
  const meals=await overview.locator('.daily-overview-supplementary').boundingBox(),cards=await boxes()
  assert(meals.y>=Math.max(...cards.map(card=>card.y+card.h)))
 })
 await check('긴급 업무와 실제 건수는 남기고 일정·업무 표시 기준은 홈에서 제거한다',async()=>{assert.match(await page.locator('.home-priority').innerText(),/확인 필요/);assert.equal(await page.getByText('업무 표시 기준',{exact:true}).count(),0);assert.equal(await page.getByText('일정 표시 기준',{exact:true}).count(),0);assert.equal(await page.locator('.home-overview-counts button').count(),3);assert.equal(await page.locator('.home-today .count').count(),1)})
 await check('홈 AI 진입은 기존 비서만 열고 일정 등록은 오늘 일정 카드에 유지한다',async()=>{
  assert.equal(await page.locator('.ui-home-main>.page-header').getByRole('button',{name:'일정 등록',exact:true}).count(),0)
  assert.equal(await page.locator('.home-today').getByRole('button',{name:'일정 등록',exact:true}).isEnabled(),true)
  await page.getByRole('button',{name:'AI에게 부탁하기',exact:true}).click()
  await page.getByRole('region',{name:'AI 비서',exact:true}).waitFor()
  assert.equal(await page.getByLabel('질문 또는 부탁할 일',{exact:true}).inputValue(),'')
  assert.equal(await page.evaluate(()=>window.cross.aiCalls.length),0)
  assert.deepEqual(await page.evaluate(()=>window.cross.writes),[])
  await page.getByRole('button',{name:'AI 비서 닫기',exact:true}).click()
  await page.getByRole('button',{name:'AI에게 부탁하기',exact:true}).waitFor()
 })
 await check('홈 인사와 날짜는 현재 소속·기준일을 따르고, 질문은 비서에서 검토할 때까지 실행하지 않는다',async()=>{
  const home=page.locator('.home-welcome')
  assert.match(await home.getByRole('heading',{name:'오늘',level:1,exact:true}).innerText(),/한소연 선생님/)
  assert.equal(await home.locator('time').getAttribute('datetime'),await page.evaluate(()=>window.cross.basisDate))
  assert.equal(await home.locator('.campus[aria-hidden="true"]').count(),1)
  const question=home.getByLabel('AI 비서에게 부탁하기',{exact:true})
  const prompt=page.getByLabel('질문 또는 부탁할 일',{exact:true})
  const button=name=>page.getByRole('button',{name,exact:true})
  await question.fill('내일 급식 알려줘')
  await question.press('Enter')
  await button('확인하기').waitFor()
  assert.equal(await prompt.inputValue(),'내일 급식 알려줘')
  assert.equal(await question.inputValue(),'')
  await button('AI 비서 닫기').click()
  await question.fill('학년 협의회 안내 문구를 작성해 주세요.')
  await button('AI에게 부탁하기').click()
  await page.getByText(/새 질문은 홈에 남겨 두었습니다/).waitFor()
  assert.equal(await prompt.inputValue(),'내일 급식 알려줘')
  await button('질문 비우기').click()
  assert.equal(await prompt.inputValue(),'')
  await button('AI 비서 닫기').click()
  assert.equal(await question.inputValue(),'학년 협의회 안내 문구를 작성해 주세요.')
  await button('홈 질문 지우기').click()
  assert.equal(await question.inputValue(),'')
  assert.equal(await question.evaluate(el=>el.getRootNode().activeElement===el),true)
  await question.fill('학년 협의회 안내 문구를 작성해 주세요.')
  await button('AI에게 부탁하기').click()
  await button('AI에게 요청').waitFor()
  assert.equal(await prompt.inputValue(),'학년 협의회 안내 문구를 작성해 주세요.')
  await button('질문 비우기').click()
  await button('AI 비서 닫기').click()
  assert.equal(await question.inputValue(),'')
  assert.deepEqual(await page.evaluate(()=>window.cross.aiCalls),[])
  assert.deepEqual(await page.evaluate(()=>window.cross.writes),[])
 })
 await check('390px와 320px 큰 글자에서 네 카드가 DOM 순서로 이어지고 가로로 넘치지 않는다',async()=>{for(const width of[390,320]){await page.setViewportSize({width,height:844});await page.locator('.ws-shell').evaluate((el,w)=>el.dataset.textSize=w===320?'large':'normal',width);const b=await boxes();assert(b.slice(1).every((v,i)=>v.y>=b[i].y+b[i].h));assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert(await page.getByRole('button',{name:/다음 주 수업 자료 제출/}).isVisible());if(width===390)await screenshot('02-home-mobile')}})
 await check('모바일은 시간표·비서·수합을 바로 열고, 전체 메뉴를 닫으면 출발 버튼에 초점을 돌린다',async()=>{
  const button=name=>page.getByRole('button',{name,exact:true})
  assert.deepEqual(await page.locator('.ws-navigation button:visible').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label')||n.innerText.trim().replace('•••','').trim())),['홈','시간표','AI 비서 열기','자료 수합','더보기'])
  await button('전체 메뉴').click()
  const sheet=page.getByRole('dialog',{name:'더보기',exact:true})
  await sheet.waitFor()
  for(const label of ['학교 일정','내 업무'])assert(await sheet.getByRole('button',{name:label,exact:true}).isVisible())
  await page.keyboard.press('Escape')
  assert(await button('전체 메뉴').evaluate(el=>el.getRootNode().activeElement===el))
  await page.locator('.ws-collection-shortcut').click()
  await page.locator('.ws-content[data-page=collections]').waitFor()
  await button('홈').click()
  await page.locator('.home-welcome').waitFor()
 })
 await check('검색 단축키는 글 입력을 가로채지 않으며, 종은 업무 알림 탭을 직접 연다',async()=>{
  await page.setViewportSize({width:1440,height:960})
  await page.locator('.ws-shell').evaluate(el=>{el.dataset.textSize='normal'})
  const question=page.getByLabel('AI 비서에게 부탁하기',{exact:true})
  await question.focus()
  await page.keyboard.press('Control+k')
  assert.equal(await page.locator('.ws-search-dialog[open]').count(),0)
  await page.locator('.ws-search-trigger').focus()
  await page.keyboard.press('Control+k')
  await page.locator('.ws-search-dialog[open]').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button',{name:'업무 알림 열기',exact:true}).click()
  await page.getByText('정확한 시간표 변경 알림',{exact:true}).first().waitFor()
  await page.getByRole('button',{name:'홈',exact:true}).click()
  await page.locator('.home-welcome').waitFor()
  await page.getByRole('button',{name:'메시지와 알림',exact:true}).click()
  await page.getByRole('button',{name:'새 메시지',exact:true}).waitFor()
  assert.equal(await page.getByText('정확한 시간표 변경 알림',{exact:true}).count(),0)
 })
 await check('화면 배치가 운영 서버·유료 AI·쓰기 명령을 호출하지 않는다',async()=>{assert.deepEqual(errors,[]);assert.deepEqual(external,[]);assert.deepEqual(await page.evaluate(()=>window.cross.writes),[]);assert.equal(await page.evaluate(()=>window.cross.aiCalls.length),0)})
 if(output)writeFileSync(join(output,'home-grid-results.json'),JSON.stringify({passed,errors,external},null,2))
}finally{await browser.close()}
console.log(passed.length+'개 홈 2×2 브라우저 시나리오 통과')
