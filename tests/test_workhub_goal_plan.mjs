import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { parseWorkspacePlan, parseWorkspaceCommand, replayWorkspacePlan, prepareSequenceStep, sequenceTaskInput, followupIntent } =
  await loadBrowserModule(['workspace-plan', 'workspace-commands', 'plan-control', 'plan-sequence', 'plan-task-input','next-actions']
    .map(name => "export * from '../apps/workhub/src/assistant/" + name + ".ts'").join('\n'))
const day = '2026-12-23'
const scope = 'example-school:example-member'
for (const prompt of ['오늘 업무 브리핑해줘', '내 업무 브리핑', '오늘의 업무 우선순위 알려줘', '아침 브리핑 부탁해요']) {
  assert.deepEqual(parseWorkspaceCommand(prompt,day), {kind:'daily',view:'overview',date:day},prompt)
}
for (const prompt of ['내일 브리핑 준비해줘','오늘 브리핑 취소해줘','오늘 회의 브리핑 일정 잡아줘','“브리핑해줘”']) {
  assert.notEqual(parseWorkspaceCommand(prompt,day)?.view,'overview',prompt)
}
for (const prompt of ['열어 둔 수합에서 미제출자에게 안내해줘', '이 수합 안 낸 분들께 메시지 보내 주세요']) assert.equal(followupIntent(prompt),'remind',prompt)
for (const prompt of ['이 회의 후속 업무 정리해 주세요', '방금 본 일정 후속 작업 준비해줘']) assert.equal(followupIntent(prompt),'meeting',prompt)
for (const prompt of ['이 회의 후속 업무 정리하지 마', '“이 수합 미제출 안내해줘”', '내일까지 안 내면 이 수합 미제출자에게 안내해줘']) assert.equal(followupIntent(prompt),undefined,prompt)
console.log('  ✓ 오늘 브리핑과 열린 원본에 대한 명시적인 요청만 골라낸다')
const request = '다음 주에 현장체험학습 있는데 그전에 준비해야 할 서류들 확인하고 관련 선생님들한테 받아야 할 것들 알아서 정리해줘'

function checkGoal(prompt, goal, topic, collect, dueDate) {
  const plan = parseWorkspacePlan(prompt, day)
  assert.equal(plan?.kind, 'plan', prompt)
  assert.equal(plan.goal, goal)
  assert.equal(plan.prompt, prompt)
  assert.equal(plan.basisDate, day)
  assert.equal(plan.steps.length, collect ? 3 : 2)
  assert.deepEqual(plan.steps[0].command, { kind: 'search', query: topic, kinds: ['knowledge'] })
  assert.equal(plan.steps[1].command.kind, 'task')
  const task = sequenceTaskInput(plan.steps[1].prompt, day)
  assert.deepEqual(task, {
    title: goal + (collect ? ' 제출 자료와 담당자 확인' : ' 준비 사항 확인'), dueDate: '', notes: '',
  })
  if (collect) {
    const { command } = plan.steps[2]
    assert.equal(command.kind, 'collectionDraft')
    assert.equal(command.title, goal + ' 자료')
    assert.equal(command.instructions, '')
    assert.deepEqual(command.firstTurn, { names: [], ...(dueDate && { dueDate }) })
  }
  // 복구 후에도 단계를 만들기 전의 원문이 기준이다.
  assert.deepEqual(replayWorkspacePlan({ plan, scope }), plan)
  return plan
}

