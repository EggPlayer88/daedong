import assert from 'node:assert/strict'
import { buildSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launchBrowser } from './launch-browser.mjs'
const bundle = buildSync({ stdin: { contents: `
import React,{useState}from'react';import{createRoot}from'react-dom/client';import{PublishedTimetableBoard}from'./apps/workhub/src/timetable/PublishedTimetableBoard';import{publishedFixture}from'./tests/helpers/published-timetable-fixture.mjs';import base from'./apps/workhub/src/timetable/timetable.css?inline';import operations from'./apps/workhub/src/timetable/operations.css?inline';import theme from'./apps/workhub/src/timetable/timetable-theme.css?inline';
import participantStyle from './apps/workhub/src/participation/participant-timetable.css?inline';
window.fixture=publishedFixture();window.fixture.view.lessons[0].label='내 국어 수업';window.rangeCalls=[];window.filters=[];window.actions=0;window.locked=false;
for(let i=0;i<70;i++){const row={...structuredClone(window.fixture.view.lessons[1]),id:'bulk-'+i,label:'교과 수업 '+i,teachers:[{id:'teacher-'+i,name:'선생님 '+String(i).padStart(2,'0')}],groupNames:[String(Math.floor(i/10)+1)+'학년 '+(i%10+1)+'반']};window.fixture.view.lessons.push(row);window.fixture.references.lessons.push({lessonId:row.id,version:row.version,groups:[{id:'group-'+i,name:row.groupNames[0]}],rooms:[]})}
function Harness(){const[,update]=useState(0);window.refresh=()=>{window.fixture=structuredClone(window.fixture);update(v=>v+1)};return <div className={window.participant?"ws-shell ws-participant":"ws-shell"}><style>{base}{operations}{theme}{participantStyle}</style><div className="timetable-operations"><PublishedTimetableBoard participantBoard={window.participant} view={window.fixture.view} references={window.fixture.references} memberId="teacher-a" date="2026-10-19" initialDate="2026-10-19" initialLessonId={window.initialLessonId} initialMode="week" locked={window.locked} onRequest={()=>window.actions++} onFilterChange={value=>window.filters.push(value)} onRangeChange={(from,date)=>window.rangeCalls.push({from,date})}/></div></div>};createRoot(document.getElementById('root')).render(<Harness/>);
`, resolveDir: fileURLToPath(new URL('../../', import.meta.url)), loader: 'tsx' }, bundle: true, write: false, format: 'iife', jsx: 'automatic', loader: { '.css': 'text' }, define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' }, logLevel: 'silent' })
const browser = await launchBrowser(), context = await browser.newContext({ viewport: { width: 1280, height: 900 } }), page = await context.newPage(), errors = [], external = []
page.on('pageerror', error => errors.push(error.message)); page.on('request', request => { if (!request.url().startsWith('http://127.0.0.1:5210/')) external.push(request.url()) }); page.setDefaultTimeout(10000)
await context.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font-family:Arial,sans-serif;margin:0;padding:16px}*{box-sizing:border-box}</style><div id="root"></div></html>' }))
let count = 0
async function start(initialLessonId) { await page.setViewportSize({ width: 1280, height: 900 }); await page.goto('http://127.0.0.1:5210/board'); if (initialLessonId) await page.evaluate(id => window.initialLessonId = id, initialLessonId); await page.addScriptTag({ content: bundle.outputFiles[0].text }); await page.getByRole('heading', { name: '학교가 확정한 수업', exact: true }).waitFor(); await page.getByText('교사·학급·날짜 선택', { exact: true }).click() }
async function check(name, run, initialLessonId) { await start(initialLessonId); await run(); assert.equal(await page.evaluate(() => window.actions), 0); count++; console.log('  ✓ ' + name) }
const weekly = () => page.getByRole('region', { name: '주간 시간표', exact: true })
const detail = () => page.getByRole('region', { name: '선택한 수업', exact: true })
try {
await check('대상·날짜·보기 선택과 첫 수업이 첫 화면에 보이고 필터를 접어도 조회 상태는 유지한다', async () => {
  await page.getByText('교사·학급·날짜 선택', { exact: true }).click()
  const first = weekly().getByRole('button', { name: /내 국어 수업/ })
  assert.ok((await first.boundingBox()).y < 440)
  assert.equal(await page.getByRole('button', { name: '이전 주', exact: true }).isVisible(), true)
  assert.equal(await page.getByRole('button', { name: '하루 목록', exact: true }).isVisible(), true)
  assert.equal(await page.getByText('불러온 기간 2026-10-19 ~ 2026-11-01', { exact: true }).isVisible(), false)
  assert.equal(await page.evaluate(() => window.filters.length + window.rangeCalls.length), 0)
  if (process.env.WORKHUB_QA_OUTPUT) { mkdirSync(process.env.WORKHUB_QA_OUTPUT, { recursive: true }); await page.screenshot({ path: join(process.env.WORKHUB_QA_OUTPUT, 'timetable-refined-desktop.png'), fullPage: true }) }
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await weekly().isVisible(),true)
  assert.equal(await page.getByLabel('교사로 보기',{exact:true}).isVisible(),true)
  await page.getByRole('button',{name:'하루 목록',exact:true}).click()
  await page.locator('.ttboard-days').getByRole('button', { name: /내 국어 수업/ }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
  assert.ok((await page.locator('.ttboard-days').getByRole('button', { name: /내 국어 수업/ }).boundingBox()).y < 520)
  assert.equal(await page.evaluate(() => window.filters.length + window.rangeCalls.length), 0)
  if (process.env.WORKHUB_QA_OUTPUT) await page.screenshot({ path: join(process.env.WORKHUB_QA_OUTPUT, 'timetable-refined-mobile.png'), fullPage: true })
})
await check('교사 72명에서 이름으로 좁혀도 검색만으로 시간표·선택·서버 호출이 바뀌지 않는다', async () => {
  await page.getByLabel('교사 찾기', { exact: true }).fill('선생님 67'); assert.equal(await page.getByLabel('교사로 보기', { exact: true }).locator('option').count(), 3); assert.equal(await page.getByLabel('교사로 보기', { exact: true }).inputValue(), 'teacher-a'); await weekly().getByRole('button', { name: /내 국어 수업/ }).waitFor(); assert.equal(await page.evaluate(() => window.filters.length + window.rangeCalls.length), 0)
  await page.getByLabel('교사로 보기', { exact: true }).selectOption('teacher-67'); await weekly().getByRole('button', { name: /교과 수업 67/ }).waitFor(); await page.getByLabel('교사 찾기', { exact: true }).fill('없는 이름'); assert.equal(await page.getByLabel('교사로 보기', { exact: true }).inputValue(), 'teacher-67'); await page.getByText('다른 교사 검색 결과 0명 · 선택은 유지됩니다.', { exact: true }).waitFor(); assert.equal(await page.evaluate(() => window.filters.length), 1)
  await page.getByRole('button', { name: '내 시간표로 돌아가기', exact: true }).click(); assert.equal(await page.getByLabel('교사 찾기', { exact: true }).inputValue(), ''); assert.equal(await page.getByLabel('교사로 보기', { exact: true }).inputValue(), 'teacher-a'); await weekly().getByRole('button', { name: /내 국어 수업/ }).waitFor()
})
await check('학년·반 검색과 동명 학급을 안정 ID로 구분하고 선택값을 유지한다', async () => {
  await page.getByLabel('학급 찾기', { exact: true }).fill('같은 학급'); const labels = await page.getByLabel('학급으로 보기', { exact: true }).locator('option').allTextContents(); assert.deepEqual(labels, ['학급 선택', '같은 학급 [group-a]', '같은 학급 [group-b]']); await page.getByLabel('학급으로 보기', { exact: true }).selectOption('group-b'); await weekly().getByRole('button', { name: /수업 second/ }).waitFor(); assert.equal(await weekly().getByRole('button', { name: /내 국어 수업/ }).count(), 0)
  await page.getByLabel('학급 찾기', { exact: true }).fill('7학년 8반'); assert.equal(await page.getByLabel('학급으로 보기', { exact: true }).inputValue(), 'group-b'); assert.equal(await page.getByLabel('학급으로 보기', { exact: true }).locator('option').count(), 3); await page.getByLabel('학급으로 보기', { exact: true }).selectOption('group-67'); await weekly().getByRole('button', { name: /교과 수업 67/ }).waitFor(); assert.equal(await page.evaluate(() => window.rangeCalls.length), 0)
})
await check('키보드 선택 후 상세로 초점을 옮기고 Esc로 원래 수업 버튼에 돌아온다', async () => {
  const lesson = weekly().getByRole('button', { name: /내 국어 수업/ }); await lesson.focus(); await page.keyboard.press('Enter'); await detail().waitFor(); await page.waitForFunction(() => document.activeElement?.classList.contains('ttboard-detail')); assert.equal(await lesson.getAttribute('aria-controls'), await detail().getAttribute('id')); assert.match(await detail().innerText(), /2026-10-19/); assert.doesNotMatch(await detail().innerText(), /09:00|09:45/); await page.keyboard.press('Escape'); assert.equal(await detail().count(), 0); assert.equal(await lesson.evaluate(element => document.activeElement === element), true); await page.keyboard.press('Enter'); await page.getByRole('button', { name: '수업 상세 닫기', exact: true }).click(); assert.equal(await lesson.evaluate(element => document.activeElement === element), true)
})
await check('처음 연결해 연 수업을 버튼으로 닫으면 시간표 제목으로 초점이 돌아온다', async () => {
  await detail().waitFor(); await page.getByRole('button', { name: '수업 상세 닫기', exact: true }).click(); await detail().waitFor({ state: 'detached' }); assert.equal(await page.getByRole('heading', { name: '학교가 확정한 수업', exact: true }).evaluate(element => document.activeElement === element), true)
}, 'first')
await check('처음 연결해 연 수업에서 Esc를 눌러도 시간표 제목으로 초점이 돌아온다', async () => {
  await detail().waitFor(); await detail().focus(); await page.keyboard.press('Escape'); await detail().waitFor({ state: 'detached' }); assert.equal(await page.getByRole('heading', { name: '학교가 확정한 수업', exact: true }).evaluate(element => document.activeElement === element), true)
}, 'first')
await check('재조회로 원래 수업 버튼이 사라졌으면 상세를 닫을 때 시간표 제목으로 돌아온다', async () => {
  const lesson = weekly().getByRole('button', { name: /내 국어 수업/ }); await lesson.click(); await detail().waitFor(); const originalButton = await lesson.elementHandle(); await page.evaluate(() => { window.fixture.view.lessons[0].time = { startsAt: '2026-10-26T00:00:30.000Z', endsAt: '2026-10-26T00:45:30.000Z' }; window.refresh() }); await lesson.waitFor({ state: 'detached' }); assert.equal(await originalButton.evaluate(element => element.isConnected), false); await detail().getByText(/2026-10-26/).waitFor(); await page.getByRole('button', { name: '수업 상세 닫기', exact: true }).click(); await detail().waitFor({ state: 'detached' }); assert.equal(await page.getByRole('heading', { name: '학교가 확정한 수업', exact: true }).evaluate(element => document.activeElement === element), true)
})
await check('같은 수업을 다시 연 뒤 배경 재조회가 와도 검색 중인 초점을 빼앗지 않는다', async () => {
  const lesson = weekly().getByRole('button', { name: /내 국어 수업/ }); await lesson.click(); await detail().waitFor(); await lesson.click(); const search = page.getByLabel('교사 찾기', { exact: true }); await search.fill('선생님'); await page.evaluate(() => { window.fixture.view.lessons[0].label = '재조회한 국어 수업'; window.refresh() }); await detail().getByText('재조회한 국어 수업', { exact: true }).waitFor(); assert.equal(await search.evaluate(element => document.activeElement === element), true); assert.equal(await search.inputValue(), '선생님')
})
await check('새 조회에서 사라진 교사는 빈 시간표로 바꾸지 않고 선택을 보존한다', async () => {
  await page.getByLabel('교사로 보기', { exact: true }).selectOption('teacher-b'); await page.evaluate(() => { window.fixture.view.lessons = window.fixture.view.lessons.filter(row => row.teachers[0].id !== 'teacher-b'); window.refresh() }); await page.getByText(/선택한 교사는 현재 불러온 수업에서 확인되지/).waitFor(); assert.equal(await page.getByLabel('교사로 보기', { exact: true }).inputValue(), 'teacher-b'); assert.equal(await weekly().count(), 0); await page.getByRole('button', { name: '내 시간표로 돌아가기', exact: true }).click(); await weekly().getByRole('button', { name: /내 국어 수업/ }).waitFor()
})
await check('학급 참조가 실패해도 검색어·선택은 남고 교사 시간표로 돌아갈 수 있다', async () => {
  await page.getByLabel('학급 찾기', { exact: true }).fill('같은'); await page.getByLabel('학급으로 보기', { exact: true }).selectOption('group-b'); await page.evaluate(() => { window.fixture.references.asOf = '2026-10-17T00:00:00.000Z'; window.refresh() }); await page.getByText(/선택한 학급의 연결을 다시 확인/).waitFor(); assert.equal(await page.getByLabel('학급 찾기', { exact: true }).isDisabled(), true); assert.equal(await page.getByLabel('학급 찾기', { exact: true }).inputValue(), '같은'); assert.equal(await weekly().count(), 0); await page.getByRole('button', { name: '내 시간표로 돌아가기', exact: true }).click(); await weekly().getByRole('button', { name: /내 국어 수업/ }).waitFor()
})
await check('조회 밖 날짜를 빈 시간표로 표시하지 않고 날짜 요청과 대기 범위를 구분한다', async () => {
  await page.getByRole('button', { name: '하루 목록', exact: true }).click(); await page.getByLabel('조회 시작일', { exact: true }).fill('2026-12-01'); await page.getByText('이 날짜는 아직 불러오지 않았습니다. 수업이 없는 것으로 판단하지 않습니다.', { exact: true }).waitFor(); assert.equal(await page.getByText('2026-12-01 수업 0건', { exact: true }).count(), 0); assert.deepEqual(await page.evaluate(() => window.rangeCalls), [{ from: '2026-11-30', date: '2026-12-01' }]); await page.getByRole('button', { name: '주간표', exact: true }).click(); await page.getByText(/이 주의 일부 날짜는 아직 불러오지 않았습니다/).waitFor()
})
await check('찾지 못한 직접 연결 수업과 현재 필터 밖 수업을 각각 안내한다', async () => {
  await page.evaluate(() => { window.initialLessonId = 'missing'; window.refresh() }); await page.getByText(/연결한 수업을 현재 조회에서 찾지 못했습니다/).waitFor(); await page.evaluate(() => { window.initialLessonId = 'second'; window.refresh() }); await detail().waitFor(); await detail().getByText(/현재 교사·학급 필터와 관계없이/).waitFor(); assert.equal(await page.getByLabel('교사로 보기', { exact: true }).inputValue(), 'teacher-a')
})
await check('초 단위가 다른 수업 행도 날짜와 무관하게 시작·종료 시각 순서로 보인다', async () => {
  await page.evaluate(() => { const original = window.fixture.view.lessons[0]; window.fixture.view.lessons.push({ ...structuredClone(original), id: 'exact-minute', label: '정각 수업', time: { startsAt: '2026-10-20T00:00:00.000Z', endsAt: '2026-10-20T00:45:00.000Z' } }, { ...structuredClone(original), id: 'same-start', label: '같은 시작 수업', time: { startsAt: '2026-10-21T00:00:00.000Z', endsAt: '2026-10-21T00:45:30.000Z' } }); window.refresh() }); await weekly().getByRole('button', { name: /정각 수업/ }).waitFor(); assert.deepEqual(await weekly().locator('th[scope="row"]').allTextContents(), ['1', '2', '3']); assert.match(await weekly().innerText(), /정각 수업.*같은 시작 수업.*내 국어 수업/s); assert.doesNotMatch(await weekly().innerText(), /09:00|09:45/)
})
await check('교사 주간표는 단축수업의 종료만 달라도 같은 행을 유지하고 좁은 화면에서 원래 학급명과 수업 시각을 확인할 수 있다', async () => {
  await page.evaluate(() => {
    window.participant = true
    const { view } = window.fixture
    const row = view.lessons[0]
    row.groupNames = ['3학년 1반']
    row.label = '영어(원어민)'
    row.time = { startsAt: '2026-10-19T00:00:00Z', endsAt: '2026-10-19T00:45:00Z' }
    view.lessons = [row, { ...row, id: 'short', label: '단축 수학', time: { startsAt: '2026-10-20T00:00:00Z', endsAt: '2026-10-20T00:40:00Z' } }]
    window.refresh()
  })
  const summary = page.locator('.ttboard-filters summary')
  await summary.click()
  const lesson = weekly().getByRole('button', { name: /단축 수학 3학년 1반.*09:00–09:40/ })
  for (const width of [1366, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 800 })
    assert.deepEqual(await weekly().getByRole('rowheader').allTextContents(), ['09:00'])
    assert.equal(await weekly().locator('tbody tr:first-child button').count(), 2)
    assert.equal(await lesson.innerText().then(t => t.includes(width > 650 ? '3학년 1반' : '3-1')), true)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  }
  await lesson.click()
  assert.match(await detail().innerText(), /2026-10-20 09:00–09:40/)
  assert.match(await detail().innerText(), /3학년 1반/)
  await page.keyboard.press('Escape')
  await summary.click()
  const density = page.getByRole('button', { name: '수업 정보 자세히', exact: true })
  await density.click()
  await summary.click()
  assert.match(await lesson.innerText(), /3학년 1반/)
  await density.click()
  await page.getByRole('button', { name: '하루 목록', exact: true }).click()
  assert.match(await page.locator('.ttboard-days').innerText(), /09:00–09:45/)
  assert.equal(await page.evaluate(() => window.rangeCalls.length), 0)
})
await check('공통 잠금 중 날짜·출력·변경 요청은 막고 읽기용 검색은 보존한다', async () => {
  await page.evaluate(() => { window.locked = true; window.refresh() }); await page.waitForFunction(() => document.querySelector('input[aria-label="조회 시작일"]').disabled); assert.equal(await page.getByLabel('조회 시작일', { exact: true }).isDisabled(), true); await page.getByLabel('교사 찾기', { exact: true }).fill('선생님 67'); assert.equal(await page.getByLabel('교사로 보기', { exact: true }).inputValue(), 'teacher-a'); await weekly().getByRole('button', { name: /내 국어 수업/ }).click(); assert.equal(await page.getByRole('button', { name: '이 수업 변경 요청', exact: true }).isDisabled(), true); assert.equal(await page.evaluate(() => window.rangeCalls.length), 0)
})
await check('320px·두 배 글씨에서도 검색·선택·상세를 사용할 수 있고 브라우저에 개인정보를 저장하지 않는다', async () => {
  await page.setViewportSize({ width: 320, height: 740 }); await weekly().waitFor()
  await page.getByRole('button',{name:'하루 목록',exact:true}).click()
  await page.getByLabel('학급 찾기', { exact: true }).fill('7학년'); await page.getByLabel('학급으로 보기', { exact: true }).selectOption('group-67'); await page.locator('.ttboard-days').getByRole('button', { name: /교과 수업 67/ }).click(); await detail().waitFor(); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true); if (process.env.WORKHUB_QA_OUTPUT) { mkdirSync(process.env.WORKHUB_QA_OUTPUT, { recursive: true }); await page.screenshot({ path: join(process.env.WORKHUB_QA_OUTPUT, 'timetable-board-search-320.png'), fullPage: true }) }; await page.setViewportSize({ width: 760, height: 900 }); await page.addStyleTag({ content: 'html{font-size:200%}' }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true); assert.deepEqual(await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length })), { local: 0, session: 0 })
})
assert.deepEqual(errors, []); assert.deepEqual(external, []); console.log(`시간표 찾기·접근성 브라우저 검사: ${count}개 통과`)
} catch (error) { console.log(await page.locator('body').innerText()); throw error } finally { await browser.close() }
