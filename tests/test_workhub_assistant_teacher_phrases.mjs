import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { parseWorkspaceCommand, parseWorkspacePlan } = await loadBrowserModule(`
  export * from '../apps/workhub/src/assistant/workspace-commands.ts'
  export * from '../apps/workhub/src/assistant/workspace-plan.ts'
`)
const basis = '2026-12-14'
const tomorrow = '2026-12-15'
const friday = '2026-12-18'
// UI에서 업무 나누기가 단일 명령보다 먼저 처리된다. 잘못 나뉜 요청도 실패로 본다.
const parse = text => parseWorkspacePlan(text, basis) ?? parseWorkspaceCommand(text, basis)
const daily = (view, date = basis) => ({ kind: 'daily', view, date })
const swap = (period, reason, task = 'timetableExchange', date = tomorrow) => ({
  kind: 'specialist', task, timetableHint: { date, period, ...(reason && { reason }) },
})
const message = (body, ...names) => ({ kind: 'messageDraft', body, firstTurn: { names } })
const collect = (title, ...names) => ({
  kind: 'collectionDraft', title, instructions: '', firstTurn: { names, dueDate: friday },
})
const meeting = (title, startTime, endTime, location) => ({
  kind: 'calendar', date: tomorrow, title, startTime, endTime, allDay: false, ...(location && { location }),
})
const change = (query, value) => ({
  kind: 'taskChange', query, change: value ? { kind: 'dueDate', value } : { kind: 'complete' },
})
const search = (query, kind = 'knowledge') => ({ kind: 'search', query, kinds: [kind] })

const examples = [
  ['오늘 업무 요약해줘', daily('overview')],
  ['오늘 내가 해야 할 일 뭐 있어?', daily('overview')],
  ['오늘 뭐 해야 하나요?', daily('overview')],
  ['업무 알림 좀 확인해 줄 수 있어요?', daily('notifications')],
  ['내일 급식 뭐 나와요?', daily('meals', tomorrow)],
  ['오늘 점심 메뉴가 뭐야?', daily('meals')],
  ['내일 시간표 보여줘', daily('lessons', tomorrow)],
  ['내일 수업 뭐 있어요?', daily('lessons', tomorrow)],
  ['이번 주 금요일 내 수업 좀 알려 줄래?', daily('lessons', friday)],
  ['내일 3교시 출장이라 수업 교체해줘', swap(3, '출장')],
  ['내일 출장이라 3교시 수업 좀 바꿔 줄 수 있어요?', swap(3, '출장')],
  ['내일 4교시 수업을 연수 때문에 교환해 주세요', swap(4, '연수')],
  ['이번 주 금요일 2교시 대강 부탁해요', swap(2, undefined, 'timetableSubstitute', friday)],
  ['내일 회의가 있어서 5교시 수업 대강 요청해 줘요', swap(5, '회의', 'timetableSubstitute')],
  ['내일 3교시 내 수업 교체 부탁드립니다', swap(3)],
  ['내일 오후 1시부터 2시간 회의 일정 잡아줘', meeting('회의', '13:00', '15:00')],
  ['내일 오후 3시 반에 협의실에서 학년 회의 좀 잡아 줄 수 있어요?', meeting('학년 회의', '15:30', null, '협의실')],
  ['내일 오후 2시부터 3시까지 학년 협의회 일정에 넣어 주세요', meeting('학년 협의회', '14:00', '15:00')],
  ['내일 15:00~16:00 부장 회의 일정으로 등록해 줄 수 있을까?', meeting('부장 회의', '15:00', '16:00')],
  ['내일 오후 4시 상담 일정을 좀 잡아 주시겠어요?', meeting('상담', '16:00', null)],
  ['김하늘 선생님께 “자료 확인 부탁드립니다.” 메시지 써줘', message('자료 확인 부탁드립니다.', '김하늘')],
  ['김하늘 선생님께 “내일 회의는 3시입니다.”라고 메시지 보내 주세요', message('내일 회의는 3시입니다.', '김하늘')],
  ['김하늘 선생님과 박나래 선생님한테 “확인해 주세요!” 쪽지 좀 써 줄 수 있어요?', message('확인해 주세요!', '김하늘', '박나래')],
  ['김하늘 쌤께 “내일까지 확인 바랍니다.” 메세지 초안 만들어줘요', message('내일까지 확인 바랍니다.', '김하늘')],
  ['이번 주 금요일까지 계획서 수합 부탁해요', collect('계획서')],
  ['18일까지 김하늘 선생님에게서 연수 결과를 수합해 주세요', collect('연수 결과', '김하늘')],
  ['김하늘 선생님한테 이번 주 금요일까지 평가 계획서를 좀 수합해 줄 수 있나요?', collect('평가 계획서', '김하늘')],
  ['수업 자료를 김하늘 선생님께 12월 18일까지 수합 요청 부탁드립니다', collect('수업 자료', '김하늘')],
  ['박나래 선생님께 18일까지 “교육과정 자료” 수합 초안 좀 만들어줘요', collect('교육과정 자료', '박나래')],
  ['할 일 제출 자료 확인을 완료해 주세요', change('제출 자료 확인')],
  ['수행평가 채점 할 일을 좀 완료해 줄 수 있을까요?', change('수행평가 채점')],
  ['할 일 안내장 작성 기한을 이번 주 금요일로 바꿔 주실 수 있어요?', change('안내장 작성', friday)],
  ['내 할 일 인쇄 확인 마감일을 내일로 좀 바꿔줘', change('인쇄 확인', tomorrow)],
  ['학교 자료에서 출장 규정 좀 찾아 줄 수 있어요?', search('출장 규정')],
  ['학교 자료실에서 “출장 규정”을 보여 주실 수 있을까요?', search('출장 규정')],
  ['문서함에서 회의록 검색 부탁드립니다', search('회의록', 'document')],
  ['메신저에서 체험학습 좀 찾아봐 줘', search('체험학습', 'message')],
  ['내 할 일에서 채점 찾아주세요', search('채점', 'task')],
  ['메신저 좀 열어 줘요', { kind: 'navigate', page: 'messages' }],
  ['인수인계 매뉴얼 좀 만들어 줄 수 있어요?', { kind: 'specialist', task: 'handoverManual' }],
]

