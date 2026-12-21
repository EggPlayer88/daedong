import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const m = await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/exchange-inbox'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { createEditDrafts, EditDraftsProvider } from '../apps/workhub/src/app/edit-drafts'
  import { recoveryScope } from '../apps/workhub/src/app/pending-requests'
  import { TimetableExchangePanel } from '../apps/workhub/src/timetable/TimetableExchangePanel'
  export function renderChainDraft(chainIds, approval) {
    const member = { id: 'one', schoolId: 'school', userId: 'user' }, drafts = createEditDrafts()
    drafts.bind(recoveryScope(member), 'timetable-exchanges').save({
      kind: 'chain', lessonId: 'one', targetKey: '', otherLessonId: '', reason: '보관한 연쇄 사유', chainIds,
    })
    const slots = ['09','10','11','12'].map(hour => ({
      startsAt: '2099-01-05T'+hour+':00:00.000Z', endsAt: '2099-01-05T'+hour+':45:00.000Z',
    }))
    const lessons = ['one','two','three','four'].map((id,i) => ({
      id, version: 1, label: '과학', teachers: [{id,name:'교사'+i}], time: slots[i], allowedTargets: slots,
      groupNames: ['1반'], roomNames: [], state: 'scheduled', canRequest: !i,
    }))
    const view = { lessons, requests: [], canRequest: true, from: '2099-01-05', until: '2099-01-06', timeZone: 'UTC' }
    if (approval) {
      const before = lessons[0], requester = before.teachers[0]
      view.requests.push({
        id: 'exchange', kind: 'move', state: 'awaiting_approval', requester, requesterIsViewer: true,
        createdAt: '2026-01-05T00:00:00.000Z', expiresAt: slots[0].startsAt, reason: '수업 이동',
        changes: [{before,after:{...before,version:2,time:slots[2]}}],
        participants: [{...requester,response:'accepted'}], actions: ['withdraw','approve','rejectApproval'],
        ...approval,
      })
    }
    return renderToStaticMarkup(<EditDraftsProvider store={drafts}>
      <TimetableExchangePanel member={member} view={view} />
    </EditDraftsProvider>)
  }
