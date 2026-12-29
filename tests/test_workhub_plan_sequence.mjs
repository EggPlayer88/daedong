import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { parseWorkspacePlan, sequenceTaskInput, prepareSequenceStep, sequenceState, singleReviewLabel, recordWorkspacePlanOutcome } =
  await loadBrowserModule([
    'workspace-plan', 'plan-task-input', 'plan-sequence', 'plan-control',
  ].map(file => "export * from '../apps/workhub/src/assistant/" + file + ".ts';").join('\n'))

const date = '2026-12-22', scope = 'school:account:member'
const prompt = '내일 오후 3시 교무회의 일정 잡고, 회의자료 준비를 할 일로 추가하고, 이민준 선생님에게 “내일 회의입니다” 메시지 초안 만들어줘'
const availablePages = ['assistant', 'calendar', 'tasks', 'messages', 'collections']
function unexpected() { assert.fail('준비 여부 판단만으로 조회·저장·화면 전환 금지') }
const actions = { availablePages, prepareDraft: unexpected, findDraftPeople: unexpected, navigate: unexpected,
  operations: { prepareTaskCreate: unexpected, prepareCalendar: unexpected, execute: unexpected } }
const record = (prompt) => {
  const plan = parseWorkspacePlan(prompt, date)
  assert.equal(plan?.kind, 'plan', prompt)
  return { plan, scope, instanceId: 'current' }
}
const saved = record(prompt)
const first = prepareSequenceStep(saved, scope, date, actions)
assert.equal(first.automatic, true)
assert.equal(first.step.command.kind, 'calendar')
assert.equal(first.step.command.date, '2026-12-23')
for (const value of [undefined, {}, { ...actions, availablePages: ['assistant'] }])
  assert.equal(prepareSequenceStep(saved, scope, date, value), undefined)
for (const wrong of [{ scope: 'other' }, { instanceId: undefined }, { plan: { ...saved.plan, basisDate: '2026-12-21' } },
  { plan: { ...saved.plan, prompt: '새 요청' } }, { plan: { ...saved.plan, steps: saved.plan.steps.slice(0, 1) } }])
  assert.equal(prepareSequenceStep({ ...saved, ...wrong }, scope, date, actions), undefined)
console.log('  ✓ 계정·학교·메뉴·기준 날짜·목록의 일치 확인')
const tampered = structuredClone(saved)
tampered.plan.steps[0].command.title = '임의로 다른 제목'
assert.equal(prepareSequenceStep(tampered, scope, date, actions).step.command.title, '교무회의')
tampered.plan.steps[0].prompt = '다른 일정'
assert.equal(prepareSequenceStep(tampered, scope, date, actions), undefined)

console.log('  ✓ 보관한 객체 대신 원문에서 재해석')
const selected = { ...saved, selectedId: first.step.id }
const cursor = { date, scope, stepId: selected.selectedId, instanceId: selected.instanceId }
assert.equal(sequenceState(cursor, selected, scope, date), 'wait')
const opened = recordWorkspacePlanOutcome(selected, first.step.prompt, 'opened', scope, date)
assert.equal(sequenceState(cursor, opened, scope, date), 'wait')
const receipt = { kind: 'calendarCreate', key: 'key1', id: 'event', title: '교무회의', version: 1 }
const meeting = {...record('내일 오후 3시 반에 협의실에서 학년 회의 잡아주고 김하늘 선생님께 알려줘'),selectedId:'step-1'}
const eventInput = meeting.plan.steps[0].prompt
const meetingOpened = recordWorkspacePlanOutcome(meeting,eventInput,'opened',scope,date)
assert.equal(prepareSequenceStep(meetingOpened,scope,date,actions), undefined)
const confirmedEvent = {title:'학년 회의',startDate:'2026-12-24',endDate:'2026-12-24',location:'교무실',startTime:'16:00',
  endTime:'17:30',allDay:false,description:'일정 설명',attendees:['미공개 참석자']}
function messageAfterEdit(changes = {}) {
  const result = {...confirmedEvent,...changes}
  const accepted = recordWorkspacePlanOutcome(meeting,eventInput,'confirmed',scope,date,{...receipt,title:result.title,result})
  assert.doesNotMatch(JSON.stringify(accepted.outcomes), /일정 설명|미공개 참석자/)
  return prepareSequenceStep(accepted,scope,date,actions).step.command
}
assert.equal(messageAfterEdit().body, '학년 회의 일정을 안내드립니다. 2026-12-24 · 16:00–17:30 · 교무실')
assert.deepEqual(messageAfterEdit().firstTurn.names,['김하늘'])
for (const field of [{location:'다른 주소'}, {title:'학생 상담 회의'}, {endTime:'15:30'}, {status:'cancelled'}, {endDate:'2026-12-25'}])
  assert.equal(messageAfterEdit(field).body, '')
console.log('  ✓ 안내 초안에는 수정한 최종 회의 정보만 사용하고 모호한 일정이나 세부 내역은 자동 전달하지 않는다')
const complete = recordWorkspacePlanOutcome(selected, first.step.prompt, 'confirmed', scope, date, receipt)
assert.equal(sequenceState(cursor, complete, scope, date), 'continue')
for (const stale of [undefined, saved, { ...complete, selectedId: 'step-2' }, { ...complete, instanceId: 'new' }])
  assert.equal(sequenceState(cursor, stale, scope, date), 'stop')
