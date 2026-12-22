import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { allowedMessageWork, locateMessage, messageWorkSource, createSupabaseMessagingServer, render } =
  await loadBrowserModule(`
    import { renderToStaticMarkup } from 'react-dom/server'
    import { MessageList } from '../apps/workhub/src/messaging/MessageList'
    export { allowedMessageWork, locateMessage, messageWorkSource } from '../apps/workhub/src/messaging/message-work'
    export { createSupabaseMessagingServer } from '../apps/workhub/src/messaging/supabase-messaging'
    export const render = model => renderToStaticMarkup(<MessageList model={model} />)
  `)

const createdAt = '2026-12-02T09:00:00+09:00'
const member = { id: 'self', userId: 'user', schoolId: 'school', name: '본인', active: true, role: 'teacher',
  validFrom: '2026-03-01', validThrough: '2027-02-28', departmentIds: [], gradeIds: [], subjectIds: [] }
function message(sequence, threadId = 'thread') {
  return { id: threadId + '-' + sequence, schoolId: 'school', threadId, sequence, createdAt,
    senderMemberId: 'peer', senderName: '합성 교사', body: '합성 본문 ' + sequence,
    attachments: [{ id: 'file', name: '첨부.hwpx', bytes: 12, sha256: 'a'.repeat(64), profile: 'hwpx_basic_v1' }] }
}
function page(id, cursor) {
  const end = Number(cursor ?? 9)
  return {
    thread: { id, schoolId: 'school', title: '합성 대화', kind: 'direct', version: 1,
      latestSequence: 9, readSequence: 1, unreadCount: 8, updatedAt: createdAt, canSend: true,
      participants: ['self', 'peer'].map(memberId => ({ memberId, schoolId: 'school', name: memberId, department: '', version: 1 })) },
    items: [end - 2, end - 1, end].map(sequence => message(sequence, id)),
    nextCursor: end > 3 ? String(end - 3) : null,
  }
}

// 합성 응답도 실제 서버 어댑터의 계정·소속·대화 검사를 거친다. 읽음 등 쓰기 호출은 허용하지 않는다.
function fixture(prepare = () => {}) {
  const actor = { ...member }, calls = []
  const server = createSupabaseMessagingServer({
    info: () => ({ memberships: [actor], schools: [{ id: actor.schoolId }], basisDate: '2026-12-02' }),
    getIdentity: async () => ({ userId: actor.userId, approved: true }),
    async rpcVerified(name, { p_member_id, p_thread_id, p_before_cursor }) {
      calls.push([name, p_member_id, p_thread_id, p_before_cursor])
      assert.equal(name, 'workhub_message_get')
      const data = page(p_thread_id, p_before_cursor)
      await prepare(data, p_before_cursor)
      return { contractVersion: 1, ok: true, memberId: member.id, schoolId: member.schoolId, userId: member.userId, data }
    },
  })
  return { actor, calls, locate: (id, thread = 'thread') =>
    locateMessage(id, cursor => server.messages(member.id, thread, cursor)) }
}

