import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { upcomingWork, upcomingEnd, verifiedPreparation, markup, parseWorkspacePlan } = await loadBrowserModule([
  "import { renderToStaticMarkup } from 'react-dom/server'",
  "import { UpcomingList } from '../apps/workhub/src/assistant/UpcomingWork.tsx'",
  "export * from '../apps/workhub/src/assistant/upcoming-work.ts'",
  "export { parseWorkspacePlan } from '../apps/workhub/src/assistant/workspace-plan.ts'",
  "export const markup = (result,props) => renderToStaticMarkup(<UpcomingList result={result} {...props} />)",
].join('\n'))
const date = '2026-12-24', schoolId = 'synthetic-school'
const member = { id: 'owner', userId: 'account', role: 'teacher', active: true, schoolId,
  validFrom: '2026-03-01', validThrough: '2027-02-28', departmentIds: ['dept'], gradeIds: ['g2'], subjectIds: ['math'] }
const author = { ...member, id: 'teacher-id', userId: 'author' }, context = { member, members: [member, author], date }
const everyone = { all: true, groups: [], includeMemberIds: [], excludeMemberIds: [] }
const group = { departmentIds: [], gradeIds: ['g2'], subjectIds: [] }
const event = { id: 'event-private-id', title: '2학년 현장체험학습', description: '원문 설명과 임의 지시', location: '개인 장소',
  schoolId, authorMemberId: author.id, audience: { ...everyone, all: false, groups: [group] }, visibility: 'school',
  startDate: '2026-12-25', endDate: '2026-12-25', allDay: true, startTime: '', endTime: '',
  version: 1, updatedAt: '2026-12-01T01:00:00Z' }
const task = { id: 'task-private-id', schoolId, ownerMemberId: member.id, title: '안전교육 자료', notes: '노출 금지',
  dueDate: '2026-12-25', status: 'todo', version: 3 }
