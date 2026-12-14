import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const m = await loadBrowserModule(`export * from '../apps/workhub/src/assistant/specialist-workflows.ts'; export * from '../apps/workhub/src/assistant/workspace-commands.ts'; export * from '../apps/workhub/src/assistant/delivery-workspace.tsx'; export * from '../apps/workhub/src/app/edit-drafts.tsx'`)
let passed = 0, failed = 0
function test(name, run) { try { run(); passed++; console.log('  ✓ ' + name) } catch (e) { failed++; console.error('  ✗ ' + name, e) } }
const parse = text => m.parseWorkspaceCommand(text, '2026-11-11')
test('13개 전문 업무는 기존 네 모듈의 입구만 고르고 저장 명령·교사·학생을 만들지 않는다', () => {
  assert.equal(Object.keys(m.specialistWorkflows).length, 13)
  for (const [task, workflow] of Object.entries(m.specialistWorkflows)) {
    assert(['timetable', 'students', 'schoolAdmin', 'documents'].includes(workflow.page))
    for (const alias of workflow.aliases) {
      const command = parse(alias + ' 준비해줘')
      assert.deepEqual(command, { kind: 'specialist', task })
    }
    assert.equal(workflow.steps.length, 3)
  }
})
test('전문 시작 예시는 모두 무료 업무 명령으로 이어지고 자동 저장을 뜻하지 않는다', () => {
  for (const profile of ['timetable', 'teaching', 'administration']) {
    assert.equal(m.specialistStarters(profile).length, 3)
    for (const text of m.specialistStarters(profile)) assert.equal(parse(text)?.kind, 'specialist', text)
  }
  assert.equal(m.specialistStarters('general'), undefined)
})
test('부정·인용·조건·복합 지시·동명 인물은 전문 업무로 부분 실행하지 않는다', () => {
  for (const text of ['시간표 교환 준비하지 마', '“시간표 교환 준비해줘”', '시간표 교환은 어떻게 하나요', '예시: 평가 기록 보여줘', '교사 명부라는 메뉴를 설명해줘', '김교사 평가 기록 보여줘', '이 학생 상담 기록 보여줘'])
    assert.notEqual(parse(text)?.kind, 'specialist', text)
  assert.equal(parse('시간표 교환 준비해줘; 학교 관리 열어줘').kind, 'clarify')
})
test('공개·승인·삭제를 직접 지시해도 전문 검토 없이 실행하지 않는다', () => {
  for (const text of ['시간표 공개해줘', '시간표 승인해줘', '학생 기록 삭제해줘', '교사에게 관리자 권한 부여해줘'])
    assert.notEqual(parse(text)?.kind, 'specialist', text)
  assert.equal(m.specialistWorkflow('__proto__'), undefined)
  assert.equal(m.specialistWorkflow(null), undefined)
})

