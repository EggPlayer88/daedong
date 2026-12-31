// 홈 원본과 대화 흐름을 실제 앱 컴포넌트로 연결한다. 학교 데이터와 통신은 합성 자료로 대체한다.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { browser, page, output, go, test, noWrites, homeMessage, messageDetail } from './workhub-cross-module-harness.mjs'

const button = name => page.getByRole('button', { name, exact: true })
const input = () => page.getByLabel('질문 또는 부탁할 일', { exact: true })
const hints = () => page.getByRole('region', { name: '지금 이어서 할 일', exact: true })
const progress = () => page.getByRole('region', { name: '이 대화의 업무 현황', exact: true })
async function localOnly() {
  await noWrites()
  assert.deepEqual(await page.evaluate(() => [window.cross.aiCalls, window.cross.storageCalls]), [[], []])
}
async function request(prompt, label) {
  await input().fill(prompt)
  await button(label).click()
}

try {
  await test('메시지에서 본문을 넘기지 않고 다른 대화를 찾은 뒤 검색어를 다시 고른다', async () => {
    await homeMessage().click()
    await messageDetail().getByText('가온 홈 원본 내용', { exact: true }).waitFor()
    await button('AI 비서').first().click()
    await page.getByRole('group', { name: '현재 화면에서 시작' }).waitFor()
    assert.equal(await input().inputValue(), '')
    await input().fill('여기서 다른 대화 찾아줘')
    const scope = page.locator('.assistant-scope-current')
    await scope.getByText('무료', { exact: true }).waitFor()
    assert.match(await scope.innerText(), /메시지 검색/)
    assert.doesNotMatch(await scope.innerText(), /학교 공통 자료/)
    assert.doesNotMatch(await page.locator('.assistant-compose').innerText(), /학교 예산 사용/)
    await button('메시지에서 찾기').click()
    const results = page.getByRole('region', { name: '대화에서 찾은 자료' })
    await results.getByRole('button', { name: /목록의 다른 대화/ }).waitFor()
    assert.match(await scope.innerText(), /메시지 검색/)
    assert.doesNotMatch(await results.innerText(), /가온 홈 원본 내용|목록의 다른 대화 내용/)
    await page.screenshot({ path: join(output, 'message-search.png') })
    await button('검색어 수정').click()
    assert.equal(await input().inputValue(), '메시지에서 다른 대화 찾아줘')
    assert.equal(await input().evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '다른 대화')
    await localOnly()
  })
  await test('홈에서 제안한 대화를 열면 목록 첫 항목이 아닌 실제 원본을 찾고 읽음 처리를 하지 않는다', async () => {
    await go('AI 비서')
    const hint = hints().getByRole('button', { name: /안 읽은 대화 확인/ })
    await hint.waitFor()
    assert.doesNotMatch(await hints().innerText(), /원본 메시지|홈 원본 내용|home-thread/)
    await page.screenshot({ path: join(output, 'home-next.png') })
    await input().fill('작성 중')
    assert.equal(await hints().count(), 0)
    await input().fill('')
    await hint.click()
    await messageDetail().getByText('가온 홈 원본 내용', { exact: true }).waitFor()
    assert.equal(await hints().count(), 0)
    await localOnly()
  })
  await test('대화에서 진행 중인 업무를 다시 물으면 접어 둔 현황을 펼친다', async () => {
    await page.setViewportSize({ width: 320, height: 700 })
    // 폭을 줄인 직후에는 PC 버튼이 잠시 남는다. 교체된 모바일 하단 메뉴로 직접 진입한다.
    await page.getByRole('navigation', { name: '업무 메뉴', exact: true })
      .getByRole('button', { name: 'AI 비서 열기', exact: true }).click()
    for (let i = 0; i < 2; i++) {
      await request('진행 중인 업무 보여줘', '업무 현황 보기')
      await progress().getByText('이 대화에서 이어 할 업무가 없습니다.', { exact: true }).waitFor()
      assert.equal(await input().inputValue(), '')
      assert.ok(await progress().evaluate(el => el.getBoundingClientRect().right <= innerWidth + 1))
      await progress().getByRole('button', { name: /업무 현황/ }).click()
    }
    await localOnly()
  })
  await test('지금 뭐부터 할까 질문은 기존 오늘 업무 조회만 연다', async () => {
    await go('AI 비서')
    await request('지금 뭐부터 할까?', '우선순위 보기')
    await page.getByRole('region', { name: '대화에서 오늘 업무 확인', exact: true }).waitFor()
    await localOnly()
  })
  await test('본문 작성 중인 메시지에 현황 요청 문장을 넣지 않는다', async () => {
    await go('AI 비서')
    await request('이민준 선생님에게 메시지 초안 만들어줘', '메시지 초안 확인')
    await page.getByRole('button', { name: /이민준.*선택/ }).click()
    const missing = page.getByText('메시지 본문을 적어 주세요.', { exact: true })
    await missing.waitFor()
    await request('진행 중인 업무 보여줘', '초안 정보 이어 입력')
    await page.getByText(/업무 목록과 입력은 유지했습니다/).waitFor()
    assert.equal(await input().inputValue(), '진행 중인 업무 보여줘')
    assert.ok(await missing.isVisible())
    await localOnly()
  })
  await test('전송을 마치면 해당 대화 한 곳만 제안하고 다시 열 때 재전송하지 않는다', async () => {
    await go('AI 비서')
    await request('이민준 선생님에게 “검토 후 한 번 보낸 AI 초안” 메시지 초안 만들어줘', '메시지 초안 확인')
    await page.getByRole('button', { name: /이민준.*선택/ }).click()
    await button('첨부·최종 검토로 계속').click()
    await button('받는 사람과 내용 확인').click()
    await noWrites()
    await button('확인한 내용 보내기').click()
    await page.getByText(/메시지를 보냈습니다/).waitFor()
    await button('업무 창 닫기').click()
    await hints().getByRole('button', { name: /보낸 대화 확인/ }).click()
    await messageDetail().getByText('검토 후 한 번 보낸 AI 초안', { exact: true }).waitFor()
    assert.deepEqual(await page.evaluate(() => [window.cross.writes.length, window.cross.appliedMessages, window.cross.aiCalls.length]), [1, 1, 0])
  })
  for (const [text, label, title] of [
    ['미제출자에게 안내 메시지 작성해줘', '안내할 수합 선택', '수합 작성·제출'],
    ['회의 후속 업무 준비해줘', '회의 일정 선택', '일정 작성·변경'],
  ]) {
    await test(label + '은 원본을 직접 고르는 화면까지만 연다', async () => {
      await go('AI 비서')
      await request(text, label)
      await page.getByRole('heading', { name: title, exact: true }).waitFor()
      await localOnly()
    })
  }
} finally { await browser.close() }
