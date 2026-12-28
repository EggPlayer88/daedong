import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { collectionOrigin, eventOrigin, taskOrigin, followupDraft, verifyOrigin, originKey } =
  await loadBrowserModule("export * from '../apps/workhub/src/app/followup-draft'")
const me = { id: 'self', userId: 'u', schoolId: 'school', role: 'teacher', active: true,
  validFrom: '2026-03-01', validThrough: '2027-02-28' }
const today = '2026-12-31'
const request = { id: 'collection', schoolId: 'school', version: 1, status: 'published',
  title: '학년말 자료', dueDate: '2027-01-05', body: '제출자의 정보', attachments: ['파일'] }
const state = { requestId: request.id, version: 2, phase: 'open', dueDate: request.dueDate }
const event = { id: 'event', schoolId: 'school', version: 1, status: 'active', visibility: 'private',
  authorMemberId: me.id, title: '자료 점검', startDate: today, description: '회의 원문' }
const origin = (r = {}, s = {}, m = {}) => collectionOrigin({ ...request, ...r }, { ...state, ...s }, { ...me, ...m }, today)
const calendar = (fields = {}) => eventOrigin({ ...event, ...fields }, me, today)
const draft = (source, target) => followupDraft(source, target, me, today, 'sample').request
let count = 0
async function check(name, run) { await run(); count++; console.log('  ✓ ' + name) }

await check('공개 중인 수합 기한만 나만 보는 종일 일정 초안으로 전달한다', () => {
  const value = draft(origin(), 'calendar')
  assert.deepEqual(value.draft, { title: '학년말 자료 마감', startDate: request.dueDate, endDate: request.dueDate,
    allDay: true, startTime: '', endTime: '', description: '', location: '', visibility: 'private',
    audience: { all: false, groups: [], includeMemberIds: ['self'], excludeMemberIds: [] } })
  assert.equal(value.origin, 'collection')
  assert.equal(followupDraft(origin({title: '가'.repeat(100)}), 'calendar', me, today, 'sample').clipped, true)
  assert.equal(followupDraft(origin(), 'calendar', me, today, 'sample').clipped, false)
  assert.equal(draft(origin({title: '제출 마감'}), 'calendar').draft.title, '제출 마감')
  assert.equal(Array.from(draft(origin({title: '가'.repeat(100)}), 'calendar').draft.title).length, 100)
})
await check('기한이 지났거나 마감 상태·판·기한이 맞지 않는 수합을 건너뛴다', () => {
  for (const day of ['2026-12-30', '2027-02-29', '2027-00-31', '']) {
    assert.equal(origin({ dueDate: day }, { dueDate: day }), undefined)
  }
  for (const change of [{ version: 0 }, { status: 'draft' }, { title: '\n' }, { schoolId: 'other' }])
    assert.equal(origin(change), undefined)
  for (const change of [{ phase: 'closed' }, { version: 0 }, { dueDate: today }, { requestId: 'other' }])
    assert.equal(origin({}, change), undefined)
  assert.equal(origin({}, {}, { validThrough: '2026-12-30' }), undefined)
})
await check('내 할 일에는 원문·대상·파일을 옮기지 않고 지난 일정의 기한만 비운다', () => {
  assert.deepEqual(draft(origin(), 'tasks').input, { title: request.title, dueDate: request.dueDate, notes: '' })
  assert.deepEqual(draft(calendar(), 'tasks').input, { title: event.title, dueDate: today, notes: '' })
  assert.equal(draft(calendar({ startDate: '2026-12-30' }), 'tasks').input.dueDate, '')
  assert.throws(() => draft(calendar(), 'calendar'))
})
await check('취소한 일정이나 접근할 수 없는 일정은 연결하지 않는다', () => {
  for (const change of [{ status: 'cancelled' }, { authorMemberId: 'other' }, { schoolId: 'other' }, { startDate: '잘못된 날짜' }])
    assert.equal(calendar(change), undefined)
})
await check('화면의 기한·제목과 판을 다시 확인하고 소속 만료 시에는 조회하지 않는다', async () => {
  const readers = {
    collections: { detail: async () => ({ request }) }, operations: { get: async () => state },
    calendar: { get: async () => event },
  }
  assert.equal(await verifyOrigin(origin(), me, today, readers), true)
  assert.equal(await verifyOrigin(calendar(), me, today, readers), true)
  for (const change of [{ title: '다른 제목' }, { day: today }, { operationVersion: 3 }, { version: 2 }, { id: 'other' }])
    assert.equal(await verifyOrigin({ ...origin(), ...change }, me, today, readers), false)
  assert.equal(await verifyOrigin(calendar({ version: 2 }), me, today, readers), false)
  assert.equal(await verifyOrigin(origin(), { ...me, active: false }, today, {}), false)
  assert.equal(await verifyOrigin(calendar(), { ...me, schoolId: 'other' }, today, {}), false)
  assert.ok(!originKey(origin()).includes(request.title))
})
await check('기한이 있는 나의 미완료 업무만 비공개 종일 일정으로 준비하고 메모는 전달하지 않는다', async () => {
  const task = { id: 't', version: 3, schoolId: me.schoolId, ownerMemberId: me.id, status: 'doing',
    title: '학년 회의 준비', notes: '공유하면 안 되는 메모', dueDate: '2027-01-05' }
  const item = taskOrigin(task, me, today)
  assert.deepEqual(item, { id: 't', version: 3, schoolId: me.schoolId, title: task.title, kind: 'tasks', day: task.dueDate })
  const value = draft(item, 'calendar')
  assert.equal(value.origin, 'task')
  assert.equal(value.draft.title, '학년 회의 준비 마감')
  assert.equal(value.draft.startDate, task.dueDate)
  assert.equal(value.draft.allDay, true)
  assert.equal(value.draft.visibility, 'private')
  assert.deepEqual(value.draft.audience.includeMemberIds, [me.id])
  assert.equal(value.draft.description, '')
  assert.throws(() => draft(item, 'tasks'))
  assert.ok(taskOrigin({...task, status:'waiting', dueDate:today}, me, today))
  for (const change of [{status:'done'}, {status:'cancelled'}, {status:'other'}, {ownerMemberId:'other'}, {schoolId:'other'},
    {dueDate:'2026-12-30'}, {dueDate:'2026-13-31'}, {dueDate:''}, {version:0}]) {
    assert.equal(taskOrigin({...task,...change}, me, today), undefined)
  }
  const verify = change => verifyOrigin(item, me, today, {tasks: {get: async (mid, id) => {
    assert.deepEqual([mid,id], [me.id,task.id]); return {...task, ...change}
  }}})
  assert.equal(await verify({}), true)
  for (const change of [{id:'different'}, {version:4}, {dueDate:today}, {status:'done'}, {ownerMemberId:'other'}, {title:'교체'}])
    assert.equal(await verify(change), false)
})
console.log('업무 연결 초안 ' + count + '건 통과')