let passed = 0
for (const [prompt, command] of examples) {
  const withPrompt = ['calendar', 'messageDraft', 'collectionDraft', 'taskChange'].includes(command.kind)
  try {
    assert.deepEqual(parse(prompt), withPrompt ? { ...command, prompt } : command)
    passed++
  } catch (error) {
    console.error('  ✗', prompt, JSON.stringify(error.actual), '기대', JSON.stringify(error.expected))
    process.exitCode = 1
  }
}
console.log(`교사 표현 무료 경로·필드 일치 ${passed}/${examples.length}`)

function check(name, run) {
  run()
  console.log('  ✓ ' + name)
}

check('출장 사유를 날짜보다 먼저 말해도 내 수업을 고르는 단서만 만든다', () => {
  for (const prompt of ['출장 때문에 내일 3교시 수업을 교환하고 싶어요', '내일 3교시에 출장이라 시간표를 바꾸고 싶습니다']) {
    assert.deepEqual(parse(prompt), swap(3, '출장'))
  }
})
check('전제·부정·대리 요청·여러 업무를 한 건의 실행 대상으로 만들지 않는다', () => {
  for (const text of [
    '내일 비가 오면 3교시 수업을 바꿔 줄 수 있어요?',
    '출장이 취소되면 평가 계획서 수합 부탁드립니다',
    '회의가 끝나면 내일 연수 일정에 추가해 줄래요?',
    '비가 오면 김하늘 선생님께 “우천 취소”라고 메시지 보내줘',
    '출장을 승인하면 내 할 일 출장 준비 완료해 줄 수 있나요?',
    '내일 김하늘 선생님 3교시 수업 대강 부탁해요',
    '내일 3교시 교환을 승인해 주실 수 있어요?',
    '내일 출장이라 3교시 수업을 바꾸지 말아 주세요',
    '계획서 제출 할 일을 완료하지 말아줘',
    '출력하지 말고 문서 수합 부탁해요',
    '메시지는 보내지 않고 시험 계획서 수합 부탁드립니다',
    '김하늘 선생님께 “확인” 메시지 보내주고 정산서 수합 부탁해요',
    '계획서 수합 부탁합니다. 회의 일정 잡아 주시겠어요?',
    '활동 보고서 수합 좀 부탁해. 내일 오후 3시 회의 일정 잡아줘',
    '활동 보고서 수합 좀 요청 부탁드립니다. 회의 일정에 넣어 주세요.',
    '안전 점검 할 일을 완료해 주세요. 내일 회의 일정에 넣어줘',
    '메신저 좀 열어줘. 내일 일정 만들어줘',
    '회의 일정에 넣어 줘요. 학년 계획서 수합 부탁드립니다',
    '“내일 4교시 수업 교환해 주세요”',
    '예시: 내일 수업 뭐 있어요?',
    '박나래 선생님께 “회의” 쪽지 써줘라는 말이 어떤 뜻이야?',
  ]) {
    const result = parse(text)
    assert.ok(!result || result.kind === 'clarify', text + ' ' + JSON.stringify(result))
  }
})
check('받는 사람이 없거나 불명확하면 설명이나 작성 요청을 발송 초안으로 보내지 않는다', () => {
  for (const text of [
    '전체 교사에게 “회의” 메시지 보내 줘요',
    '이 메시지 보내주세요',
    '김하늘 선생님께 자료를 첨부한 메시지 보내주세요',
    '김하늘 선생님 말고 박나래 선생님께 “회의” 쪽지 보내 주세요',
    '김하늘 선생님께 “인용을 닫지 않았어요 메시지 보내주세요',
  ]) assert.equal(parse(text)?.kind, 'clarify', text)
})
check('인용 본문과 명시한 제목에 든 조건·요청·줄바꿈은 데이터로 남긴다', () => {
  const collection = '업무 계획서 수합해 주세요. 대상은 김하늘 선생님입니다. 기한은 이번 주 금요일입니다.'
  assert.deepEqual(parse(collection), { ...collect('업무 계획서', '김하늘'), prompt: collection })
  const body = '비가 오면 회의를 취소해 주세요.\n김하늘 선생님께 “자료”를 보내 주세요.'
  const prompt = '박나래 선생님께 "' + body + '"라고 메시지 보내 주세요'
  assert.deepEqual(parse(prompt), { ...message(body, '박나래'), prompt })
  assert.equal(parse('수합 초안: 비가 오면 취소할 행사 목록').title, '비가 오면 취소할 행사 목록')
  assert.equal(parse('학교 자료에서 “좀 찾아 주세요” 검색 부탁드립니다').query, '좀 찾아 주세요')
  assert.equal(parse('문서함에서 무좀 찾아 주세요').query, '무좀')
  assert.equal(parse('내일 비가 오면 회의 대신 뭘 해야 할지 알려줘'), null)
})
check('공지 마감·미제출 확인도 다른 새 할 일과 똑같이 기존 모델에 원문을 맡기며 여기서 호출하지 않는다', () => {
  for (const prompt of ['공지 마감 확인 할 일로 추가해줘', '제출하지 않은 자료 확인 할 일에 등록해 주세요'])
    assert.deepEqual(parse(prompt), { kind: 'task', prompt })
})
check('나눈 업무에서 내일 수업을 오늘 요약과 구분하고 날짜와 표시 내용을 맞춘다', () => {
  const plan = parse('오늘 내가 해야 할 일 뭐 있어?; 내일 수업 뭐 있어요?')
  assert.equal(plan.kind, 'plan')
  assert.deepEqual(plan.steps.map(step => step.label), ['오늘 업무 요약', tomorrow + ' 내 수업'])
  assert.deepEqual(plan.steps.map(step => step.command), [daily('overview'), daily('lessons', tomorrow)])
})
check('메시지·메세지·쪽지 초안은 인용문과 콜론 뒤 본문을 같은 무료 경로로 넘긴다', () => {
  for (const name of ['메시지', '메세지', '쪽지']) {
    for (const body of ['회의는 3시입니다', '쪽지와 메세지 모두 확인 바랍니다.\n비가 오면 취소합니다.']) {
      for (const prompt of [
        '“' + body + '”라는 내용으로 ' + name + ' 초안 작성해 주실 수 있나요?',
        name + ' 초안: ' + body,
        name + ' 초안：' + body,
      ]) assert.deepEqual(parse(prompt), { kind: 'messageDraft', prompt, body })
    }
    const prompt = name + ' 초안: 수신자: 김하늘 선생님\n본문: 쪽지로 답장해 주세요.'
    assert.deepEqual(parse(prompt), { ...message('쪽지로 답장해 주세요.', '김하늘'), prompt })
  }
})
check('별칭을 쓴 초안도 본문을 독립 업무로 떼지 않고 중복 명령·전체 전송을 차단한다', () => {
  const body = '검토해 주세요.\n내일 시간표 보여줘'
  const prompt = '쪽지 초안: ' + body
  assert.deepEqual(parse(prompt), { kind: 'messageDraft', prompt, body })
  for (const text of [
    '메세지 초안: 안녕하세요\n쪽지 초안: 또 보냅니다',
    '쪽지 초안: 수신자: 김하늘\n본문: 회의\n메세지 초안: 공지',
    '메세지 초안: 전체 교사에게 보내주세요',
    '쪽지 초안을 만들어 바로 전송해 주세요',
    '메세지 초안을 만들어 바로 전송해 주실 수 있어요?',
  ]) assert.equal(parse(text)?.kind, 'clarify', text)
  assert.equal(parse('“쪽지 초안: 발송하지 마세요”'), null)
  assert.equal(parse('메세지 초안의 사용법을 알려줘'), null)
})
check('단일 수합과 연달아 요청한 수합의 부탁 표현을 같은 문법으로 해석한다', () => {
  const first = '활동 보고서 수합 좀 부탁해'
  assert.equal(parse(first).title, '활동 보고서')
  assert.equal(parse(first + '. 내일 오후 3시 회의 일정 잡아줘').kind, 'clarify')
})
