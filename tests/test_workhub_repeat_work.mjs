import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const { parseWorkspaceCommand, unavailableWorkspaceCommand, taskExamples, collectionExamples,
  currentExample, matchingExamples, repeatInput, similarOpen } = await loadBrowserModule(
  ['workspace-commands', 'workspace-availability', 'repeat-work'].map(
    name => "export * from '../apps/workhub/src/assistant/" + name + ".ts'").join('\n'))

const date = '2026-12-24'
const member = { id:'me', schoolId:'school', userId:'demo', active:true, validFrom:'2026-03-01', validThrough:'2027-02-28' }
const command = text => parseWorkspaceCommand(text, date)
const check = (text, ...pages) => unavailableWorkspaceCommand(command(text), { availablePages:pages, daily(){ assert.fail() } })
for (const [text, repeat, query] of [['지난 업무 다시 준비해줘','both'], ['완료한 할 일 다시 만들어줘','tasks'],
  ['지난 행사 수합 다시 작성해줘','collections','행사']]) {
  const parsed = command(text)
  assert.equal(parsed?.view, 'repeat', text)
  assert.equal(parsed.repeat, repeat)
  assert.equal(parsed.query, query)
  assert.ok(check(text, 'assistant'))
  assert.ok(check(text, 'tasks', 'collections'))
  assert.equal(check(text, 'assistant', repeat === 'both' ? 'tasks' : repeat), undefined)
}
for (const text of ['“지난 업무 다시 준비해줘”', '지난 수합 공개해줘', '지난 수합 다시 작성하지 마', '지난 수합 다시 작성하고 메시지 보내줘'])
  assert.notEqual(command(text)?.view, 'repeat', text)
console.log('  ✓ 이전 업무를 찾는 요청과 공개·전송·부정문을 구분하고 허용된 메뉴만 연결한다')

const task = { id:'one', title:'판단 자료', status:'done', notes:'내 메모', ownerMemberId:member.id,
  schoolId:member.schoolId, version:1, dueDate:'2026-12-10' }
const tasks = { list:async()=>[task,{...task,id:'two',status:'todo'},{...task,id:'three',status:'cancelled'}], get:async()=>task }
const items = await taskExamples(tasks, member, date)
assert.equal(items.rows.length, 1)
assert.equal(matchingExamples(items.rows, '판단자료').length, 1)
assert.equal(similarOpen(items.open, { ...items.rows[0], dueDate:'' }), true)
assert.equal(similarOpen(items.open, { ...items.rows[0], dueDate:date }), false)
assert.ok(await currentExample({tasks},member,date,items.rows[0]))
task.status = 'todo'
assert.equal(await currentExample({tasks},member,date,items.rows[0]),false)
await assert.rejects(taskExamples(tasks,{ ...member,active:false },date))
await assert.rejects(taskExamples(tasks,{ ...member,id:'other' },date))
console.log('  ✓ 완료한 내 할 일만 가져오고 다시 진행 중이거나 소속이 바뀌면 연결하지 않는다')

const request = { id:'event', schoolId:member.schoolId, managerMemberId:member.id, version:2, dueDate:'2026-12-22',
  title:'행사 수합', instructions:'행사 안내', status:'published', publishedAt:'2026-12-01T10:00:00Z',
  reviewMode:'required', reviewerMemberId:'other', textLabel:'참가 여부', textRequired:true, numberLabel:'',
  numberRequired:false, units:[{label:'시험 학급', responsibleMemberId:'teacher', contributorMemberIds:[]}] }
const collections = { list:async()=>({items:[request,{...request,id:'another',managerMemberId:'another'}],nextCursor:null}) }
const {rows} = await collectionExamples(collections,member,date)
assert.equal(rows.length,1)
assert.doesNotMatch(JSON.stringify(rows),/시험 학급|teacher|other|참가 여부/)
assert.ok(await currentExample({collections},member,date,rows[0]))
request.instructions = '원문 변경'
assert.equal(await currentExample({collections},member,date,rows[0]),false)
assert.equal(await currentExample({},member,date,rows[0]),false)
await assert.rejects(collectionExamples({ list:async()=>({items:[],nextCursor:'bad'}) },member,date))
for (const dueDate of ['2025-01-01','2027-02-29','12월 30일']) assert.throws(()=>repeatInput({...rows[0],dueDate},date))
assert.deepEqual(repeatInput({...rows[0],dueDate:''},date),{ kind:'collections',title:'행사 수합',notes:'행사 안내',dueDate:'' })
console.log('  ✓ 수합 담당·판·원문을 재확인하고 이전 대상·기한·검토자 없이 새 문구만 넘긴다')