`)
const now = Date.parse('2026-10-18T00:00:00.000Z')
const request = (patch = {}) => ({ id: 'incoming', requester: { id: 'other', name: '김교사' }, requesterIsViewer: false, createdAt: '2026-10-17T00:00:00.000Z', expiresAt: '2026-10-19T00:00:00.000Z', state: 'awaiting_consent', reason: '교내 연수', participants: [{ id: 'me', name: '이교사', response: 'pending' }], actions: ['accept', 'reject'], changes: [{ before: { label: '국어', groupNames: ['1학년 1반'], teachers: [{ id: 'other', name: '김교사' }] } }], ...patch })
let count = 0
function check(name, run) { run(); count++; console.log('  ✓ ' + name) }
check('보관한 연쇄 순서를 그대로 보여 주고 잘못된 상대 목록은 자동 선택하지 않는다', () => {
  const valid = m.renderChainDraft(['three','two','four'])
  assert.match(valid, /연쇄 교환 이동 순서[\s\S]*교사0[\s\S]*교사2[\s\S]*교사1[\s\S]*교사3/)
  assert.doesNotMatch(valid, /과학 \[one\]|과학 \[two\]|내 동의와 변경 요청 보내기/)
  for (const ids of [null, 'two,three', [null, 'three'], ['two'], ['two','two'], ['two','three','four','five']]) {
    const html = m.renderChainDraft(ids)
    assert.match(html, /보관한 연쇄 사유/)
    assert.match(html, /<button [^>]*disabled[^>]*>변경 전후 미리보기/)
    assert.doesNotMatch(html, /연쇄 교환 이동 순서|내 동의와 변경 요청 보내기/)
  }
})
check('교사의 동의와 담당자 승인을 서버 actions대로 나눈다', () => {
  const rows = [request(), request({ id: 'manager', state: 'awaiting_approval', participants: [{ id: 'other', response: 'accepted' }], actions: ['approve', 'rejectApproval'] }), request({ id: 'own', requesterIsViewer: true, actions: ['withdraw'] })]
  assert.deepEqual(m.selectExchangeRequests(rows, 'consent', '', now).map(r => r.id), ['incoming'])
  assert.deepEqual(m.selectExchangeRequests(rows, 'approval', '', now).map(r => r.id), ['manager'])
  assert.equal(m.selectExchangeRequests(rows, 'mine', '', now).length, 2)
  assert.deepEqual(m.selectExchangeRequests(rows, 'requested', '', now).map(r => r.id), ['own'])
})
check('응답 기한이 지난 요청은 지금 응답할 건수에서 제외하되 원래 상태로 남긴다', () => {
  const row = request({ expiresAt: new Date(now).toISOString() })
  assert.deepEqual(m.exchangeAttention(row, now), { consent: false, approval: false })
  assert.equal(m.selectExchangeRequests([row], 'active', '', now).length, 1)
  assert.match(m.exchangeNextStep(row, now), /응답 기한이 지났습니다/)
  assert.equal(row.state, 'awaiting_consent')
})
check('승인함과 교환함은 같은 24시간 경계로 마감을 구분하고 먼저 끝나는 내 요청을 우선한다', () => {
  assert.deepEqual(m.exchangeDeadline(now, now), { urgent: false, label: '기한 지남' })
  assert.deepEqual(m.exchangeDeadline(now + 1, now), { urgent: true, label: '1분 미만' })
  assert.deepEqual(m.exchangeDeadline(now + 3600000, now), { urgent: true, label: '1시간 남음' })
  assert.equal(m.exchangeDeadline(now + 86400000, now).urgent, true)
  assert.equal(m.exchangeDeadline(now + 86400001, now).urgent, false)
  const rows = [
    request({ id: 'newer' }),
    request({ id: 'urgent', createdAt: '2026-10-16T00:00:00.000Z', expiresAt: new Date(now + 60000).toISOString() }),
    request({ id: 'wait', actions: [], expiresAt: new Date(now + 30000).toISOString() }),
  ]
  assert.deepEqual(m.selectExchangeRequests(rows, 'all', '', now).map(r => r.id), ['urgent', 'newer', 'wait'])
})
check('수업 칸의 대기 요청은 변경 전 수업과 판을 대조해 만료·처리 완료·다른 판을 제외한다', () => {
  const changes = [{ before: { id: 'one', version: 2 } }, { before: { id: 'two', version: 3 } }]
  const map = m.pendingForLessons([
    request({ changes }),
    request({ id: 'expired', changes, expiresAt: new Date(now).toISOString() }),
    request({ id: 'done', changes, state: 'applied' }),
    request({ id: 'old', changes: [{ before: { id: 'one', version: 1 } }] }),
  ], now)
  assert.deepEqual(map.get('one/2').map(row => row.id), ['incoming'])
  assert.deepEqual(map.get('two/3').map(row => row.id), ['incoming'])
  assert.equal(map.get('one/3'), undefined)
})
check('자기 승인 버튼을 집계에 다시 만들지 않는다', () => {
  const row = request({ requesterIsViewer: true, state: 'awaiting_approval', participants: [{ id: 'me', response: 'accepted' }], actions: ['approve', 'rejectApproval', 'withdraw'] })
  assert.deepEqual(m.visibleExchangeActions(row), ['withdraw'])
  assert.equal(m.exchangeAttention(row, now).approval, false)
  const permitted = { ...row, canSelfApprove: true }
  assert.deepEqual(m.visibleExchangeActions(permitted), permitted.actions)
  assert.equal(m.exchangeAttention(permitted, now).approval, true)
  assert.equal(m.exchangeAttention({ ...permitted, actions: ['withdraw'] }, now).approval, false)
  assert.equal(m.exchangeAttention({ ...permitted, state: 'awaiting_consent' }, now).approval, false)
  assert.equal(m.exchangeAttention({ ...permitted, participants: request().participants }, now).approval, false)
  assert.equal(m.exchangeAttention({ ...permitted, expiresAt: new Date(now).toISOString() }, now).approval, false)
})
check('지정 승인 담당자의 본인 요청에만 직접 승인·반려 확인과 안내를 표시한다', () => {
  const html = m.renderChainDraft([], { canSelfApprove: true })
  assert.match(html, /지정 승인 담당자는 본인이 참여한 변경도/)
  assert.match(html, /승인하고 시간표에 반영/)
  assert.match(html, /승인하지 않음/)
  assert.doesNotMatch(html, /다른 승인 담당자가 확인해야 합니다/)
  for (const approval of [{}, { canSelfApprove: 'true' }, { canSelfApprove: null }, { canSelfApprove: true, actions: ['withdraw'] }]) {
    assert.doesNotMatch(m.renderChainDraft([], approval), /지정 승인 담당자는 본인이 참여한 변경도|승인하고 시간표에 반영|승인하지 않음/)
  }
})
check('교사·수업·학급·사유의 여러 검색어를 모두 만족한 요청만 찾는다', () => {
  const rows = [request(), request({ id: 'different', reason: '출장', requester: { id: 'else', name: '최교사' } })]
  assert.deepEqual(m.selectExchangeRequests(rows, 'all', ' 김교사  연수 １학년 ', now).map(r => r.id), ['incoming'])
  assert.equal(m.selectExchangeRequests(rows, 'all', '존재하지않음', now).length, 0)
})
check('응답할 요청을 먼저, 같은 시각에는 안정된 ID로 정렬하고 원본을 유지한다', () => {
  const rows = [request({ id: 'z', actions: [] }), request({ id: 'b' }), request({ id: 'a' })], before = JSON.stringify(rows)
  assert.deepEqual(m.selectExchangeRequests(rows, 'all', '', now).map(r => r.id), ['a', 'b', 'z'])
  assert.equal(JSON.stringify(rows), before)
})
check('반영 완료와 동의 완료를 구분하고 끝난 요청에서 재전송을 안내하지 않는다', () => {
  const approval = request({ state: 'awaiting_approval', actions: [] }), applied = request({ id: 'done', state: 'applied', actions: [] })
  assert.match(m.exchangeNextStep(approval, now), /최종 승인을 기다리고/)
  assert.match(m.exchangeNextStep(applied, now), /변경된 시간표가 반영/)
  assert.deepEqual(m.selectExchangeRequests([approval, applied], 'finished', '', now).map(r => r.id), ['done'])
})
console.log(`시간표 변경 요청 목록 검사: ${count}개 통과`)
