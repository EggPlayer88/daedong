import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { missingReminder, matchesReminder, reminderText, reminderPeople, render } = await loadBrowserModule(
  "export * from '../apps/workhub/src/collections/missing-reminder';" +
  "import { CollectionReminder } from '../apps/workhub/src/collections/CollectionReminder';" +
  "import { renderToStaticMarkup } from 'react-dom/server';" +
  "export const render = p => renderToStaticMarkup(<CollectionReminder {...p} />);"
)
const member = { id: 'owner', userId: 'u', schoolId: 'school', active: true, validFrom: '2026-03-01', validThrough: '2027-02-28' }
const date = '2026-12-17'
const request = { id: 'r', title: '학년 행사 계획', schoolId: member.schoolId, managerMemberId: member.id,
  status: 'published', dueDate: '2026-12-22', version: 7 }
const state = {
  phase: 'open', canManage: true, version: 4, requestId: 'r', dueDate: request.dueDate,
  totals: { total: 7, missing: 4, submitted: 1, changesRequested: 1, accepted: 1 },
  units: ['a','b','a','owner','c','d','e'].map((id, i) => ({ id: 'unit' + i, version: 1, label: '학급 ' + i,
    responsibleMemberId: id, state: ['missing','missing','missing','missing','submitted','changes_requested','accepted'][i] }))
}
const person = id => ({ memberId: id, schoolId: member.schoolId, name: '김교사', department: '연구부', version: 2 })
const get = (change = {}, actor = member, original = request) => missingReminder(original, { ...state, ...change }, actor, date)
const source = get()
assert.deepEqual(source.units.map(u => u.memberId), ['a','b','a'])
assert.equal(source.version, state.version)
assert.equal(matchesReminder(source, member, date, ['a','b'], state), true)
console.log('  ✓ 미제출 책임자만 연결하고 본인·제출·보완·검토 완료를 제외한다')
const offered = { member, state, date, request, bridge: {}, disabled: false }
assert.match(render(offered), /미제출 안내 작성 · 2명/)
for (const badState of [null, undefined, '잘못된 입력', { ...state, units: null },
  { ...state, canManage: false, units: [] }, { ...state, totals: { ...state.totals, total: 1 } },
  { ...state, phase: 'closed' }, { ...state, phase: 'archived' }]) {
  assert.equal(render({ ...offered, state: badState }), '')
}
for (const bad of [{ ...member, schoolId: 'other' }, { ...member, id: 'other' }, { ...member, active: false }])
  assert.equal(get({}, bad), undefined)
for (const patch of [{ id: 'other' }, { status: 'draft' }, { dueDate: '2026-06-01' }])
  assert.equal(get({}, member, { ...request, ...patch }), undefined)
console.log('  ✓ 권한·접수 상태와 요청 원본을 확인할 수 없는 경우 안내 작성 버튼을 숨긴다')
for (const patch of [{ version: 5 }, { dueDate: '2026-12-23' }, { requestId: 'other' }, { phase: 'closed' },
  { canManage: false, units: [] }, { units: null },
  { units: state.units.map((u,i) => i ? u : { ...u, version: 2 }) },
  { units: state.units.map((u,i) => i ? u : { ...u, responsibleMemberId: 'b' }) },
  { units: state.units.map((u,i) => i ? u : { ...u, state: 'submitted' }), totals: { ...state.totals, submitted: 2, missing: 3 } }])
  assert.equal(matchesReminder(source, member, date, ['a','b'], { ...state, ...patch }), false)
for (const ids of [[], ['a'], ['c','b'], ['a','a'], ['a','owner']])
  assert.equal(matchesReminder(source, member, date, ids, state), false)
const one = { ...source, units: source.units.filter(unit => unit.memberId === 'a') }
assert.equal(matchesReminder(one, member, date, ['a'], state), true)
assert.equal(matchesReminder(one, member, date, ['a'], { ...state, units: state.units.map((u,i) => i === 1 ? { ...u, version: 5 } : u) }), true)
assert.equal(matchesReminder(one, { ...member, schoolId: 'other' }, date, ['a'], state), false)
console.log('  ✓ 확인 후 기한·제출·대상·권한이 변경되면 묶음 전체를 막고 다른 대상의 변경은 독립적으로 처리한다')
const page = (ids, nextCursor = null) => ({ items: ids.map(person), nextCursor })
const server = {
  readiness: async () => ({ available: true, limits: { recipients: 10 } }),
  recipients: async (id, query, cursor) => cursor ? page(['b']) : page(['c','a'],'next'),
}
const lookup = options => reminderPeople({ ...server, ...options }, member, source, () => true)
const found = await lookup()
assert.deepEqual(found.matched.map(p => p.memberId), ['a','b'])
assert.equal(found.missing, 0)
assert.equal(found.limit, 10)
assert.equal((await lookup({ recipients: async () => page(['a'], 'repeated') })).missing, 1)
assert.equal(await lookup({ readiness: async () => ({ available: false }) }), undefined)
assert.equal(await lookup({ recipients: async () => ({ items: [{...person('a'),schoolId:'other'}] }) }), undefined)
assert.equal(await reminderPeople(server, member, source, () => false), undefined)
console.log('  ✓ 수신자 목록 다음 쪽까지 조회해 동명이인을 소속으로 구분하고 받을 수 없는 사람을 대체하지 않는다')
assert.match(reminderText(request.title, request.dueDate, date), /학년 행사 계획.*\n2026-12-22까지/)
assert.match(reminderText(request.title, request.dueDate, '2026-12-23'), /지났습니다/)
assert.doesNotMatch(reminderText(request.title, request.dueDate, date), /학급|김교사|owner/)
console.log('  ✓ 메시지 본문에는 수합 제목과 기한만 넣고 교사·학급·제출 상태는 넣지 않는다')
