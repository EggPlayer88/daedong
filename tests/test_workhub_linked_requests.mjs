import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { parseWorkspacePlan, parseWorkspaceCommand } = await loadBrowserModule(
  "export * from '../apps/workhub/src/assistant/workspace-plan.ts';" +
  "export * from '../apps/workhub/src/assistant/workspace-commands.ts'"
)
const day = '2026-11-11'
let checked = 0
function steps(prompt, kinds, basis = day) {
  const result = parseWorkspacePlan(prompt, basis)
  assert.equal(result?.kind, 'plan', prompt)
  assert.equal(result.prompt, prompt)
  assert.equal(result.basisDate, basis)
  assert.deepEqual(result.steps.map(step => step.command.kind), kinds)
  for (const step of result.steps) {
    assert.deepEqual(parseWorkspaceCommand(step.prompt, basis), step.command)
    assert.equal('requestKey' in step, false)
  }
  console.log('  ✓ 업무 분리와 각 단계 재해석 ' + prompt)
  checked++
  return result.steps.map(step => step.command)
}

// 한 문장의 업무 순서와 직접 쓴 인용문을 그대로 유지한다.
const [meeting, task, message] = steps(
  '비서야, 내일 오후 3시 교무회의 일정 잡고, 회의자료 준비를 할 일로 추가하고, 이민준 선생님에게 “내일 회의입니다” 메시지 초안 만들어줘',
  ['calendar', 'task', 'messageDraft'])
assert.equal(meeting.startTime, '15:00')
assert.equal(meeting.title, '교무회의')
assert.equal(task.prompt, '회의자료 준비를 할 일로 추가해줘')
assert.equal(message.body, '내일 회의입니다')
assert.deepEqual(message.firstTurn.names, ['이민준'])

const [search, calendar, collect, notice] = steps(
  '학교 자료에서 출장 찾고, 내일 오후 3시 교무회의 일정 잡고, 같은 제목으로 그날까지 수합 요청하고, 이민준 선생님에게 이 내용으로 메시지도 써줘',
  ['search', 'calendar', 'collectionDraft', 'messageDraft'])
assert.equal(search.query, '출장')
assert.equal(calendar.date, '2026-11-12')
assert.equal(collect.title, '교무회의')
assert.deepEqual(collect.firstTurn, { names: [], dueDate: '2026-11-12' })
assert.equal(notice.body, '교무회의')
assert.deepEqual(notice.firstTurn, { names: ['이민준'] })

for (const ref of ['같은 날', '같은 날짜에', '그날']) {
  const [form, review] = steps('금요일까지 행사 계획서 수합하고, ' + ref + ' 종일 자료 검토 일정도 잡아주세요', ['collectionDraft', 'calendar'])
  assert.equal(form.firstTurn.dueDate, '2026-11-13')
  assert.equal(review.date, form.firstTurn.dueDate)
  assert.equal(review.title, '자료 검토')
  assert.equal(review.allDay, true)
  assert.equal(review.audienceQueries, undefined)
}
const [, newYear] = steps('내일 종일 행사 일정 잡고 같은 기한으로 계획서 수합 요청해줘', ['calendar', 'collectionDraft'], '2026-12-31')
assert.deepEqual(newYear.firstTurn, { names: [], dueDate: '2027-01-01' })
const [, form] = steps('내일 종일 교무회의 일정 잡고, 같은 제목으로 금요일까지 수합 요청해줘', ['calendar', 'collectionDraft'])
assert.equal(form.title, '교무회의')
assert.equal(form.firstTurn.dueDate, '2026-11-13')
const [, todo] = steps('내일 종일 자료 검토 일정 잡고, 이 내용으로 할 일도 추가해줘', ['calendar', 'task'])
assert.equal(todo.prompt, '자료 검토 할 일 추가해줘')
const [, due] = steps('금요일까지 행사 자료 수합 요청하고 같은 기한으로 문서 정리 할 일도 추가해줘', ['collectionDraft', 'task'])
assert.equal(due.prompt, '2026-11-13까지 문서 정리 할 일 추가해줘')
const [, prep] = steps('내일까지 회의 준비를 할 일로 추가하고, 같은 제목으로 그날 종일 일정도 잡아줘', ['task', 'calendar'])
assert.equal(prep.title, '회의 준비')
assert.equal(prep.date, '2026-11-12')
const [, forward] = steps('내일 종일 자료 검토 일정 잡고, 이 내용으로 이민준 선생님에게 메시지도 써줘', ['calendar', 'messageDraft'])
assert.deepEqual(forward.firstTurn.names, ['이민준'])
assert.equal(forward.body, '자료 검토')
const [, reminder] = steps('1. 내일 종일 자료 검토 일정 잡아줘\n2. 그날까지 회의록 수합 요청해줘', ['calendar', 'collectionDraft'])
assert.equal(reminder.firstTurn.dueDate, '2026-11-12')
const [named, unnamed] = steps('이민준 선생님에게 “행사 준비” 메시지 초안 만들고, 금요일까지 행사 자료 수합도 요청해줘', ['messageDraft', 'collectionDraft'])
assert.deepEqual(named.firstTurn.names, ['이민준'])
assert.deepEqual(unnamed.firstTurn.names, [])