test('시간표 변경의 평소 말투는 무료 선택 화면으로만 연결한다', () => {
  for (const text of ['시간표 바꿔줘', '내 수업을 바꿔 주세요', '시간표 교체 도와줘', '수업 교환을 도와주실 수 있나요?', '시간표 교체 준비해 주실 수 있을까요?'])
    assert.deepEqual(parse(text), { kind: 'specialist', task: 'timetableExchange' }, text)
  for (const text of ['시간표 바꾸지 마', '“시간표 바꿔줘”', '내일 비가 오면 시간표 바꿔줘', '시간표 바꿔줘 그리고 메시지 보내줘', '시간표 바꿔줘라고 쓴 문서를 찾아줘'])
    assert.notEqual(parse(text)?.kind, 'specialist', text)
})
test('날짜와 교시·사유는 변경 대상 선택의 단서로만 전달한다', () => {
  assert.deepEqual(parse('내일 3교시 출장이라 수업 교체해줘'), {
    kind:'specialist', task:'timetableExchange', timetableHint:{date:'2026-11-12',period:3,reason:'출장'}
  })
  assert.deepEqual(parse('다음 주 화요일 2교시 대강 요청해줘'), {
    kind:'specialist', task:'timetableSubstitute', timetableHint:{date:'2026-11-17',period:2}
  })
  assert.deepEqual(parse('내일 시간표 바꿔줘'), {
    kind:'specialist', task:'timetableExchange', timetableHint:{date:'2026-11-12'}
  })
  for (const text of ['화요일 3교시 수업 교체해줘','2026-02-30 3교시 수업 교체해줘','내일 0교시 수업 교체해줘'])
    assert.equal(parse(text)?.kind,'clarify',text)
  for (const text of ['내일 3교시 수업 교체하지 마','내일 3교시 출장이라면 시간표 바꿔줘','내일 김 선생님 3교시 수업 교체해줘',
    '내일 3교시 수업 교체 승인해줘','내일 3교시 수업 교체해줘 그리고 메시지 보내줘','“내일 3교시 출장이라 수업 교체해줘”'])
    assert.notEqual(parse(text)?.kind,'specialist',text)
})
test('인수인계 매뉴얼은 무료 작성 화면으로 연결하고 실제 인계와 구분한다', () => {
  for (const text of ['인수인계 매뉴얼 준비해줘', '인계 매뉴얼 만들어 주세요', '인수인계 문서를 작성해 주실 수 있나요?'])
    assert.deepEqual(parse(text), {kind:'specialist',task:'handoverManual'}, text)
  assert.deepEqual(parse('업무 인계 준비해줘'), {kind:'specialist',task:'schoolTransition'})
  for (const text of ['인수인계 매뉴얼 만들지 마', '“인수인계 매뉴얼 만들어줘”', '자료가 오면 인수인계 매뉴얼 만들어줘', '인수인계 매뉴얼 공유해줘'])
    assert.notEqual(parse(text)?.task, 'handoverManual', text)
})

test('기존 메뉴·수업 검색의 원문과 검색 종류를 유지한다', () => {
  assert.deepEqual(parse('시간표 열어줘'), {kind:'navigate',page:'timetable'})
  assert.deepEqual(parse('학생 기록 열어줘'), {kind:'navigate',page:'students'})
  assert.deepEqual(parse('수업에서 국어 찾아줘'), {kind:'search',query:'국어',kinds:['course']})
  assert.equal(m.deliveryKind('course'), 'students')
  assert.equal(m.deliveryKind('knowledge'), undefined)
  assert.equal(m.isDeliveryKind('__proto__'), false)
})
test('동적 수업·학기 초안도 업무 전환 전에 검사하며 다른 업무와 혼동하지 않는다', () => {
  assert(m.hasDeliveryDraft('students',['teaching-relations:course-2']))
  assert(m.hasDeliveryDraft('timetable',['timetable-candidates:[school,term]']))
  assert(m.hasDeliveryDraft('schoolAdmin',['teacher-roster-editor']))
  assert(m.hasDeliveryDraft('students',['school-data-maintenance']))
  assert(!m.hasDeliveryDraft('documents',['teaching-editor']))
  assert(!m.hasDeliveryDraft('messages',['messaging-composer-old']))
})
test('초안 슬롯 조회는 활성 범위의 미저장 입력만 반환하고 경로 표시·중지·다른 학교는 제외한다', () => {
  const store = m.createEditDrafts(true)
  store.activate('school-one')
  store.bind('school-one','teaching-relations:course-2').save({body:'보존'})
  store.bind('school-one','timetable-entry').save('operations',false)
  assert.deepEqual(store.dirtySlots('school-one'),['teaching-relations:course-2'])
  assert.deepEqual(store.dirtySlots('school-two'),[])
  store.suspend(); assert.deepEqual(store.dirtySlots('school-one'),[])
  store.activate('school-one'); assert.equal(store.bind('school-one','teaching-relations:course-2').initial.body,'보존')
  store.activate('school-two'); assert.deepEqual(store.dirtySlots('school-two'),[])
})
console.log(`\n${passed} passed, ${failed} failed`)
if (failed) process.exit(1)
