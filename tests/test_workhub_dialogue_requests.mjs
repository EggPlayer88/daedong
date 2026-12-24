import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { parseWorkspaceCommand, parseWorkspacePlan, quickTask } = await loadBrowserModule([
  'workspace-commands', 'workspace-plan', 'quick-work',
].map(name => "export * from '../apps/workhub/src/assistant/" + name + ".ts'").join('\n'))
const today = '2026-12-21'
const parse = prompt => parseWorkspacePlan(prompt, today) ?? parseWorkspaceCommand(prompt, today)
const actions = { availablePages:['assistant','tasks'], operations:{ prepareTaskCreate:()=>assert.fail('자동 저장 금지') } }

function check(name, run) {
  run()
  console.log('  ✓ ' + name)
}

check('할 일·일정에서 질문의 말머리만 빼고 요청 원문과 기한을 보존한다', () => {
  for (const title of ['공지 마감 확인','제출하지 않은 자료 확인','혹시나 하는 마음에 준비']) {
    for (const ending of ['주실 수 있나요?', '주실 수 있습니까?', '주실 수 있겠나요?', '주시면 감사하겠습니다.']) {
      const prompt = '혹시, 내일까지 ' + title + ' 할 일로 추가해 ' + ending
      const parsed = parse(prompt)
      assert.deepEqual(parsed, { kind:'task', prompt })
      assert.deepEqual(quickTask(parsed,today,actions), { title, notes:'', dueDate:'2026-12-22' })
    }
  }
  const labelled = parse('혹시 할 일 추가: 내일까지 공지 마감 확인, 메모는 혹시 변경 시 연락')
  assert.deepEqual(quickTask(labelled,today,actions),
    { title:'공지 마감 확인', notes:'혹시 변경 시 연락', dueDate:'2026-12-22' })
  assert.equal(quickTask(parse('혹시, 할 일 추가: 자료를'),today,actions).title, '자료를')
  const prompt = '비서야, 혹시 내일 오후 세 시 교무 회의 일정 잡아 주시면 좋겠어요'
  assert.deepEqual(parse(prompt), { kind:'calendar', prompt, title:'교무 회의', date:'2026-12-22',
    startTime:'15:00', endTime:null, allDay:false })
})

check('이름과 인용 본문을 분리하고 아직 선택되지 않은 후보와 문구만 넘긴다', () => {
  const request = '혹시 김하늘 선생님께 “혹시 내일 시간표는 어떻게 돼?”라는 메시지 써 주시면 감사하겠습니다.'
  assert.deepEqual(parse(request), { kind:'messageDraft', prompt:request, firstTurn:{ names:['김하늘'] },
    body:'혹시 내일 시간표는 어떻게 돼?' })
  for (const prompt of ['메시지 초안: 혹시 확인하셨나요?', '혹시 확인하셨나요? 라는 내용으로 메시지 초안 써주세요',
    '혹시 “혹시 확인하셨나요?”라는 내용으로 메시지 초안 써주세요'])
    assert.equal(parse(prompt).body,'혹시 확인하셨나요?')
  const prompt = '혹시 이번 주 금요일까지 김하늘 선생님께 계획서 수합 요청해 주시겠나요?'
  assert.deepEqual(parse(prompt), { kind:'collectionDraft', prompt, title:'계획서', instructions:'',
    firstTurn:{ names:['김하늘'],dueDate:'2026-12-25' } })
  assert.deepEqual(parse('혹시 학교 자료에서 “혹시” 찾아 주실 수 있습니까?'),
    { kind:'search', query:'혹시', kinds:['knowledge'] })
})

