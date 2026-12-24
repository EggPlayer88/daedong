// 홈의 빈 입력에서 직접 조회하고, 직접 작성한 문장은 종전의 비서 검토 단계를 거친다.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { browser, noWrites, output, page, passed, test } from './workhub-cross-module-harness.mjs'

const shortcuts = page.getByRole('group', { name: '업무 바로 보기', exact: true })
const button = name => shortcuts.getByRole('button', { name, exact: true })
const question = page.getByLabel('AI 비서에게 부탁하기', { exact: true })
async function safe() {
  await noWrites()
  assert.deepEqual(await page.evaluate(() => [window.cross.aiCalls, window.cross.storageCalls]), [[], []])
}
try {
  await test('빈 홈에서 오늘 브리핑을 한 번 눌러 유료 요청 없이 먼저 볼 일을 연다', async () => {
    const summary = button('오늘 브리핑')
    await summary.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('region', { name: '먼저 볼 일', exact: true }).waitFor()
    await safe()
  })

  await test('모바일에서 미리 준비할 일을 한 번 눌러 2주 내 할 일과 학년 일정을 확인한다', async () => {
    await page.evaluate(() => window.cross.seedUpcoming())
    await page.setViewportSize({ width: 390, height: 844 })
    await button('미리 준비할 일').click()
    const upcoming = page.getByRole('region', { name: '미리 준비할 일', exact: true })
    await upcoming.getByRole('button', { name: /체험학습 안전 점검/ }).waitFor()
    await upcoming.getByRole('button', { name: /2학년 현장체험학습/ }).waitFor()
    await page.screenshot({ path: join(output, 'home-upcoming.png') })
    await safe()
  })

  await test('홈에 입력한 문장은 바로가기로 덮지 않고, 지우면 다시 두 조회를 제공한다', async () => {
    await question.fill('내일 일정')
    assert.equal(await shortcuts.count(), 0)
    assert.equal(await question.inputValue(), '내일 일정')
    await page.getByRole('button', { name: '홈 질문 지우기', exact: true }).click()
    await shortcuts.waitFor()
    assert.equal(await question.inputValue(), '')
    assert.equal(await shortcuts.getByRole('button').count(), 2)
    await safe()
  })

  await test('검토할 질문을 남겨 둔 채 비서를 닫으면 바로가기로 진행 중인 대화를 덮지 않는다', async () => {
    const prompt = page.getByLabel('질문 또는 부탁할 일', { exact: true })
    await question.fill('내일 급식 알려줘')
    await question.press('Enter')
    await page.getByRole('button', { name: '확인하기', exact: true }).waitFor()
    assert.equal(await prompt.inputValue(), '내일 급식 알려줘')
    await page.getByRole('button', { name: 'AI 비서 닫기', exact: true }).click()
    assert.equal(await question.inputValue(), '')
    assert.equal(await shortcuts.count(), 0)
    await page.getByRole('button', { name: 'AI에게 부탁하기', exact: true }).click()
    await prompt.waitFor()
    assert.equal(await prompt.inputValue(), '내일 급식 알려줘')
    await safe()
  })

  await test('320px 큰 글씨와 어두운 화면에서도 홈의 두 버튼을 읽고 누를 수 있다', async () => {
    for (const [width, theme] of [[320, 'dark'], [390, 'warm'], [1280, 'light']]) {
      await page.setViewportSize({ width, height: 844 })
      await page.locator('.ws-shell').evaluate((el, value) => {
        el.dataset.theme = value
        el.dataset.textSize = 'large'
      }, theme)
      await page.evaluate(() => document.fonts.ready)
      for (const label of ['오늘 브리핑', '미리 준비할 일']) {
        const trigger = button(label)
        assert.ok(await trigger.evaluate(el => el.getBoundingClientRect().height >= 44 &&
          el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth + 1))
      }
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      if (width === 320) await page.screenshot({ path: join(output, 'home-dark-large.png') })
    }
    await safe()
  })
  console.log('홈에서 업무 조회 ' + passed.length + '건 통과')
} finally { await browser.close() }
