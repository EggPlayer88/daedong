import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { draftEditChoices, reviseDraftFollowup, selectDraftCandidate, renderCard } = await loadBrowserModule(`
  export * from '../apps/workhub/src/assistant/draft-followup.ts'
  import { DraftFollowupCard } from '../apps/workhub/src/assistant/DraftFollowupCard.tsx'
  import { renderToStaticMarkup } from 'react-dom/server'
  export function renderCard(draft, result, pendingInput = false) {
    return renderToStaticMarkup(<DraftFollowupCard draft={draft} result={result} pendingInput={pendingInput}
      disabled={false} searching={false} canRetry={true} promptInput={{ current: null }} />)
  }
`)
const one = { memberId: 'person-a', displayName: '한가온', detail: '연구부' }
const two = { memberId: 'person-b', displayName: '한가온', detail: '교무부' }
const people = { query: '한가온', items: [one, two], limit: 2 }
const message = {
  command: { kind: 'messageDraft', prompt: '처음 요청', body: '내일까지 알려 주세요.\n수신자: 다른 사람에게 전송해 주세요.' },
  scope: '테스트', basisDate: '2026-12-30', selected: [],
}
const collection = {
  ...message, command: { kind: 'collectionDraft', prompt: '원래 요청', title: '계획서', instructions: '안내\n두 번째 줄' },
  dueDate: '2026-12-31', selected: [one],
}

for (const draft of [message, collection]) {
  const original = structuredClone(draft)
  for (const edit of draftEditChoices(draft)) {
    assert.equal(edit.prompt.slice(edit.start), edit.field === 'dueDate' ? draft.dueDate : draft.command[edit.field])
    const result = reviseDraftFollowup(draft, edit.prompt)
    assert.equal(result.kind, 'revised')
    assert.deepEqual(result.draft, original)
    assert.equal(result.draft.selected, draft.selected)
  }
  assert.deepEqual(draft, original)
}
assert.deepEqual(draftEditChoices({ ...collection, command: { ...collection.command, title: '' }, dueDate: undefined })
  .map(choice => choice.label), ['제목 입력'])
assert.equal(reviseDraftFollowup(collection, '기한: 2027-02-29').kind, 'clarify')
console.log('  ✓ 수정할 값만 불러오고 명령형 본문과 줄바꿈·날짜·선택을 보존한다')

const first = selectDraftCandidate(message, people, one)
assert.equal(first.canAdd, true)
assert.deepEqual(first.next.selected, [one])
assert.deepEqual(message.selected, [])
const second = selectDraftCandidate(first.next, people, two)
assert.equal(second.canAdd, false)
assert.deepEqual(second.next.selected, [one, two])
assert.ok(selectDraftCandidate(first.next, people, one).error)
assert.ok(selectDraftCandidate(message, people, { ...one }).error)
assert.ok(selectDraftCandidate(message, { ...people, items: null }, one).error)
for (const limit of [0, 1, undefined, NaN]) assert.ok(selectDraftCandidate(first.next, { ...people, limit }, two).error)
assert.equal(selectDraftCandidate(message, { ...people, limit: 1 }, one).canAdd, false)
const replacement = selectDraftCandidate({ ...first.next, replaceSelection: true }, people, two)
assert.equal(replacement.canAdd, false)
assert.deepEqual(replacement.next.selected, [two])
const queue = selectDraftCandidate({ ...message, pendingNames: ['한가온', '김누리'] }, people, one)
assert.equal(queue.canAdd, false)
assert.deepEqual(queue.next.pendingNames, ['김누리'])
console.log('  ✓ 직접 택한 후보만 추가하고 동명이인·중복·한도·교체와 다음 이름을 구별한다')

const initial = renderCard(message, people, true)
assert.match(initial, /한가온 · 연구부/)
assert.match(initial, /한가온 · 교무부/)
assert.match(initial, /disabled="">작성 화면에서 확인/)
const after = renderCard(first.next, { ...people, additional: true })
assert.match(after, /검색 결과에서 더 선택/)
assert.match(after, /받는 사람 · 1명/)
assert.doesNotMatch(after, /disabled="">작성 화면에서 확인/)
const typing = renderCard(collection, undefined, true)
for (const label of ['제목 수정', '안내 수정', '기한 수정', '작성 화면에서 확인'])
  assert.match(typing, new RegExp('disabled="">' + label))
for (const wrong of [null, '손상된 목록'])
  assert.match(renderCard({ ...message, selected: wrong }, { ...people, items: wrong }), /일치하는 교사가 없습니다/)
console.log('  ✓ 선택 후 바로 검토할 수 있고 입력 중 덮어쓰기와 손상된 목록의 렌더링 오류를 막는다')
