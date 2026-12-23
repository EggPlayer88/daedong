import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { homeTargets, resultTarget, followupIntent, progressFilter } = await loadBrowserModule("export * from '../apps/workhub/src/assistant/next-actions.ts'")
const date = '2026-12-24'
const pages = ['assistant', 'home', 'messages', 'collections', 'cooperation']
const data = {
  items: [
    { kind: 'message', sourceId: 'thread', title: '담당자 원문' },
    { kind: 'collection', sourceId: 'regular', dueDate: '2026-12-27' },
    { kind: 'supplement', sourceId: 'fix', dueDate: date },
    { kind: 'cooperation', sourceId: 'request', priority: 'urgent' },
  ],
  counts: { message: 1, collection: 1, supplement: 1, cooperation: 1 }, unavailable: [],
}
const results = homeTargets(data, date, pages)
assert.deepEqual(results.map(x => [x.id, x.note]), [['request', '긴급'], ['fix', '오늘 마감']])
const denied = { ...data, unavailable: ['cooperation'] }
assert.deepEqual(homeTargets(denied, date, pages).map(x => x.id), ['fix', 'thread'])
assert.doesNotMatch(JSON.stringify(homeTargets(denied, date, pages)), /담당자 원문/)
console.log('  ✓ 긴급·마감 순으로 화면별 하나씩 제안하고 제목과 본문을 복사하지 않는다')

for (const page of ['assistant', 'home']) assert.deepEqual(homeTargets(data, date, pages.filter(x => x !== page)), [])
assert.deepEqual(homeTargets({ ...data, counts: { message: 0, supplement: '1', cooperation: null } }, date, pages), [])
assert.deepEqual(homeTargets(denied, date, ['home','assistant','students']), [])
assert.deepEqual(homeTargets(data, '', pages), [])
console.log('  ✓ 확인할 수 없는 학교 자료와 허용되지 않은 메뉴는 제외한다')

const base = { scope: 's', key: 'delivery', recordedAt: '2026-12-21T10:30:00Z' }
const collection = { ...base, kind: 'collection', action: 'publish', requestId: 'a', resourceId: 'a', resourceVersion: 2 }
assert.equal(resultTarget(collection,'s','collections')?.label, '제출 현황 보기')
assert.equal(resultTarget(collection,'s','messages'), undefined)
assert.equal(resultTarget(collection,'other','collections'), undefined)
assert.equal(resultTarget({ ...collection, resourceId: 'b' },'s','collections'), undefined)
const delivery = { threadId:'t', messageId:'m', sequence:1 }
const sent = { ...base, kind:'message', action:'reply', deliveries:[delivery] }
assert.equal(resultTarget(sent,'s','messages')?.id, 't')
assert.equal(resultTarget({ ...sent, deliveries:[delivery, { ...delivery, threadId:'u', messageId:'n' }] },'s','messages'), undefined)
const event = { ...base, kind:'calendar', action:'update', eventId:'meeting', eventVersion:4 }
assert.equal(resultTarget(event,'s','calendar')?.version, 4)
assert.equal(resultTarget({ ...event, action:'cancel' },'s','calendar'), undefined)
console.log('  ✓ 결과가 확인된 원본 하나만 연결하고 다른 범위·취소·복수 전송은 제외한다')

for (const [phrase, expected] of [
  ['지금 뭐부터 할까?', 'priorities'], ['다음 업무 추천해 주세요.', 'priorities'],
  ['진행 중인 업무 보여줘', 'progress'], ['이 대화의 업무 현황', 'progress'],
  ['수합 미제출 선생님에게 안내 메시지 작성해줘', 'remind'],
  ['회의 후속 업무 준비해 주세요', 'meeting'],
  ['회의 후속 업무 준비해줘 말고 일정만 보여줘'], ['진행 중인 업무 보여줘\n내일 회의'],
  ['미제출자에게 보내지 마'], ['오늘 업무 요약해줘'], ['“지금 뭐부터 할까?” 메모 남겨줘'],
]) assert.equal(followupIntent(phrase), expected, phrase)
console.log('  ✓ 짧은 후속 요청만 분류하고 기존 업무·부정·인용·복합 요청을 가로채지 않는다')

for (const [phrase, filter] of [
  ['이 대화에서 남은 업무만 보여줘', 'remaining'], ['미완료 업무 확인해 주세요.', 'remaining'],
  ['처리한 업무 보여 주실 수 있나요?', 'done'], ['완료한 업무만 알려줘', 'done'],
  ['처리 결과 보여줘', 'all'], ['진행 상황 보여줘', 'all'],
]) {
  assert.equal(followupIntent(phrase), 'progress', phrase)
  assert.equal(progressFilter(phrase), filter, phrase)
}
for (const phrase of ['완료한 업무 지워줘', '미완료 업무 처리해줘', '“처리 결과 보여줘”', '남은 업무만 보여줘. 자료도 찾아줘']) {
  assert.equal(followupIntent(phrase), undefined, phrase)
  assert.equal(progressFilter(phrase), 'all')
}
console.log('  ✓ 대화의 남은 업무·완료한 업무·처리 결과만 구분하며 삭제나 복합 문장을 조회로 오인하지 않는다')
