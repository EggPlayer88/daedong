import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { createConnectedAssistantOperations, TaskError, renderCard } = await loadBrowserModule(`
  export { createConnectedAssistantOperations } from '../apps/workhub/src/assistant/connected-operations.ts'
  export { TaskError } from '../apps/workhub/src/tasks/contracts.ts'
  import { renderToStaticMarkup } from 'react-dom/server'
  import { WorkspaceOperationCard } from '../apps/workhub/src/assistant/WorkspaceOperationCard.tsx'
  export const renderCard = props => renderToStaticMarkup(<WorkspaceOperationCard {...props} />)
`)
const member = { id: 'own-member', schoolId: 'school', userId: 'me', name: '시험 교사', active: true, role: 'teacher',
  validFrom: '2026-03-01', validThrough: '2027-02-28', departmentIds: [], gradeIds: [], subjectIds: [] }
const date = '2026-12-21'
const input = { title: '담임 자료 확인', dueDate: '2026-12-22', notes: '1학년\n2학년' }

function fixture() {
  const calls = [], bindings = [], scope = { date, member, current: true, locked: false }
  // 신규 저장 외 조회·수정·AI 호출은 준비 및 확인 단계에 필요하지 않다.
  const task = {
    async create(memberId, value, key) {
      calls.push({ memberId, value: { ...value }, key })
      const result = { ...value, id: 'task-1', schoolId: member.schoolId, ownerMemberId: memberId, version: 1, status: 'todo' }
      return task.respond ? task.respond(result) : result
    },
  }
  const actions = createConnectedAssistantOperations(task, {}, (kind, preparing) => {
    bindings.push([kind, preparing])
    if (scope.locked) throw new Error('작성 중')
    return { date: scope.date, member: scope.member, isCurrent: () => scope.current }
  })
  return { task, actions, calls, bindings, scope }
}
const rejects = (operation, outcome) => assert.rejects(operation, error => error.outcome === outcome)
async function test(name, run) {
  await run()
  console.log('  ✓ ' + name)
}

await test('검토는 읽기·쓰기 없이 제목과 메모를 정리하고 본인·기한·공개 범위와 확인 버튼 한 개를 표시한다', async () => {
  const { actions, calls, bindings } = fixture()
  const raw = { ...input, title: '  ' + input.title, notes: input.notes + '  ' }
  const review = await actions.prepareTaskCreate(raw)
  raw.notes = '다른 메모'
  assert.deepEqual(review.command, { kind: 'create', input })
  assert.equal(review.kind, 'taskCreate')
  assert.equal(review.request.key, review.key)
  assert.equal(review.basisDate, date)
  assert.deepEqual(bindings, [['taskCreate', true]])
  const card = renderCard({ review, status: 'review', onOpenEditor() {} })
  for (const text of [input.title, input.dueDate, input.notes, member.name, '나만 보기']) assert.ok(card.includes(text))
  assert.equal(card.match(/확인한 할 일 등록/g)?.length, 1)
  assert.doesNotMatch(card, /일정 등록|편집 화면|저장 결과 확인/)
  const empty = await actions.prepareTaskCreate({ title: '자료 확인', notes: '', dueDate: '' })
  assert.match(renderCard({ review: empty, status: 'review' }), /기한 없음/)
  assert.notEqual(review.key, empty.key)
  assert.equal(calls.length, 0)
})

await test('명시 확인은 개인 할 일 한 건만 원키로 생성하고 최초 저장 접수증을 돌려준다', async () => {
  const { actions, calls, bindings } = fixture()
  const review = await actions.prepareTaskCreate(input)
  const receipt = await actions.execute(review, false)
  assert.deepEqual(bindings, [['taskCreate', true], ['taskCreate', false]])
  assert.deepEqual(calls, [{ memberId: member.id, value: input, key: review.key }])
  assert.deepEqual(receipt, { kind: 'taskCreate', id: 'task-1', title: input.title, key: review.key, version: 1,
    result: { ...input, id: 'task-1', schoolId: member.schoolId, ownerMemberId: member.id, status: 'todo', version: 1 } })
  const saved = renderCard({ review, receipt, status: 'saved', onOpenResult() {} })
  assert.match(saved, /저장된 원본 보기/)
  assert.doesNotMatch(saved, /확인한 할 일 등록|같은 요청으로/)
})