assert.equal(sequenceState(cursor, complete, 'other', date), 'stop')
assert.equal(sequenceState(cursor, complete, scope, '2026-12-23'), 'stop')
console.log('  ✓ 서버 저장 확인 전·계정 변경 후 이어가기 차단')
const second = prepareSequenceStep(complete, scope, date, actions)
for (const previous of [null, { kind: 'confirmed', receipt: null }, { kind: 'recorded', results: [] },
  { kind: 'confirmed', receipt: { ...receipt, version: 0 } }]) {
  assert.equal(prepareSequenceStep({ ...complete, outcomes: { 'step-1': previous } }, scope, date, actions), undefined)
}
assert.equal(second.step.command.kind, 'task')
assert.deepEqual(second.task, { title: '회의자료 준비', dueDate: '', notes: '' })
assert.equal(prepareSequenceStep(complete, scope, date, { ...actions, operations: {} }), undefined)
const taskSelected = { ...complete, selectedId: second.step.id }
for (const invalid of [receipt, { ...receipt, kind: 'taskChange' }, { ...receipt, kind: 'taskCreate', id: '' }])
  assert.equal(recordWorkspacePlanOutcome(taskSelected, second.step.prompt, 'confirmed', scope, date, invalid), taskSelected)
const confirmed = recordWorkspacePlanOutcome(taskSelected, second.step.prompt, 'confirmed', scope, date,
  { ...receipt, kind: 'taskCreate', key: 'key2', id: 'new-task', title: second.task.title })
console.log('  ✓ 다른 업무 접수와 불완전한 접수 제외')
const third = prepareSequenceStep(confirmed, scope, date, actions)
assert.equal(third.step.command.kind, 'messageDraft')
assert.equal(third.automatic, true)
assert.deepEqual(third.step.command.firstTurn.names, ['이민준'])
assert.equal(prepareSequenceStep(confirmed, scope, date, { ...actions, availablePages: ['tasks'] }), undefined)
assert.equal(prepareSequenceStep({ ...confirmed, outcomes: { ...confirmed.outcomes, [third.step.id]: { kind: 'opened' } } }, scope, date, actions), undefined)
assert.equal(prepareSequenceStep(record('1. 학교 자료에서 출장 찾아줘\n2. 내일 종일 연수 일정 잡아줘'), scope, date, actions).automatic, false)
assert.equal(prepareSequenceStep(record('금요일까지 행사 계획서 수합하고, 같은 날 종일 자료 검토 일정도 잡아줘'), scope, date, actions).step.command.kind, 'collectionDraft')
assert.equal(singleReviewLabel(first), '일정만 검토')
assert.equal(singleReviewLabel(second), '할 일만 검토')
assert.equal(singleReviewLabel(third), '메시지 초안만 준비')
assert.equal(singleReviewLabel(prepareSequenceStep(saved, scope, date, { ...actions, operations: {} })), undefined)
for (const firstRequest of ['학교 자료에서 출장 찾아줘', '시간표 보여줘', '메시지 초안: 연락 부탁드립니다']) {
  const plan = record('1. ' + firstRequest + '\n2. 내일 종일 연수 일정 잡아줘')
  assert.equal(singleReviewLabel(prepareSequenceStep(plan, scope, date, actions)), undefined)
}
console.log('  ✓ 손상된 접수·화면 이동·검색을 제외하고 무료 검토만 한 단계씩 준비')

for (const text of ['내일 오후 3시까지', '내일부터 모레까지', '2월 30일까지', '내일 또는 모레까지', '1월 1일까지 2월 2일까지'])
  assert.equal(sequenceTaskInput(text + ' 자료 준비 할 일로 등록해줘', date), undefined)
assert.deepEqual(sequenceTaskInput('내일까지 회의 자료 준비를 할 일로 추가해줘', date), { title: '회의 자료 준비', dueDate: '2026-12-23', notes: '' })
assert.deepEqual(sequenceTaskInput('할 일 추가: 겨울', date), { title: '겨울', dueDate: '', notes: '' })
assert.deepEqual(sequenceTaskInput('내일 회의 검토 할 일에 넣어줘', date), { title: '내일 회의 검토', dueDate: '', notes: '' })
console.log('  ✓ 수신자·명시 기한·다중 날짜·목록 재실행 검증')

const linked = { ...record('내일 종일 자료 검토 일정 잡고, 같은 제목으로 그날까지 수합 요청해줘'), selectedId: 'step-1' }
const revised = (title, startDate) => recordWorkspacePlanOutcome(linked, linked.plan.steps[0].prompt, 'confirmed', scope, date,
  { ...receipt, title, result: { startDate } })
const modified = revised('수업 연구', '2026-12-24')
const draft = prepareSequenceStep(modified, scope, date, actions)
assert.equal(draft.step.command.firstTurn.dueDate, '2026-12-24')
assert.equal(draft.step.command.title, '수업 연구')
assert.equal(modified.plan.prompt, linked.plan.prompt)
assert.equal(modified.plan.steps[0].prompt, linked.plan.steps[0].prompt)
assert.equal(prepareSequenceStep(revised('학생 상담', '2026-12-24'), scope, date, actions), undefined)
assert.equal(prepareSequenceStep(revised('수업 연구', undefined), scope, date, actions), undefined)
assert.equal(prepareSequenceStep({ ...linked, outcomes: { 'step-1': {kind: 'opened'} } }, scope, date, actions), undefined)
console.log('  ✓ 일정 수정 뒤 최종 제목·날짜만 연결하고, 검증할 수 없는 참조는 중단')
