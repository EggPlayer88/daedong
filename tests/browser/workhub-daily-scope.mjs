// 같은 계정의 두 학교와 승인 상태 변경을 합성한다. 조회와 복귀는 실제 업무 화면을 사용한다.
import assert from 'node:assert/strict'
import { browser, page, homeMessage, noWrites, test, passed } from './workhub-cross-module-harness.mjs'

const button = name => page.getByRole('button', { name, exact: true })
const region = name => page.getByRole('region', { name, exact: true })
const school = page.getByLabel('사용할 학교')
const home = page.getByLabel('AI 비서에게 부탁하기', { exact: true })
const field = page.getByLabel('질문 또는 부탁할 일', { exact: true })
const upcoming = region('미리 준비할 일')
const upcomingBack = button('미리 준비할 일로 돌아가기')

async function noSideEffects() {
  await noWrites()
  assert.deepEqual(await page.evaluate(() => [window.cross.aiCalls, window.cross.storageCalls]), [[], []])
}
async function revoke() {
  await page.evaluate(() => {
    window.cross.approvalRevoked = true
    window.dispatchEvent(new Event('focus'))
  })
  await page.getByRole('heading', { name: '학교 연결을 완료하지 못했습니다', exact: true }).waitFor()
  assert.equal(await field.count(), 0)
  assert.equal(await home.count(), 0)
  assert.equal(await page.locator('.assistant-delivery-work').count(), 0)
}
async function reconnect() {
  await page.evaluate(() => { window.cross.approvalRevoked = false })
  await button('학교 연결 다시 확인').click()
}

try {
  await test('한 교사가 다른 학교로 바꾸면 준비 목록과 원본 복귀를 초기화하고 새 소속으로 다시 읽는다', async () => {
    await page.evaluate(() => window.cross.seedUpcoming())
    await button('미리 준비할 일').click()
    await upcoming.getByRole('button', { name: /체험학습 안전 점검/ }).click()
    await upcomingBack.waitFor()
    await page.locator('.task-card-highlighted').filter({ hasText: '체험학습 안전 점검' }).waitFor()
    await button('AI 비서 닫기').click()
    await school.selectOption('nuri-soyeon')
    await button('미리 준비할 일').waitFor()
    assert.equal(await homeMessage().count(), 0)
    const start = await page.evaluate(() => window.cross.calls.length)
    await button('미리 준비할 일').click()
    await upcoming.locator('[role="status"]').filter({ hasText: '14일 안에' }).waitFor()
    assert.equal(await upcomingBack.count(), 0)
    assert.equal(await page.getByText(/체험학습 안전 점검|2학년 현장체험학습|같은 제목의 다른 기존 업무/).count(), 0)
    const reads = await page.evaluate(start => window.cross.calls.slice(start)
      .filter(row => ['workhub_task_list', 'workhub_calendar_list'].includes(row.name)), start)
    assert.deepEqual([...new Set(reads.map(row => row.name))].sort(), ['workhub_calendar_list', 'workhub_task_list'])
    assert.ok(reads.every(row => row.args.p_member_id === 'nuri-soyeon'))
    await noSideEffects()
  })

  await test('홈 질문을 비서로 넘긴 뒤 승인이 철회되면 탭 복구와 다시 연결한 대화에 원문이 남지 않는다', async () => {
    const draft = '이전 소속의 개인 메모를 할 일로 넣어 줘'
    await home.fill(draft)
    await home.press('Enter')
    await field.waitFor()
    assert.equal(await field.inputValue(), draft)
    await page.waitForFunction(text => Object.values(sessionStorage).some(value => value.includes(text)), draft)
    await revoke()
    assert.equal(await page.evaluate(text => Object.values(sessionStorage).some(value => value.includes(text)), draft), false)
    await reconnect()
    await homeMessage().waitFor()
    assert.equal(await home.inputValue(), '')
    await button('AI에게 부탁하기').click()
    await field.waitFor()
    assert.equal(await field.inputValue(), '')
    await noSideEffects()
  })

  await test('마감 임박 수합 원본에서 승인이 철회되면 이전 대상과 안내 작성·복귀를 다시 열지 않는다', async () => {
    await page.evaluate(() => window.cross.seedReminder())
    await button('오늘 브리핑').click()
    const links = page.getByRole('group', { name: '조회 이어가기', exact: true })
    await links.getByRole('button', { name: '수합 진행률', exact: true }).click()
    await links.getByRole('button', { name: '마감 임박만', exact: true }).click()
    await region('수합 후속 조치').getByRole('button', { name: /행사 자료.*제출 0\/3건/ }).click()
    const back = button('마감 임박 수합으로 돌아가기')
    await back.waitFor()
    await button('미제출 안내 작성 · 2명').click()
    await region('미제출 안내').getByRole('checkbox', { name: /이민준/ }).check()
    await revoke()
    assert.equal(await region('미제출 안내').count(), 0)
    await reconnect()
    await field.waitFor()
    assert.equal(await field.inputValue(), '')
    assert.equal(await back.count(), 0)
    assert.equal(await button('메시지 초안 열기').count(), 0)
    assert.equal(await region('미제출 안내').count(), 0)
    await noSideEffects()
  })
  console.log('업무 조회의 소속·승인 전환 ' + passed.length + '건 통과')
} finally { await browser.close() }
