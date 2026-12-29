// 실제 화면·전송 어댑터에 합성 응답만 제공한다. 운영 DB나 유료 AI에는 접속하지 않는다.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { launchBrowser } from './launch-browser.mjs'
import { clickWorkspaceMenu } from '../helpers/workspace-menu.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const bundle = await build({ entryPoints: [join(root, 'tests/browser/workhub-cross-module-fixture.tsx')], bundle: true, write: false, format: 'iife', jsx: 'automatic', loader: { '.css': 'text' }, define: { 'import.meta.env': JSON.stringify({ MODE: 'test', VITE_SUPABASE_URL: 'https://example.invalid', VITE_SUPABASE_ANON_KEY: 'synthetic' }), 'process.env.NODE_ENV': '"development"' }, logLevel: 'silent', plugins: [{ name: 'ui-polish-fixture', setup(builder) {
  builder.onLoad({ filter: /assistant[\\/]legacy-http\.ts$/ }, () => ({ contents: 'export const legacyAssistantHttp={send:payload=>window.cross.assistantHttp(payload)};export const legacySchoolAiHttp={send:async()=>{throw Error("synthetic settings unavailable")}};export const legacySchoolAiOperationsHttp={send:async()=>{throw Error("synthetic operations unavailable")}}', loader: 'ts' }))
  builder.onLoad({ filter: /workhub-cross-module-fixture\.tsx$/ }, args => {
    let contents = readFileSync(args.path, 'utf8')
    contents = `import {ParticipantWorkspace} from '../../apps/workhub/src/participation/ParticipantWorkspace';import {timetablePracticeSnapshot} from '../../apps/workhub/src/timetable/sample';\n` + contents
    contents = contents.replace("if(name==='workhub_calendar_list')", `if(name==='workhub_timetable_target_get')return envelope(member,'timetable.target.v1',{termId:'practice-term',automaticTermId:'practice-term',selectedTermId:null,version:0,terms:[{id:'practice-term',schoolYear:Number(data.basisDate.slice(0,4)),label:'시험 학기',firstDay:data.basisDate.slice(0,4)+'-01-01',lastDay:data.basisDate.slice(0,4)+'-12-31',state:'current',hasBasis:true,hasPreparationDraft:false}]});
      if(name==='workhub_timetable_readiness')return envelope(member,'timetable.v1',{available:true});
      if(name==='workhub_timetable_get'){const snapshot=timetablePracticeSnapshot(data.basisDate);snapshot.basis.schoolId=member.schoolId;snapshot.weekStart=args.p_week_start;snapshot.lessons=[];snapshot.canSave=true;return envelope(member,'timetable.v1',snapshot)}
      if(name==='workhub_calendar_list')`)
    contents = contents.replace('canPublish:false,canRequest:true', 'canPublish:!w.polishParticipant,canRequest:true')
    contents = contents.replace("label:day+' '+member.name+' 원본 수업'", "label:'국어 1회'")
    contents = contents.replace('lessons.push(lesson(member,date))', "{for(let hour=0;hour<7;hour++){const value=lesson(member,date);lessons.push({...value,id:value.id+(hour?'-p'+hour:''),label:['국어 1회','수학 1회','영어 1회','과학 1회','체육 1회','사회 1회','음악 1회'][hour],time:span(date,hour),allowedTargets:[span(date,hour)]})}}")
    contents = contents.replace(/if\(name==='workhub_timetable_operations_references'\).*?\n/, `if(name==='workhub_timetable_operations_references'){const rows=[];for(let day=args.p_from;day<args.p_until;day=offset(day,1))for(let hour=0;hour<7;hour++)rows.push({lessonId:member.id+'-'+day+(hour?'-p'+hour:''),version:1,groups:[{id:'class-'+member.id,name:'1학년 1반'}],rooms:[{id:'room-'+member.id,name:'1반 교실'}]});return envelope(member,'timetable-operations.next.v1',{asOf:args.p_source_as_of,from:args.p_from,until:args.p_until,lessons:rows})}\n`)
    contents = contents.replace("createRoot(document.getElementById('root')!).render", `if(w.polishParticipant){identity.profile.role='teacher';connection.loadContext=async()=>({...copy(ctx),schools:ctx.schools.filter(s=>s.id===primary.schoolId),memberships:ctx.memberships.filter(m=>m.schoolId===primary.schoolId).map(m=>({...m,role:'teacher'}))});connection.subscribeInvalidation=fn=>{w.cross.invalidate=fn;return()=>{}}}
      createRoot(document.getElementById('root')!).render`)
    contents = contents.replace("<ConnectedWorkspace expectedUserId={identity.userId} legacyHomeHref='/legacy' connection={connection}/>", `<>{w.polishParticipant?<ParticipantWorkspace access={{userId:identity.userId,schoolId:primary.schoolId,memberId:primary.id,scopes:w.polishScopes,expiresAt:new Date(Date.now()+3600000).toISOString(),revision:1}} connection={connection}/>:<ConnectedWorkspace expectedUserId={identity.userId} legacyHomeHref='/legacy' connection={connection}/>}</>`)
    return { contents, loader: 'tsx' }
  })
} }] })
const output = process.env.WORKHUB_QA_OUTPUT || mkdtempSync(join(tmpdir(), 'workhub-ui-polish-'))
mkdirSync(output, { recursive: true })
const browser = await launchBrowser(), context = await browser.newContext({ viewport: { width: 1440, height: 900 } }), page = await context.newPage()
const errors = [], external = [], results = []
page.setDefaultTimeout(12000); page.on('pageerror', e => errors.push(e.message))
await context.route('**/*', route => {
  const url = new URL(route.request().url())
  if (url.origin !== 'http://127.0.0.1:5187') { external.push(url.href); return route.abort() }
  const match = url.pathname.match(/(PretendardVariable|TossFaceFontMac-0[789])\.woff2$/)
  if (match) return route.fulfill({ contentType: 'font/woff2', body: readFileSync(join(root, 'apps/workhub/src/assets/fonts', match[1].startsWith('Toss') ? 'tossface' : '', match[0])) })
  return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><div id="root"></div></body></html>' })
})
const allScopes = ['messages','tasks','calendar','cooperation','collections','transitions','teaching','timetable']
const ai = () => page.getByRole('dialog', { name: 'AI 비서', exact: true })
const nav = () => page.getByRole('navigation', { name: '허용된 업무', exact: true })
async function start(scopes) {
  await page.goto('http://127.0.0.1:5187/ui-polish')
  await page.evaluate(scopes => { window.polishParticipant = Boolean(scopes); window.polishScopes = scopes }, scopes)
  await page.addStyleTag({ content: readFileSync(join(root, 'apps/workhub/src/typography.css'), 'utf8') + readFileSync(join(root, 'apps/workhub/src/assets/fonts/tossface/tossface.css'), 'utf8') })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  await page.getByRole('heading', { name: scopes ? '메시지와 알림' : '오늘', level: 1, exact: true }).waitFor()
  await page.evaluate(async () => { await document.fonts.load('24px Tossface', '🏠📋💬'); await document.fonts.ready })
}
async function screenshot(name) { await page.screenshot({ path: join(output, name + '.png'), fullPage: false }) }
async function fits() { assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), '문서 전체 가로 넘침') }
async function check(name, action) { await action(); results.push(name); console.log('  ✓ ' + name) }
try {
  await start()
  await check('수업 7건인 노트북에서 일정과 할 일도 첫 화면에 보이고 원본 수업은 모두 펼칠 수 있다',async()=>{
    await page.setViewportSize({width:1366,height:768})
    const agenda=page.locator('.home-timetable-section .ttagenda')
    const more=agenda.getByRole('button',{name:'오늘 7건 펼치기'})
    await more.waitFor()
    assert.equal(await agenda.locator('li').count(),2)
    for(const selector of ['.home-today','.home-work-column']){
      const heading=await page.locator(selector).getByRole('heading').first().boundingBox()
      assert(heading && heading.y>0 && heading.y+heading.height<768)
    }
    await more.click()
    assert.equal(await agenda.locator('li').count(),7)
    await agenda.getByRole('button',{name:'간단히 보기'}).click()
    assert.deepEqual(await page.evaluate(()=>window.cross.writes),[])
    await page.setViewportSize({width:1440,height:900})
  })
  await check('빈 T1 수업 배열을 공개 수업 없음으로 오인하지 않고 편성부터 열며 공개 조회로 돌아온다', async () => {
    await clickWorkspaceMenu(page, '시간표')
    await page.getByRole('region', { name: '주간 시간표', exact: true }).getByRole('button', { name: /국어/ }).first().waitFor()
    assert.equal(await page.getByRole('button', { name: '편성 관리', exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: '시간표 확정', exact: true }).count(), 0)
    await page.getByRole('button', { name: '시간표 관리실', exact: true }).click()
    await page.getByRole('button', { name: '편성·학기 설정', exact: true }).click()
    await page.getByRole('navigation', { name: '시간표 관리 작업', exact: true }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('view'), 'timetableStudio')
    await page.getByRole('button', { name: '확정·학사 변경', exact: true }).click()
    const publish = page.getByRole('button', { name: '시간표 확정', exact: true })
    await publish.waitFor()
    assert.equal(await publish.getAttribute('aria-pressed'), 'true')
    await page.getByText('행사·휴업·특별일과 관리', { exact: true }).waitFor()
    await page.getByRole('button', { name: '편성 관리', exact: true }).click()
    await page.getByRole('heading', { name: '1. 기초 자료 확인', exact: true }).waitFor()
    assert.equal(await page.locator('#main-content').getByRole('heading', { level: 1 }).count(), 1)
    await page.getByRole('heading', { name: '편성 관리', level: 2, exact: true }).waitFor()
    await page.getByLabel('준비할 학기 선택', { exact: true }).waitFor()
    assert.equal(await page.getByRole('alert').count(), 0)
    assert.equal(await page.getByText('이 주에 공개된 내 수업이 없습니다', { exact: true }).count(), 0)
    assert.equal(await page.getByRole('button', { name: '시간표 만들기', exact: true }).count(), 0)
    await screenshot('01-editor')
    await page.getByRole('button', { name: '시간표 보기', exact: true }).click()
    await page.getByRole('region', { name: '주간 시간표', exact: true }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('view'), 'timetable')
    assert.equal(await publish.count(), 0)
    assert.equal(await page.getByRole('button', { name: '교환·변경 요청', exact: true }).count(), 1)
    assert.deepEqual(await page.evaluate(() => window.cross.writes), [])
  })
  await check('간결한 수업 표시에서도 전체 접근성 이름·선택·상세를 보존하고 반복 정보를 다시 펼칠 수 있다', async () => {
    await page.getByRole('heading', { name: '학교가 확정한 수업', exact: true }).waitFor()
    assert.equal(await page.locator('.ttboard-current-target > p').innerText(), '내 시간표')
    assert(await page.locator('.ttboard-current-target').evaluate(target =>
      parseFloat(getComputedStyle(target.querySelector('p')).fontSize) > parseFloat(getComputedStyle(target.querySelector('h3')).fontSize)), '전체 화면에서도 조회 대상이 보조 안내보다 먼저 보인다')
    assert.equal(await page.getByRole('button', { name: '이전 주', exact: true }).isVisible(), true)
    const week = page.getByRole('region', { name: '주간 시간표', exact: true })
    const first = week.getByRole('button', { name: /국어/ }).first()
    await screenshot('teacher-landing')
    const name = await first.getAttribute('aria-label')
    // 합성 자료의 기준일은 실행일에 따라 달라진다. 주간표의 첫 수업은 그 주 월요일이다.
    const monday = new Date((await page.evaluate(() => window.cross.basisDate)) + 'T00:00:00Z')
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7)
    assert.match(name, new RegExp('국어 1회.*1학년 1반.*한소연.*' + monday.toISOString().slice(0,10)))
    assert.doesNotMatch(name, /\d{1,2}:\d{2}/)
    assert.equal(await first.locator('small').count(), 0)
    const compactHeight = (await first.boundingBox()).height
    await first.click()
    await page.getByRole('region', { name: '선택한 수업', exact: true }).waitFor()
    await screenshot('02-timetable-compact')
    await page.getByRole('button', { name: '수업 정보 자세히', exact: true }).click()
    assert.equal(await first.getAttribute('aria-label'), name)
    assert.equal(await first.getAttribute('aria-pressed'), 'true')
    assert(await first.locator('small').count() > 0)
    assert((await first.boundingBox()).height > compactHeight, '간결한 표시에서 반복 정보만큼 높이를 줄여야 한다')
    await page.getByRole('button', { name: '수업 정보 자세히', exact: true }).click()
    assert.equal(await first.getAttribute('aria-pressed'), 'true')
    await fits()
  })
  await check('AI 전체 화면의 자료 범위는 넓을 때 한 줄이고 작은 화면·큰 글씨에서는 버튼 단위로 배치된다', async () => {
    await page.getByRole('button',{name:'사용 안내',exact:true}).click()
    const help=page.getByRole('dialog',{name:'업무실 도움말',exact:true})
    await help.getByLabel('어떤 일을 하시나요?',{exact:true}).fill('AI')
    await help.getByRole('button',{name:'AI 답변 받고 필요한 부분 정밀 검토하기',exact:true}).click()
    await help.getByRole('button',{name:'AI 비서 열기',exact:true}).click()
    await ai().getByRole('heading',{name:'AI 비서',level:1,exact:true}).waitFor()
    // 질문 입력을 먼저 만나되 분야·자료 범위·요청 종류의 기존 조작은 유지한다.
    assert(await ai().getByLabel('질문 또는 부탁할 일',{exact:true}).evaluate(input => {
      const focus = input.closest('form').querySelector('.assistant-focus-control select')
      return Boolean(input.compareDocumentPosition(focus) & Node.DOCUMENT_POSITION_FOLLOWING)
    }), '키보드 순서도 질문 입력 다음에 대화 분야를 만난다')
    await screenshot('03a-ai-ready')
    await ai().getByText('자료 범위 변경',{exact:true}).click()
    const mode=ai().getByRole('button',{name:'학교 업무 안내',exact:true})
    await mode.waitFor()
    const textHeight=await mode.evaluate(button=>{const range=document.createRange();range.selectNodeContents(button);return {height:range.getBoundingClientRect().height,lineHeight:parseFloat(getComputedStyle(button).lineHeight)}})
    assert(textHeight.height<=textHeight.lineHeight+1,'넓은 화면의 자료 범위 이름은 한 줄로 표시한다')
    await ai().getByRole('heading',{name:'AI 비서',level:1,exact:true}).click()
    await page.setViewportSize({width:1600,height:1060})
    const fullBounds=await ai().boundingBox(),stageBounds=await page.locator('.ws-stage').boundingBox()
    assert(fullBounds&&stageBounds,'전체 AI 화면과 본문 영역이 표시된다')
    assert(Math.abs(fullBounds.x+fullBounds.width/2-(stageBounds.x+stageBounds.width/2))<=1,'전체 AI 화면은 사이드바를 제외한 본문 영역의 중앙에 배치한다')
    await screenshot('07-ai-full')
    await page.setViewportSize({width:320,height:800})
    await ai().evaluate(element=>{element.style.setProperty('--ui-body-size','30px');element.style.setProperty('--ui-small-size','26px')})
    await fits()
    const group=await ai().getByRole('group',{name:'비서의 자료 범위',exact:true}).boundingBox()
    for(const name of ['학교 업무 안내','내 개인 비서']){
      const box=await ai().getByRole('button',{name,exact:true}).boundingBox()
      assert(box.x>=group.x-1&&box.x+box.width<=group.x+group.width+1,'자료 범위 버튼이 그룹을 벗어나지 않는다')
    }
    assert.deepEqual(await page.evaluate(()=>window.cross.aiCalls),[])
    await ai().evaluate(element=>{element.style.removeProperty('--ui-body-size');element.style.removeProperty('--ui-small-size')})
    await page.setViewportSize({width:1440,height:900})
    await ai().getByText('자료 범위 변경',{exact:true}).click()
    await ai().getByRole('button',{name:'AI 비서 닫기',exact:true}).click()
    await page.getByRole('heading',{name:'학교가 확정한 수업',exact:true}).waitFor()
  })
  await check('AI 입력과 요청 버튼은 900px 데스크톱·844px 및 680px 휴대폰의 첫 화면에 있고 자동 호출하지 않는다', async () => {
    await clickWorkspaceMenu(page, 'AI 비서')
    for (const viewport of [{width:1440,height:900}, {width:390,height:844}, {width:320,height:680}]) {
      await page.setViewportSize(viewport)
      const send = ai().getByRole('button', { name: 'AI에게 요청', exact: true })
      await send.waitFor()
      const box = await send.boundingBox()
      assert(box.y >= 0 && box.y + box.height <= viewport.height, `요청 버튼이 첫 화면을 벗어남: ${JSON.stringify(box)}`)
      assert(await ai().locator('.assistant-compose').evaluate(el => Boolean(el.compareDocumentPosition(el.closest('.assistant-workspace').querySelector('.assistant-budget-disclosure')) & Node.DOCUMENT_POSITION_FOLLOWING)))
      await ai().getByLabel('질문 또는 부탁할 일', { exact: true }).fill('자동으로 보내지 않는 보관 질문')
      await screenshot(viewport.width > 720 ? '03-ai-desktop' : '04-ai-mobile-' + viewport.width)
      await fits()
    }
    assert.deepEqual(await page.evaluate(() => window.cross.aiCalls), [])
    await ai().getByRole('button', { name: 'AI 비서 닫기', exact: true }).click()
    await page.getByRole('button', { name: 'AI 비서 열기', exact: true }).click()
    assert.equal(await ai().getByLabel('질문 또는 부탁할 일', { exact: true }).inputValue(), '자동으로 보내지 않는 보관 질문')
  })
  await check('시험 교사도 공통 셸을 쓰며 허용된 8개 업무만 탐색하고 AI·학교관리·공개 기능은 추가하지 않는다', async () => {
    await page.setViewportSize({width:1440,height:900}); await start(allScopes)
    assert(await page.locator('.ws-participant').isVisible())
    assert.deepEqual(await page.locator('.ws-primary-menus button').allTextContents(), ['💬메시지','🕘시간표','📋내 업무','📅일정','📖수업·학생'])
    assert.equal(await page.getByRole('button', { name: /AI 비서/ }).count(), 0)
    await nav().getByRole('button', {name:'더보기',exact:true}).click()
    const more = page.getByRole('dialog', {name:'더보기',exact:true})
    for (const name of ['협업 요청','자료 수합','업무 인계']) assert(await more.getByRole('button',{name,exact:true}).isVisible())
    assert.equal(await more.getByRole('button',{name:'수업과 평가',exact:true}).count(),0)
    assert.equal(await page.locator('.ws-primary-menus button').count() + await more.locator('.ws-sheet-menus button').count(),8)
    for (const name of ['학교 관리','문서함','학교 자료','AI 비서']) assert.equal(await more.getByRole('button',{name,exact:true}).count(),0)
    await more.getByRole('button',{name:'더보기 닫기',exact:true}).click()
    await nav().getByRole('button',{name:'시간표',exact:true}).click()
    await page.getByRole('region',{name:'주간 시간표',exact:true}).getByRole('button',{name:/국어/}).first().waitFor()
    assert.equal(await page.getByRole('button',{name:'편성 관리',exact:true}).count(),0)
    assert.equal(await page.getByRole('button',{name:/AI 추천/}).count(),0)
    assert.equal(await page.getByRole('heading',{level:1}).count(),1)
    await page.setViewportSize({width:1440,height:900})
    await screenshot('05-participant-timetable'); await fits()
    const mine = page.getByRole('region',{name:'주간 시간표',exact:true})
    for (const size of [{width:390,height:844}, {width:320,height:680}]) {
      await page.setViewportSize(size)
      await mine.getByRole('button',{name:/국어/}).first().waitFor()
      await fits()
      const top = (await mine.boundingBox()).y
      assert.ok(top > 0 && top < 390, '모바일 첫 화면에서 주간표가 바로 보인다 ' + top)
      const overflow = await mine.evaluate(el=>el.scrollWidth>el.clientWidth+1)
      assert.equal(await page.locator('.ttboard-scroll-hint').isVisible(),overflow)
      await screenshot('teacher-'+size.width)
      await page.getByRole('button',{name:'학급별',exact:true}).click()
      assert.equal(await page.getByRole('button',{name:'학급별',exact:true}).getAttribute('aria-pressed'),'true')
      await mine.getByRole('button',{name:/국어/}).first().waitFor()
      await fits()
      const back = page.getByRole('button',{name:'내 시간표로 돌아가기',exact:true})
      assert.ok((await back.boundingBox()).height <= 50, '바로가기 버튼을 한 줄로 유지')
      await screenshot('class-'+size.width)
      await page.getByRole('button',{name:'내 시간표로 돌아가기',exact:true}).click()
      assert.equal(await page.locator('.ttboard-current-target > p').innerText(),'내 시간표')
    }
    for (const size of [{width:390,height:844}, {width:320,height:680}]) {
      await page.setViewportSize(size)
      await page.locator('.ws-context').waitFor({state:'hidden'})
      assert(await nav().getByRole('button',{name:'메시지',exact:true}).isVisible())
      const weekly=page.getByRole('region',{name:'주간 시간표',exact:true})
      if(size.width===390){
        await weekly.waitFor()
        await page.getByRole('button',{name:'하루 목록',exact:true}).click()
      }
      const day=page.locator('.ttboard-days')
      // 모바일 일간표는 월요일이 아니라 시험 교사의 기준일을 바로 연다.
      const selectedDate=await page.evaluate(()=>window.cross.basisDate)
      assert.match(selectedDate,/^\d{4}-\d{2}-\d{2}$/)
      const lesson=day.getByRole('button',{name:new RegExp('국어 1회.*1학년 1반.*'+selectedDate)}).first()
      const first=await lesson.boundingBox()
      assert.doesNotMatch(await lesson.getAttribute('aria-label'), /\d{1,2}:\d{2}/)
      assert.doesNotMatch(await day.innerText(), /\d{1,2}:\d{2}/)
      const bottom=await nav().boundingBox()
      assert(first && bottom && first.y>=0 && first.y+first.height < bottom.y, JSON.stringify({size,first,bottom}))
      assert.equal(await day.locator('.ttboard-lesson').count(),7)
      await fits()
    }
    await page.setViewportSize({width:1440,height:900})
  })
  await check('시험 교사 메시지 작성 중에는 새 셸의 다른 메뉴도 잠기고 취소 후에만 풀린다', async () => {
    await nav().getByRole('button',{name:'메시지',exact:true}).click()
    await page.getByRole('button',{name:'새 메시지',exact:true}).click()
    await page.getByRole('textbox',{name:'메시지',exact:true}).fill('보관 중인 시험 교사 메시지')
    // 자식의 편집 상태가 effect를 거쳐 공통 메뉴에 반영된 뒤 실제 잠금 상태를 검사한다.
    await nav().locator('button[aria-label="시간표"]:disabled').waitFor()
    assert(await nav().getByRole('button',{name:'시간표',exact:true}).isDisabled())
    await nav().getByRole('button',{name:'더보기',exact:true}).click()
    assert(await page.getByRole('dialog',{name:'더보기',exact:true}).getByRole('button',{name:'자료 수합',exact:true}).isDisabled())
    await page.getByRole('button',{name:'더보기 닫기',exact:true}).click()
    assert.equal(await page.getByRole('textbox',{name:'메시지',exact:true}).inputValue(),'보관 중인 시험 교사 메시지')
    await page.getByRole('button',{name:'작성 닫기',exact:true}).click()
    assert(await nav().getByRole('button',{name:'시간표',exact:true}).isDisabled())
    assert.equal(await page.getByRole('textbox',{name:'메시지',exact:true}).inputValue(),'보관 중인 시험 교사 메시지')
    await page.getByRole('button',{name:'작성한 입력 버리고 닫기',exact:true}).click()
    await page.getByRole('textbox',{name:'메시지',exact:true}).waitFor({state:'hidden'})
    await nav().locator('button[aria-label="시간표"]:enabled').waitFor()
    assert(await nav().getByRole('button',{name:'시간표',exact:true}).isEnabled())
    await nav().getByRole('button',{name:'시간표',exact:true}).click()
    await page.getByRole('region',{name:'주간 시간표',exact:true}).getByRole('button',{name:/국어/}).first().waitFor()
    await nav().getByRole('button',{name:'메시지',exact:true}).click()
    await page.getByRole('button',{name:'새 메시지',exact:true}).waitFor()
    assert.deepEqual(await page.evaluate(()=>window.cross.writes),[])
    await page.setViewportSize({width:390,height:844}); await screenshot('06-participant-mobile'); await fits()
    await nav().getByRole('button',{name:'더보기',exact:true}).click()
    const mobileMore=page.getByRole('dialog',{name:'더보기',exact:true})
    assert(await mobileMore.getByRole('button',{name:'수업과 평가',exact:true}).isVisible())
    assert.equal(await mobileMore.locator('.ws-sheet-menus button').count(),8)
    for(const name of ['학교 관리','문서함','학교 자료','AI 비서'])assert.equal(await mobileMore.getByRole('button',{name,exact:true}).count(),0)
    await mobileMore.getByRole('button',{name:'더보기 닫기',exact:true}).click()
    await page.setViewportSize({width:320,height:800})
    await page.locator('.ws-shell').evaluate(element=>{element.dataset.textSize='large';element.dataset.theme='dark'})
    await fits()
    for(const button of await nav().getByRole('button').all()) {
      if(!await button.isVisible())continue
      const box=await button.boundingBox();assert(box.x>=0&&box.x+box.width<=321)
    }
  })
  await check('메신저만 허용된 교사는 숨은 다른 메뉴가 없고 소속 무효화 때 이전 내용을 숨긴다', async () => {
    await start(['messages'])
    assert.equal(await nav().getByRole('button',{name:'시간표',exact:true}).count(),0)
    await nav().getByRole('button',{name:'더보기',exact:true}).click()
    const more=page.getByRole('dialog',{name:'더보기',exact:true})
    assert.deepEqual(await more.locator('.ws-sheet-menus button').evaluateAll(buttons=>buttons.map(button=>button.getAttribute('aria-label'))),['메시지와 알림'])
    await more.getByRole('button',{name:'더보기 닫기',exact:true}).click()
    await page.evaluate(()=>window.cross.invalidate())
    await page.getByRole('button',{name:'학교 소속 다시 확인',exact:true}).waitFor()
    assert.equal(await page.getByRole('button',{name:'새 메시지',exact:true}).count(),0)
    assert.equal(await page.getByRole('button',{name:/AI 비서/}).count(),0)
    await fits()
  })
  assert.deepEqual(errors, []); assert.deepEqual(external, [])
} catch (error) {
  await screenshot('failure'); console.error((await page.locator('.ws-content').innerText()).slice(-3000)); throw error
} finally {
  writeFileSync(join(output, 'summary.json'), JSON.stringify({results,errors,external},null,2)); await browser.close()
}
console.log(`UI 후속 정리 브라우저 ${results.length}건 통과 · ${output}`)
