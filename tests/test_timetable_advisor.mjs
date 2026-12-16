import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const {buildQuestion,parseOptions,readBudget,advisorService,model,reservation,krwPerUsd} =
  await loadBrowserModule("export * from '../apps/workhub/src/timetable/studio/advisor'")
const report={today:'2026-12-16',coverageEnd:'2027-01-15',cutoff:'2026-12-15',
  items:[{className:'1-1',subject:'수학',projected:117,target:119,completed:105}],
  rows:[]}
const parse=note=>parseOptions('변경안 조건\n'+note, report)
assert.deepEqual(parse('학년 · 1\n교과 · 수학\n제외 요일 · 1, 5\n최대 시수 · 2'),{
  grade:1, subject:'수학', excludeWeekdays:[1,5],limit:2})
assert.deepEqual(parse('전체 학급·교과'),{})
for(const text of ['교과 · 영어','학급 · 1-2','학년 · 1\n학급 · 1-1','시작일 · 2026-02-01',
  '종료일 · 2027-01-16','시작일 · 2026-12-20\n종료일 · 2026-12-19','제외일 · 2026-12-32','교과 · 수학\n교과 · 수학',
  '최대 시수 · -2','제외 교시 · 21','제외 요일 · 6','자동 승인 · 예','교과 · 수학\n임의 설명'])assert.equal(parse(text),undefined,text)
console.log('  ✓ 등록된 학급·교과와 편성 범위만 허용하고 잘못된 제약은 전체 배정으로 바꾸지 않는다')

const budget={month:'2026-12',limitMicroUsd:5000000,usedMicroUsd:2500,reservedMicroUsd:280000}
assert.deepEqual(readBudget(budget),budget)
assert.equal(budget.limitMicroUsd*krwPerUsd/1000000,10000)
assert.equal(model.label,'Sonnet')
assert.equal(reservation,budget.reservedMicroUsd)
for(const changed of [{month:'2026-13'},{usedMicroUsd:-1},{limitMicroUsd:5000001},{reservedMicroUsd:5000000},
  {usedMicroUsd:1.5},{credential:'unexpected'}])assert.throws(()=>readBudget({...budget,...changed}))
console.log('  ✓ 정밀 모델 전용 예약액·원화 예산과 정산액 및 처리 중 예약의 합을 검증한다')

const previous=['오래된 질문','다음 질문','마지막 질문'].map(question=>({question,answer:'확인'}))
const input=buildQuestion(report,[],null,false,' 수학 시수는? ',previous)
assert.match(input.requestKey,/^hours-v1-[a-f0-9-]{36}$/)
assert.equal(input.question,'수학 시수는?')
assert.deepEqual(input.snapshot.previous,[['다음 질문','확인'],['마지막 질문','확인']])
assert.equal(input.snapshot.preview.ready,false)
assert.deepEqual(input.snapshot.rows,[['1-1','수학',105,117,119,117]])
const example={date:'2026-12-17',period:2,className:'1-1',from:'과학',to:'수학',teacherId:'private'}
const solution={added:[],blocked:'',remaining:2}
const packet=preview=>buildQuestion(report,[],preview,false,'수학이 부족해',[],[example]).snapshot.preview
assert.deepEqual(packet(solution),{added:0,remaining:2,ready:true,slots:[],weeklySamples:[['1-1','2026-12-17',2,'과학','수학']]})
assert.deepEqual(packet({...solution,added:[example]}).weeklySamples,[])
assert.deepEqual(packet(null).weeklySamples,[])
assert.deepEqual(packet('weekly'),packet(solution))
assert.deepEqual(buildQuestion(report,[],'weekly',false,'기본표를 보여 줘',[]).snapshot.preview,
  {ready:false,added:0,remaining:2,slots:[],weeklySamples:[]})
console.log('  ✓ 합계·최근 두 대화만 보내고 자원 미확인을 배정 가능으로 표시하지 않는다')

const member={id:'m',userId:'u',schoolId:'school',name:'시험',role:'school_admin',active:true,validFrom:'2026-03-01',
  validThrough:'2027-02-28',gradeIds:[],departmentIds:[],subjectIds:[]}
let allowed=true,calls=0
const connection={info:()=>({basisDate:'2026-12-16',memberships:[member],schools:[{id:'school'}]}),
  getIdentity:async()=>({userId:allowed?'u':'different',approved:true})}
const client=advisorService({member,connection},{send:async()=>{
  calls++;allowed=false
  return {contract:'assistant.v1',schoolId:'school',memberId:'m',data:budget}
}})
await assert.rejects(client.budget(),e=>e.code==='CANCELLED')
await assert.rejects(client.run(input,false),e=>e.code==='CANCELLED')
assert.equal(calls,1)
console.log('  ✓ 계정 전환 시 이전 예산 응답을 버리고 후속 요청을 차단한다')
