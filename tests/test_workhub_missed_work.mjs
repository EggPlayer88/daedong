import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { checkCollections, taskFollowups, parseWorkspaceCommand, unavailableWorkspaceCommand, render } =
  await loadBrowserModule(`
    import { renderToStaticMarkup } from 'react-dom/server'
    import { MissedWork } from '../apps/workhub/src/assistant/MissedWork'
    export * from '../apps/workhub/src/assistant/missed-work'
    export * from '../apps/workhub/src/assistant/workspace-commands'
    export * from '../apps/workhub/src/assistant/workspace-availability'
    export const render = props => renderToStaticMarkup(<MissedWork {...props}/>)
  `)
const date = '2026-12-23', dueDate = '2026-12-22'
const member = { id:'me', userId:'demo', schoolId:'school', active:true, validFrom:'2026-03-01', validThrough:'2027-02-28' }
const command = { kind:'daily', view:'followups', date }
for (const prompt of ['미제출·지연 업무 보여줘', '내가 맡은 수합 현황 알려줘', '놓친 업무 확인해줘',
  '혹시 누락된 업무 좀 알려주실 수 있을까요?', '기한이 지난 할 일 찾아줘', '보완할 자료 있어?',
  '수합 미제출 현황 보여줘', '밀린 일 정리해 줘']) {
  assert.deepEqual(parseWorkspaceCommand(prompt, date), command, prompt)
}
for (const prompt of ['미제출 안내 작성해줘', '내가 맡은 수합 현황 보지 마', '미제출 업무 확인되면 알려줘',
  '“놓친 업무 확인해줘”', '업무 현황 보여줘', '놓친 업무 확인해주고 메시지 보내줘']) {
  assert.notEqual(parseWorkspaceCommand(prompt, date)?.view, 'followups', prompt)
}
const unexpected = () => assert.fail('조회 전 실행 금지')
const pages = ['assistant','tasks','collections']
for (const availablePages of [null, {}, 'collections', ...pages.map(page => pages.filter(id => id !== page))])
  assert.ok(unavailableWorkspaceCommand(command, { availablePages, daily:unexpected }))
assert.equal(unavailableWorkspaceCommand(command, { availablePages:pages, daily:unexpected }), undefined)
assert.match(render({ sources:{ server:{ list:unexpected }, operations:{ get:unexpected } }, taskAdapter:{ list:unexpected },
  member, date, locked:true }), /disabled=""[^>]*>다시 확인/)
console.log('  ✓ 미제출·지연 조회만 골라내고 홈 없는 교사도 기존 수합·할 일 권한으로 확인한다')

const task = { id:'task', schoolId:member.schoolId, ownerMemberId:member.id, version:2, dueDate,
  status:'todo', title:'채점 확인', notes:'개인 메모' }
const tasks = [task, { ...task, id:'done', status:'done' }, { ...task, id:'cancel', status:'cancelled' },
  { ...task, id:'now', dueDate:date }, { ...task, id:'none', dueDate:'' },
  { ...task, id:'wait', dueDate:'2026-12-25', status:'waiting' }, { ...task, id:'later', dueDate:'2026-12-25' }]
const personal = taskFollowups(tasks, member, date)
assert.deepEqual(personal.map(item => item.reason), ['기한 지남','오늘까지','대기 중','기한 미정'])
assert.doesNotMatch(JSON.stringify(personal), /개인 메모/)
for (const raw of [null, {}, [...tasks, task], [{ ...task, ownerMemberId:'other' }]])
  assert.throws(() => taskFollowups(raw, member, date))
console.log('  ✓ 기한이 빠진 일·대기·지연과 정상 예정·취소·완료를 구분하고 개인 메모는 남기지 않는다')

