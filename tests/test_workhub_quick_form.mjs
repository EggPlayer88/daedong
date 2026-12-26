import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const {
  previewUpload, previewList, fieldAnswerError, suggestedNumber, extractProposals, labelledAnswers, redactNames,
  makeField, intakeDraft, intakeExamples, asksForStatus, parseIntakeAnswer, sameAnswerNumbers,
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
  import { renderToStaticMarkup } from 'react-dom/server'
  import { RequestLabel, UnchangedFiles } from '../apps/workhub/src/collections/CollectionContext'
  export const previewUpload = (files,templates) => renderToStaticMarkup(<UnchangedFiles files={files} templates={templates}/>)
  export const previewList = request => renderToStaticMarkup(<RequestLabel request={request} memberId="a"/>)
  export * from '../apps/workhub/src/collections/quick-form'
  export * from '../apps/workhub/src/collections/intake'
  export * from '../apps/workhub/src/collections/answer-notes'
  export {suggestQuestions, sameAnswerNumbers} from '../apps/workhub/src/collections/FormAssistant'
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
test('학교 서식의 명확한 전화·학번·인원·날짜와 필수 조건은 AI가 덮어쓰지 않는다', () => {
  const fixed = ['NEIS 번호','연락처','학번','참가 인원','참여일','소요예산(추정액)','인수인계 사항','선택 과목명(필수)']
    .map((text,i)=>makeField('f'+i,text))
  assert.deepEqual(fixed.map(f=>f.kind),['text','text','text','count','date','number','text','text'])
  assert(fixed[7].required)
  const proposed=fixed.slice(0,6).map(f=>({...f,kind:f.kind==='text'?'number':'text'}))
  const result=suggestQuestions(ai([...proposed,{...fixed[7],required:false}]),fixed)
  assert.deepEqual(result.fields,[...fixed.slice(0,6),fixed[7]])
  assert.equal(result.preserved.length,7)
  assert.equal(suggestQuestions(ai([{...fixed[3],label:'학부모 전화번호'}]),fixed).fields[0].label,'참가 인원')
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

test('네 종류의 학교 양식에서 질문 유형을 구분하고 양식함은 매번 새 질문을 만든다', () => {
  const samples = [
 ['체험학습',['참가 인원','희망일','참석 여부','인솔 교사 수'],['count','date','choice','count']],
 ['교원 연수',['연수명','연수 일자','이수 시간','연수 소감'],['text','date','number','long']],
 ['예산 신청',['구입 품목','수량','단가','소요 예산(원)'],['text','count','number','number']],
 ['학급 활동',['활동 내용','학생 수','운영 날짜','비고'],['long','count','date','long']]
]
  for (const [,labels,expected] of samples) {
    assert.deepEqual(labels.map(label => makeField('a', label).kind), expected)
  }
  assert.equal(intakeExamples.length, 4)
  for (const title of intakeExamples) {
    const example = intakeDraft(title, '2026-12-14', [])
    assert.ok(example.fields.length >= 3)
    assert.deepEqual([example.targets,example.dueDate],[[],''])
    assert.equal(fieldError(example.fields), '')
    assert.equal(makeField('a','참가 인원').kind,'count')
  }
})
test('한 문장으로 초안을 만들 때 담임과 동명이인을 임의 배정하지 않고 모호한 날짜를 비운다', () => {
  const a = {id:'a', name:'한소연'}, b = {id:'b', name:'김서진'}
  const command = '다음 주 금요일까지 한소연 선생님과 김서진 선생님에게 “학급 운영계획서” 수합 초안 만들어줘'
  const one = (value, roster=[a,b]) => intakeDraft(value, '2026-12-14', roster)
  const file = one(command)
  assert.deepEqual([file.title,file.dueDate,file.targets,file.fields],['학급 운영계획서','2026-12-25',['a','b'],[]])
  assert.deepEqual(one(command,[a,b,{...a,id:'c'}]).targets,[])
  const group = one('2학년 담임들한테 다음 주 금요일까지 체험학습 참가 인원 받아줘')
  assert.deepEqual([group.targets,group.dueDate,group.title,group.fields[0].kind],[[],'2026-12-25','체험학습 참가 인원','count'])
  assert.equal(one('내일 또는 금요일까지 연수 희망 조사').dueDate,'')
  assert.equal(one('다다음주 금요일까지 연수 희망 조사').dueDate,'')
  assert.equal(one('이 엑셀에서 비어 있는 칸만 질문으로 만들어 줘').title,'')
  for (const q of ['수합 진행률 보여줘','마감 임박한 수합 확인해줘','아직 안 낸 선생님 누구야?','미제출자 알려줘','수합에서 누가 아직 제출 안 했어?']) assert(asksForStatus(q))
})
test('AI가 대상과 기한을 지정하거나 잘못된 질문을 돌려주면 기존 초안을 남긴다', () => {
  const base = intakeDraft('내일까지 활동 내용 수합해줘','2026-12-14',[])
  const question = {kind:'choice',label:'참석 여부',choices:['참석','불참'],required:true}
  const reply = {mode:'form',title:'참석 조사',instructions:'하나만 골라 주세요.',questions:[question]}
  const parse = change=>parseIntakeAnswer(JSON.stringify({...reply,...change}),base)
  assert.deepEqual(parse({}).fields[0].choices,question.choices)
  assert.equal(parse({mode:'file',questions:[]}).dueDate,'2026-12-15')
  for(const changed of [{targets:['x']},{dueDate:'2026-12-31'},{questions:[{...question,id:'a'}]},
    {mode:'file'},{questions:[]},{questions:[{...question,choices:['참석','참석']}]},{title:''}])
    assert.throws(()=>parse(changed))
  assert.equal(base.fields[0].label,'활동 내용')
})
test('AI 문장 다듬기는 인원·날짜·금액의 추가와 누락을 그대로 적용하지 않는다', () => {
  assert(sameAnswerNumbers('참가 0명, 1,500원','참가자는 0명이며 금액은 1,500원입니다.'))
  assert(!sameAnswerNumbers('3월 11일','11월 3일'))
  assert(!sameAnswerNumbers('0명','없습니다'))
  assert(!sameAnswerNumbers('참가','1명 참가'))
  assert(!sameAnswerNumbers('성장률 -3%','성장률 3%'))
})
test('처음 작성할 때 학습일과 제출 기한을 구분하고 파일 없이 받는 요청을 해석한다', () => {
  const draft = value => intakeDraft(value,'2026-12-14',[])
  const noFile = draft('파일 없이 연수 희망 여부 받아줘')
  assert.equal(noFile.fields[0].kind,'choice')
  assert.doesNotMatch(noFile.title,/파일 없이/)
  assert.equal(draft('12월 23일 체험학습 참가 인원 받아줘').dueDate,'')
  assert.equal(draft('12월 23일 체험학습 참가 인원 내일까지 받아줘').dueDate,'2026-12-15')
  assert.equal(draft('“다음 주 금요일까지” 수합 초안 만들어줘').dueDate,'')
  assert.equal(draft('수합 초안: 교직원 연수\n안내: 희망 여부를 알려주세요.').instructions,'희망 여부를 알려주세요.')
  assert.equal(redactNames('김지수 선생님, 김지수님', [{name:'김지'},{name:'김지수'}]),'[교사] 선생님, [교사]님')
})
test('답변 수는 제출 기준으로 계산하고 확실한 숫자만 제안한다', () => {
  const n=makeField('q','참가 인원'),price=makeField('s','단가')
  assert(fieldAnswerError(n,'24명'))
  assert.equal(fieldAnswerError(n,'0'),'')
  assert.equal(suggestedNumber(n,'24명'),'24')
  assert.equal(suggestedNumber(price,'1,200원'),'1200')
  for(const value of ['-5','1.5명','0.5','1~3','10원','1,2','1,200,00','1명 또는 2명']) assert.equal(suggestedNumber(n,value),undefined)
  assert.equal(suggestedNumber(makeField('x','예산(천원)'),'1000원'),undefined)
  assert.equal(suggestedNumber(makeField('x','이수 시간'),'18명'),undefined)
})
test('메모의 항목명 일치와 AI 제안 모두 실제 빈칸과 원문을 대조한다', () => {
  const fields=[makeField('n','참가 인원'),makeField('d','희망일'),makeField('m','비고'),{...makeField('u','학급'),kind:'unit'}]
  const saved=['','','이미 작성','2반']
  assert.deepEqual(labelledAnswers('참가 인원: 0명\n희망일：2026-12-25\n비고: 변경\n학급: 3반',fields,saved),
    [{index:0,value:'0'},{index:1,value:'2026-12-25'}])
  assert.deepEqual(labelledAnswers('참가 인원: 0명\n참가 인원: 1명',fields,saved),[])
  assert.deepEqual(labelledAnswers('참가 인원: 1명',[fields[0],{...fields[0],id:'a'}],['','']),[])
  const simulate=(data,note='참가 24명, 2026-12-25 희망, 2반')=>extractProposals(JSON.stringify(data),note,fields,saved)
  const real={id:'n',value:'24'}
  assert.deepEqual(simulate([real]),[{index:0,value:'24'}])
  for(const part of [[real,real],[{id:'n',value:'4'}],[{id:'n',value:'25'}],[{id:'m',value:'희망'}],
    [{id:'u',value:'2반'}],[{id:'d',value:'2026-12-26'}],[{id:'z',value:'24'}],null])assert.throws(()=>simulate(part))
  assert.throws(()=>simulate([real],'-24명'))
  const two={id:'n',value:'2'}
  assert.deepEqual(simulate([two],'2026-12-25이고, 인솔은 2명입니다.'),[{index:0,value:'2'}])
  for(const note of ['24명, 2반','2026-12-02','2/20','2.5명','1,200명']) assert.throws(()=>simulate([two],note))
  assert.deepEqual(saved,['','','이미 작성','2반'])
})
test('목록에서 역할을 구분하고 파일 이름이 달라도 배포 원본이면 내용을 확인하도록 한다', () => {
  const assigned={status:'published',title:'공동 과제',units:[{responsibleMemberId:'b',contributorMemberIds:['a']}]}
  assert.match(previewList(assigned),/공동 작성/)
  assert.doesNotMatch(previewList(assigned),/미제출|내가 제출/)
  assert.match(previewList({...assigned,managerMemberId:'a',units:null}),/내가 담당/)
  const file={name:'제출.hwpx',sha256:hash}
  const template={name:'배포.hwpx',sha256:hash}
  assert.match(previewUpload([file],[template]),/배포한 양식과 같습니다/)
  assert.equal(previewUpload([{...file,sha256:'b'.repeat(64)}],[template]),'')
  assert.equal(previewUpload(null,'손상된 자료'),'')
})
console.log('간편 수합 검증 ' + passed + '개 통과')