const [firstTask, secondTask] = steps('채점 확인 할 일로 추가하고, 인쇄 확인도 할 일로 추가해줘', ['task','task'])
assert.equal(firstTask.prompt, '채점 확인 할 일로 추가해줘')
assert.equal(secondTask.prompt, '인쇄 확인 할 일로 추가해줘')
const [,addition] = steps('채점 확인 할 일로 추가하고, 생활 지도 할 일도 추가해줘', ['task','task'])
assert.equal(addition.prompt, '생활 지도 할 일 추가해줘')
const [event, headsUp] = steps('내일 오후 3시 반에 협의실에서 학년 회의 잡아주고 김하늘 선생님께 알려줘', ['calendar','messageDraft'])
assert.equal(event.startTime, '15:30')
assert.equal(event.title, '학년 회의')
assert.equal(event.location, '협의실')
assert.equal(headsUp.body, '')
assert.deepEqual(headsUp.firstTurn.names,['김하늘'])
for (const phrase of ['회의 안내해줘', '그 회의 일정도 메시지로 알려줘', '일정도 전해 주세요']) {
  const [,next] = steps('내일 오후 3시 교무회의 잡고 이민준 선생님께 ' + phrase, ['calendar','messageDraft'])
  assert.equal(next.body, '')
  assert.deepEqual(next.firstTurn.names, ['이민준'])
}
for (const request of [
  '1. 내일까지 회의 자료 확인을 할 일로 추가해줘\n2. 내일까지 회의 자료 확인 할 일로 추가해줘',
  '채점 확인 할 일로 추가해줘 그리고 채점 확인 할 일로 등록해줘',
  '1. 내일까지 회의 자료 확인 할 일로 추가해줘\n2. 자료실 열어줘\n3. 할 일 추가: 2026-11-12까지 회의 자료 확인',
]) {
  const answer = parseWorkspacePlan(request, day)
  assert.equal(answer?.kind, 'clarify', request)
  assert.match(answer.message, /제목과 기한이 같은 할 일/)
  console.log('  ✓ 같은 제목과 기한의 할 일 두 번 등록 보류')
  checked++
}
steps('1. 내일까지 회의 자료 확인 할 일로 추가해줘\n2. 모레까지 회의 자료 확인 할 일로 추가해줘', ['task','task'])
const [,noName] = steps('내일 오후 3시 학년 회의 잡고 안내 메시지 초안 만들어줘', ['calendar','messageDraft'])
assert.equal(noName.body, '')
assert.deepEqual(noName.firstTurn.names, [])
// 인용문·콜론 본문은 지시어, 조건문 또는 다른 부탁처럼 보여도 원문이다.
const body = '💬 비가 오면 그날 자료 수합하고, 일정 잡고, 같은 제목으로 할 일 추가해줘'
const [, quoted] = steps('행사 자료를 금요일까지 수합 요청하고, 이민준 선생님에게 “' + body + '” 메시지도 작성해 주실 수 있을까요?', ['collectionDraft', 'messageDraft'])
assert.equal(quoted.body, body)
const [, literal] = steps('시간표 보여줘 그리고 메시지 초안: ' + body, ['navigate', 'messageDraft'])
assert.equal(literal.body, body)

