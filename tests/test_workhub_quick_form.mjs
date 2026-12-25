import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const {
  makeField,
  answerError,
  answerValues,
  planError,
  readPlan,
  withPlan,
  remapUnits,
  rowMatch,
  instructionsOf,
  isQuick,
  readableAnswer,
  suggestQuestions,
  fieldError,
  limits,
} = await loadBrowserModule(`
  export * from '../apps/workhub/src/collections/quick-form'
  export {suggestQuestions} from '../apps/workhub/src/collections/FormAssistant'
`)
const hash = 'a'.repeat(64)
const units = ['가', '나'].map((label, i) => ({
  label,
  responsibleMemberId: 'member-' + i,
  contributorMemberIds: [],
}))
const fileCollection = { required: true, templates: [{ extension: 'xlsx', sha256: hash }] }
const input = { instructions: '참여 예정 인원을 알려 주세요.', units, textLabel: '', fileCollection }
const fields = [makeField('B', '참가 인원'), makeField('C', '비고')]
const plan = { format: 'xlsx', hash, fields, rows: [3, 2], names: ['2반', '1반'] }
const saved = withPlan(input, plan)
let passed = 0
function test(name, fn) {
  fn()
  passed++
  console.log('  ✓ ' + name)
}
test('간편 작성은 원본 안내와 매핑을 분리하고 파일 제출로 돌아간다', () => {
  assert.deepEqual(readPlan(saved), plan)
  assert.equal(instructionsOf(saved), input.instructions)
  assert.equal(planError(saved), '')
  const restore = withPlan(saved, null)
  assert.equal(restore.fileCollection.required, true)
  assert.equal(isQuick(restore), false)
  assert.equal(restore.instructions, input.instructions)
})
test('일반 안내에 같은 표식을 써도 기존 파일 수합은 그대로다', () => {
  assert.equal(isQuick({ ...input, instructions: saved.instructions }), false)
  const special = withPlan(input, {
    ...plan,
    fields: [makeField('B', '[간편 작성 · ' + limits.version + ']')],
  })
  assert.equal(readPlan(special).fields[0].label, '[간편 작성 · ' + limits.version + ']')
})
test('같은 책임 교사와 단위의 순서를 바꾸면 원래 엑셀 행과 학급을 따라간다', () => {
  const swapped = readPlan(remapUnits(saved, [units[1], units[0]]))
  assert.deepEqual(swapped.rows, [2, 3])
  assert.deepEqual(swapped.names, ['1반', '2반'])
})
test('책임자가 바뀌거나 매핑이 겹치면 공개할 수 없다', () => {
  assert.match(planError(remapUnits(saved, [{ ...units[0], responsibleMemberId: 'other' }, units[1]])), /행/)
  assert.match(planError(withPlan(input, { ...plan, rows: [2, 2] })), /행/)
})
test('원본이 달라지거나 준비한 파일이 사라진 경우를 구분한다', () => {
  const bare = { ...saved, fileCollection: { ...saved.fileCollection, templates: [] } }
  assert.match(planError(bare), /원본/)
  assert.equal(planError(bare, true), '')
  assert.match(planError(withPlan(input, { ...plan, hash: 'b'.repeat(64) })), /원본/)
})
test('교사 22명을 섞고 공동 제출·동명이인·빈 행·이름 불일치만 직접 연결한다',()=>{
  const members=Array.from({length:22},(_,i)=>({id:'m'+i,name:i<2?'동명':'가상교사'+i}))
  const targets=members.slice(0,21).map((m,i)=>({label:i<2?m.name+' · 동명이인 '+(i+1):m.name,responsibleMemberId:m.id,contributorMemberIds:i===20?['m21']:[]}))
  const source={hash,rows:members.slice(0,21).reverse().map((m,i)=>({id:i+2,label:i===1?'':i===2?'전임교사':m.name}))}
  const draft=withPlan({...input,units:[]},{...plan,rows:[],names:[]})
  const mapped=remapUnits(draft,targets,source,members),p=readPlan(mapped)
  assert.deepEqual(p.rows,targets.map((_,i)=>i<2||i>=18?0:22-i))
  assert.match(planError(mapped),/행/)
  assert.equal(rowMatch(targets[0],targets,source,members).reason,'동명이인·중복 이름')
  assert.equal(rowMatch(targets[20],targets,source,members).reason,'공동 제출')
  const assigned=withPlan(mapped,{...p,rows:targets.map((_,i)=>22-i),names:source.rows.map(r=>r.label).reverse()})
  assert.equal(planError(assigned),'')
  assert.deepEqual(readPlan(remapUnits(assigned,[...targets].reverse(),source,members)).rows,source.rows.map(r=>r.id))
  assert.equal(readPlan(remapUnits(assigned,targets.map((u,i)=>i===20?{...u,contributorMemberIds:[]}:u),source,members)).rows[20],0)
  const blank={hash,rows:source.rows.map(r=>({...r,label:''}))}
  assert(readPlan(remapUnits(draft,targets,blank,members)).rows.every(n=>n===0))
  const duplicate={hash,rows:[{id:2,label:targets[7].label},{id:3,label:targets[7].label}]}
  assert.equal(rowMatch(targets[7],targets,duplicate,members).id,undefined)
})
test('깨진 매핑이나 중복 ID를 일반 텍스트로 표시하지 않는다', () => {
  const bad = { ...saved, instructions: saved.instructions + '?' }
  assert.equal(readPlan(bad), undefined)
  assert.ok(planError(bad))
  assert.equal(readableAnswer(bad, '["가"]', '가'), '답변 형식 확인 필요')
  assert.equal(readPlan(withPlan(input, { ...plan, fields: [fields[0], fields[0]] })), undefined)
})
test('0은 유효한 인원이고 비고는 선택이다', () => {
  assert.equal(fields[0].kind, 'count')
  assert.equal(fields[1].required, false)
  assert.equal(answerError(plan, '["0",""]', '가'), '')
  assert.match(answerError(plan, '["",""]', '가'), /입력/)
  for (const v of ['-1', '1.1', '1e6', '9'.repeat(16)])
    assert.match(answerError(plan, JSON.stringify([v, '']), '가'), /정수/)
})
test('답변은 유효한 날짜와 설정한 선택지만 허용한다', () => {
  const p = {
    ...plan,
    fields: [makeField('B', '날짜'), { ...fields[0], kind: 'choice', choices: ['가능', '불가'] }],
  }
  assert.equal(answerError(p, '["2028-02-29","가능"]', '가'), '')
  assert.match(answerError(p, '["2026-02-29","가능"]', '가'), /날짜/)
  assert.match(answerError(p, '["2028-02-29","다른 값"]', '가'), /선택지/)
  assert.ok(fieldError([{ ...p.fields[1], choices: ['가능', ' 가능'] }]))
})
test('자동 입력은 저장된 값 대신 현재 제출 단위를 사용한다', () => {
  const p = { ...plan, fields: [{ ...fields[0], kind: 'unit' }, fields[1]] }
  assert.deepEqual(answerValues(p, '["다른 반","확인"]', '가'), ['가', '확인'])
  assert.ok(answerError(p, '["다른 반",""]', '가'))
})
test('깨진 값과 초과 길이는 완료본에서 제외한다', () => {
  for (const v of ['[1,2]', '["1"]', 'null', '{}', JSON.stringify(['1', '글'.repeat(limits.maxAnswer)])])
    assert.ok(answerError(plan, v, '가'))
  assert.ok(planError(withPlan(input, plan, '글'.repeat(3000))))
})
const ai = (questions) => JSON.stringify({ mode: 'form', reason: '표에 넣을 수 있습니다.', questions })
test('AI 추천은 실제 위치만 남기고 원래 항목을 바꾸지 않는다', () => {
  const result = suggestQuestions(ai([{ ...fields[0], label: '참여 인원은 몇 명인가요?' }]), fields)
  assert.equal(result.fields[0].id, 'B')
  assert.equal(fields[0].label, '참가 인원')
  assert.equal(
    suggestQuestions(JSON.stringify({ mode: 'file', reason: '서명 필요', questions: [] }), fields).file,
    true,
  )
})
test('없는 칸, 중복, 미지원 유형과 형식 오류는 원본 유지로 처리한다', () => {
  for (const qs of [
    [],
    [fields[0], fields[0]],
    [{ ...fields[0], id: 'X' }],
    [{ ...fields[0], kind: 'unit' }],
    [{ ...fields[0], kind: 'constructor' }],
  ])
    assert.throws(() => suggestQuestions(ai(qs), fields))
  assert.throws(() => suggestQuestions('질문은 없습니다.', fields))
})
console.log('간편 수합 검증 ' + passed + '개 통과')