const request = { id:'event', schoolId:member.schoolId, managerMemberId:member.id, version:2, dueDate, title:'체험학습',
  instructions:'행사 원문', status:'published', publishedAt:'2026-12-01T10:00:00Z', reviewMode:'required', reviewerMemberId:'other',
  textLabel:'참가 여부', textRequired:true, numberLabel:'', numberRequired:false,
  units:['me','a','a','b','c'].map((responsibleMemberId, i) => ({ label:'시험 학급 '+i, responsibleMemberId, contributorMemberIds:[] })) }
const state = { requestId:request.id, version:3, phase:'open', dueDate, canManage:true,
  totals:{ total:5, missing:3, changesRequested:1, submitted:1, accepted:0 },
  units:request.units.map((u,i) => ({ id:'unit-'+i, label:u.label, responsibleMemberId:u.responsibleMemberId,
    version:1, state:['missing','missing','missing','changes_requested','submitted'][i] })) }
const source = (items=[request], get=async()=>state, nextCursor=null) => ({ canMessage:true, server:{list:async()=>({items,nextCursor})}, operations:{get} })
const live = () => true
const result = await checkCollections(source(), member, date, live)
assert.equal(result.items[0].next,'안내 대상 확인 · 1명')
assert.equal(result.items[0].status,'미제출 3건 · 보완 1건 · 검토 대기 1건')
assert.equal(result.items[0].late,true)
assert.doesNotMatch(JSON.stringify(result), /시험 학급|행사 원문|unit-|responsibleMemberId/)
const hidden = await checkCollections({ ...source(), canMessage:false }, member, date, live)
assert.doesNotMatch(hidden.items[0].next, /안내 대상/)
const participant = await checkCollections(source([{ ...request, managerMemberId:'other' }],
  async()=>({ ...state, canManage:false, units:[] })), member,date,live)
assert.equal(participant.items[0].role,'참여')
assert.doesNotMatch(participant.items[0].next, /안내 대상/)
console.log('  ✓ 제출 단위와 안내 인원을 구분하고 본인·중복을 제외하며 참여자에게 담당자 안내를 표시하지 않는다')

const cases = [
  { ...state, phase:'archived' }, { ...state, phase:'closed' },
  { ...state, canManage:false, units:[] }, { ...state, requestId:'wrong' },
  { ...state, totals:null }, { ...state, dueDate:date },
]
const mixed = await checkCollections(source(cases.map((_,i)=>({ ...request,id:'c'+i })), async (_,id) => {
  const i = Number(id.slice(1))
  return { ...cases[i], requestId:i===3 ? 'wrong' : id }
}),member,date,live)
assert.equal(mixed.failed,4)
assert.equal(mixed.items.length,1)
assert.equal(mixed.items[0].late,false)
assert.equal(mixed.items[0].status,'마감됨 · 보완 1건 · 검토 대기 1건')
await assert.rejects(checkCollections(source([{ ...request, schoolId:'other' }]),member,date,live))
await assert.rejects(checkCollections(source(),{ ...member,active:false },date,live))
assert.equal(await checkCollections(source(),member,date,()=>false),undefined)
console.log('  ✓ 수합 상태 불일치·접근 상실·부분 실패를 0건으로 다루지 않고 마감 뒤 보완을 지연 처리하지 않는다')

const items = Array.from({length:8},(_,i)=>({...request,id:'work'+i}))
const calls = []
const service = source(items,async (_,id)=>{calls.push(id); return {...state, requestId:id}},'cursor')
const partial = await checkCollections(service, member,date,live)
assert.equal(calls.length,6)
assert.equal(partial.queue.length,2)
assert.doesNotMatch(JSON.stringify(partial), /시험 학급|행사 원문/)
const rest = await checkCollections(service, member,date,live,partial)
assert.equal(rest.items.length,8)
assert.equal(new Set(calls).size,8)
await assert.rejects(checkCollections(service,member,date,live,rest))
let current=true
const previous = await checkCollections(source(items, async (_,id) => {current=false; return {...state,requestId:id}}),member,date,()=>current)
assert.equal(previous,undefined)
console.log('  ✓ 긴 목록은 나눠서 읽고 반복 커서와 이전 소속에서 늦게 도착한 응답을 거부한다')
