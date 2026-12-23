import assert from 'node:assert/strict'
import { join } from 'node:path'
import { browser, page, output, go, test, passed } from './workhub-cross-module-harness.mjs'

const button = name => page.getByRole('button', { name, exact: true })
const region = name => page.getByRole('region', { name, exact: true })
const plan = () => region('나누어 진행할 업무')
const prepare = () => button('AI로 할 일과 수합 준비')
const open = title => button(title + ' · 원본 v1 보기').click()
const list = () => page.getByRole('combobox', { name: '조회 기간' }).selectOption('all')
async function check(...writes) {
  const data = await page.evaluate(() => ({
    writes: window.cross.writes, ai: window.cross.aiCalls, files: window.cross.storageCalls,
  }))
  assert.deepEqual(data.ai, [])
  assert.deepEqual(data.files, [])
  assert.deepEqual(data.writes.map(request => request.name), writes)
  return data.writes.map(request => request.args)
}
async function createMeeting(title, days) {
  const start = await page.evaluate(days => {
    window.cross.workText = '일정 연결 시험'
    return new Date(Date.parse(window.cross.basisDate + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10)
  }, days)
  await go('학교 일정')
  await button('일정 등록').click()
  const editor = page.getByRole('dialog')
  await editor.locator('input[name=title]').fill(title)
  await editor.locator('input[name=startDate]').fill(start)
  await editor.locator('input[name=endDate]').fill(start)
  await editor.getByLabel(/누가 원본을 볼 수 있나요/).selectOption('school')
  await editor.getByRole('button', { name: '일정 등록', exact: true }).click()
  await page.getByText(/등록 완료 · 원본 v1/).waitFor()
  await list()
  await open(title)
  await check('workhub_calendar_save')
  return start
}
try {
  await test('미래 일정에서 개인 업무를 확인한 후 수합 제목·기한만 채우고 제출 대상을 묻는다', async () => {
    const start = await createMeeting('교육과정 회의', 2)
    await prepare().click()
    await plan().waitFor()
    assert.match(await plan().innerText(), /교육과정 회의 자료 준비/)
    const ids = await page.evaluate(() => window.cross.calls.filter(call => call.name === 'workhub_calendar_get').map(call => call.args.p_event_id))
    assert.ok(ids.length >= 2)
    assert.equal(ids.at(-1), ids.at(-2))
    await button('순서대로 준비').click()
    await button('확인한 할 일 등록').waitFor()
    await check('workhub_calendar_save')
    await button('확인한 할 일 등록').click()
    const draft = region('작성 중인 수합')
    await draft.waitFor()
    assert.match(await draft.innerText(), /교육과정 회의 자료/)
    assert.match(await draft.innerText(), /제출 대상 · 0명/)
    assert.equal(await draft.locator('time').getAttribute('datetime'), start)
    const [,task] = await check('workhub_calendar_save', 'workhub_task_mutate')
    assert.deepEqual(task.p_command.input, { title: '교육과정 회의 자료 준비', dueDate: start, notes: '' })
    await page.screenshot({ path: join(output, 'meeting-collection.png') })
  })
  await test('오늘 일정은 제출 기한을 묻고 제한된 제목을 초안에 옮기지 않는다', async () => {
    await createMeeting('학생 상담 협의', 0)
    await page.setViewportSize({ width: 320, height: 760 })
    await prepare().click()
    await plan().waitFor()
    assert.doesNotMatch(await plan().innerText(), /학생 상담/)
    await button('순서대로 준비').click()
    await button('확인한 할 일 등록').click()
    await region('작성 중인 수합').getByText('제출 기한은 언제인가요?').waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
    const [,task] = await check('workhub_calendar_save', 'workhub_task_mutate')
    assert.equal(task.p_command.input.dueDate, '')
  })
  await test('AI에 남긴 입력은 일정에서 시작하는 후속 업무로 덮어쓰지 않는다', async () => {
    const original = '기존 합성 업무의 남은 질문'
    const input = page.getByLabel('질문 또는 부탁할 일', { exact: true })
    await go('AI 비서')
    await input.fill(original)
    await button('AI 비서 닫기').click()
    await createMeeting('연구부 회의', 3)
    await prepare().click()
    await page.getByText('비서에서 진행 중인 업무와 입력을 먼저 확인해 주세요.').waitFor()
    await button('일정 상세 닫기').click()
    await go('AI 비서')
    assert.equal(await input.inputValue(), original)
    assert.equal(await plan().count(), 0)
    await check('workhub_calendar_save')
  })
  console.log('회의 후속 업무 연결 ' + passed.length + '건 통과')
} finally { await browser.close() }
