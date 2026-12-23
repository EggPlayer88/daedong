import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { parseWorkspaceCommand, parseWorkspacePlan, sequenceTaskInput, continueCalendar } = await loadBrowserModule(`
  export * from '../apps/workhub/src/assistant/workspace-commands.ts'
  export * from '../apps/workhub/src/assistant/workspace-plan.ts'
  export * from '../apps/workhub/src/assistant/plan-task-input.ts'
  export * from '../apps/workhub/src/assistant/calendar-conversation.ts'
`)
const basis = '2026-12-14', tomorrow = '2026-12-15'
// 실제 패널처럼 먼저 업무 나누기를 시도한다. 시험용 이름과 기준일만 사용한다.
const parse = prompt => parseWorkspacePlan(prompt, basis) ?? parseWorkspaceCommand(prompt, basis)
let count = 0
function passed(prompt) {
  count++
  console.log('  ✓ ' + prompt.replace(/\s+/g, ' '))
}
function check(prompt, expected) {
  assert.deepEqual(parse(prompt), { ...expected, prompt }, prompt)
  passed(prompt)
}

const body = '비가 그치면 모여 주세요.\n자료는 “기한: 내일”로 적고  전송하지 마세요.'
for (const prompt of [
  `메신저로 김하늘 선생님께 "${body}"라고 보내 주실래요?`,
  `김하늘 쌤한테 "${body}"라고 메신저로 좀 보내 줄 수 있겠어요?`,
  `김하늘 선생님께 "${body}"라고 전해 주시겠습니까?`,
  `"${body}"를 김하늘 선생님께 쪽지로 보내 줘`,
  `김하늘 선생님께 "${body}" 메시지 작성 부탁드립니다.`,
]) check(prompt, { kind: 'messageDraft', body, firstTurn: { names: ['김하늘'] } })
check('메신저로 김하늘 선생님께 제출하지 않은 자료를 확인해 달라는 메시지 초안 작성 부탁드려요', {
  kind: 'messageDraft', body: '제출하지 않은 자료를 확인해 주세요', firstTurn: { names: ['김하늘'] },
})

for (const prompt of [
  '내일까지 김하늘 선생님에게서 활동 보고서를 모아 주세요',
  '활동 보고서를 김하늘 선생님으로부터 내일까지 제출받아 주시겠습니까?',
  '김하늘 선생님한테서 내일까지 활동 보고서 좀 받아 줄 수 있겠어요?',
  '김하늘 선생님께 내일까지 활동 보고서 수합을 부탁드립니다',
]) check(prompt, { kind: 'collectionDraft', title: '활동 보고서', instructions: '',
  firstTurn: { names: ['김하늘'], dueDate: tomorrow } })
check('다음 주 수요일까지 평가계획서 좀 모아 줘', {
  kind: 'collectionDraft', title: '평가계획서', instructions: '', firstTurn: { names: [], dueDate: '2026-12-23' },
})
check('김하늘 선생님과 박나래 선생님으로부터 이번 주 금요일까지 서면 보고서를 수합해 주실 수 있겠어요?', {
  kind: 'collectionDraft', title: '서면 보고서', instructions: '', firstTurn: { names: ['김하늘', '박나래'], dueDate: '2026-12-18' },
})

for (const prompt of [
  '내 할 일에 내일까지 자료 확인을 추가 부탁드려요',
  '내일까지 내 할 일에 자료 확인을 추가 부탁해요',
  '내일까지 자료 확인을 내 할 일로 등록 부탁드립니다',
  '내일까지 자료 확인 할 일 목록에 적어 둬',
  '내일까지 자료 확인 개인 할 일에 하나만 넣어 주시겠습니까?',
]) {
  check(prompt, { kind: 'task' })
  assert.deepEqual(sequenceTaskInput(prompt, basis), { title: '자료 확인', notes: '', dueDate: tomorrow }, prompt)
}

const meeting = { kind: 'calendar', date: tomorrow, title: '학년 협의회', allDay: false,
  startTime: '15:30', endTime: '16:00', location: '협의실' }
