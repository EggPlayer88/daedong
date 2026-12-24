import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { render } = await loadBrowserModule(`
  import React from 'react'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { CalendarPanel } from '../apps/workhub/src/calendar/CalendarPanel.tsx'
  import { fixtureData } from '../apps/workhub/src/preview/fixtures.ts'
  const deny = () => { throw Error('화면을 그릴 때는 요청을 실행하지 않는다') }
  export function render(props = {}) {
    const { memberships, basisDate } = fixtureData
    const { active, ...options } = props
    const member = { ...memberships[0], active: active ?? true }
    return renderToStaticMarkup(<CalendarPanel member={member} members={memberships} schoolName="합성 학교"
      page="home" date={basisDate} revision={0} onPageChange={deny} adapter={{ list: deny, get: deny, save: deny }}
      onOpenAssistant={deny} onOpenDaily={deny} {...options} />)
  }
`)

const welcome = render()
assert.ok(welcome.includes('aria-label="AI 비서에게 부탁하기"'))
assert.ok(welcome.includes('aria-label="업무 바로 보기"'))
for (const label of ['오늘 브리핑', '미리 준비할 일']) assert.equal(welcome.split(label).length, 2)
console.log('  ✓ 활성 교사의 홈에는 입력란과 두 조회가 한 번씩만 나타나고 자동 실행되지 않는다')

for (const options of [{ page: 'calendar' }, { active: false }, { onOpenAssistant: null }]) {
  const html = render(options)
  assert.ok(!html.includes('aria-label="업무 바로 보기"'))
  assert.ok(!html.includes('aria-label="AI 비서에게 부탁하기"'))
}
console.log('  ✓ 일반 일정·비활성 소속·비서 미연결에는 홈 바로가기를 표시하지 않는다')

for (const onOpenDaily of [undefined, null, [], 'overview']) {
  const html = render({ onOpenDaily })
  assert.ok(html.includes('aria-label="AI 비서에게 부탁하기"'))
  assert.ok(!html.includes('aria-label="업무 바로 보기"'))
}
console.log('  ✓ 바로가기 연결이 없거나 잘못되어도 기존 질문 입력은 유지한다')
