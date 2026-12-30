// 일반 교사에게 허용된 실제 화면을 사용하고 기존 교차 업무 시험과 같은 합성 서버만 연결한다.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { launchBrowser } from './launch-browser.mjs'

const source = readFileSync(new URL('./workhub-cross-module-fixture.tsx', import.meta.url), 'utf8')
  .replace("import './reset-fixture-checkpoint'", "import { ParticipantWorkspace } from '../../apps/workhub/src/participation/ParticipantWorkspace'")
  .replace('data.basisDate=offset(now().slice(0,10),3)', "data.basisDate='2026-12-14'")
  .replace('drafts:[],lessons,requests,publications:[]', 'drafts:[],lessons,requests:[],publications:[]')
  .split("createRoot(document.getElementById('root')!)")[0] + `
const mode=w.caseInfo;
// 새로고침으로 브라우저 상태가 바뀌어도 합성 서버는 앞서 접수한 원장을 유지한다.
if(mode.messageReceipt)receipts.set(mode.messageReceipt.key,mode.messageReceipt.result);
identity.profile.role='teacher';
if(mode.other) identity.userId=primary.userId='new-owner';
const user=identity.userId;
const access={userId:user,schoolId:primary.schoolId,memberId:primary.id,scopes:mode.scopes??['messages','calendar','tasks','teaching','timetable','collections'],expiresAt:'2099-12-31T00:00:00Z',revision:mode.revision??1};
connection.subscribeInvalidation=fn=>{w.cross.invalidate=()=>fn(new ContractError('FORBIDDEN'));return()=>{}};
const rpc=connection.rpcVerified;
connection.rpcVerified=async(name,args)=>{
 if(name==='workhub_teacher_roster_published'){
   w.cross.rosterReads=(w.cross.rosterReads||0)+1
   return envelope(primary,'teacher-roster.v1',{date:args.p_date,timeZone:'Asia/Seoul',available:false,plans:[],myTeacherIds:[]})
 }
 const result=await rpc(name,args)
 if(name==='workhub_timetable_operations_references'){
   if(mode.referenceFailure)throw new ContractError('QUERY_FAILED')
   if(mode.sameName)result.data.lessons.forEach((row,i)=>{if(i%7===1)row.groups[0].id='other-group'})
 }
 return result
};
connection.loadContext=async()=>{
 if(mode.hold)await new Promise<void>(resolve=>w.release=resolve);
 return {...copy(ctx),schools:ctx.schools.filter(s=>s.id===primary.schoolId),
   memberships:ctx.memberships.filter(m=>m.schoolId===primary.schoolId).map(m=>({...m,role:'teacher',validFrom:mode.changedMember?'2025-01-01':m.validFrom}))}
};
createRoot(document.getElementById('root')!).render(<React.StrictMode><ParticipantWorkspace access={access} connection={connection}/></React.StrictMode>);
`
const bundle = buildSync({
  stdin: { contents: source, loader: 'tsx', resolveDir: fileURLToPath(new URL('.', import.meta.url)) },
  bundle: true, write: false, format: 'iife', jsx: 'automatic', loader: { '.css': 'text' },
  define: { 'import.meta.env': JSON.stringify({ MODE: 'test', VITE_SUPABASE_URL: 'https://example.invalid', VITE_SUPABASE_ANON_KEY: 'synthetic' }), 'process.env.NODE_ENV': '"production"' },
  logLevel: 'silent',
}).outputFiles[0].text
const browser = await launchBrowser()
const page = await browser.newPage({ viewport: { width: 1340, height: 1000 } })
const origin = 'http://127.0.0.1:5319/'
const errors = []
page.setDefaultTimeout(10000)
page.on('pageerror', error => errors.push(error.message))
page.on('dialog', dialog => dialog.accept())
await page.route('**/*', route => {
  if (!route.request().url().startsWith(origin)) {
    errors.push(route.request().url())
    return route.abort()
  }
  return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="ko"><meta charset="utf-8"><div id="root"></div></html>' })
})
const button = name => page.getByRole('button', { name, exact: true })
const nav = name => page.getByRole('navigation', { name: '허용된 업무' }).getByRole('button', { name, exact: true })
const input = name => page.getByRole('main').getByLabel(name, { exact: true })
const resume = () => button('보관한 입력 이어쓰기')
const discard = () => button('보관한 입력 버리기')
const noWrites = async () => assert.deepEqual(await page.evaluate(() => [...window.cross.writes, ...window.cross.aiCalls, ...window.cross.storageCalls]), [])
async function load(view, options = {}) {
  if (view) {
    await page.goto(origin + '?view=' + view)
    await page.evaluate(() => sessionStorage.clear())
  } else await page.reload()
  await page.evaluate(options => { window.caseInfo = options }, options)
  await page.addScriptTag({ content: bundle })
}
async function message() {
  await load('messages')
  await button('새 메시지').click()
  await input('이민준 · 교무부').check()
  await input('메시지').fill('다음 주 자료 부탁드립니다.')
}
async function fold() {
  await button('입력 접고 목록 보기').click()
  await button('작성 계속하기').waitFor()
}
let passed = 0
async function test(name, run) {
  try {
    await run()
    assert.deepEqual(errors, [])
    await noWrites()
    console.log('  ✓ ' + name)
    passed++
  } catch (error) {
    console.error(errors, await page.getByRole('main').allInnerTexts())
    throw error
  }
}
try {
  await test('참여 교사의 주간표와 동명 학급을 한 번에 전환하고 기존 조회 주간·교환 입력을 유지한다', async () => {
    await page.clock.setFixedTime(new Date('2026-12-14T00:00:00Z'))
    await load('timetable', {sameName:true})
    const week = page.getByRole('region', {name:'주간 시간표',exact:true})
    const cells = week.getByRole('button', {name:/원본 수업/})
    await cells.first().waitFor()
    assert.equal(await button('주간표').getAttribute('aria-pressed'),'true')
    assert.equal(await button('교사별').getAttribute('aria-pressed'),'true')
    assert.equal(await cells.count(),7)
    const before = await page.evaluate(() => window.cross.calls.length)
    await button('학급별').click()
    const groups = input('학급으로 보기')
    await groups.waitFor()
    assert.equal(await groups.locator('option').count(),2)
    assert.equal(await cells.count(),6)
    await groups.selectOption('other-group')
    assert.equal(await cells.count(),1)
    assert.match(await cells.first().innerText(),/2026-12-15/)
    await button('교사별').click()
    assert.equal(await cells.count(),7)
    await button('학급별').click()
    assert.equal(await groups.inputValue(),'other-group')
    assert.equal(await page.evaluate(() => window.cross.calls.length),before)
    assert.equal(await page.evaluate(() => window.cross.rosterReads ?? 0),0)
    await button('다음 주').click()
    await button('기본 주간표').click()
    assert.equal(await input('적용 기준일').inputValue(),'2026-12-21')
    await button('날짜별 시간표').click()
    await cells.first().waitFor()
    assert.match(await cells.first().innerText(),/2026-12-22/)
    await button('교사별').click()
    await cells.first().click()
    await button('이 수업 변경 요청').click()
    await input('변경 요청 사유').fill('시험 교환 입력')
    assert(await button('기본 주간표').isDisabled())
    await button('선택 수업으로 돌아가기').click()
    await week.waitFor()
    await page.getByRole('button',{name:/교환·변경 요청.*작성 중/}).click()
    assert.equal(await input('변경 요청 사유').inputValue(),'시험 교환 입력')
    assert.equal(await button('시간표 확정').count(),0)
    await button('보내지 않은 요청 입력 비우기').click()
  })
  await test('학급 연결 실패 시 교사만 표시하고 다시 조회하면 허용된 학급을 좁은 화면에서도 읽는다', async () => {
    await page.setViewportSize({width:320,height:720})
    await load('timetable',{referenceFailure:true})
    await page.getByText('학급 연결 상태',{exact:true}).waitFor()
    assert(await button('학급별').isDisabled())
    assert.equal(await button('교사별').getAttribute('aria-pressed'),'true')
    await page.evaluate(() => {window.caseInfo.referenceFailure=false})
    await button('최신 시간표 확인').click()
    await button('학급별').click()
    await input('학급으로 보기').waitFor()
    assert.equal(await button('학급별').getAttribute('aria-pressed'),'true')
    assert(await page.locator('.participant-workspace').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    assert.equal(await page.evaluate(() => window.cross.rosterReads ?? 0),0)
    await button('교사별').click()
    await page.locator('.ttboard-filters > summary').click()
    await input('학급으로 보기').selectOption({index:1})
    assert.equal(await page.locator('.ttboard-filters').getAttribute('open'),null)
    await page.setViewportSize({width:1340,height:1000})
  })
  await test('날짜별·기본표·교환을 오갈 때 세 가지 테마에서 선택한 탭과 다른 탭의 대비가 유지된다', async () => {
    await load('timetable')
    // 운영 페이지에서 업무실 밖의 기본 강조색이 상속되는 경우까지 검사한다.
    await page.addStyleTag({content:readFileSync(new URL('../../apps/main/src/styles.css',import.meta.url),'utf8')})
    const tabs = page.getByRole('navigation', { name:'시간표 기준' })
    const luminance = color => {
      const [r,g,b] = color.match(/[\d.]+/g).slice(0,3).map(value => {
        const n = Number(value) / 255
        return n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4
      })
      return r * .2126 + g * .7152 + b * .0722
    }
    await tabs.waitFor()
    for (const [theme,width] of [['light',1340],['warm',320],['dark',390]]) {
      await page.setViewportSize({width,height:840})
      await page.locator('.ws-shell').evaluate((el,theme) => { el.dataset.theme=theme },theme)
      for (const name of ['기본 주간표','교환·변경 요청','날짜별 시간표']) {
        await tabs.getByRole('button',{name,exact:true}).click()
        await tabs.locator('button[aria-pressed=true]').filter({hasText:name}).waitFor()
        const colors = await tabs.getByRole('button').evaluateAll(buttons => buttons.map(el => {
          let background = 'transparent'
          for (let node = el; node; node = node.parentElement) {
            background = getComputedStyle(node).backgroundColor
            if (!['rgba(0, 0, 0, 0)','transparent'].includes(background)) break
          }
          return {label:el.textContent,color:getComputedStyle(el).color,background}
        }))
        assert.equal(colors.length,3)
        for (const {label,color,background} of colors) {
          const a=luminance(color), b=luminance(background)
          const ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05)
          assert.ok(ratio >= 4.5, theme+' '+name+' 전환 후 '+label+' 대비 '+ratio.toFixed(2))
        }
      }
    }
    await page.setViewportSize({width:1340,height:1000})
  })
  await test('일정에서 전체 보기로 이동하면 지난 기본표 탭 대신 선택한 주와 날짜를 연다', async () => {
    await load('timetable')
    await button('기본 주간표').click()
    await input('적용 기준일').waitFor()
    await nav('일정').click()
    await button('월').click()
    await page.locator('[data-calendar-day="2026-12-22"]').click()
    const agenda = page.getByRole('region', { name: '내 수업', exact: true })
    await agenda.getByText('2026-12-22', { exact: true }).waitFor()
    await button('시간표 전체 보기').click()
    await page.getByRole('region', { name: '주간 시간표', exact: true }).waitFor()
    assert.equal(await button('날짜별 시간표').getAttribute('aria-pressed'), 'true')
    await button('하루 목록').click()
    assert.equal(await page.locator('.ttboard-navigation strong').innerText(), '2026-12-22')
    await button('기본 주간표').click()
    assert.equal(await input('적용 기준일').inputValue(), '2026-12-22')
    await nav('일정').click()
    await agenda.getByRole('button', { name: /2026-12-22.*원본 수업/ }).click()
    await page.getByRole('region', { name: '선택한 수업', exact: true }).getByText(/2026-12-22.*원본 수업/).first().waitFor()
    assert.equal(await button('AI로 수업 변경 준비').count(), 0)
  })
  await test('메시지 확인 전 본문을 가리고, 교사 확인과 선택 뒤에만 대상·본문과 접은 상태를 복구한다', async () => {
    await message()
    await fold()
    await load(null, { hold: true })
    await page.waitForFunction(() => typeof window.release === 'function')
    assert.equal(await input('메시지').count(), 0)
    assert.equal(await resume().count(), 0)
    await page.evaluate(() => window.release())
    await resume().waitFor()
    assert.equal(await input('메시지').count(), 0)
    await resume().click()
    await button('작성 계속하기').click()
    assert.equal(await input('메시지').inputValue(), '다음 주 자료 부탁드립니다.')
    assert(await input('이민준 · 교무부').isChecked())
    await load()
    await discard().click()
    await button('새 메시지').waitFor()
    await load()
    await button('새 메시지').waitFor()
    assert.equal(await resume().count(), 0)
  })
  await test('다른 업무로 옮겨 새로고침한 교사가 수합의 제목·본문·기한과 접어 둔 메시지를 따로 복구한다', async () => {
    await message()
    await fold()
    await nav('더보기').click()
    await page.getByRole('dialog', { name: '더보기' }).getByRole('button', { name: '자료 수합', exact: true }).click()
    await button('새 수합 만들기').click()
    await input('수합 제목').fill('보관할 수합')
    await input('안내 내용').fill('줄바꿈\n보관할 안내')
    await input('제출 기한').fill('2026-12-28')
    await load()
    await button('수합 초안부터 이어쓰기').waitFor()
    await button('메시지 초안부터 이어쓰기').waitFor()
    assert.equal(await input('수합 제목').count(), 0)
    await page.setViewportSize({ width: 320, height: 680 })
    const panel = page.getByRole('main', { name: '작성 중 입력 복구' })
    assert.equal(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth), true)
    assert.equal(await panel.getByRole('button').evaluateAll(nodes => nodes.every(el => el.getBoundingClientRect().height >= 44)), true)
    if (process.env.WORKHUB_QA_OUTPUT) await panel.screenshot({ path: process.env.WORKHUB_QA_OUTPUT + '/participant-recovery-mobile.png' })
    await page.setViewportSize({ width: 1340, height: 1000 })
    await button('수합 초안부터 이어쓰기').click()
    assert.equal(await input('수합 제목').inputValue(), '보관할 수합')
    assert.equal(await input('안내 내용').inputValue(), '줄바꿈\n보관할 안내')
    assert.equal(await input('제출 기한').inputValue(), '2026-12-28')
    await load()
    await button('메시지 초안부터 이어쓰기').click()
    await button('작성 계속하기').click()
    assert.equal(await input('메시지').inputValue(), '다음 주 자료 부탁드립니다.')
  })
  await test('12시간이 지난 일반 교사 메시지 초안을 지우고 복구하지 않는다', async () => {
    await message()
    await fold()
    await page.evaluate(() => {
      const key = Object.keys(sessionStorage).find(k => k.startsWith('workhub:tab-checkpoint:v1:'))
      const saved = JSON.parse(sessionStorage.getItem(key))
      for (const item of saved.items) item.savedAt -= 13 * 3600000
      sessionStorage.setItem(key,JSON.stringify(saved))
    })
    await load()
    await button('새 메시지').waitFor()
    assert.equal(await resume().count(), 0)
    assert(!(await page.evaluate(() => JSON.stringify(sessionStorage))).includes('다음 주 자료'))
  })
  await test('내 업무는 새로고침 후 제목과 기한을 복구하고 저장은 교사에게 맡긴다', async () => {
    await load('tasks')
    await button('할 일 등록').click()
    await input('해야 할 일').fill('학부모 안내문 점검')
    await input('기한 (선택)').fill('2026-12-22')
    await load()
    await resume().click()
    assert.equal(await input('해야 할 일').inputValue(), '학부모 안내문 점검')
    assert.equal(await input('기한 (선택)').inputValue(), '2026-12-22')
  })
  await test('일정 제목을 복구해도 일정이 등록되지 않는다', async () => {
    await load('calendar')
    await button('일정 등록').click()
    const title = page.getByRole('textbox', { name: '일정 제목 필수' })
    await title.fill('자료 정리일')
    await load()
    await resume().click()
    assert.equal(await title.inputValue(), '자료 정리일')
  })
  await test('통신이 끊긴 이전 메시지는 버리거나 자동 전송하지 않고 같은 번호와 내용으로만 확인한다', async () => {
    await message()
    await button('받는 사람과 내용 확인').click()
    await page.evaluate(() => { window.cross.unknownMessage = true })
    await button('확인한 내용 보내기').click()
    const retry = button('이전 요청 그대로 다시 확인')
    await retry.waitFor()
    const original = await page.evaluate(() => window.cross.writes)
    assert.equal(original.length, 1)
    const messageReceipt = await page.evaluate(() => window.cross.messageReceipt)
    await load(undefined, { messageReceipt })
    await resume().waitFor()
    assert.equal(await discard().count(), 0)
    await resume().click()
    await retry.waitFor()
    await noWrites()
    await retry.click()
    await page.getByText(/메시지를 보냈습니다/).first().waitFor()
    assert.equal(original[0].args.p_replay_only, false)
    assert.deepEqual(await page.evaluate(() => window.cross.writes), [
      { ...original[0], args: { ...original[0].args, p_replay_only: true } },
    ])
    assert.equal(await page.evaluate(() => window.cross.appliedMessages), 0)
    await load()
    await button('새 메시지').waitFor()
    assert.equal(await resume().count(), 0)
  })
  for (const [name, options] of [['다른 계정', { other: true }], ['소속 기간 변경', { changedMember: true }], ['승인판 변경', { revision: 2 }], ['업무 축소', { scopes: ['tasks'] }]]) {
    await test(name + ' 때 원래 입력을 복구하지 않는다', async () => {
      await message()
      await fold()
      await load(null, options)
      await page.getByRole('heading', { name: options.scopes ? '내 업무' : '메시지와 알림', level: 1 }).waitFor()
      if (options.scopes) await page.locator('.task-panel').first().waitFor()
      else await button('새 메시지').waitFor()
      assert.equal(await resume().count(), 0)
      assert(!(await page.evaluate(() => JSON.stringify(sessionStorage))).includes('다음 주 자료'))
    })
  }
  await test('사용 중 권한이 취소되면 보관한 메시지를 다시 표시하지 않는다', async () => {
    await message()
    await fold()
    await page.evaluate(() => window.cross.invalidate())
    await button('학교 소속 다시 확인').waitFor()
    assert(!(await page.evaluate(() => JSON.stringify(sessionStorage))).includes('다음 주 자료'))
    await load()
    await button('새 메시지').waitFor()
    assert.equal(await resume().count(), 0)
  })
  console.log('일반 교사 업무 복구·이동 ' + passed + '건 통과')
} finally { await browser.close() }