// 출처가 불분명한 정보, 충돌하는 날짜, 조건·부정, 위험한 최종 요청은 일부 단계도 실행 후보로 만들지 않는다.
for (const text of [
  '내일 종일 회의 일정 잡고, 비가 오면 안내장 확인 할 일 추가해줘',
  '내일 종일 회의 일정 잡고, 등록하지 말고 행사 자료 수합 요청해줘',
  '내일 종일 회의 일정 잡고, 전체 공개해줘',
  '내일 종일 회의 일정 잡고, 같은 날 모레 행사 자료 수합 요청해줘',
  '내일 종일 회의 일정 잡고, 같은 날 그날까지 행사 자료 수합 요청해줘',
  '회의 일정 잡고, 그날까지 자료 수합 요청해줘',
  '학교 자료에서 출장 찾고, 같은 제목으로 할 일 추가해줘',
  '내일 종일 회의 일정 잡고, 시간표 열고, 그날까지 자료 수합 요청해줘',
  '이민준 선생님에게 “안내” 메시지 초안 만들고, 이 내용으로 할 일 추가해줘',
  '내일 학생 상담 일정 잡고, 이민준 선생님에게 이 내용으로 메시지 써줘',
  '내일 회의 준비 할 일 추가하고, 같은 기한으로 계획서 수합 요청해줘',
  '금요일까지 행사 수합 요청하고, 같은 기한으로 모레까지 결과 정리 할 일 추가해줘',
  '금요일까지 행사 수합 요청하고, 같은 제목으로 다른 내용 할 일 추가해줘',
  '금요일까지 계획서 수합하고, 같은 대상에게 “확인” 메시지 써줘',
  '자료 확인 할 일 추가하고, 안내장 확인 할 일 추가해줘',
  '자료 확인 할 일 추가하고, 자료 확인도 할 일 추가해줘',
  '자료 확인 할 일 추가하고, 자료확인 할 일도 추가해줘',
  '자료 확인 할 일 추가하고, “자료 확인”도 할 일 추가해줘',
  '내일 학년 회의 잡아주고 그 선생님들께 알려줘',
  '내일 학년 회의 잡아주고 모든 선생님께 알려줘',
  '내일 학년 회의 잡아주고 이민준 선생님께 회의 일정도 알려주지 말아줘',
  '내일 학년 회의 잡아주고 이민준 선생님께 회의 일정도 바로 전송해줘',
  '내일 학년 회의 잡아주고 이민준 선생님께 회의 내용을 안내해줘',
  '내일 학년 회의 잡아주고 전체에게 안내 메시지 초안 만들어줘',
  '내일 학년 회의 잡아주고 안내 메시지 초안 만들어서 바로 보내줘',
  '내일 학년 회의 잡아주고 비가 오면 이민준 선생님께 알려줘',
  '메시지 초안: 내일 종일 회의 일정 잡고, 회의록 수합 요청해줘',
  '자료 검토 할 일 추가하고, 이민준 선생님에게 “자료 수합하고, 내일 종일 회의 일정 잡아줘',
]) {
  const parsed = parseWorkspacePlan(text, day)
  assert.notEqual(parsed?.kind, 'plan', text)
  console.log('  ✓ 모호한 요청 보류 ' + text)
  checked++
}
const tooMany = parseWorkspacePlan('시간표 보여주고, 학교 자료에서 출장 찾고, 행사자료 점검 할 일 추가하고, 내일 종일 검토 일정도 잡고, 같은 기한으로 자료 수합해줘', day)
assert.equal(tooMany.kind, 'clarify')
assert.match(tooMany.message, /4개/)
assert.equal('steps' in tooMany, false)
console.log('  ✓ 네 단계를 넘는 복합 업무를 잘라서 실행하지 않는다')
console.log('복합 업무 연결·정보 재사용 ' + (checked + 1) + '건 통과')
