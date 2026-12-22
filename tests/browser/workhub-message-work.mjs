// 홈에서 불러온 목록 밖 메시지를 실제 편집기로 넘긴다. 서버와 시계는 합성 자료만 사용한다.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { browser, page, output, homeMessage, messageDetail, test, noWrites, passed } from './workhub-cross-module-harness.mjs'

const btn = name => page.getByRole('button', { name, exact: true })
const label = name => page.getByLabel(name, { exact: true })
const body = '축제 안전 계획\n내일까지 학급별 자료를 보내 주세요.'
const sent = new Date(Date.now() + 7 * 86400000)
sent.setUTCHours(17, 30, 0, 0)
const tomorrow = new Date(sent.getTime() + 2 * 86400000).toISOString().slice(0, 10)

async function open(text, choice, capture = false) {
  await page.evaluate(({ text, iso }) => { Object.assign(window.cross, { workText: text, sentAt: iso }) },
    { text, iso: sent.toISOString() })
  await homeMessage().click()
  await messageDetail().getByRole('button', { name: '업무로 연결' }).click()
  const group = page.getByRole('group', { name: '업무 초안 선택' })
  await group.waitFor()
  if (page.viewportSize().width <= 360) {
    await page.locator('.ws-shell').evaluate(el => { el.dataset.theme = 'dark'; el.dataset.textSize = 'large' })
    assert.equal(await group.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
      [...el.querySelectorAll('button')].every(node => node.getBoundingClientRect().right <= innerWidth)), true)
  }
  if (capture) await page.screenshot({path: join(output, 'message-work.png'), fullPage:true})
  await group.getByRole('button', { name: choice, exact: true }).click()
}
async function onlyWrites(...names) {
  const actual = await page.evaluate(() => [window.cross.writes.map(call => call.name), window.cross.aiCalls, window.cross.storageCalls])
  assert.deepEqual(actual, [names, [], []])
}
async function goBack(text, mutation) {
  await btn('원본 메시지로 돌아가기').click()
  const original = messageDetail().locator('li[aria-current="true"]')
  await original.waitFor()
  assert((await original.innerText()).includes(text))
  assert.equal(await btn('홈으로 돌아가기').count(), 0)
  await onlyWrites(mutation)
}
try {
  await test('메시지 옆 비서는 열어 둔 본문을 가져오지 않고 두 가지 바로가기만 제안한다', async () => {
    await homeMessage().click()
    await messageDetail().getByText('가온 홈 원본 내용', {exact:true}).waitFor()
    await btn('AI 비서').first().click()
    const group = page.getByRole('group', {name:'현재 화면에서 시작', exact:true})
    await group.getByRole('button', {name:'메시지 초안 시작'}).waitFor()
    assert.equal(await group.getByRole('button').count(), 2)
    assert.equal(await label('질문 또는 부탁할 일').inputValue(), '')
    assert.equal(await page.getByText(/계정 또는 학교 권한이 바뀌어/).count(), 0)
    await page.screenshot({path:join(output,'assistant-page-shortcuts.png')})
    await group.getByRole('button', {name:'메시지 검색어 입력'}).click()
    assert.equal(await label('질문 또는 부탁할 일').inputValue(), '메시지에서 회의 찾아줘')
    await onlyWrites()
  })
  await test('메시지 → 개인 할 일 → 저장한 항목 → 원문으로 돌아간다', async () => {
    await open(body, '내 할 일', true)
    assert.equal(await label('해야 할 일').inputValue(), '축제 안전 계획')
    assert.equal(await label('기한 (선택)').inputValue(), tomorrow)
    assert.equal(await label('나만 보는 메모').inputValue(), body.split('\n')[1])
    await noWrites()
    await btn('내 업무에 추가').click()
    await btn('등록한 할 일 보기').waitFor()
    assert.equal(await btn('저장한 업무 보기').count(), 0)
    await page.screenshot({path: join(output, 'message-task.png'), fullPage:true})
    await btn('등록한 할 일 보기').click()
    await page.waitForFunction(() => window.cross.calls.some(call => call.name === 'workhub_task_get'))
    await goBack('축제 안전 계획', 'workhub_task_mutate')
  })
  await test('발송일 기준 내일의 비공개 일정만 저장하고 원본으로 돌아간다', async () => {
    await open('내일 종일 교내 연수', '일정')
    const dialog = page.getByRole('dialog')
    assert.equal(await dialog.locator('[name=startDate]').inputValue(), tomorrow)
    assert.equal(await dialog.locator('[name=endDate]').inputValue(), tomorrow)
    assert.equal(await dialog.locator('[name=title]').inputValue(), '교내 연수')
    await noWrites()
    await dialog.getByRole('button', {name:'일정 등록', exact:true}).click()
    await btn('등록한 일정 보기').waitFor()
    const command = await page.evaluate(() => window.cross.writes[0].args.p_command)
    assert.equal(command.draft.visibility, 'private')
    assert.deepEqual(command.draft.audience.includeMemberIds, ['gaon-soyeon'])
    await goBack('교내 연수', 'workhub_calendar_save')
  })
  await test('날짜가 여럿이면 비워 두고 취소 후 일반 등록과 구분한다', async () => {
    await open('오늘 또는 내일 종일 연수', '일정')
    const dialog = page.getByRole('dialog')
    assert.equal(await dialog.locator('[name=startDate]').inputValue(), '')
    assert.equal(await dialog.locator('[name=endDate]').inputValue(), '')
    await dialog.getByRole('button', {name:'취소',exact:true}).click()
    await onlyWrites()
    assert.equal(await btn('등록한 일정 보기').count(), 0)
  })
  await test('좁은 화면에서 수합 제목·본문·기한만 전달하고 대상·양식·공개는 직접 결정한다', async () => {
    await page.setViewportSize({width:320,height:760})
    await open(body, '자료 수합')
    assert.equal(await label('수합 제목').inputValue(), '축제 안전 계획')
    assert.equal(await label('안내 내용').inputValue(), body)
    assert.equal(await label('제출 기한').inputValue(), tomorrow)
    assert.equal(await label('제출 후 검토').inputValue(), '')
    assert.equal(await label('양식 파일 선택').evaluate(node => node.files.length), 0)
    assert.equal(await btn('수합 초안 저장').isDisabled(), true)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await onlyWrites()
  })
  await test('직접 지정한 수합 대상만 비공개 초안으로 저장하고 수합 원본과 메시지로 복귀한다', async () => {
    await open(body, '자료 수합')
    await page.getByRole('checkbox', {name:'이민준', exact:true}).check()
    await btn('수합 초안 저장').click()
    await btn('저장한 수합 보기').waitFor()
    await btn('대상 교사에게 공개').waitFor()
    await btn('저장한 수합 보기').click()
    const command = await page.evaluate(() => window.cross.writes[0].args.p_command)
    assert.equal(command.kind, 'create')
    assert.deepEqual(command.input.units.map(unit => unit.responsibleMemberId), ['gaon-minjun'])
    await goBack('축제 안전 계획', 'workhub_collection_mutate')
  })
  console.log('메시지 업무 연결 브라우저 ' + passed.length + '건 통과')
} finally { await browser.close() }
