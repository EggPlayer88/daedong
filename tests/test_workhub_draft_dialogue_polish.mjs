import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { reviseDraftFollowup, parseDraftReply, selectDraftCandidate, render } = await loadBrowserModule(`
  import { renderToStaticMarkup } from 'react-dom/server'
  import { DraftFollowupCard } from '../apps/workhub/src/assistant/DraftFollowupCard'
  export * from '../apps/workhub/src/assistant/draft-followup'
  export function render(draft, result) {
    return renderToStaticMarkup(<DraftFollowupCard draft={draft} result={result} pendingInput disabled={false}
      searching={false} promptInput={{current:null}}/>)
  }
`)
const chosen = Object.freeze([{ memberId:'old', displayName:'한가온' }])
const message = { scope:'test', basisDate:'2026-11-16', command:{kind:'messageDraft',prompt:'메시지 초안',body:'회의\n안내'}, selected:chosen }
const request = { ...message, command:{kind:'collectionDraft',prompt:'수합 초안',title:'학급 조사',instructions:'제출 안내'}, dueDate:'2026-11-18' }
for (const text of ['기한은 금요일로', '제출 기한은 금요일로 바꿔줘', '마감일은 11월 20일 금요일까지요',
  '기한: 이번 주 금요일이야', '기한은 금요일로 부탁해', '기한은 금요일로 정해줘']) {
  const result = reviseDraftFollowup(request, text)
  assert.deepEqual(result, {kind:'revised',draft:{ ...request, dueDate:'2026-11-20' }}, text)
}
assert.deepEqual(parseDraftReply(request,'모레로 바꿔 줘'),{kind:'fields', dueDate:'2026-11-18'})
for (const text of ['기한은 금요일로 바꾸지 마','기한은 내일 또는 모레로','기한은 지난주 금요일로',
  '기한은 11월 20일 목요일로','기한은 금요일 오후 5시로','기한은 내일 아니야']) {
  assert.equal(reviseDraftFollowup(request, text)?.kind,'clarify',text)
}
console.log('  ✓ 짧은 날짜 정정을 수신자 검색으로 보내지 않으며 부정·기한 충돌·시각은 다시 묻는다')

const teacher = {memberId:'two',displayName:'강하늘'}
const pending = { ...request, pendingNames:['차한별'] }
const people = Object.freeze([...chosen, teacher])
const selected = { ...request, selected: people }
for (const [reply, dueDate] of [['그 선생님들 그대로 기한만 내일로','2026-11-17'],
  ['아까 그 선생님들은 그대로 두고, 제출 기한만 다음 주 금요일로 바꿔줘','2026-11-27']]) {
  const result = reviseDraftFollowup(selected, reply)
  assert.deepEqual(result, {kind:'revised', draft:{...selected, dueDate}}, reply)
  assert.equal(result.draft.selected, people)
  assert.equal(result.draft.command, selected.command)
  for (const draft of [pending, {...request,selected:[]}, {...selected,replaceSelection:true}, message])
    assert.equal(reviseDraftFollowup(draft,reply).kind, 'clarify')
}
assert.equal(reviseDraftFollowup(selected, '그 선생님들').draft, selected)
assert.equal(reviseDraftFollowup(selected, '그 선생님들 그대로 기한만 내일로 바꾸고 공개해줘').kind,'clarify')
assert.equal(reviseDraftFollowup(selected, '그 선생님들 그대로 기한은 내일, 대상은 강하늘').kind,'clarify')
assert.equal(parseDraftReply(request, '대상은 그 선생님').kind, 'clarify')
assert.match(reviseDraftFollowup(request,'기한만 다음 주로').message, /무슨 요일/)
console.log('  ✓ 그 선생님들은 현재 직접 선택한 명단으로 한정하고 요일이 빠지면 확인한다')
for (const [draft, text] of [[message,'수신자에 강하늘 선생님도 추가'],[request,'제출 대상에 강하늘 선생님도 추가해 주실 수 있을까요?'],
  [request,'강하늘 쌤도 추가해 주세요'],[message,'받는 사람은 강하늘 선생님도'],[request,'대상에 강하늘 부장님 포함해줘']]) {
  const result = reviseDraftFollowup(draft,text)
  assert.equal(result.query, '강하늘',text)
  assert.deepEqual(result.draft.pendingNames,['강하늘'])
  assert.equal(result.draft.replaceSelection,undefined)
  assert.equal(result.draft.selected,chosen)
  const next = selectDraftCandidate(result.draft,{items:[teacher],limit:2},teacher).next
  assert.deepEqual(next.selected,[...chosen,teacher])
  assert.equal(next.command,draft.command)
}
const queue = reviseDraftFollowup(pending,'제출 대상에 강하늘 선생님, 양우주 선생님도 추가해줘').draft
assert.deepEqual(queue.pendingNames,['강하늘','양우주','차한별'])
assert.deepEqual(selectDraftCandidate(queue,{items:[teacher],limit:3},teacher).next.pendingNames,['양우주','차한별'])
assert.deepEqual(pending.pendingNames,['차한별'])
console.log('  ✓ 대상 추가와 교체를 구별하고 직접 고르기 전에는 기존 선택과 아직 확인할 교사 이름을 보존한다')

for (const text of ['대상에 전체 교사 추가해줘','대상에 전 교사 추가해줘','대상에 모든 교사도 추가해줘','대상에 강하늘 선생님 말고 양우주 선생님도 추가해줘',
  '대상에 강하늘 선생님도 추가하지 마','대상에 강하늘 선생님도 추가하고 공개해줘']) {
  assert.equal(reviseDraftFollowup(request,text)?.kind,'clarify',text)
}
const replacing = reviseDraftFollowup(message,'수신자는 강하늘 선생님으로 바꿔줘').draft
assert.equal(reviseDraftFollowup(replacing,'수신자에 양우주 선생님도 추가해줘').kind,'clarify')
const literal = reviseDraftFollowup(message,'본문: 강하늘 선생님도 추가해줘')
assert.equal(literal.draft.command.body,'강하늘 선생님도 추가해줘')
assert.equal(literal.query,undefined)
assert.equal(reviseDraftFollowup({...message,command:{...message.command,body:''}},'강하늘 선생님도 추가해줘'),null)
console.log('  ✓ 일괄 추가·부정·교체 도중의 추가를 막고 본문 안의 지시는 원문 그대로 처리한다')

const html = render({...queue,dueDate:undefined},{query:'강하늘',items:[teacher]})
assert.match(html,/다음 2명/)
assert.match(html,/aria-label="제출 기한 선택"/)
assert.doesNotMatch(html,/disabled="">내일/)
assert.match(html,/disabled="">작성 화면에서 확인/)
console.log('  ✓ 교사 후보 확인 중에도 날짜 선택은 허용하고 작성 화면 이동은 선택 뒤까지 보류한다')