for (const prompt of [
  '내일 오후 세 시 반부터 네 시까지 협의실에서 학년 협의회 잡아 줄래?',
  '내일 오후세시반부터네시까지 협의실에서 학년 협의회 하나만 잡아 주세요',
  '캘린더에 내일 오후 3시 반부터 4시까지 협의실에서 학년 협의회를 넣어 놔',
  '내일 오후 3시 반부터 4시까지 협의실에서 학년 협의회 일정 등록 부탁드릴게요',
  '내일 일정에 오후 세 시 반부터 네 시까지 협의실에서 학년 협의회 등록 부탁드릴게요',
]) check(prompt, meeting)
check('내일 오후 세 시 반부터 네 시까지 협의실에서 학년 협의회 하나 잡아 줘. 참석자는 김하늘 선생님이야.', {
  ...meeting, audienceQueries: ['김하늘'],
})
check('내일 오후 한 시부터 두 시까지 한 시절 회고 연수 하나 잡아 줘!!', {
  kind: 'calendar', date: tomorrow, title: '한 시절 회고 연수', allDay: false, startTime: '13:00', endTime: '14:00',
})
check('내일 오전 열한 시부터 오후 한 시까지 교무실에서 교과 협의회 잡아줘', {
  ...meeting, title: '교과 협의회', startTime: '11:00', endTime: '13:00', location: '교무실',
})
check('내일 오후 열두 시부터 한 시간 “세 시에 등록하지 말고” 일정 추가 부탁합니다', {
  kind: 'calendar', date: tomorrow, title: '“세 시에 등록하지 말고”', allDay: false, startTime: '12:00', endTime: '13:00',
})
const partial = parse('내일 학년 협의회 하나 잡아 줘')
const completed = continueCalendar(partial, '오후 세 시부터 한 시간 반', basis)
assert.equal(completed.kind, 'calendar')
assert.deepEqual([completed.command.startTime, completed.command.endTime], ['15:00', '16:30'])
passed('일정 이어 쓰기에서 오후 세 시부터 한 시간 반')

for (const prompt of [
  '결재가 떨어지면 활동지 수합 부탁드려요',
  '취소 시 김하늘 선생님께 “회의” 쪽지 보내 줘',
  '비가 그치면 내일 학년 협의회 잡아 줄래?',
  '서류가 도착하면 내 할 일에 제출 확인 추가 부탁드립니다',
  '전달하지 않고 김하늘 선생님께 “회의”라고 보내 줘',
  '등록은 안 하고 할 일 추가하지 말아 주세요',
  '김하늘 선생님께 “회의”라고 보내지 말고 내일 학년 협의회 잡아 줘',
  '전교사에게 “회의 자료”라고 보내 주세요',
  '김하늘 선생님께 “회의”라고 메신저로 보내 줘. 대상은 박나래',
  '메일로 김하늘 선생님께 “회의”라고 보내 줘',
  '내일 김하늘 선생님께 “회의”라고 메신저로 보내 줄래?',
  '김하늘 선생님께 “닫지 않은 메시지 메신저로 보내 주세요',
  '학생 명단에서 박하나 선생님께 “확인”이라고 보내 줘',
  '자료실에서 내일까지 보고서를 모아 줘',
  '학급 자료를 모아 줘',
  '내일까지 여행 자료 모아 줘',
  '박나래 선생님한테 전화 받아 줘',
  '“내일 학년 협의회 잡아 줘”라고 입력하면 어떻게 돼?',
  '“김하늘 쌤한테 쪽지로 보내 줘”',
  '내일까지 계획서 모아 줘. 학년 회의 잡아 줘',
  '협의회 잡아 줘. 내일까지 계획서 수합해 줘',
  '내 할 일에 안전 점검 추가해 줘. 이번 주 금요일까지 자료 수합해 줘',
  '내 할 일에 대한 설명을 작성해 줘',
  '내 할 일에 메모 추가해줘',
  '일정에 대한 문서를 작성해줘',
  '포스터에 넣을 캘린더 작성 부탁해요',
  '내일 또는 모레까지 보고서 수합해 주세요',
  '다음 주 학년 협의회 잡아 줘',
  '다다음 주 월요일 회의 일정 추가해 주세요',
  '내일 세 시에 협의회 잡아 줘',
  '내일 오후 세 시쯤 협의회 잡아 줘',
  '내일 오후 3시 전후로 캘린더에 추가 부탁드려요',
  '내일 오후 세 시부터 네 시까지 두 시간 회의 잡아 줘',
]) {
  const actual = parse(prompt)
  assert.ok(!actual || actual.kind === 'clarify', prompt + ' ' + JSON.stringify(actual))
  passed('한 건으로 해석하지 않음 · ' + prompt)
}
const conditional = parse('내일 비가 오면 이민준 선생님께 “교실에서 만나요.”라고 메시지 보내 주세요')
assert.equal(conditional?.kind, 'clarify')
assert.match(conditional.message, /지금 할 업무 한 건만/)
passed('조건을 수신자 이름보다 먼저 확인')
console.log(`교사 구어체·높임말, 일정 이어 쓰기와 오인 방지 ${count}건 통과`)
