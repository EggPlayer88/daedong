// 실제 업무실과 같은 화면을 쓰되 가상 자료만 읽는다. 유료 호출·저장·파일 사용은 없어야 한다.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { browser, page, output, go, test, noWrites } from './workhub-cross-module-harness.mjs'

const button = name => page.getByRole('button', { name, exact: true })
const panel = page.getByRole('region', { name: '미리 준비할 일', exact: true })
const plan = page.getByRole('region', { name: '나누어 진행할 업무', exact: true })
const task = panel.getByRole('button', { name: '체험학습 안전 점검 · 할 일 확인', exact: true })
const event = panel.getByRole('button', { name: '2학년 현장체험학습 · 일정 확인', exact: true })
const prepare = panel.getByRole('button', { name: '준비안 만들기', exact: true })
async function safe() {
  await noWrites()
  assert.deepEqual(await page.evaluate(() => [window.cross.aiCalls, window.cross.storageCalls]), [[], []])
}
async function upcoming(text = '미리 준비할 일 보여줘') {
  await page.evaluate(() => window.cross.seedUpcoming())
  await go('AI 비서')
  await page.getByLabel('질문 또는 부탁할 일', { exact: true }).fill(text)
  await button('확인하기').click()
  await task.waitFor()
  await event.waitFor()
  await safe()
}
try {
  await test('가까운 개인 마감과 관련 학년의 행사를 구분하고 좁은 화면에서도 기존 할 일로 이동한다', async () => {
    await upcoming()
    assert.match(await task.innerText(), /D-2/)
    assert.match(await event.innerText(), /내 학년 일정/)
    const rows = await panel.getByRole('listitem').allInnerTexts()
    assert.ok(rows.findIndex(text => text.includes('체험학습 안전 점검')) < rows.findIndex(text => text.includes('2학년 현장체험학습')))
    await page.screenshot({ path: join(output, 'upcoming-work.png') })
    await page.setViewportSize({ width: 320, height: 760 })
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await panel.getByRole('button', { name: /^할 일 \d+$/ }).click()
    assert.equal(await event.count(), 0)
    await task.click()
    await page.locator('.task-card-highlighted').getByText('체험학습 안전 점검', { exact: true }).first().waitFor()
    await safe()
  })
  await test('학교 일정 원본을 열어도 행사 준비안을 만들거나 추가하지 않는다', async () => {
    await upcoming('앞으로 2주 준비할 일 보여줘')
    await event.click()
    await button('일정 상세 닫기').waitFor()
    assert.equal(await plan.count(), 0)
    await safe()
  })
  await test('행사 원본을 다시 확인한 뒤 규정 검색과 준비 확인 두 단계만 제안한다', async () => {
    await upcoming()
    const reads = () => page.evaluate(() => window.cross.calls.filter(row => row.name === 'workhub_calendar_get').length)
    const before = await reads()
    await prepare.click()
    await plan.waitFor()
    assert.equal(await plan.locator('ol > li').count(), 2)
    assert.match(await plan.innerText(), /2학년 현장체험학습/)
    assert.ok(await reads() > before)
    await safe()
  })
  await test('원본 판이 변경되면 이전 일정의 준비는 멈추고 새로 조회할 수 있다', async () => {
    await upcoming()
    await page.evaluate(() => { window.cross.revisedMeeting = true })
    await prepare.click()
    await panel.getByRole('alert').filter({ hasText: /일정이나 할 일이 달라졌습니다/ }).waitFor()
    assert.equal(await plan.count(), 0)
    assert.equal(await prepare.count(), 0)
    await panel.getByRole('button', { name: '다시 확인', exact: true }).click()
    await event.waitFor()
    await safe()
  })
} finally { await browser.close() }
