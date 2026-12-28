import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {launchBrowser} from './launch-browser.mjs'
const bundle=buildSync({entryPoints:[fileURLToPath(new URL('./workhub-timetable-exchanges-fixture.tsx',import.meta.url))],bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'text'},define:{'import.meta.env':'{}','process.env.NODE_ENV':'"development"'},logLevel:'silent'})
const browser=await launchBrowser(), context=await browser.newContext({viewport:{width:1280,height:900}}), page=await context.newPage(), errors=[],external=[]
page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(!request.url().startsWith('http://127.0.0.1:5181/'))external.push(request.url())});page.setDefaultTimeout(10000)
await context.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:Arial,sans-serif;margin:0;padding:16px}*{box-sizing:border-box}</style><div id="root"></div></html>'}))
let n=0
async function start(){await page.goto('http://127.0.0.1:5181/board');await page.evaluate(()=>window.enableNext=true);await page.addScriptTag({content:bundle.outputFiles[0].text});await page.getByRole('heading',{name:'학교가 확정한 수업',exact:true}).waitFor();const date=await page.evaluate(()=>window.future);await page.getByText('교사·학급·날짜 선택',{exact:true}).click();await page.getByLabel('조회 시작일',{exact:true}).fill(date);await page.waitForFunction(()=>!document.querySelector('select[aria-label="학급으로 보기"]').disabled)}
async function check(name,run){await start();await run();n++;console.log('  ✓ '+name)}
const weekly=()=>page.getByRole('region',{name:'주간 시간표',exact:true})
async function chooseSource(){await weekly().getByRole('button',{name:/국어 수업/}).click();await page.getByRole('button',{name:'이 수업 변경 요청',exact:true}).click();await page.waitForFunction(()=>document.querySelector('select[aria-label="변경할 내 수업"]').value==='one');assert.equal(await page.getByLabel('변경할 내 수업',{exact:true}).inputValue(),'one')}
try{
await check('모바일의 변경 버튼은 해당 수업으로 바로 이동하고 사유·확인·전송은 사용자가 진행한다',async()=>{
  await page.getByText('교사·학급·날짜 선택',{exact:true}).click()
  await page.setViewportSize({width:390,height:844})
  await weekly().waitFor()
  await page.getByRole('button',{name:'하루 목록',exact:true}).click()
  const strip=page.getByRole('navigation',{name:'요일별 수업'})
  await strip.waitFor()
  assert.equal(await strip.getByRole('button').count(),7)
  const chosen=strip.getByRole('button',{pressed:true})
  assert.match(await chosen.getAttribute('aria-label'),/수업 1건/)
  const label=await chosen.getAttribute('aria-label')
  await strip.getByRole('button',{pressed:false}).first().click()
  await page.getByText('공개된 시간표 없음',{exact:true}).waitFor()
  await strip.getByRole('button',{name:label,exact:true}).click()
  assert.equal(await page.evaluate(()=>window.actualWrites),0)
  if(process.env.WORKHUB_QA_OUTPUT){
    mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true})
    await page.locator('.ttboard').screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'teacher-exchange-day.png')})
  }
  await page.getByRole('button',{name:/변경 요청 작성$/}).click()
  await page.waitForFunction(()=>document.activeElement.textContent==='새 변경 요청')
  assert.equal(await page.getByLabel('변경할 내 수업',{exact:true}).inputValue(),'one')
  assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),'')
  await page.getByLabel('교환할 상대 수업',{exact:true}).selectOption('two')
  const route=page.getByRole('list',{name:'수업별 변경 전후'})
  assert.equal(await route.getByRole('listitem').count(),2)
  assert.match(await route.innerText(),/국어 수업[\s\S]*09:00[\s\S]*10:00[\s\S]*과학 수업/)
  assert.equal(await page.getByRole('button',{name:'변경 전후 미리보기'}).isEnabled(),false)
  assert.equal(await page.evaluate(()=>window.actualWrites),0)
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true)
  if(process.env.WORKHUB_QA_OUTPUT)await page.locator('.tt-exchange-compose').screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'teacher-exchange-compare.png')})
  await page.setViewportSize({width:1280,height:900})
})
await check('수업의 동의 대기 요청을 정확히 열고 수업으로 돌아오면서 아무 응답도 보내지 않는다',async()=>{
  await page.evaluate(()=>{window.initialDate=window.future;window.addRequest('incoming')})
  await weekly().getByRole('button',{name:/국어 수업.*변경 대기/}).click()
  await page.getByRole('button',{name:'동의 요청 보기'}).click()
  await page.getByText('이 수업의 변경 요청입니다.',{exact:true}).waitFor()
  await page.waitForFunction(()=>document.activeElement.dataset.requestId==='request-existing')
  assert.equal(await page.locator('.tt-exchange-deadline[data-urgent=true]').count(),1)
  assert.equal(await page.getByRole('region',{name:'변경 요청 응답 확인'}).count(),0)
  if(process.env.WORKHUB_QA_OUTPUT)await page.locator('.timetable-exchange-request').screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'teacher-exchange-incoming.png')})
  await page.getByRole('button',{name:'선택 수업으로 돌아가기'}).click()
  await page.getByRole('region',{name:'선택한 수업',exact:true}).waitFor()
  assert.equal(await page.evaluate(()=>window.actualWrites),0)
})
await check('내 시간표가 기본이며 수업 선택으로 원본 ID를 변경 요청에 전달한다',async()=>{assert.equal(await page.getByLabel('교사로 보기',{exact:true}).inputValue(),'m');assert.equal(await weekly().getByRole('button',{name:/과학 수업/}).count(),0);await chooseSource();assert.equal(await page.evaluate(()=>window.actualWrites),0);assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),'')})
await check('같은 학급 이름을 안정된 ID로 나누고 반별 수업을 조회한다',async()=>{await page.getByLabel('학급으로 보기',{exact:true}).selectOption('group-1');await weekly().getByRole('button',{name:/과학 수업/}).waitFor();assert.equal(await weekly().getByRole('button',{name:/국어 수업/}).count(),0);assert.equal(await page.getByLabel('교사로 보기',{exact:true}).inputValue(),'')})
await check('홈에서 전달한 날짜·회차로 이동해도 소속 판정 날짜는 바꾸지 않는다',async()=>{await page.evaluate(()=>{window.initialDate=window.future;window.initialLessonId='one';window.refresh()});await page.getByRole('region',{name:'선택한 수업',exact:true}).waitFor();assert.match(await page.getByRole('region',{name:'선택한 수업',exact:true}).innerText(),/국어 수업/);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name.endsWith('_get')).at(-1).args.p_member_id),'m');assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('작성 중인 사유와 상대 선택을 수업 클릭으로 덮어쓰지 않는다',async()=>{await chooseSource();await page.getByLabel('변경 요청 사유',{exact:true}).fill('보존할 기존 입력');await page.getByLabel('교환할 상대 수업',{exact:true}).selectOption('two');await page.getByRole('button',{name:'공유 시간표',exact:true}).click();await weekly().getByRole('button',{name:/국어 수업/}).click();await page.getByRole('button',{name:'이 수업 변경 요청',exact:true}).click();await page.getByRole('region',{name:'기존 변경 요청 입력 보존',exact:true}).waitFor();await page.getByRole('button',{name:'기존 입력 계속 작성',exact:true}).click();assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),'보존할 기존 입력');assert.equal(await page.getByLabel('교환할 상대 수업',{exact:true}).inputValue(),'two');assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('추천을 골라도 자동 전송하지 않으며 새 미리보기 확인을 요구한다',async()=>{await chooseSource();await page.getByLabel('변경 요청 사유',{exact:true}).fill('연수 참석');await page.getByRole('button',{name:'가능한 교환안 추천받기',exact:true}).click();await page.getByRole('region',{name:'검사된 교환 후보',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.actualWrites),0);await page.getByRole('button',{name:'후보 1 선택',exact:true}).click();assert.equal(await page.getByLabel('교환할 상대 수업',{exact:true}).inputValue(),'two');assert.equal(await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).count(),0);await page.getByRole('button',{name:'변경 전후 미리보기',exact:true}).click();await page.getByRole('region',{name:'수업 변경 미리보기',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'내 동의와 변경 요청 보내기',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.actualWrites),0)})
await check('추천 서버 미준비에도 내 입력과 직접 선택 경로를 유지한다',async()=>{await chooseSource();await page.getByLabel('변경 요청 사유',{exact:true}).fill('보존할 사유');await page.evaluate(()=>window.failRecommendation=true);await page.getByRole('button',{name:'가능한 교환안 추천받기',exact:true}).click();await page.getByRole('alert').filter({hasText:'교환 추천 연결을 준비 중'}).waitFor();assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),'보존할 사유');await page.getByLabel('교환할 상대 수업',{exact:true}).selectOption('two');assert.equal(await page.getByRole('button',{name:'변경 전후 미리보기',exact:true}).isDisabled(),false)})
await check('재조회 뒤 도착한 옛 추천은 표시하지 않는다',async()=>{await chooseSource();await page.getByLabel('변경 요청 사유',{exact:true}).fill('지연 추천');await page.evaluate(()=>window.delayRecommend=true);await page.getByRole('button',{name:'가능한 교환안 추천받기',exact:true}).click();await page.waitForFunction(()=>typeof window.releaseRecommend==='function');await page.evaluate(()=>{window.view.lessons[0].version=2;window.refresh()});await page.getByLabel('변경 요청 사유',{exact:true}).waitFor();await page.evaluate(()=>window.releaseRecommend());await page.getByRole('button',{name:'가능한 교환안 추천받기',exact:true}).waitFor();assert.equal(await page.getByRole('region',{name:'검사된 교환 후보',exact:true}).count(),0);assert.equal(await page.getByLabel('변경 요청 사유',{exact:true}).inputValue(),'지연 추천')})
await check('학급 참조 실패는 시간표·원키 복구를 막지 않는다',async()=>{
await page.evaluate(()=>{window.failReferences=true;window.refresh()});
// 기존 heading은 React가 재조회를 시작하기 직전에도 보인다. 실패한 새 참조 조회가
// 완료되어 화면에 표시된 뒤 학급 비활성과 기존 교환 경로를 각각 확인한다.
await page.getByText('학급 연결 상태',{exact:true}).waitFor();
await page.getByRole('heading',{name:'학교가 확정한 수업',exact:true}).waitFor();assert.equal(await page.getByLabel('학급으로 보기',{exact:true}).isDisabled(),true);await page.getByText('교사·학급·날짜 선택',{exact:true}).click();await page.getByLabel('조회 시작일',{exact:true}).fill(await page.evaluate(()=>window.future));await chooseSource();assert.equal(await page.getByLabel('변경할 내 수업',{exact:true}).inputValue(),'one')
})
await check('행사·휴업 영향 조회는 초안만 보관하고 실제 수업은 바꾸지 않는다',async()=>{await page.evaluate(()=>{window.view.canPublish=true;window.refresh()});await page.getByRole('button',{name:/^시간표 확정/}).click();await page.getByText('행사·휴업·특별일과 관리',{exact:true}).click();await page.getByLabel('학사 변경 날짜',{exact:true}).fill(await page.evaluate(()=>window.future));const section=page.locator('details').filter({has:page.getByText('행사·휴업·특별일과 관리',{exact:true})});await section.getByRole('checkbox').first().check();await page.getByLabel('학사 변경 사유',{exact:true}).fill('체육행사');await page.getByRole('button',{name:'학사 변경 영향만 확인',exact:true}).click();await page.getByRole('heading',{name:'학사 변경 검토 결과',exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.actualWrites),0);assert.equal(await page.evaluate(()=>JSON.stringify(window.view.lessons)===JSON.stringify(window.originalLessons)),true);assert.equal(await page.evaluate(()=>window.locked),true);await page.getByRole('button',{name:'학사 변경 초안 버리기',exact:true}).click();await page.waitForFunction(()=>window.locked===false)})
await check('모바일에서 당일 수업·변경 요청을 바로 보고 가로 넘침이 없다',async()=>{await page.getByText('교사·학급·날짜 선택',{exact:true}).click();await page.setViewportSize({width:320,height:740});
  await weekly().waitFor()
  await page.getByRole('button',{name:'하루 목록',exact:true}).click();await page.locator('.ttboard-days').getByRole('button',{name:/국어 수업/}).waitFor();assert.equal(await weekly().count(),0);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);await page.locator('.ttboard-days').getByRole('button',{name:/국어 수업/}).focus();await page.keyboard.press('Enter');await page.getByRole('button',{name:'이 수업 변경 요청',exact:true}).waitFor();if(process.env.WORKHUB_QA_OUTPUT){mkdirSync(process.env.WORKHUB_QA_OUTPUT,{recursive:true});await page.screenshot({path:join(process.env.WORKHUB_QA_OUTPUT,'timetable-board-320.png'),fullPage:true})}await page.setViewportSize({width:1280,height:900})})
assert.deepEqual(errors,[]);assert.deepEqual(external,[]);console.log(`시간표 주간표·추천·학사 변경 브라우저 검사: ${n}개 통과`)
}catch(error){console.log(await page.locator('body').innerText());throw error}finally{await browser.close()}