check('오늘 무엇부터 할지, 내 수업과 급식은 어떤지 묻는 짧은 말은 원본 조회로 처리한다', () => {
  for (const [prompt,view,date=today] of [
    ['오늘 뭐부터 하면 돼?', 'overview'], ['오늘 내 할 일 뭐 있지?', 'overview'],
    ['오늘 내가 어떤 일을 해야 할까요?', 'overview'], ['오늘 내 업무는 어떻게 돼?', 'overview'],
    ['오늘 수업이 뭐가 있지?', 'lessons'], ['오늘은 수업 몇 교시 있어?', 'lessons'],
    ['혹시 다음 주 수요일 내 수업은 어떻게 되나요?', 'lessons', '2026-12-30'],
    ['오늘 급식 메뉴가 어떻게 돼?', 'meals'], ['내일 점심 메뉴는 어떻게 될까요?', 'meals','2026-12-22'],
  ]) assert.deepEqual(parse(prompt), { kind:'daily', date, view }, prompt)
  assert.equal(parse('2026-02-30 내 수업은 어떻게 되나요?')?.kind, 'clarify')
})

check('담당 수합 진행·마감 임박·사전 준비를 구별해 지원되는 기간과 메뉴만 요청한다', () => {
  for (const [prompt,focus] of [
    ['수합 얼마나 진행됐어?', 'progress'], ['수합이 어떻게 되고 있어?', 'progress'],
    ['혹시 내가 맡은 수합 제출률이 몇 퍼센트인가요?', 'progress'],
    ['내가 담당하는 수합은 어디까지 진행됐나요?', 'progress'],
    ['마감이 다가오는 수합이 있을까?', 'due'], ['기한이 임박한 수합이 뭐가 있지?', 'due'],
  ]) assert.deepEqual(parse(prompt), { kind:'daily', date:today, view:'followups', focus }, prompt)
  for (const prompt of ['미리 준비해야 할 게 뭐가 있지?', '다음 2주 동안 챙겨야 할 일 알려줘',
    '이번 주와 다음 주에 미리 챙겨야 할 건 뭐야?', '내가 미리 준비해야 하는 업무가 있어?'])
    assert.deepEqual(parse(prompt), { kind:'daily', date:today, view:'upcoming' }, prompt)
})

check('지난번에 만든 업무의 제목 검색어에서 서술어와 수합 요청 표현은 뺀다', () => {
  for (const [prompt,repeat,query] of [['이전에 했던 수합 다시 만들어줘','collections'],
    ['지난번에 만든 체험학습 수합 다시 보여줘','collections','체험학습'],
    ['이전에 작성했던 수합 요청을 다시 보여줘','collections'],
    ['완료했던 할 일 다시 불러줘','tasks']])
    assert.deepEqual(parse(prompt), {kind:'daily', date:today, view:'repeat', repeat, ...(query && { query })}, prompt)
})

check('인용·조건·부정·방법 질문·공개 지시를 단일 업무로 실행하지 않는다', () => {
  for (const prompt of ['“수합이 어떻게 되고 있어?”', '수합 진행률이 어떻게 계산되나요?',
    '시간표는 어떻게 만들까?', '김하늘 선생님 수업은 어떻게 돼?', '급식 메뉴는 어떻게 짜나요?',
    '혹시 내일 비가 오면 회의 일정 잡아 주시면 좋겠어요',
    '공지 마감 확인 할 일로 추가해 주시면 회의 일정 잡아 주시면 좋겠어요',
    '혹시 공지 마감 확인 할 일로 추가하지 말아 주세요', '혹시 지난 수합 공개해 주시면 좋겠어요',
    '마감이 다가오는 수합이 있으면 전원에게 알려줘', '내 수업을 삭제해 주시겠나요?',
    '회의록 수합 요청해 주시겠나요? 점검 할 일로 추가해 주시면 좋겠어요',
    '다음 한 달 동안 미리 준비해야 할 일 알려줘', '지난 업무를 다시 작성하지 말아 주세요']) {
    const parsed = parse(prompt)
    assert.ok(!parsed || parsed.kind === 'clarify', prompt + ' ' + JSON.stringify(parsed))
  }
})