const excursion = checkGoal(request, '현장체험학습', '현장체험학습', true)
checkGoal('다음 주 수요일에 2학년 수학여행이 있어서 필요한 서류랑 선생님들께 받을 자료까지 정리해 줄 수 있을까요?', '2학년 수학여행', '수학여행', true)
checkGoal('비서야, 1학년 진로 체험 전에 준비할 서류와 수합할 자료를 한꺼번에 정리해 주세요.', '1학년 진로 체험', '진로 체험', true)
checkGoal('현장체험학습인데요, 담당 교사로부터 받을 자료 목록을 정리 부탁드려요', '현장체험학습', '현장체험학습', true)
checkGoal('학교 축제 준비할 일 정리해줘', '학교 축제', '학교 축제', false)
checkGoal('이번 주에 학부모 총회가 있는데 학교 매뉴얼 찾아보고 할 일도 정리해 주세요', '학부모 총회', '학부모 총회', false)
checkGoal('AI야, 3학년 기말고사 사전 준비 도와줘', '3학년 기말고사', '기말고사', false)
checkGoal('혹시, 2학년 수련회가 있는데요, 사전 준비 도와주실 수 있으실까요?', '2학년 수련회', '수련회', false)
checkGoal('다음 주 수련회 서류 확인하고 자료 수합 준비해줘', '수련회', '수련회', true)
checkGoal('다음 주 수련회 가는데, 관련 서류 찾고 담당 교사에게 받을 것들 정리해줘', '수련회', '수련회', true)
checkGoal('학교 축제 자료 찾아서 수합 초안 작성해줘', '학교 축제', '학교 축제', true)
checkGoal('수학여행 준비에 필요한 서류 확인하고 받을 자료 정리해줘', '수학여행', '수학여행', true)
checkGoal('학교 축제 준비 부탁해', '학교 축제', '학교 축제', false)
console.log('  ✓ 행사 준비는 본인 할 일과 학교 자료 검색을 제안하고, 자료를 받을 때에만 수합 단계를 더한다')

checkGoal(request + '. 제출 기한은 내일까지야.', '현장체험학습', '현장체험학습', true, '2026-12-24')
checkGoal(request + ', 수합 마감은 25일', '현장체험학습', '현장체험학습', true, '2026-12-25')
checkGoal('내년 1월 6일 졸업식인데 필요한 서류 확인하고 담당 선생님들께 받을 자료 정리해줘. 제출 기한은 다음 주 월요일', '졸업식', '졸업식', true, '2026-12-28')
for (const prompt of [
  '2월 30일 졸업식 준비할 일 정리해줘', '12월 24일 수요일에 학년 회의 준비 도와줘',
  '학교 축제 준비 도와줘. 제출 기한은 내일',
  ...['어제', '12월 1일', '금요일', '2월 30일', '내일 아니면 모레', '내일 오후 3시', '내일. 수합 기한은 모레']
    .map(when => request + '. 제출 기한은 ' + when),
]) assert.equal(parseWorkspacePlan(prompt, day)?.kind, 'clarify', prompt)
assert.equal(parseWorkspacePlan(request, '잘못된 날짜')?.kind, 'clarify')
console.log('  ✓ 행사일과 제출 기한을 구분하고 잘못된 날짜·요일·복수 기한은 재확인한다')

for (const prompt of [
  '현장체험학습 자료 수합 초안 만들어줘', '현장체험학습 자료 수합 준비해줘', '현장체험학습 자료 수합해줘',
  '졸업식 준비 할 일 만들어줘', '할 일 추가: ' + request, '메시지 초안: ' + request, '학교 자료 검색: ' + request,
  '메시지 초안: 행사를 취소하고 교실에 모여 주세요.',
]) {
  assert.equal(parseWorkspacePlan(prompt, day), null, prompt)
  assert.ok(parseWorkspaceCommand(prompt, day), prompt)
}
for (const prompt of [
  '현장체험학습을 준비하려고 해요. 확인할 순서를 알려 주세요.', '현장체험학습 준비의 의미를 설명해 줘',
  '학교 축제 준비하지 말고 취소해줘', '비가 오면 학교 축제 준비 도와줘', '일정이 바뀌는 경우 학교 축제 준비 도와줘',
  '학년 회의가 취소되면 제출 자료 정리해줘', '수련회 때 김가람 선생님께 받을 자료 정리해줘',
  '수련회 학생 명단 정리해줘', '학부모 총회 010-0000-0000에게 받을 자료 정리해줘',
  '예시: ' + request, '참고 자료: ' + request, '“' + request + '”', '[' + request + ']',
  '“' + request + '”라고 하면 될까요?', request + '라고 썼을 때', request + ' 전교사에게 공개해 줘',
  request + '\u0000', request + '\u2066', '목'.repeat(4096) + request, null, {}, false,
]) assert.notEqual(parseWorkspacePlan(prompt, day)?.kind, 'plan', String(prompt))
for (const text of ['수학여행 준비 취소하고 자료 수합 준비해줘', '수련회 요청 철회한 뒤 자료 수합 준비해줘', '자료 삭제하고 수학여행 요청 할 일로 추가해줘']) {
  assert.equal(parseWorkspaceCommand(text, day)?.kind, 'clarify', text)
  assert.notEqual(parseWorkspacePlan(text, day)?.kind, 'plan', text)
}
console.log('  ✓ 기존 단일 업무·자문·인용을 보존하고 부정·조건·민감한 이름이나 번호로 단계를 만들지 않는다')

