// 연결 업무실과 같은 컴포넌트에서 긴 한글 제목과 합성 업무만 사용한다.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { readFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchBrowser } from './launch-browser.mjs'
import { clickWorkspaceMenu } from '../helpers/workspace-menu.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const output = process.env.WORKHUB_QA_OUTPUT
if (output) mkdirSync(output, { recursive: true })
const school = '가온융합미래교육대학교사범대학부설가상중학교'
const titles = [
  '학교 교육과정 운영 평가 결과와 학년별 교육활동 개선 의견 제출 안내',
  '학교생활기록부기재사항점검및교과별수행평가세부기준확인서최종본',
  '학년 협의회 자료'
]
const bundle = await build({
  entryPoints: [join(root, 'tests/browser/workhub-cross-module-fixture.tsx')],
  bundle: true, write: false, format: 'iife', jsx: 'automatic', loader: { '.css':'text' }, logLevel: 'silent',
  define: { 'import.meta.env': JSON.stringify({ MODE: 'test', VITE_SUPABASE_URL:'https://example.invalid', VITE_SUPABASE_ANON_KEY:'synthetic' }), 'process.env.NODE_ENV':'"production"' },
  plugins:[{ name:'density-fixture', setup(builder) {
    builder.onLoad({ filter: /assistant[\\/]legacy-http\.ts$/ }, () => ({ contents: 'export const legacyAssistantHttp={send:payload=>window.cross.assistantHttp(payload)};export const legacySchoolAiHttp={};export const legacySchoolAiOperationsHttp={}', loader:'ts' }))
    builder.onLoad({ filter:/workhub-cross-module-fixture\.tsx$/ }, args => {
      const contents = readFileSync(args.path,'utf8')
        .replace('const calendar=createMemoryAdapter', `
          const titles=${JSON.stringify(titles)}
          data.schools[0].name=${JSON.stringify(school)}
          data.events.slice(0,3).forEach((event, i)=>Object.assign(event,{title:titles[i],startDate:data.basisDate,endDate:data.basisDate}))
          const calendar=createMemoryAdapter`)
        .replace("label:day+' '+member.name+' 원본 수업'", "label:'수학'")
        .replace("if(name==='workhub_calendar_list')", `
          if(name==='workhub_collection_presentation')return envelope(member,'collection.presentation.v1',{
            today:data.basisDate,
            items:args.p_input.ids.map((requestId,i)=>({
              requestId, version:w.cross.reminderRequest?.version??1, status:'published',
              phase:['open','closed','archived'][i], dueDate:w.cross.reminderRequest?.dueDate??data.basisDate
            }))
          })
          if(name==='workhub_calendar_list')`)
        .replace("title:'확인할 원본 메시지'", "title:titles[2]")
        .replace("label:'안 읽은 메시지 1개'}]", "label:'안 읽은 메시지 1개'},{id:'urgent',kind:'collection',title:titles[0],dueDate:data.basisDate,sourceId:'collection-source',priority:'urgent',label:'오늘까지 제출'}]")
        .replace('counts:{collection:0', 'counts:{collection:1')
        .replace("title:'제출 자료 확인',notes:'같은 제목의 다른 기존 업무'", "title:titles[1],notes:'담당자에게 전달'")
        .replace("items:[thread(member,'other-thread')]", "items:titles.map((title,i)=>({...thread(member,'thread-'+i),title,unreadCount:i===2?0:1}))")
        .replace("items:tasks.listCollections(member.id)", "items:tasks.listCollections(member.id).flatMap(request=>titles.map((title,i)=>({...request,id:request.id+i,title})))")
      return {contents, loader:'tsx'}
    })
  }}]
})
const browser = await launchBrowser()
const page = await browser.newPage({reducedMotion:'reduce'})
const errors = []
page.on('pageerror', error => errors.push(error.message))
page.setDefaultTimeout(15000)
await page.route('**/*', route => {
  const url = new URL(route.request().url())
  if (url.origin !== 'http://127.0.0.1:5187') { errors.push(url.href); return route.abort() }
  const match = url.pathname.match(/(PretendardVariable|TossFaceFontMac-0[789])\.woff2$/)
  if (match) return route.fulfill({ contentType:'font/woff2', body:readFileSync(join(root,'apps/workhub/src/assets/fonts',match[1].startsWith('Toss')?'tossface':'',match[0])) })
  return route.fulfill({ contentType:'text/html', body:'<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="margin:0"><div id="root"></div></body></html>' })
})
// CSS 픽셀 640×450은 1280×900 창을 200%로 확대한 배치와 같다.
const sizes = [[1366,768], [1024,768], [880,640], [640,450], [390,844], [320,680]]
async function display(width, height) {
  await page.setViewportSize({width, height})
  await page.locator('.ws-mobile-brand').waitFor({ state:width <= 720 ? 'visible' : 'hidden' })
  await page.locator('.ws-shell').evaluate((element, width) => {
    Object.assign(element.dataset, {
      theme: width === 320 ? 'dark' : width === 880 ? 'warm' : 'light',
      textSize: width === 1366 ? 'standard' : 'large',
      density: width === 880 ? 'compact' : 'comfortable',
    })
    window.scrollTo(0,0)
  }, width)
}
async function capture(name) {
  assert.deepEqual(await page.locator('.ws-shell').evaluate(shell => {
    const faults = []
    if (document.documentElement.scrollWidth > innerWidth + 1) faults.push('문서 가로 넘침')
    const controls = shell.querySelectorAll('button, [type=search], .home-overview-content, .event-title, .task-card h3, .cs-list-meta span, .messaging-badge')
    if (!controls.length) faults.push('검사할 업무 화면 요소가 없음')
    for (const el of controls) {
      const rect = el.getBoundingClientRect()
      if (!rect.width || !rect.height) continue
      if (rect.left < -1 || rect.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1 ||
        el.matches('button') && (rect.width < 44 || rect.height < 44)) faults.push(el.className || el.innerText)
    }
    return faults
  }), [], name + ' 화면 안의 제목·상태·44px 조작 영역')
  if (output) await page.screenshot({path:join(output, name + '.png')})
}

