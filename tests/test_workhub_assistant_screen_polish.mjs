import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { list, daily, event, upcomingWork } = await loadBrowserModule(`
  import { renderToStaticMarkup as render } from 'react-dom/server'
  import { UpcomingWork, UpcomingList } from '../apps/workhub/src/assistant/UpcomingWork'
  import { MissedWork } from '../apps/workhub/src/assistant/MissedWork'
  import { RepeatWork } from '../apps/workhub/src/assistant/RepeatWork'
  import { EventChecklist } from '../apps/workhub/src/assistant/EventChecklist'
  export { upcomingWork } from '../apps/workhub/src/assistant/upcoming-work'
  export const list = (result, initialKind) => render(<UpcomingList result={result} initialKind={initialKind} />)
  export const daily = (props) => [UpcomingWork, RepeatWork, MissedWork].map(Panel=>render(<Panel {...props} />))
  export const event = kit => render(<EventChecklist kit={kit} />)
`)

const date = '2026-12-27'
const member = { id: 'member', userId: 'account', schoolId: 'school', active: true,
  validFrom: '2026-03-01', validThrough: '2027-02-28' }
const unexpected = () => assert.fail('화면 표시 중 업무 실행')
const adapter = { list: unexpected, get: unexpected }
const loading = daily({ member, date, members:[member], taskAdapter:adapter, calendarAdapter:adapter, locked:true,
  sources:{ tasks:adapter, collections:adapter, server:adapter, operations:adapter, focus:'due' } })
for (const [i, html] of loading.entries()) {
  assert.match(html, /aria-busy="true"/)
  assert.match(html, /role="status"/)
  assert.match(html, /disabled=""[^>]*>다시 확인/)
  assert.doesNotMatch(html, /건이 없습니다|0건|0개/)
  assert.ok(html.includes(['할 일과 일정을 확인하는 중', '목록 확인 중', '수합 현황 확인 중'][i]))
}
console.log('  ✓ 미리 준비·지난 업무·수합은 조회 중과 0건을 구분하고 잠금 시 재시도하지 않는다')

const task = { kind:'task', day:date, daysLeft:0, reason:'내 할 일 마감', action:'확인',
  item:{ id:'task-source', title:'자료 취합' } }
const calendar = { ...task, kind:'calendar', reason:'내 학년 일정', item:{ id:'calendar-source', title:'겨울 연수' } }
for (const [kind, other, empty] of [['calendar', task, '14일 안에 시작할 관련 일정이 없습니다.'],
  ['task', calendar, '14일 안에 마감할 할 일이 없습니다.']]) {
  const html = list({ items:[other], unavailable:[] }, kind)
  assert.match(html, /업무 종류/)
  assert.match(html, />전체/)
  assert.ok(html.includes(empty))
  assert.ok(!html.includes(other.item.title))
}
const onlyTask = list({ items:[calendar,task], unavailable:[] }, 'task')
assert.match(onlyTask, /자료 취합/)
assert.doesNotMatch(onlyTask, /겨울 연수|task-source|calendar-source/)
console.log('  ✓ 대화에서 고른 종류가 0건이어도 전체 필터를 남기고 다른 업무를 섞지 않는다')

for (const raw of [null, '잘못된 목록']) {
  const result = upcomingWork({ member, members:[member], date }, [], raw)
  const html = list(result, 'calendar')
  assert.match(html, /일정 미확인/)
  assert.doesNotMatch(html, /관련 일정이 없습니다|일정<b> 0/)
}
const incomplete = event({ options:[], disabled:true, preview:{}, batch:{ selection:[], items:[],
  data:{ count:1, rows:[], incomplete:true } }, retry:unexpected })
assert.match(incomplete, /일부 원본을 확인하지 못해/)
assert.match(incomplete, /원본 다시 확인/)
assert.doesNotMatch(incomplete, /현재 적용할 항목을 찾지 못했습니다|안내 메시지 확인|수합 초안 확인/)
console.log('  ✓ 잘못된 일정 또는 일부만 읽은 규정에서 빈 목록과 초안 생성을 표시하지 않는다')
