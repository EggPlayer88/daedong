import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { dailyBriefing } = await loadBrowserModule("export * from '../apps/workhub/src/assistant/daily-briefing.ts'")
const date = '2026-12-23'
const member = { id: 'me', schoolId: 'school', active: true, validFrom: '2026-03-01', validThrough: '2027-02-28' }
const task = { id: 'task', schoolId: member.schoolId, ownerMemberId: member.id, status: 'todo', title: '평가자료 준비',
  dueDate: date, version: 4, notes: '개인 메모 본문' }
const item = { id: 'home', kind: 'message', title: '출장 관련 안내', sourceId: 'm', priority: 'urgent', dueDate: null }
const overview = { counts: { message: 1 }, items: [item], unavailable: [] }
const event = { id: 'event', schoolId: member.schoolId, version: 2, title: '업무 협의', authorMemberId: 'other',
  visibility: 'school', status: 'scheduled', audience: { all: true, excludeMemberIds: [] },
  startDate: date, endDate: date, startTime: '09:30', endTime: '10:00', allDay: false, description: '민감한 회의 본문' }
const lesson = { lessonId: 'lesson', title: '수학', groupNames: ['1학년 3반'], state: 'scheduled',
  startDate: date, endDate: date, startTime: '09:00', endTime: '09:45', teacherNames: ['개인 담당자'] }

function list({ clock = '08:55', home, tasks, events, lessons, who = member } = {}) {
  return dailyBriefing(who, date, Date.parse(date + 'T' + clock + ':00+09:00'), home, tasks, events, lessons)
}
function keys(values) { return list(values).map(entry => entry.key) }

const collision = list({ tasks:[task], events:[event], lessons:[lesson], home:overview })
assert.deepEqual(collision.map(entry => entry.reason), ['시간 겹침','시간 겹침','긴급'])
assert.deepEqual(collision[0].target, { kind:'lesson', lessonId:'lesson', date })
assert.deepEqual(collision[1].target, { kind:'calendar', item:{ id:'event', version:2, title:'업무 협의' } })
assert.equal(collision[2].target.item.sourceId, 'm')
assert.doesNotMatch(JSON.stringify(collision), /개인 담당자|민감한 회의 본문|개인 메모 본문|09:00|09:45/)
console.log('  ✓ 겹치는 수업·일정을 한 쌍으로 제시하고 미리보기 대상에 본문·교사 이름을 담지 않는다')

const adjacent = { ...event, startTime:'09:45' }
assert.deepEqual(list({ lessons:[lesson], events:[adjacent] }).map(a=>a.reason), ['다음 수업','09:45 시작'])
assert.deepEqual(list({ clock:'09:15', lessons:[lesson], events:[adjacent] }).map(a=>a.reason), ['진행 중','09:45 시작'])
assert.deepEqual(list({ clock:'09:45', lessons:[lesson], events:[event] }).map(a=>a.reason), ['진행 중'])
assert.deepEqual(keys({ clock:'10:00', lessons:[lesson], events:[event] }), [])
assert.deepEqual(keys({ lessons:[{ ...lesson, state:'performed' },{ ...lesson, state:'cancelled' },
  { ...lesson, startDate:'2026-12-22' }], events:[{ ...event, status:'cancelled' }] }), [])
console.log('  ✓ 서울 시각에 맞춰 진행·종료를 구분하고 연속 시간, 실시 완료·취소·다른 날짜는 겹침으로 세지 않는다')

const spanning = { ...event, startDate:'2026-12-22', startTime:'15:30', endTime:'09:01' }
assert.equal(dailyBriefing(member, date, Date.parse('2026-12-22T12:00:00Z'), null, null, [spanning])[0].reason, '여러 날 일정')
assert.equal(list({ events:[spanning], lessons:[lesson] }).filter(a=>a.conflict).length, 2)
assert.equal(list({ events:[{ ...spanning, endTime:'09:00' }], lessons:[lesson] }).some(a=>a.conflict), false)
assert.equal(list({ events:[{ ...event, allDay:true }], lessons:[lesson] }).some(a=>a.conflict), false)
assert.equal(list({ events:[event, { ...event, id:'overlap' }] }).filter(a=>a.conflict).length, 2)
console.log('  ✓ 여러 날 일정의 오늘 구간만 비교하며 종일 일정은 충돌로 보지 않는다')

const overdue = { ...task, id:'overdue', dueDate:'2026-12-21', title:'학급 자료' }
const later = { ...task, id:'later', dueDate:'2026-12-24' }
const tasks = Object.freeze([task, later, { ...task, id:'done', status:'done' }, overdue])
const top = list({ tasks, home:overview })
assert.deepEqual(top.map(a=>a.reason), ['긴급','기한 지남','오늘 마감'])
assert.deepEqual(top[2].target, { kind:'task', item:{ id:'task', version:4, title:'평가자료 준비' } })
assert.deepEqual(keys({ tasks, home:null }), ['task:overdue','task:task','task:later'])
assert.deepEqual(keys({ tasks:[{ ...task, status:'cancelled' },{ ...task, status:'done' }] }), [])
console.log('  ✓ 긴급·기한 지남·오늘 마감 순으로 세 건까지 선정하며 한 자료를 못 읽어도 나머지는 유지한다')

const request = { ...item, kind:'collection', sourceId:'one' }
assert.deepEqual(keys({ home:{ items:[request, { ...request, kind:'supplement' }], counts:{ collection:1,supplement:1 }, unavailable:[] } }), ['collection:one'])
assert.deepEqual(keys({ home:{ ...overview, unavailable:['message'] } }), [])
assert.deepEqual(keys({ home:{ ...overview, counts:{ message:0 } } }), [])
assert.deepEqual(keys({ home:{}, tasks:[null], events:[null], lessons:[null] }), [])
console.log('  ✓ 같은 수합 원본은 한 번만 올리고 미확인·빈 값·잘못된 응답을 숨긴다')

assert.deepEqual(keys({ tasks:[{ ...task, ownerMemberId:'other' },{ ...task, schoolId:'other' }],
  events:[{ ...event, visibility:'private' },{ ...event, schoolId:'other' },
    { ...event, audience:{ all:true, excludeMemberIds:[member.id] } }] }), [])
assert.deepEqual(keys({ home:overview, tasks:[task], events:[event], lessons:[lesson], who:{ ...member, active:false } }), [])
console.log('  ✓ 종료된 소속, 다른 사람의 할 일과 비공개·대상 외 일정은 우선순위에 포함되지 않는다')
