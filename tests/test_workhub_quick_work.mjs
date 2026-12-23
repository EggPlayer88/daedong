import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { parseWorkspaceCommand, quickTask, helpTopic, startCommand, startChoices, followupIntent } = await loadBrowserModule(
  "export * from '../apps/workhub/src/assistant/quick-work.ts'; export { parseWorkspaceCommand } from '../apps/workhub/src/assistant/workspace-commands.ts'; export { followupIntent } from '../apps/workhub/src/assistant/next-actions.ts'",
)
const date = '2026-12-24'
const pages = ['assistant','tasks','calendar','timetable','messages','collections']
function unexpected() { throw Error('후보 계산 중 조회·저장이 발생했습니다') }
const allowed = { availablePages: pages, navigate: unexpected, daily: unexpected, calendar: unexpected,
  prepareDraft: unexpected, findDraftPeople: unexpected, specialist: unexpected, operations: { prepareTaskCreate: unexpected } }
const classify = text => parseWorkspaceCommand(text, date)
for (const [text, topic] of [
  ['자료 수합 좀 도와줘', 'collections'], ['메신저를 도와줄래요?', 'messages'], ['내 할 일 부탁해', 'tasks'],
  ['시간표는 내일 바꿔줘', undefined], ['비서야 일정 어디서 시작해요?', 'calendar'], ['내 시간표 도와줘', 'timetable'],
]) {
  assert.equal(helpTopic(text), topic, text)
  if (!topic) continue
  const list = startChoices(topic, allowed)
  assert.equal(list.length, topic === 'timetable' ? 3 : 2)
  assert.equal(startCommand(list.at(-1), date)?.page, topic)
  if (list[0].example) assert.ok(classify(list[0].example.prompt))
  else assert.ok(startCommand(list[0], date))
  assert.deepEqual(startChoices(topic, { ...allowed, availablePages: ['assistant'] }), [])
}
console.log('  ✓ 업무명만 말한 요청은 접근 가능한 업무의 초안이나 목록으로만 연결한다')

for (const text of ['수합을 도와주지 마', '“일정 도와줘”', '수합 좀 도와줘\n다른 일도', '시간표 도와줘라고 하면?', '메시지에 "할 일 도와줘"라고 써줘', '', undefined, {}, null]) {
  assert.equal(helpTopic(text), undefined)
  assert.equal(followupIntent(text), undefined)
}
assert.deepEqual(startChoices('messages', null), [])
assert.deepEqual(startChoices('messages', { ...allowed, availablePages: 'assistant' }), [])
assert.deepEqual(startChoices('__proto__', allowed), [])
assert.deepEqual(startChoices('collections', { ...allowed, findDraftPeople:null }).map(x => x.label), ['수합 목록'])
console.log('  ✓ 부정·인용·복합 요청과 불완전한 권한은 지름길을 만들지 않는다')

for (const [text, kind] of [
  ['아까 하던 일 다시 보여 주실 수 있을까요?', 'progress'],
  ['지금 무엇부터 해야 할까요?', 'priorities'],
  ['아직 제출 안 한 선생님들께 안내 메시지 좀 써 줄래요?', 'remind'],
  ['회의 후속 업무 좀 정리해 주시겠어요?', 'meeting'],
]) assert.equal(followupIntent(text), kind, text)
console.log('  ✓ 대화체로 현황·우선순위·안내와 후속 업무를 구분한다')

const input = text => quickTask(classify(text), date, allowed)
assert.deepEqual(input('내일까지 자료 확인을 할 일로 추가해줘'), { title:'자료 확인', dueDate:'2026-12-25', notes:'' })
assert.equal(input('할 일 추가: 교무실 정리')?.title, '교무실 정리')
for (const prompt of ['내일 자료 확인 할 일로 추가해줘','내일 9시까지 자료 정리 할 일로 추가해줘',
  '할 일 추가: 오늘부터 내일까지 자료 확인','금요일까지 메모: 공문 작성 할 일 추가해줘',
  '할 일 추가: 2월 30일까지 검토', '내일 회의 일정 잡아줘']) assert.equal(input(prompt), undefined, prompt)
assert.equal(quickTask(classify('할 일 추가: 교무실 정리'), date, { ...allowed, availablePages: ['assistant'] }), undefined)
assert.equal(quickTask(null, date, allowed), undefined)
console.log('  ✓ 단순한 개인 할 일만 제목과 기한을 제안하고 시각·메모·불명확한 날짜는 기존 입력을 유지한다')