await test('제목·기한 형식 오류와 본인 이외의 지정, 검토 뒤 원문·실행 내용·신원·기준일 변경은 저장하지 않는다', async () => {
  const { actions, calls, scope } = fixture()
  for (const patch of [{ title: ' ' }, { dueDate: '2026-02-29' }, { notes: '\0' }, { ownerMemberId: 'other' }, { status: 'done' }])
    await rejects(() => actions.prepareTaskCreate({ ...input, ...patch }), 'not_saved')
  const review = await actions.prepareTaskCreate(input)
  for (const tamper of [
    copy => { copy.key = 'other-key' }, copy => { copy.title = '다른 제목' },
    copy => { copy.request.input.notes = '다른 메모' }, copy => { copy.command.input.dueDate = '' },
    copy => { copy.request.basisDate = '2026-12-24' }, copy => { copy.command.kind = 'update' },
    copy => { copy.request = null }, copy => { copy.command = null },
  ]) {
    const copy = structuredClone(review)
    tamper(copy)
    await rejects(() => actions.execute(copy, false), 'not_saved')
    await rejects(() => actions.execute(copy, true), 'unknown')
  }
  for (const patch of [{ id: 'other' }, { userId: 'other' }, { schoolId: 'other' }, { active: false }]) {
    scope.member = { ...member, ...patch }
    await rejects(() => actions.execute(review, false), 'not_saved')
    await rejects(() => actions.execute(review, true), 'unknown')
  }
  scope.member = member
  scope.date = '2026-12-22'
  await rejects(() => actions.execute(review, false), 'not_saved')
  assert.equal(calls.length, 0)
})

await test('다른 학교·소유자·판·상태·입력의 응답과 저장 후 계정 전환은 결과 미확정으로 남긴다', async () => {
  const { actions, task, scope } = fixture()
  const review = await actions.prepareTaskCreate(input)
  for (const patch of [{ id: '' }, { schoolId: 'other' }, { ownerMemberId: 'other' }, { version: 2 }, { status: 'done' },
    { title: '다른 제목' }, { notes: '다른 메모' }, { dueDate: '2026-12-29' }]) {
    task.respond = result => ({ ...result, ...patch })
    await rejects(() => actions.execute(review, false), 'unknown')
  }
  task.respond = result => { scope.current = false; return result }
  await rejects(() => actions.execute(review, false), 'unknown')
})

await test('응답 유실 후 다음 날에도 보관한 원문·원키로만 복구하며 미확정 중에는 새 등록 버튼이 없다', async () => {
  const { actions, task, calls, scope } = fixture()
  const review = await actions.prepareTaskCreate(input)
  task.respond = () => { throw new Error('응답 유실') }
  await rejects(() => actions.execute(review, false), 'unknown')
  const restored = JSON.parse(JSON.stringify(review))
  const pending = renderCard({ review: restored, status: 'pending' })
  assert.match(pending, /같은 요청으로 저장 결과 확인/)
  assert.doesNotMatch(pending, /확인한 할 일 등록|취소/)
  const damaged = renderCard({ review: { ...review, command: null }, status: 'review' })
  assert.doesNotMatch(damaged, /<button/)
  scope.date = '2026-12-22'
  task.respond = undefined
  const receipt = await actions.execute(restored, true)
  assert.equal(receipt.key, review.key)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], calls[1])
})

await test('작성 잠금과 세션 변경은 전송 전 중지하고 미확정 요청은 권한 거절에도 버리지 않는다', async () => {
  const { actions, task, calls, scope } = fixture()
  const review = await actions.prepareTaskCreate(input)
  scope.locked = true
  await assert.rejects(() => actions.prepareTaskCreate(input), /작성 중/)
  await rejects(() => actions.execute(review, false), 'not_saved')
  await rejects(() => actions.execute(review, true), 'unknown')
  scope.locked = false
  scope.current = false
  await rejects(() => actions.prepareTaskCreate(input), 'not_saved')
  await rejects(() => actions.execute(review, false), 'not_saved')
  assert.equal(calls.length, 0)
  scope.current = true
  task.respond = () => { throw new TaskError('FORBIDDEN', '권한 없음') }
  await rejects(() => actions.execute(review, false), 'not_saved')
  await rejects(() => actions.execute(review, true), 'unknown')
})
