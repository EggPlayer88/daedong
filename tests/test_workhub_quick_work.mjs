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
console.log('  ✓ 단순한 개인 할 일의 제목과 기한을 제안하고 불명확한 시간과 날짜는 기존 입력을 유지한다')

for (const time of ['오전 9시', '오후 세 시 반', '14:05', '15시 10분']) {
  const text = '내일 ' + time + '까지 자료 확인을 할 일로 추가해줘'
  assert.deepEqual(input(text), { title:'자료 확인', dueDate:'2026-12-25', notes:'요청 시각 · ' + time + '까지 (알림 없음)' }, text)
}
assert.deepEqual(input('할 일 추가: 자료 확인, 기한: 내일 오후 3시, 메모: 연구부  연락.'),
  { title:'자료 확인', dueDate:'2026-12-25', notes:'요청 시각 · 오후 3시까지 (알림 없음)\n연구부  연락.' })
assert.deepEqual(input('할 일 추가: 공문 정리\n메모: 12월 30일 수요일\n오후 2시 회의용'),
  { title:'공문 정리', dueDate:'', notes:'12월 30일 수요일\n오후 2시 회의용' })
assert.deepEqual(input('할 일 추가: 계획서 작성, 메모: 메일 확인, 기한: 12월 25일 금요일까지'),
  { title:'계획서 작성', dueDate:'2026-12-25', notes:'메일 확인' })
assert.deepEqual(input('오늘까지 목록 작성 메모: 1학년부터 할 일로 추가해줘'),
  { title:'목록 작성', dueDate:'2026-12-24', notes:'1학년부터' })
assert.deepEqual(input('할 일 추가: 연수 결과 작성, 기한은 내일 오후 네 시, 메모는 교무실에 사본 제출'),
  { title:'연수 결과 작성', dueDate:'2026-12-25', notes:'요청 시각 · 오후 네 시까지 (알림 없음)\n교무실에 사본 제출' })
console.log('  ✓ 명시한 시각만 알림 없는 메모에 남기고 본문의 줄바꿈과 숫자·날짜를 보존한다')
for (const prompt of [
  '내일 세 시까지 자료 확인 할 일로 추가해줘', '내일 오후 13시까지 자료 확인 할 일로 추가해줘',
  '내일 24:00까지 준비 할 일로 추가해줘', '내일 오전 9시부터 오후 3시까지 확인 할 일로 추가해줘',
  '내일 14:60까지 정리 할 일로 추가해줘', '오후 3시까지 확인 할 일로 추가해줘',
  '내일 오후 세 시쯤까지 자료 정리 할 일로 추가해줘', '오늘부터 내일 오후 세 시까지 자료 확인 할 일로 추가해줘',
  '할 일 추가: 자료 정리, 기한: 2월 30일 오후 3시', '할 일 추가: 내일 자료 정리, 기한: 내일',
  '할 일 추가: 일지 제출, 기한: 12월 25일 토요일', '할 일 추가: 일지 제출, 기한: 12월 22일 오후 두 시',
  '할 일 추가: 메모: 교무실 확인', '할 일 추가: 자료 정리, 메모: 공문 확인, 메모: 문의',
  '할 일 추가: 자료 정리, 메모:', '할 일 추가: 수업, 기한: 까지, 메모: 확인',
  '할 일 추가: “자료 정리 메모: 이 문구 그대로”', '할 일 추가: 자료 정리, 기한: 확인 내일',
  '할 일 추가: 자료 확인, 기한은 내일 ~15:30', '할 일 추가: 내일 15시부터 16시까지 연수 확인',
]) assert.equal(input(prompt), undefined, prompt)
console.log('  ✓ 모호하거나 잘못된 시각과 메모·기한 중복은 무료 검토 후보로 보내지 않는다')
