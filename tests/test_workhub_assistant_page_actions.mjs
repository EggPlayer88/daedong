import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { assistantPageActions, pageSearchCommand, editPageSearch, parseWorkspaceCommand, render, teacherPilotPages } = await loadBrowserModule(`
  import { renderToStaticMarkup } from 'react-dom/server'
  import { AssistantPanel } from '../apps/workhub/src/assistant/AssistantPanel'
  import { initial } from '../apps/workhub/src/assistant/workspace-model'
  import { createEditDrafts, EditDraftsProvider } from '../apps/workhub/src/app/edit-drafts'
  import { createPendingRequests, PendingRequestsProvider, recoveryScope } from '../apps/workhub/src/app/pending-requests'
  export { assistantPageActions, pageSearchCommand, editPageSearch } from '../apps/workhub/src/assistant/page-actions'
  export { parseWorkspaceCommand } from '../apps/workhub/src/assistant/workspace-commands'
  export { teacherPilotPages } from '../apps/workhub/src/participation/teacher-pilot-access'

  export function render(workspaceActions, patch = {}, pending, props = {}) {
    const member = { id: 'test', schoolId: 'school', userId: 'user', active: true, role: 'teacher',
      validFrom: '2026-03-01', validThrough: '2027-02-28', departmentIds: [], gradeIds: [], subjectIds: [] }
    const drafts = createEditDrafts(), requests = createPendingRequests(), scope = recoveryScope(member)
    drafts.bind(scope, 'assistant').save({ ...initial, ...patch })
    if (pending) requests.put(scope, pending, { key: 'pending', command: {} })
    return renderToStaticMarkup(<EditDraftsProvider store={drafts}><PendingRequestsProvider store={requests}>
      <AssistantPanel member={member} date="2026-12-05" connection={{}} memoryEnabled={false} server={{}}
        workspaceActions={workspaceActions} {...props}/>
    </PendingRequestsProvider></EditDraftsProvider>)
  }
`, { env: { MODE: 'test', VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_ANON_KEY: 'synthetic' } })

const date = '2026-12-05'
const expected = {
  home: ['overview', 'lessons'], tasks: ['overview', 'task'], calendar: ['calendar', 'calendar'],
  messages: ['messageDraft', 'message'], collections: ['collectionDraft', 'collection'],
  cooperation: ['messageDraft', 'cooperation'], knowledge: ['knowledge'], documents: ['handoverManual', 'document'],
  timetable: ['lessons', 'timetableExchange'], students: ['teachingRecords', 'course'],
  schoolAdmin: ['schoolTransition', 'handoverManual'], assistant: ['upcoming', 'followups', 'repeat'],
}
const unexpected = () => assert.fail('추천을 그리는 동안 업무를 실행하면 안 됩니다.')
const actions = {
  currentPage: 'messages', availablePages: Object.keys(expected),
  availableSearchKinds: ['calendar', 'task', 'message', 'collection', 'cooperation', 'knowledge', 'document', 'course'],
  daily: unexpected, specialist: unexpected, search: unexpected, open: unexpected,
  prepareDraft: unexpected, findDraftPeople: unexpected, calendar: unexpected,
}
const forPage = (currentPage, patch) => assistantPageActions({ ...actions, currentPage, ...patch }, date)
for (const [page, wanted] of Object.entries(expected)) {
  const list = forPage(page)
  const types = list.map(({ prompt, select }) => {
    const command = parseWorkspaceCommand(prompt, date)
    if (select) assert.ok(prompt.includes(select))
    else assert.ok(['daily', 'specialist'].includes(command.kind) || command.firstTurn?.names.length === 0)
    if (command.kind === 'search') assert.equal(select, command.query)
    return command.view ?? command.task ?? command.kinds?.[0] ?? command.kind
  })
  assert.deepEqual(types, wanted, page)
  const action = list.find(item => item.scope)
  if (action) {
    const command = pageSearchCommand('여기서 행사 결과 찾아줘', action, date)
    assert.deepEqual(command, parseWorkspaceCommand(action.scope + '에서 행사 결과 찾아줘', date))
    assert.equal(editPageSearch(command, action, date).text, '행사 결과')
    assert.deepEqual(pageSearchCommand('혹시 이 화면에서 행사 결과 검색해 줄래요?', action, date), command)
  } else assert.equal(pageSearchCommand('여기서 행사 결과 찾아줘', action, date).kind, 'clarify')
  assert.deepEqual(forPage(page, { availablePages: [] }), [])
}
assert.deepEqual(assistantPageActions(undefined, date), [])
const search = forPage('messages').find(item => item.scope)
assert.equal(pageSearchCommand('회의 찾아줘', search, date), undefined)
assert.equal(pageSearchCommand('여기서 공지를 작성해줘', search, date), undefined)
for (const phrase of ['여기서 회의 찾아주고 연수 찾아줘','여기서 학교 자료에서 연수 찾아줘','여기서 찾아줘'])
  assert.equal(pageSearchCommand(phrase, search, date)?.kind, 'clarify', phrase)