let count = 0
async function check(label, run) {
  await run()
  count++
  console.log('  ✓ ' + label)
}
await check('업무 선택은 허용된 세 종류만 한 번씩 표시하고 누락·깨진 목록에서는 닫힌다', () => {
  for (const bad of [undefined, null, {}, 'tasks', ['students', 'messages']]) assert.deepEqual(allowedMessageWork(bad), [])
  assert.deepEqual(allowedMessageWork(['tasks', 'tasks', 'students']), [{ destination: 'tasks', label: '내 할 일' }])
  assert.deepEqual(allowedMessageWork(['collections', 'tasks', 'calendar']).map(item => item.label), ['일정', '내 할 일', '자료 수합'])
})
await check('선택한 원문의 본문·식별 정보만 복사하고 발신자·첨부·추가 속성은 제외한다', () => {
  const original = { ...message(4), recipients: ['peer'], extra: '추가 속성' }
  const source = messageWorkSource(original)
  assert.deepEqual(source, { id: 'thread-4', schoolId: 'school', threadId: 'thread', sequence: 4, createdAt, body: '합성 본문 4' })
  source.body = '편집한 초안'
  assert.equal(original.body, '합성 본문 4')
})
await check('원문이 있는 쪽에서 조회를 멈추고 이전 쪽 위치와 읽음 순번을 유지한다', async () => {
  const f = fixture()
  const result = await f.locate('thread-5')
  assert.deepEqual(f.calls, [null, '6'].map(cursor => ['workhub_message_get', 'self', 'thread', cursor]))
  assert.deepEqual(result.items.map(item => item.sequence), [4, 5, 6, 7, 8, 9])
  assert.equal(result.nextCursor, '3')
  assert.equal(result.thread.readSequence, 1)
  const oldest = await fixture().locate('thread-1')
  assert.equal(oldest.items.length, 9)
  assert.equal(oldest.nextCursor, null)
})
await check('잘못된 식별자는 조회 전에 거절하고 누락된 원문을 최신 글로 대체하지 않는다', async () => {
  const f = fixture()
  await assert.rejects(f.locate('bad id'), { code: 'NOT_FOUND' })
  assert.equal(f.calls.length, 0)
  await assert.rejects(f.locate('thread-0'), { code: 'NOT_FOUND' })
  assert.deepEqual(f.calls.map(call => call.at(-1)), [null, '6', '3'])
})
await check('다른 학교·대화·발신자 또는 참여자에서 빠진 소속은 이전 쪽이라도 거절한다', async () => {
  for (const modify of [
    data => { data.thread.schoolId = 'else' },
    data => { data.thread.participants[0].memberId = 'else' },
    data => { data.items[1].schoolId = 'else' },
    data => { data.items[1].threadId = 'else' },
    data => { data.items[1].senderMemberId = 'else' },
    data => { data.items[1].attachments = null },
  ]) {
    const f = fixture((data, cursor) => { if (cursor) modify(data) })
    await assert.rejects(f.locate('thread-5'), { code: 'INVALID_RESPONSE' })
  }
})
await check('반복 커서와 겹친 순번·중복 메시지·변경된 대화 판을 한 원본으로 합치지 않는다', async () => {
  for (const modify of [
    data => { data.nextCursor = '6' },
    data => { data.items[2].sequence = 7 },
    data => { data.items[0].id = 'thread-9' },
    data => { data.thread.version++ },
  ]) {
    const f = fixture((data, cursor) => { if (cursor) modify(data) })
    await assert.rejects(f.locate('thread-5'), { code: 'INVALID_RESPONSE' })
  }
})
await check('동시 조회 중 다른 대화가 먼저 열리고 소속이 바뀌면 늦은 원문과 후속 조회를 버린다', async () => {
  let pause, release
  const started = new Promise(resolve => { pause = resolve })
  const pending = new Promise(resolve => { release = resolve })
  const f = fixture((data, cursor) => {
    if (data.thread.id === 'thread' && cursor === '6') { pause(); return pending }
  })
  const late = f.locate('thread-1')
  await Promise.race([started, late.then(() => assert.fail('이전 쪽을 확인하지 않고 조회가 끝났습니다.'))])
  try {
    const other = await f.locate('other-9', 'other')
    assert.deepEqual(other.items.map(item => item.id), ['other-7', 'other-8', 'other-9'])
    f.actor.schoolId = 'other-school'
  } finally { release() }
  await assert.rejects(late, { code: 'CANCELLED' })
  assert.deepEqual(f.calls.map(call => call.slice(2)), [['thread', null], ['thread', '6'], ['other', null]])
})
await check('원문 한 건만 초점 대상으로 표시하고 첨부만 있는 글·잠긴 화면·권한 없음은 연결을 막는다', () => {
  const model = { member, messages: [message(4), { ...message(5), body: ' ' }, message(6)], highlightedMessageId: 'thread-4',
    workChoices: allowedMessageWork(['calendar']), workBlocked: false, busy: false, startWork: () => assert.fail('렌더 중 연결') }
  const rows = render(model).match(/<li\b.*?<\/li>/gs)
  assert.equal(rows.length, 3)
  assert.equal(rows.filter(row => row.includes('aria-current="true"')).length, 1)
  assert.match(rows[0], /aria-current="true".*tabindex="-1".*원본 메시지.*합성 본문 4/is)
  assert.doesNotMatch(rows[1], /업무로 연결/)
  for (const row of [rows[0], rows[2]]) {
    assert.match(row, /aria-expanded="false"/)
    assert.doesNotMatch(row, /messaging-work-toggle[^>]*disabled=/)
  }
  assert.equal((render({ ...model, workBlocked: true }).match(/messaging-work-toggle[^>]*disabled=""/g) ?? []).length, 2)
  assert.doesNotMatch(render({ ...model, workChoices: [] }), /업무로 연결/)
})
console.log(`메시지 업무 연결 원본 ${count}건 통과`)
