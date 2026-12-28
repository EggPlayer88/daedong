import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { workProgress, renderProgress, renderPlan, recoveryScope, parseWorkspacePlan } = await loadBrowserModule(`
  import { renderToStaticMarkup } from 'react-dom/server'
  import { WorkProgress } from '../apps/workhub/src/assistant/WorkProgress.tsx'
  import { WorkspacePlanCard } from '../apps/workhub/src/assistant/WorkspacePlanCard.tsx'
  export { workProgress } from '../apps/workhub/src/assistant/work-progress.ts'
  export { recoveryScope } from '../apps/workhub/src/services/recovery-scope.ts'
  export { parseWorkspacePlan } from '../apps/workhub/src/assistant/workspace-plan.ts'
  export const renderProgress = (model, drafts, reveal) => renderToStaticMarkup(<WorkProgress model={model} drafts={drafts} reveal={reveal}/>)
  export const renderPlan = model => renderToStaticMarkup(<WorkspacePlanCard model={model.workspacePlan} onOpenResult={model.openPlanResult} hasInput={false}/>)
`)
const member = { id: 'owner', userId: 'account', schoolId: 'school', active: true, validFrom: '2026-03-01', validThrough: '2027-02-28', role: 'teacher' }
const scope = recoveryScope(member), date = '2026-12-24'
const plan = parseWorkspacePlan('1. 내일 종일 교무회의 일정 잡아줘\n2. 자료 정리 할 일로 추가해줘\n3. 이민준 선생님에게 “확인 부탁” 메시지 초안 만들어줘\n4. 금요일까지 업무 자료 수합 요청해줘', date)
assert.equal(plan?.kind, 'plan')
const onUnexpected = () => assert.fail('현황 구성 중 조회·저장 또는 이동 발생')
const drafts = [{ page: 'messages', label: '메시지 초안', resume: onUnexpected }]
function fresh() {
  return { member, enabled: true, date, session: { prompt: '' }, recovery: {}, workspaceOperation: {},
    workspacePlan: { saved: { plan: structuredClone(plan), scope, outcomes: {} }, choose: onUnexpected, selectable: true },
    workspaceActions: { availablePages: ['tasks', 'messages', 'collections', 'calendar', 'assistant'],
      open: onUnexpected, navigate: onUnexpected, search: onUnexpected }, openPlanResult: onUnexpected }
}
const receipt = { kind: 'calendarCreate', id: 'event-a', key: 'event-key', title: '교무회의', version: 1 }
const result = { scope, recordedAt: '2026-12-24T01:00:00Z', composeId: 'draft-request', key: 'receipt',
  kind: 'collection', action: 'create', requestId: 'request', resourceId: 'request', resourceVersion: 1 }
