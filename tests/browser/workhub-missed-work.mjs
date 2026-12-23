import assert from 'node:assert/strict'
import { join } from 'node:path'
import { browser, page, output, go, test, noWrites, passed } from './workhub-cross-module-harness.mjs'
const button = name => page.getByRole('button', { name, exact:true })
const region = name => page.getByRole('region', { name, exact:true })
const collections = region('수합 후속 조치')
const tasks = region('할 일 후속 조치')

async function ask(prompt = '미제출·지연 업무 보여줘') {
  await go('AI 비서')
  await page.getByLabel('질문 또는 부탁할 일', { exact:true }).fill(prompt)
  await button('확인하기').click()
  await tasks.getByRole('button', { name:/제출 자료 확인/ }).waitFor()
}
async function safe() {
  await noWrites()
  assert.deepEqual(await page.evaluate(() => [window.cross.aiCalls,window.cross.storageCalls]), [[],[]])
}
try {
  await test('담당 수합의 미제출 단위와 본인 제외 안내 인원을 구분하고 원본에서 제출 변화를 재확인한다', async () => {
    await page.evaluate(() => window.cross.seedReminder())
    await ask()
    const item = collections.getByRole('button', { name:/행사 자료.*미제출 3건.*안내 대상 확인 · 2명/ })
    await item.waitFor()
    assert.doesNotMatch(await region('미제출과 지연 업무').innerText(), /gaon-|같은 제목의 다른 기존 업무|학년 행사 자료 제출|김서진|이민준/)
    assert.equal(await page.evaluate(() => window.cross.calls.some(call => call.name === 'workhub_collection_get')), false)
    await page.screenshot({ path:join(output,'followups.png') })
    await page.evaluate(() => { window.cross.justSubmitted = true })
    await item.click()
    await button('미제출 안내 작성 · 1명').waitFor()
    assert.equal(await button('미제출 안내 작성 · 2명').count(), 0)
    await safe()
  })
  await test('수합 조회에 실패해도 할 일을 남기고 다시 확인한 수합만 표시한다', async () => {
    await page.evaluate(() => { window.cross.seedReminder(); window.cross.denyCollectionList = true })
    await ask('놓친 업무 확인해줘')
    await collections.getByRole('alert').waitFor()
    assert.doesNotMatch(await collections.innerText(), /없습니다|0건/)
    await page.evaluate(() => { window.cross.denyCollectionList = false })
    await region('미제출과 지연 업무').getByRole('button', { name:'다시 확인', exact:true }).click()
    await collections.getByRole('button', { name:/미제출 3건/ }).waitFor()
    await page.setViewportSize({ width:320, height:720 })
    assert.ok(await region('미제출과 지연 업무').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await safe()
  })
  await test('미제출이 없을 때 오늘까지인 할 일 원본으로 바로 이동하고 저장하지 않는다', async () => {
    await ask('밀린 일 정리해 줘')
    await collections.getByText(/확인할 미제출·보완·검토 대기가 없습니다/).waitFor()
    await tasks.getByRole('button', { name:/오늘까지.*제출 자료 확인/ }).click()
    await page.waitForFunction(() => window.cross.calls.some(call => call.name === 'workhub_task_get'))
    await safe()
  })
  console.log('미제출·지연 후속 조치 '+passed.length+'건 통과')
} finally { await browser.close() }