async function home(width) {
  const {twoColumns, cards, lines} = await page.locator('.home-dashboard-grid').evaluate(grid => {
    const time = grid.querySelector('.is-urgent time')
    const range = document.createRange()
    range.selectNodeContents(time)
    return {
      twoColumns: grid.getBoundingClientRect().width > 720,
      cards: [...grid.querySelectorAll('.home-dashboard-card')].map(el => {
        const {x,y,width,height} = el.getBoundingClientRect()
        return {x,y,width,height}
      }),
      lines: new Set([...range.getClientRects()].map(rect => rect.top)).size
    }
  })
  assert.equal(cards.length, 4)
  assert.equal(lines, 1, '긴급 업무의 날짜 보존')
  assert.equal(await page.locator('.task-card h3').first().textContent(), titles[1])
  if (twoColumns) {
    assert.equal(cards[0].y, cards[1].y)
    assert.equal(cards[2].y, cards[3].y)
    assert(cards[1].x >= cards[0].x + cards[0].width && cards[2].y >= cards[0].y + cards[0].height)
  } else {
    for (let i = 1; i < cards.length; i++) assert(cards[i].y >= cards[i-1].y + cards[i-1].height)
  }
  if (width <= 720) {
    assert((await page.locator('.ws-context').boundingBox()).height <= 64, '긴 학교명도 두 줄 이내')
    const open = page.getByRole('button', {name:'전체 메뉴', exact:true})
    await open.click()
    const menu = page.getByRole('dialog', {name:'더보기', exact:true})
    assert((await menu.locator('.ws-sheet-header p').innerText()).includes(school))
    assert(await menu.locator('.ws-sheet-menus .ws-menu-button').evaluateAll(buttons =>
      buttons.length > 0 && buttons.every(button => parseFloat(getComputedStyle(button).fontSize) >= 17)))
    await capture('menu-' + width)
    await page.keyboard.press('Escape')
    await menu.waitFor({state:'hidden'})
    await page.locator('.ws-mobile-brand button:focus').waitFor()
  }
}
async function messages(width) {
  const list = page.getByRole('region', {name:'대화 목록'})
  assert.deepEqual(await list.locator('.messaging-list strong').allTextContents(), titles)
  assert.equal(await list.locator('.messaging-badge').count(), 2)
  assert(await list.locator('.messaging-list-controls').evaluate(controls => {
    const [filter, refresh] = [...controls.children].map(el => el.getBoundingClientRect())
    return Math.abs(filter.y - refresh.y) < 4 && filter.right <= refresh.left
  }), '미읽음 조건과 새로고침이 같은 줄')
  assert(await list.getByRole('searchbox').evaluate(input => {
    const ctx = document.createElement('canvas').getContext('2d')
    const style = getComputedStyle(input)
    ctx.font = style.font
    return ctx.measureText(input.placeholder).width <= input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  }), '검색 예시 문구가 잘리지 않음')
  if (width <= 720) {
    const search = await list.getByRole('button',{name:'검색', exact:true}).boundingBox()
    const navigation = await page.locator('.ws-navigation').boundingBox()
    assert(search.y + search.height <= navigation.y, '검색 버튼이 하단 메뉴에 가리지 않음')
  }
  if (width === 1366) assert(await list.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), '노트북 첫 화면에서 3건 확인')
}
async function collections() {
  const rows = page.locator('.cs-list-item')
  assert.deepEqual(await rows.locator('strong').allTextContents(), titles)
  assert.deepEqual(await rows.locator('.cs-list-meta span').allTextContents(), ['접수 중','마감됨','보관됨'])
  assert(await rows.evaluateAll(buttons => {
    const wide = buttons[0].parentElement.clientWidth > 720
    const start = buttons[0].querySelector('time').getBoundingClientRect().x
    return buttons.every(button => {
      const title = button.querySelector('strong').getBoundingClientRect()
      const time = button.querySelector('time').getBoundingClientRect()
      const state = button.querySelector('.cs-list-meta span').getBoundingClientRect()
      return Math.abs(start-time.x) < 1 && (state.left >= time.right || state.top >= time.bottom) &&
        (wide ? title.right <= time.left && title.y < time.bottom : title.bottom <= time.top)
    })
  }), '수합 기한·상태는 제목 옆에 정렬하고 좁은 목록에서는 아래에 표시')
  assert(await page.locator('.cs-heading .cs-primary').evaluate(button => {
    const style = getComputedStyle(button)
    const luminance = rgb => rgb.match(/\d+/g).slice(0,3).reduce((sum, v, i) => {
      const x = v / 255
      return sum + [0.2126,0.7152,0.0722][i] * (x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
    }, 0)
    const a = luminance(style.color), b = luminance(style.backgroundColor)
    return (Math.max(a,b) + .05) / (Math.min(a,b) + .05) >= 4.5
  }), '테마별 수합 만들기 버튼 대비')
}

try {
  await page.goto('http://127.0.0.1:5187/density')
  await page.addStyleTag({content:['typography.css','assets/fonts/tossface/tossface.css'].map(path => readFileSync(join(root,'apps/workhub/src/',path),'utf8')).join('\n')})
  await page.addScriptTag({content:bundle.outputFiles[0].text})
  await page.locator('.home-overview .is-urgent time').waitFor()
  await page.locator('.home-today .event-title').nth(2).waitFor()
  await page.evaluate(async () => {
    window.cross.seedReminder()
    await document.fonts.load('24px Tossface','🏠📋💬')
    await document.fonts.ready
  })
  for (const [check, nav, ready] of [[home,null,'.task-card'],[messages,'메시지와 알림','.messaging-list li'],[collections,'자료 수합','.cs-list-item']]) {
    if (nav) await clickWorkspaceMenu(page, nav)
    await page.locator(ready).first().waitFor()
    if (check === collections) await page.getByText('보관됨',{exact:true}).waitFor()
    for (const [width, height] of sizes) {
      await display(width, height)
      await check(width)
      await capture(check.name + '-' + width)
    }
    console.log('  ✓', nav ?? '홈·전체 메뉴', sizes.map(([width]) => width).join('·') + 'px')
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(await page.evaluate(() => [window.cross.aiCalls, window.cross.writes, window.cross.storageCalls]), [[],[],[]])
  console.log('화면 밀도·긴 제목·상태와 버튼 검사 통과 · 외부 요청, AI 실행, 쓰기 0건')
} finally { await browser.close() }