function check(label, run) {
  run(fresh())
  console.log('  ✓ ' + label)
}
check('접힌 현황은 건수만 보이며 메시지·수신자·학교·원본 번호를 복제하지 않는다', model => {
  const html = renderProgress(model, drafts)
  assert.match(html, /업무 현황/)
  assert.match(html, /<b>5<\/b>/)
  assert.doesNotMatch(html, /이민준|확인 부탁|교무회의|draft-request|account|step-1/)
  assert.doesNotMatch(JSON.stringify(workProgress(model, drafts)), /이민준|확인 부탁/)
})
check('승인된 현재 학교와 허용된 화면만 집계한다', model => {
  assert.deepEqual(workProgress({ ...model, enabled: false }, drafts), [])
  assert.deepEqual(workProgress({ ...model, date: '2027-03-01' }, drafts), [])
  assert.deepEqual(workProgress({ ...model, member: { ...member, id: 'another' } }), [])
  model.workspaceActions.availablePages = ['assistant', 'calendar']
  assert.equal(workProgress(model, drafts).length, 1)
  model.workspaceActions.availablePages = ['messages']
  assert.equal(renderProgress(model, drafts), '')
})
check('직접 요청한 현황에는 빈 상태와 한 건의 저장 결과도 보인다', model => {
  model.workspacePlan.saved = undefined
  assert.equal(renderProgress(model), '')
  assert.match(renderProgress(model, [], 1), /이 대화에서 이어 할 업무가 없습니다/)
  model.workspaceOperation.state = { status: 'saved', review: { kind: receipt.kind, key: receipt.key,
    schoolId: member.schoolId, memberId: member.id, userId: member.userId, basisDate: date }, receipt }
  assert.equal(renderProgress(model), '')
  assert.match(renderProgress(model, [], 2), /처리 완료/)
  assert.match(renderProgress(model, [], 2), /교무회의/)
  model.workspaceOperation.state.review.key = 'other'
  assert.deepEqual(workProgress(model), [])
  model.workspaceOperation.state.status = 'review'
  model.workspaceActions.availablePages = ['assistant', 'tasks']
  assert.deepEqual(workProgress(model), [])
})
check('화면만 연 업무와 등록 확인·미공개 초안·미착수 업무를 구분한다', model => {
  const outcomes = model.workspacePlan.saved.outcomes
  outcomes['step-1'] = { kind: 'confirmed', receipt }
  outcomes['step-3'] = { kind: 'opened' }
  outcomes['step-4'] = { kind: 'recorded', results: [result] }
  const rows = workProgress(model)
  assert.deepEqual(rows.map(row => row.state), ['done', 'ready', 'opened', 'draft'])
  assert.deepEqual(rows.map(row => row.open), ['step-1', undefined, undefined, 'step-4'])
  assert.match(renderPlan(model), /완료 1 \/ 4/)
  outcomes['step-4'].results.push({ ...result, action: 'publish', key: 'published', resourceVersion: 2 })
  assert.equal(workProgress(model)[3].state, 'done')
  assert.match(workProgress(model)[3].detail, /수합 공개/)
  assert.match(renderPlan(model), /완료 2 \/ 4/)
})
check('미실시와 인계 수락 대기는 처리 내역만 보이고 완료 수에 넣지 않는다', model => {
  const saved = model.workspacePlan.saved
  model.workspaceActions.availablePages.push('timetable', 'schoolAdmin')
  const base = { scope, recordedAt: '2026-12-24T01:00:00Z' }
  saved.plan.steps[0].command = { kind: 'navigate', page: 'timetable' }
  saved.plan.steps[1].command = { kind: 'navigate', page: 'schoolAdmin' }
  saved.outcomes['step-1'] = { kind: 'recorded', results: [{ ...base, key: 'lesson', kind: 'execution',
    action: 'save', recordId: 'record', recordVersion: 1, lessonId: 'lesson', lessonVersion: 2, outcome: 'not_performed' }] }
  saved.outcomes['step-2'] = { kind: 'recorded', results: [{ ...base, key: 'handover', kind: 'transition',
    action: 'apply', recordId: 'transition', recordVersion: 1, state: 'pending' }] }
  assert.deepEqual(workProgress(model).map(row => row.state), ['check', 'waiting', 'ready', 'ready'])
  const summary = renderPlan(model)
  assert.match(summary, /완료 0 \/ 4/)
  assert.match(summary, /미실시/)
  assert.match(summary, /받는 사람 수락 대기/)
})
check('미확정·검토·저장 중 상태는 선택 단계 한 건으로만 센다', model => {
  model.workspacePlan.saved.selectedId = 'step-2'
  const operation = { prompt: plan.steps[1].prompt, review: { kind: 'taskCreate', schoolId: member.schoolId,
    memberId: member.id, userId: member.userId, basisDate: date, title: '자료 정리' } }
  for (const [status, expected] of [['review', 'check'], ['pending', 'pending'], ['saving', 'working'], ['error', 'check']]) {
    model.workspaceOperation.state = { ...operation, status }
    const rows = workProgress(model)
    assert.equal(rows.length, 4)
    assert.equal(rows[1].state, expected)
    assert.equal(rows[1].jump, 'operation')
    assert.equal(rows[1].open, undefined)
  }
  model.workspaceOperation.state.review.memberId = 'other'
  assert.equal(workProgress(model)[1].state, 'ready')
})
check('날짜가 바뀐 요청과 계정이 바뀐 접수는 재실행하거나 원본을 열지 않는다', model => {
  model.workspacePlan.stale = true
  model.workspacePlan.saved.outcomes['step-4'] = { kind: 'recorded', results: [{ ...result, scope: 'other' }] }
  const rows = workProgress(model)
  assert.equal(rows.length, 3)
  assert.ok(rows.every(row => !row.choose && !row.open && row.state === 'check'))
})
check('같은 화면의 작성 중 입력은 한 번만 표시하며 수신자·본문은 읽지 않는다', model => {
  model.workspacePlan.saved = undefined
  assert.equal(workProgress(model, [...drafts, ...drafts, null]).length, 1)
  assert.equal(workProgress(model, drafts)[0].resume, drafts[0])
  assert.equal(renderProgress(model, '항목 아님'), '')
  model.recovery.request = { key: 'private-key' }
  assert.equal(workProgress(model)[0].state, 'pending')
  assert.doesNotMatch(renderProgress(model), /private-key/)
})
check('복구한 목록·단계·결과가 깨져도 잘못된 완료나 동작을 만들지 않는다', model => {
  model.workspacePlan.saved.plan.steps = [null, {}, '오류']
  assert.equal(renderProgress(model), '')
  assert.equal(renderPlan(model), '')
  model.workspacePlan.saved.plan.steps = null
  assert.equal(renderProgress(model), '')
  assert.equal(renderPlan(model), '')
  model.workspacePlan.saved.plan = plan
  model.workspacePlan.saved.outcomes = {
    'step-1': { kind: 'confirmed', receipt: { ...receipt, version: 0 } },
    'step-2': { kind: 'confirmed', receipt: null },
    'step-3': { kind: 'recorded', results: null },
    'step-4': { kind: 'recorded', results: [null] },
  }
  assert.equal(renderProgress(model), '')
  const summary = renderPlan(model)
  assert.match(summary, /완료 0 \/ 4/)
  assert.doesNotMatch(summary, /처리된 업무 열기|서버 처리 확인|처리 내역 확인/)
})
check('저장한 초안은 남은 일에, 처리 확인된 등록만 완료에 표시한다', model => {
  const saved = model.workspacePlan.saved
  saved.outcomes['step-1'] = { kind: 'confirmed', receipt }
  saved.outcomes['step-4'] = { kind: 'recorded', results: [result] }
  const done = renderProgress({ ...model, progressView: 'done' }, [], 1)
  assert.match(done, /교무회의/)
  assert.doesNotMatch(done, /초안 저장|시작 전|자료 수합/)
  const left = renderProgress({ ...model, progressView: 'remaining' }, [], 1)
  assert.match(left, /초안 저장/)
  assert.doesNotMatch(left, /교무회의|처리 완료/)
  model.recovery.request = { key: '미확정-요청' }
  const blocked = renderProgress({ ...model, progressView: 'done' }, [], 1)
  assert.match(blocked, /결과 미확정/)
  assert.doesNotMatch(blocked, /업무 상태로 보기|미확정-요청/)
})
check('해당 업무의 이전 처리 내역을 표시하고 다른 원본·계정·중복 접수의 혼입을 막는다', model => {
  const entries = [result, { ...result, action: 'publish', key: 'public', resourceVersion: 2 }]
  model.workspacePlan.saved.outcomes['step-4'] = { kind: 'recorded', results: entries }
  const html = renderProgress(model, [], 1)
  assert.match(html, /이전 처리 1건/)
  assert.match(html, /수합 공개/)
  assert.doesNotMatch(html, /draft-request|receipt/)
  for (const change of [{ key: 'receipt' }, { scope: '다른 계정' }, { requestId: '다른 수합' }]) {
    entries[1] = { ...result, action: 'publish', key: 'public', ...change }
    assert.equal(workProgress(model).length, 3)
    assert.doesNotMatch(renderPlan(model), /수합 공개|처리된 업무 열기/)
  }
})
check('행사 준비는 선택된 단계만 검토하며 학교 자료 조회와 업무 처리를 구분한다', model => {
  const saved = model.workspacePlan.saved
  saved.plan = parseWorkspacePlan('현장체험학습 서류 확인하고 받을 자료 정리해줘', date)
  assert.equal(saved.plan.kind, 'plan')
  model.sequence = { canStartGoal: () => true, startGoal: onUnexpected }
  model.workspaceActions.availablePages.push('knowledge')
  model.workspaceActions.availableSearchKinds = ['knowledge']
  assert.ok(workProgress(model).every(row => row.prepare && !row.choose))
  const [search] = saved.plan.steps
  saved.selectedId = search.id
  model.workspaceResult = { prompt: search.prompt, result: { items: [{ title: '학교 자료 원문' }] } }
  const first = workProgress(model)[0]
  assert.equal(first.jump, 'results')
  assert.equal(first.detail, '검색 결과 1건')
  assert.equal(first.state, 'check')
  assert.doesNotMatch(renderProgress(model, [], 1), /학교 자료 원문/)
  model.workspaceActions.availableSearchKinds = {}
  assert.ok(workProgress(model).every(row => row.title !== '1. 자료 찾기'))
})
check('별개로 저장한 할 일은 현재 계획의 제목이 같아도 유지하고, 같은 접수만 한 번으로 센다', model => {
  model.workspaceOperation.state = { status: 'saved', review: { kind: receipt.kind, key: receipt.key,
    schoolId: member.schoolId, memberId: member.id, userId: member.userId, basisDate: date }, receipt }
  model.workspacePlan.saved.outcomes['step-1'] = { kind: 'confirmed', receipt: { ...receipt, key: '다른 요청' } }
  assert.equal(workProgress(model).filter(row => row.state === 'done').length, 2)
  model.workspacePlan.saved.outcomes['step-1'] = { kind: 'confirmed', receipt }
  assert.equal(workProgress(model).filter(row => row.state === 'done').length, 1)
})