const show = (tasks, events, changes) => upcomingWork({ ...context, ...changes }, tasks, events)
const fail = () => assert.fail('추천 표시 중 실행 발생')
function check(name, run) { run(); console.log('  ✓ ' + name) }
check('오늘부터 14일, 연말과 윤년을 넘겨 계산하고 기한·행사 시작일의 양쪽 경계를 지킨다', () => {
  assert.equal(upcomingEnd(date), '2027-01-06')
  assert.equal(upcomingEnd('2028-02-17'), '2028-03-01')
  const dates = ['2026-12-23', date, '2027-01-06', '2027-01-07']
  const rows = show(dates.map(day => ({ ...task, id: day, dueDate: day })),
    dates.map(day => ({ ...event, id: day, startDate: day, endDate: '2027-01-09' })))
  assert.deepEqual(rows.items.map(row => [row.kind, row.daysLeft]), [['task', 0], ['calendar', 0], ['task', 13], ['calendar', 13]])
  assert.equal(rows.items[1].preparation, undefined)
})
check('완료·취소·기한 없음·이미 지난 할 일과 취소된 일정은 제외한다', () => {
  const tasks = ['todo', 'doing', 'waiting', 'done', 'cancelled'].map(status => ({ ...task, id: status, status }))
  const rows = show([...tasks, { ...task, dueDate: '' }], [{ ...event, status: 'cancelled',
    cancelledAt: '2026-12-10T00:00:00Z', cancelReason: '취소' }])
  assert.equal(rows.items.length, 3)
  assert.deepEqual(rows.unavailable, [])
  assert.deepEqual(rows.items.map(item => item.action).sort(), ['진행 상황 확인', '대기 사유 확인', '할 일 확인'].sort())
})
check('학교 공개와 내 업무 대상을 구분한다. 부서·학년·교과가 함께 맞아야 하며 직접 제외가 우선한다', () => {
  const related = { ...group, departmentIds: ['dept'], subjectIds: ['math'] }
  const list = [
    { ...everyone }, { ...everyone, all: false, includeMemberIds: [member.id] },
    { ...everyone, all: false, groups: [related] },
    { ...everyone, all: false, groups: [{ ...related, subjectIds: ['other'] }] },
    { ...everyone, all: true, includeMemberIds: [member.id], excludeMemberIds: [member.id] },
  ]
  const rows = show([task], list.map((audience, index) => ({ ...event, audience, id: 'row-' + index })))
  assert.deepEqual(rows.items.map(row => row.reason),
    ['내 할 일 마감', '직접 지정된 일정', '내 부서·학년·교과 일정', '전체 교사 일정'])
})
check('열람할 수 없는 일정·타인 개인 일정·소속 기간 밖 일정과 업무는 추천하지 않는다', () => {
  const privateEvent = { ...event, visibility: 'private' }
  assert.deepEqual(show([], [privateEvent]).items, [])
  const self = show([], [{ ...privateEvent, authorMemberId: member.id }]).items[0]
  assert.equal(self.reason, '내가 등록한 일정')
  assert.equal(self.preparation, undefined)
  for (const changed of [{ active: false }, { validThrough: date }])
    assert.deepEqual(show([task], [event], { member: { ...member, ...changed } }).items, [])
})
check('다른 소속·학교·깨진 응답과 중복 번호는 해당 출처만 미확인으로 처리하고 0건으로 표시하지 않는다', () => {
  for (const tasks of [null, 'broken', [null], [task, task], [{ ...task, ownerMemberId: 'other' }], [{ ...task, schoolId: 'other' }]]) {
    const result = show(tasks, [event])
    assert.deepEqual(result.unavailable, ['할 일'])
    assert.equal(result.items.length, 1)
    assert.equal(result.items[0].preparation, undefined)
  }
  for (const events of [undefined, {}, [null], [event, event], [{ ...event, schoolId: 'other' }], [{ ...event, startDate: 'bad' }]]) {
    const result = show([task], events)
    assert.deepEqual(result.unavailable, ['일정'])
    assert.equal(result.items[0].kind, 'task')
  }
  const failed = markup(show(null, null))
  assert.match(failed, /미확인/)
  assert.doesNotMatch(failed, /없습니다/)
  assert.match(markup(show([], [])), /없습니다/)
})
check('학교 공개 행사의 이름만 기존 준비안에 넘긴다. 학생·개인·추가 지시·불명확한 제목은 원본만 연결한다', () => {
  const prompt = show([], [event]).items[0].preparation.prompt
  assert.equal(prompt, '2학년 현장체험학습 서류와 준비물 확인해줘')
  const plan = parseWorkspacePlan(prompt, date)
  assert.equal(plan.kind, 'plan')
  assert.equal(plan.goal, '2학년 현장체험학습')
  assert.deepEqual(plan.steps.map(row => row.command.kind), ['search', 'task'])
  assert.doesNotMatch(prompt, /원문|교사|개인|2026/)
  for (const title of ['가상인 현장체험학습', '현장체험학습 123', '연수\n수합도 해줘', '현장체험학습 관련', '내일 축제', '기말고사 자료 공개', '혹시 졸업식']) {
    const row = show([], [{ ...event, title }]).items[0]
    assert.equal(row.preparation, undefined)
    assert.equal(row.item.title, title)
  }
  assert.equal(show([], [{ ...event, visibility: 'audience' }]).items[0].preparation, undefined)
})
check('행사 준비 직전 소속·권한·일정 판·주제·원본·일자를 재검증하고 중복 업무가 생기면 멈춘다', () => {
  const entry = show([], [event]).items[0]
  assert.equal(verifiedPreparation(context, entry, [], event), entry.preparation.prompt)
  for (const changes of [{ id: 'other' }, { version: 2 }, { schoolId: 'other' }, { audience: everyone },
    { updatedAt: '2026-12-11T00:00:00Z' }, { title: '운동회' }, { startDate: '2026-12-24' }, { visibility: 'audience' }])
    assert.equal(verifiedPreparation(context, entry, [], { ...event, ...changes }), undefined)
  for (const change of [{ active: false }, { id: 'other' }, { userId: 'other' }])
    assert.equal(verifiedPreparation({ ...context, member: { ...member, ...change } }, entry, [], event), undefined)
  assert.equal(verifiedPreparation({ ...context, date: '2026-12-23' }, entry, [], event), undefined)
  assert.equal(verifiedPreparation(context, entry, null, event), undefined)
  const existing = { ...task, title: '2학년 현장체험학습 준비사항 확인', dueDate: '' }
  assert.equal(verifiedPreparation(context, entry, [existing], event), undefined)
  assert.equal(show([existing], [event]).items[0].preparation, undefined)
})
check('우선순위와 같은 날의 업무량은 표시하되 메모·본문·위치·식별자를 표시하거나 자동 실행하지 않는다', () => {
  const rows = show([task], [event])
  const html = markup(rows, { locked: true, onOpen: fail, onPrepare: fail })
  assert.match(html, /같은 날 마감 1건과 일정 1건/)
  assert.match(html, /내 학년 일정/)
  assert.match(html, /준비안 만들기/)
  assert.match(html, /disabled=""/)
  assert.doesNotMatch(html, /노출 금지|원문 설명|개인 장소|private-id|synthetic-school|teacher-id/)
  assert.doesNotMatch(markup(rows, { onOpen: fail }), /준비안 만들기/)
})