assert.equal(editPageSearch(parseWorkspaceCommand('문서함에서 회의 찾아줘', date), search, date), undefined)
assert.equal(editPageSearch(parseWorkspaceCommand('검색: 회의', date), search, date), undefined)
assert.ok(render(actions, { prompt: '여기서 회의 찾아줘' }).includes('메시지에서 찾기'))
assert.ok(!render({ ...actions, availableSearchKinds: [] }, { prompt: '여기서 회의 찾아줘' }).includes('메시지에서 찾기'))
assert.deepEqual(forPage('assistant', { availablePages: ['assistant'] }), [])
assert.deepEqual(forPage('assistant', { availablePages: ['assistant','tasks'] }).map(item => item.label), ['지난 업무 활용'])
for (const invalid of [undefined, null, 'messages', {}]) {
  assert.deepEqual(forPage('messages', { availablePages: invalid }), [])
  assert.deepEqual(forPage('knowledge', { availableSearchKinds: invalid }), [])
}
assert.deepEqual(forPage('tasks', { availablePages: teacherPilotPages, availableSearchKinds: [] }), [])
assert.deepEqual(forPage('schoolAdmin', { availablePages: teacherPilotPages }).map(x => x.label), ['업무 인계 열기'])
assert.deepEqual(forPage('cooperation', { availablePages: ['cooperation'], search: undefined }), [])
assert.deepEqual(forPage('messages', { findDraftPeople: undefined, open: undefined }), [])
assert.deepEqual(forPage('collections', { prepareDraft: undefined, availableSearchKinds: ['message'] }), [])
assert.deepEqual(forPage('timetable', { specialist: undefined, daily: undefined }), [])
assert.deepEqual(forPage('calendar', { calendar: undefined, availableSearchKinds: [] }), [])

const group = 'aria-label="현재 화면에서 시작"'
const empty = render(actions)
assert.ok(empty.includes(group) && empty.includes('메시지 초안 시작') && empty.includes('메시지 검색어 입력'))
assert.ok(!empty.includes('이렇게 시작해 보세요'))
assert.ok(render({ ...actions, currentPage: 'assistant' }).includes('이렇게 시작해 보세요'))
const home = render({ ...actions, currentPage: 'home' })
for (const label of ['오늘 업무 보기','내일 수업 보기','미리 준비할 일','수합 진행률','지난 업무 활용']) assert.ok(home.includes(label), label)
assert.ok(!render({ ...actions, currentPage: 'home' }, { prompt:'보관한 입력' }).includes('업무 미리 확인'))
const withPlan = { ...actions, operations: { prepareTaskCreate: unexpected } }
const example = '현장체험학습 서류 확인하고 받을 자료 정리해줘'
assert.ok(render(withPlan).includes(example))
assert.ok(!empty.includes(example))
for (const invalid of [null, 'messages', {}, 1]) {
  const result = render({ ...withPlan, availablePages: invalid })
  assert.ok(!result.includes(group) && !result.includes(example))
  assert.ok(!render({ ...withPlan, availableSearchKinds: invalid }).includes(example))
}
for (const patch of [{ prompt: '보관한 입력' }, { prompt: ' ' }, { references: [{ kind: 'task', id: 'task', version: 2 }] },
  { contextId: 'source' }, { conversationFocus: 'teaching' }, { intent: 'document_draft' }]) {
  assert.ok(!render(actions, patch).includes(group))
}
for (const slot of ['assistant', 'assistantOperation']) assert.ok(!render(actions, {}, slot).includes(group))
for (const props of [{ workActive: true }, { contextRequest: { id: 'request' } }, { homeQuestion: { prompt: '첫 질문' } }])
  assert.ok(!render(actions, {}, undefined, props).includes(group))
console.log('  ✓ 비서 화면별 지름길과 문장 입력 · 허용 업무, 빈 대화, 선택 근거, 복구와 작업 중단 보호')
