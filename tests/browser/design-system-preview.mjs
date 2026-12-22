// 실제 로그인과 API 없이 단일 HTML에서 크기, 화면 설정, 업무 연결을 확인한다.
import { strict as assert } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { launchBrowser } from './launch-browser.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const output = join(root, 'dist/design-system')
const source = join(output, 'preview.html')
execFileSync(process.execPath, ['scripts/export-design-preview.mjs', source], { cwd: root })
const browser = await launchBrowser()
const issues = []
try {
  const page = await browser.newPage({ locale: 'ko-KR', reducedMotion: 'reduce' })
  page.setDefaultTimeout(5000)
  page.on('pageerror', error => issues.push(error.message))
  page.on('console', message => { if (message.type()==='error') issues.push(message.text()) })
  await page.route(/^https?:/, route => { issues.push(route.request().url()); return route.abort() })
  const button = name => page.getByRole('button', { name, exact:true })
  const save = async (name, fullPage=false) => {
    await page.evaluate(async()=>{ await document.fonts.ready })
    await page.screenshot({path:join(output, name + '.png'),fullPage})
  }
  const open = async (key='home') => {
    await page.goto('about:blank')
    await page.goto(pathToFileURL(source).href + '#' + key)
    await page.locator('.morning').waitFor({state:'attached'})
    await page.evaluate(async()=>{await document.fonts.ready})
  }
  async function bounds(label) {
    const result = await page.evaluate(() => {
      const errors = []
      for (const el of document.querySelectorAll('html, main, .dd-panel, .daily-overview-card, dialog[open], .bottom, .ask, .dd-table, .inside, .action-row, .filters, .dd-filters, .report-summary, .composer, .morning, button, .dd-tag')) {
        if (!el.offsetWidth) continue
        if (el.scrollWidth - el.clientWidth > 2) errors.push([el.className || el.tagName,'넘침',el.scrollWidth,el.clientWidth])
        if (el.matches('button') && (el.offsetHeight < 44 || el.offsetWidth<44)) errors.push([el.innerText,'버튼',el.offsetWidth,el.offsetHeight])
      }
      return errors
    })
    if (result.length) issues.push(label+' '+JSON.stringify(result))
  }
  const viewport = (width,height=960) => page.setViewportSize({width,height})
  await viewport(1440, 922)
  await open()
  assert.deepEqual(await page.locator('[data-daily-slot]').evaluateAll(cards=>cards.map(x=>x.dataset.dailySlot)), ['attention','lessons','calendar','tasks'])
  const grid = await page.locator('.daily-overview-card').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect()))
  assert.ok(grid[0].top===grid[1].top && grid[0].left===grid[2].left && grid[2].top===grid[3].top && grid[2].left<grid[3].left)
  await save('home')
  await button('할 일 추가').click()
  await page.getByLabel('새 할 일').fill('내일 교과 협의회')
  await button('추가').click()
  await page.getByText('내일 교과 협의회',{exact:true}).click()
  assert.ok(await page.getByRole('checkbox',{name:/내일 교과 협의회/}).isChecked())
  await page.getByLabel('AI 비서에게 부탁하기').fill('다음 수업 알려 줘')
  await button('AI 비서 열기').click()
  await page.getByText(/다음은 2교시/).waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.inbox-row').first().click()
  await save('collection',true)
  assert.equal(await page.locator('tbody tr').count(),9)
  await button('미제출 3').click()
  assert.equal(await page.locator('tbody tr').count(),3)
  await page.getByLabel('이름, 학급 검색').fill('없는이름')
  await page.getByRole('status').waitFor()
  await page.getByLabel('이름, 학급 검색').fill('최하윤')
  assert.equal(await page.locator('tbody tr').count(),1)
  await page.getByLabel('이름, 학급 검색').fill('')
  const names = await page.locator('tbody th').allTextContents()
  await button('미제출 3명 안내 작성').click()
  await page.locator('.recipients').waitFor()
  assert.equal(await page.locator('.recipients b').textContent(),names.join(' · '))
  assert.ok(await page.locator('dialog[open]').evaluate(el=>!el.matches(':modal')))
  await save('assistant')
  await button('메시지 초안 열기').click()
  await page.getByRole('dialog',{name:'메시지 초안'}).waitFor()
  assert.ok(await button('전송').isDisabled())
  assert.deepEqual(await page.locator('.edit .dd-tag').allTextContents(),names)
  await page.locator('.edit textarea').fill('수정 중인 초안')
  await button('대화로 돌아가기').click()
  await button('메시지 초안 열기').click()
  assert.equal(await page.locator('.edit textarea').inputValue(),'수정 중인 초안')
  await button('대화로 돌아가기').click()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('tbody tr').count(),3)
  await button('디자인 기준').click()
  await save('guide', true)
  console.log('  ✓ 홈 2×2 · 할 일 · 다음 수업 · 수합 검색 및 필터 · 수신자 일치 · 실제 전송 차단')
  for (const width of [320,360,390,640,720,768,900,901,1000,1100,1240,1440,1920]) {
    await viewport(width, width < 600 ? 844 : 960)
    await open()
    await bounds('홈 '+width)
    if (width===390) await save('mobile')
    await page.locator('.inbox-row').first().click()
    await bounds('수합 '+width)
    if (width===390) await save('collection-mobile')
    await button('미제출 3명 안내 작성').click()
    await page.locator('.recipients').waitFor()
    await bounds('비서 '+width)
    if (width===390) await save('assistant-mobile')
    await button('메시지 초안 열기').click()
    await bounds('초안 '+width)
  }
  console.log('  ✓ 13개 화면 폭에서 홈·수합·비서·초안의 가로 넘침과 조작 크기')
  for (const theme of ['밝게','따뜻하게','어둡게']) {
    await viewport(1440,935)
    await open()
    await button('화면 설정').click()
    for (const name of [theme,'크게','좁게','닫기']) await button(name).click()
    if (theme==='어둡게') await save('dark')
    if (theme==='따뜻하게') await save('warm')
    for (const width of [1440,980,390,320]) {
      await viewport(width)
      await bounds(theme+' 큰 글씨 '+width)
    }
    await page.locator('.inbox-row').first().click()
    await bounds(theme+' 수합')
    await button('미제출 3명 안내 작성').click()
    await bounds(theme+' 비서')
    await viewport(1440)
    await page.waitForSelector('[data-side=true]')
    await bounds(theme+' 비서 옆자리')
  }
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+k')
  await page.getByRole('searchbox',{name:'메뉴, 업무'}).fill('디자인')
  await page.locator('dialog .result').click()
  await page.locator('.guide').waitFor()
  assert.deepEqual(issues,[])
  console.log('  ✓ 3가지 테마 · 큰 글씨 · 좁은 간격 · 키보드 · 외부 요청 0건')
} finally { await browser.close() }