function unexpected() { assert.fail('해석 중 조회나 작성 동작이 발생했습니다') }
const saved = { plan: excursion, instanceId: 'instance', scope }
const actions = {
  availableSearchKinds: ['knowledge'], availablePages: ['assistant', 'knowledge', 'tasks', 'collections'],
  search: unexpected, prepareDraft: unexpected, findDraftPeople: unexpected, operations: { prepareTaskCreate: unexpected },
}
for (const [index,page] of ['knowledge','tasks','collections'].entries()) {
  const id = 'step-' + (index + 1)
  assert.equal(prepareSequenceStep(saved, scope, day, actions, id).step.id, id)
  assert.equal(prepareSequenceStep(saved, scope, day, { ...actions, availablePages:actions.availablePages.filter(p=>p!==page) }, id),undefined)
  assert.equal(prepareSequenceStep({ ...saved, outcomes:{[id]:{kind:'opened'}} }, scope, day, actions, id),undefined)
}
assert.equal(prepareSequenceStep(saved,scope,day,actions,'step-5'),undefined)
console.log('  ✓ 개별 준비 단계도 열린 메뉴와 완료 여부를 확인하고 요청한 업무만 제안한다')
const first = prepareSequenceStep(saved, scope, day, actions)
assert.equal(first.automatic, false)
assert.equal(first.step.command.kind, 'search')
assert.equal(prepareSequenceStep(saved, scope, day, { ...actions, availableSearchKinds: [] }), undefined)
assert.equal(prepareSequenceStep(saved, 'other', day, actions), undefined)
assert.equal(prepareSequenceStep(saved, scope, '2026-12-24', actions), undefined)
const modified = structuredClone(saved)
modified.plan.steps[0].prompt = '다른 검색어'
assert.equal(prepareSequenceStep(modified, scope, day, actions), undefined)
const reviewed = { ...saved, outcomes: { 'step-1': { kind: 'opened' } } }
assert.equal(prepareSequenceStep(reviewed, scope, day, { ...actions, availablePages: ['assistant'] }), undefined)
assert.equal(prepareSequenceStep(reviewed, scope, day, actions).step.command.kind, 'task')
console.log('  ✓ 원문·계정·기준일·업무 범위를 다시 확인한 뒤 검색부터 직접 선택한다')

for (const [text, query] of [
  ['우리 학교 규정에서 출장 관련 자료를 좀 찾아봐 줘', '출장'],
  ['학교 업무 편람에서 교육비 관련 문서가 있는지 찾아 주세요', '교육비'],
  ['학교 매뉴얼에서 “출장 규정”을 보여 주실 수 있을까요?', '출장 규정'],
  ['우리 학교 자료실에서 교외 체험학습 검색해 줘', '교외 체험학습'],
]) assert.deepEqual(parseWorkspaceCommand(text, day), { kind: 'search', query, kinds: ['knowledge'] }, text)
for (const text of ['학교 규정에서 010-0000-0000 찾아줘', '학교 규정에서 학번 찾아줘', '학교 규정에서 찾아줘', '학교 매뉴얼에서 비가 오면 출장 찾아줘'])
  assert.equal(parseWorkspaceCommand(text, day)?.kind, 'clarify', text)
assert.equal(parseWorkspaceCommand('학교 매뉴얼에서 출장을 어떻게 처리해?', day), null)
console.log('  ✓ 학교 규정·편람 검색 요청은 학교 자료에서만 찾고 일반적인 조언 요청과 구분한다')
