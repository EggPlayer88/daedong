import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const {
  captureWorkflowPlanOrigin: capture, recordWorkflowPlanResult: record,
  recordedWorkspacePlanTarget: target, recordedCalendarPlanTarget: calendarTarget,
} = await loadBrowserModule("export * from '../apps/workhub/src/assistant/plan-workflow-results.ts'")

const scope = 'school/member/user', date = '2026-12-22', stepId = 'step-1'
const base = { scope, key: 'first', recordedAt: '2026-12-22T01:02:03.000Z' }
const compose = { kind: 'compose', id: 'draft-id' }
const delivery = { threadId: 'thread-id', messageId: 'message-id', sequence: 1 }
const message = { ...base, kind: 'message', action: 'start', composeId: compose.id, deliveries: [delivery] }
const reply = { ...base, key: 'reply', kind: 'message', action: 'reply', deliveries: [{ ...delivery, messageId: 'reply-id', sequence: 2 }] }
const collection = { ...base, kind: 'collection', action: 'create', composeId: compose.id,
  requestId: 'collection-id', resourceId: 'collection-id', resourceVersion: 1 }
const published = { ...collection, key: 'publish', action: 'publish', resourceVersion: 2, composeId: undefined }
const submitted = { ...published, key: 'submit', action: 'submit', resourceId: 'submission-id', resourceVersion: 7 }
const messages = { kind: 'messageDraft' }, collections = { kind: 'collectionDraft' }
function plan(command) {
  return { scope, selectedId: stepId, plan: { kind: 'plan', basisDate: date, prompt: '복합 요청',
    steps: [{ id: stepId, label: '업무', prompt: '업무 요청', command }] } }
}
function received(command, results) {
  return { ...plan(command), outcomes: { [stepId]: { kind: 'recorded', results } } }
}
function fromDraft(command, results) {
  const initial = plan(command), origin = capture(initial, '업무 요청', scope, date, compose)
  return results.reduce((state, result) => record(state, origin, result, scope, date), initial)
}
function test(name, run) { run(); console.log('  ✓ ' + name) }

test('발송과 답장 뒤 같은 대화만 다시 열고 내용이나 수신자 정보는 전달하지 않는다', () => {
  const state = fromDraft(messages, [{ ...message, body: '시험 본문', recipients: ['교사'] }, reply])
  const snapshot = structuredClone(state)
  assert.deepEqual(target(state, stepId, scope),
    { kind: 'message', id: delivery.threadId, title: '답장 전송 · 1개 대화 접수', description: '', meta: '' })
  assert.deepEqual(state, snapshot)
  assert.equal(calendarTarget(state, stepId, scope), undefined)
})
test('여러 대화에 개별 발송한 뒤 하나에만 답장해도 임의로 열지 않는다', () => {
  const multiple = { ...message, deliveries: [delivery, { ...delivery, threadId: 'other', messageId: 'other' }] }
  const state = fromDraft(messages, [multiple, reply])
  assert.equal(state.outcomes[stepId].results.length, 2)
  assert.equal(target(state, stepId, scope), undefined)
})
test('수합 초안 저장과 공개 후에도 같은 요청을 열며 제출본 번호·판으로 바꾸지 않는다', () => {
  const state = fromDraft(collections, [collection])
  assert.deepEqual(target(state, stepId, scope),
    { kind: 'collection', id: collection.requestId, title: '수합 초안 저장 · 아직 미공개', description: '', meta: '' })
  const complete = fromDraft(collections, [collection, published, submitted])
  assert.deepEqual(target(complete, stepId, scope),
    { kind: 'collection', id: collection.requestId, title: '최종 제출 접수', description: '', meta: '' })
})
test('검색·목록에서 시작한 답장과 제출도 원본 번호가 확실할 때만 연다', () => {
  const search = { kind: 'search', query: '자료', kinds: ['message'] }
  assert.equal(target(received(search, [reply]), stepId, scope).id, delivery.threadId)
  assert.equal(target(received(search, [submitted]), stepId, scope), undefined)
  assert.equal(target(received({ kind: 'navigate', page: 'collections' }, [submitted]), stepId, scope).id, collection.requestId)
})
test('다른 학교·소속·단계의 결과와 섞인 접수는 재조회하지 않는다', () => {
  const state = received(messages, [message])
  assert.equal(target(state, 'step-2', scope), undefined)
  assert.equal(target(state, stepId, 'other/member/user'), undefined)
  for (const wrong of [{ ...message, scope: 'school/other/user' }, { ...message, recordedAt: 'bad' },
    { ...message, deliveries: [{ ...delivery, threadId: 'other' }] }, { ...message, key: reply.key }]) {
    assert.equal(target(received(messages, [wrong, reply]), stepId, scope), undefined)
  }
  assert.equal(target(received(collections, [collection, { ...submitted, requestId: 'other' }]), stepId, scope), undefined)
})
test('화면 열기와 작성 출처가 없는 단계는 접수로 추정하지 않는다', () => {
  for (const outcome of [undefined, { kind: 'opened' }, { kind: 'confirmed' }, { kind: 'recorded', results: [] }]) {
    assert.equal(target({ ...plan(messages), outcomes: { [stepId]: outcome } }, stepId, scope), undefined)
  }
  for (const raw of [null, { ...message, composeId: undefined }, { ...reply, composeId: compose.id }]) {
    assert.equal(target(received(messages, [raw]), stepId, scope), undefined)
  }
  assert.equal(target(received(collections, [{ ...published, composeId: compose.id }]), stepId, scope), undefined)
})
test('손상된 번호나 수합 원본이 다른 초안은 열지 않는다', () => {
  for (const wrong of [{ threadId: 'a/b' }, { messageId: 'bad id' }, { sequence: 0 }]) {
    assert.equal(target(received(messages, [{ ...message, deliveries: [{ ...delivery, ...wrong }] }]), stepId, scope), undefined)
  }
  for (const wrong of [{ requestId: 'a/b', resourceId: 'a/b' }, { resourceId: 'other' }, { resourceVersion: 0 }]) {
    assert.equal(target(received(collections, [{ ...collection, ...wrong }]), stepId, scope), undefined)
  }
})
test('일정은 기존 재조회와 똑같이 마지막 접수의 원본과 판을 유지한다', () => {
  const event = { ...base, kind: 'calendar', action: 'cancel', eventId: 'event-id', eventVersion: 4 }
  const state = received({ kind: 'navigate', page: 'calendar' }, [event])
  assert.deepEqual(target(state, stepId, scope),
    { kind: 'calendar', id: event.eventId, title: '일정 취소', description: '', meta: '', version: 4 })
  assert.deepEqual(target(state, stepId, scope), calendarTarget(state, stepId, scope))
})
