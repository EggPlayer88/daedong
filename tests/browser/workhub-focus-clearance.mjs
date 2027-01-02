// 합성 교사로 비서 수합 초안부터 원본 작성기까지 이동한다. 고정 영역 아래에 숨은 초점도 검사한다.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { browser, page, output, test, passed, noWrites, go } from './workhub-cross-module-harness.mjs'

const button = name => page.getByRole('button', { name, exact: true })
const prompt = page.getByLabel('질문 또는 부탁할 일', { exact: true })
const title = '학교폭력예방교육및생활지도실천결과'.repeat(3) + ' 보고서'

async function focused(control, label) {
  await control.and(page.locator(':focus')).waitFor()
  assert.ok(await control.evaluate(async el => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const root = el.getRootNode()
    const rect = el.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    return rect.left >= 0 && rect.right <= innerWidth && rect.height >= 44 &&
      [rect.top + 1, rect.bottom - 1].every(y => el.contains(root.elementFromPoint(x, y)))
  }), label + ' 위아래가 고정 메뉴에 가리지 않아야 한다')
}

try {
  // 640×360은 1280×720 창에서 200% 확대 시 콘텐츠가 차지하는 공간이다.
  for (const [width, height, theme] of [[320, 360, 'dark'], [390, 440, 'light'], [640, 360, 'warm']]) {
    await test(width + 'px 큰 글씨에서 수합 대상과 선택 설정을 키보드로 확인한다', async () => {
      await page.setViewportSize({ width, height })
      await page.locator('.ws-shell').evaluate((el, value) => {
        el.dataset.textSize = 'large'
        el.dataset.theme = value
      }, theme)
      await button('AI에게 부탁하기').click()
      await prompt.fill('내일까지 이민준 선생님에게서 ' + title + '를 모아 주세요')
      await button('수합 초안 확인').click()
      await page.getByRole('button', { name: /이민준.*선택/ }).click()
      const card = page.getByRole('region', { name: '작성 중인 수합', exact: true })
      const review = button('첨부·최종 검토로 계속')
      await review.waitFor()
      await page.evaluate(() => document.fonts.ready)
      assert.ok(await card.getByText(title, { exact: true }).evaluate(el =>
        el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth + 1))
      await review.press('Shift+Tab')
      await focused(card.getByRole('button', { name: /이민준.*선택 해제/ }), '제출 대상 선택 해제')
      if (width === 320) await page.screenshot({ path: join(output, 'teacher-selection.png') })
      await page.keyboard.press('Tab')
      await focused(review, '최종 검토')
      await page.keyboard.press('Enter')

      const form = page.getByRole('form', { name: '수합 초안 작성', exact: true })
      assert.equal(await form.getByLabel('수합 제목', { exact: true }).inputValue(), title)
      await form.getByText('제출 대상 변경', { exact: true }).click()
      const add = form.getByRole('button', { name: '공동 제출 단위 추가', exact: true })
      // 화면 중간으로 건너뛰지 않고 펼친 대상 목록을 지나 아래 설정으로 내려간다.
      for (let i = 0; i < 12 && !(await add.evaluate(el => el.matches(':focus'))); i++) {
        await page.keyboard.press('Tab')
      }
      await focused(add, '공동 제출 단위 추가')
      // 대상 다음에 배치된 안내란도 고정 메뉴에 가리지 않고 키보드로 편집할 수 있어야 한다.
      await page.keyboard.press('Tab')
      const instructions = form.getByLabel('안내 내용', { exact: true })
      await focused(instructions, '안내 내용')
      const original = await instructions.inputValue()
      await page.keyboard.press('Control+End')
      await page.keyboard.insertText('12월 제출')
      await page.keyboard.press('Tab')
      await focused(form.locator('summary').filter({ hasText: '제출 후 검토' }), '제출 후 검토')
      await page.keyboard.press('Shift+Tab')
      await focused(instructions, '안내 내용으로 복귀')
      await page.keyboard.press('Tab')
      for (const label of ['제출 후 검토', '함께 받을 답변']) {
        await focused(form.locator('summary').filter({ hasText: label }), label)
        await page.keyboard.press('Tab')
      }
      await focused(form.getByRole('button', { name: '수합 초안 저장', exact: true }), '초안 저장')
      assert.equal(await instructions.inputValue(), original + '12월 제출')
      if (width === 390) await page.screenshot({ path: join(output, 'collection-options.png') })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await noWrites()
      assert.deepEqual(await page.evaluate(() => [window.cross.aiCalls, window.cross.storageCalls]), [[], []])
    })
  }
  await test('좁은 일정 원본에서 AI 준비와 목록 복귀를 모두 키보드로 확인한다', async () => {
    await page.setViewportSize({ width: 320, height: 620 })
    await page.locator('.ws-shell').evaluate(el => { el.dataset.textSize = 'large' })
    await page.evaluate(() => window.cross.seedUpcoming())
    await button('미리 준비할 일').click()
    const event = page.locator('.upcoming-source').filter({ hasText: '2학년 현장체험학습' })
    await event.click()
    const detail = page.locator('dialog.detail-dialog')
    const prepare = detail.getByRole('button', { name: 'AI로 할 일과 수합 준비', exact: true })
    await prepare.waitFor()
    await page.evaluate(() => document.fonts.ready)
    await detail.getByRole('button', { name: '일정 상세 닫기' }).press('Tab')
    await page.keyboard.press('Tab')
    await focused(prepare, 'AI로 할 일과 수합 준비')
    await page.screenshot({ path: join(output, 'event-preparation.png') })
    for (const name of ['내 할 일 고르기', '수합 고르기']) {
      await page.keyboard.press('Tab')
      await focused(detail.getByRole('button', { name, exact: true }), name)
    }
    await page.keyboard.press('Tab')
    await focused(detail.getByRole('button', { name: '미리 준비할 일로 돌아가기' }), '목록 복귀')
    await page.keyboard.press('Enter')
    await event.waitFor()
    await noWrites()
    assert.deepEqual(await page.evaluate(() => [window.cross.aiCalls, window.cross.storageCalls]), [[], []])
  })
  await test('공통 제목과 작업 버튼은 큰 글씨로도 한 번만 보이고 빈 문서함은 선택을 요구하지 않는다', async () => {
    await page.setViewportSize({ width: 320, height: 630 })
    const shell = page.locator('.ws-shell')
    await shell.evaluate(el => { el.dataset.textSize = 'large'; el.dataset.theme = 'dark' })
    for (const [label, target] of [
      ['문서함', '새 문서 작성'], ['학교 자료', '파일에서 자료 가져오기'],
      ['협업 요청', '새 협업 요청'], ['수업과 학생', '자료 새로 확인']
    ]) {
      await go(label)
      await button(target).waitFor()
      const main = shell.locator('.ws-content > main')
      await main.getByRole('heading', { level: 1, name: label, exact: true }).waitFor()
      assert.equal(await main.evaluate((el, title) => [...el.querySelectorAll('h1,h2')].filter(h =>
        h.textContent.trim() === title && h.getBoundingClientRect().width > 1 &&
        h.parentElement.getBoundingClientRect().width > 1).length, label), 1, label)
      assert.ok(await button(target).evaluate(el => {
        const rect = el.getBoundingClientRect()
        return rect.left >= 0 && rect.right <= innerWidth + 1 && rect.height >= 44
      }), target)
      assert.ok(await main.evaluate(el => el.scrollWidth <= el.clientWidth + 1), label)
      if (label === '문서함') {
        await main.getByText('조건에 맞는 문서가 없습니다.').waitFor()
        assert.equal(await main.getByText('문서를 선택하세요').count(), 0)
        await button('질문형 수합 양식').click()
        assert.ok((await main.getByRole('heading', {name:'질문으로 채우는 HWPX'}).boundingBox()).width > 30)
      }
    }
    await noWrites()
    assert.deepEqual(await page.evaluate(() => [window.cross.aiCalls, window.cross.storageCalls]), [[], []])
  })
  console.log('고정 영역과 키보드 초점 검사 ' + passed.length + '건 통과')
} finally { await browser.close() }
