import assert from 'node:assert/strict'
import {loadBrowserModule} from './helpers/load-browser-module.mjs'

const {answerAgent,advisorDraft,refineDraft,computeHours,render}=await loadBrowserModule(
  "export * from '../apps/workhub/src/timetable/studio/agent'\n"+
  "export * from '../apps/workhub/src/timetable/studio/agent-plans'\n"+
  "export {computeHours} from '../apps/workhub/src/timetable/studio/analysis'\n"+
  "import {TimetableAgent} from '../apps/workhub/src/timetable/studio/TimetableAgent'\n"+
  "import {renderToStaticMarkup} from 'react-dom/server'\n"+
  "export const render=(props)=>renderToStaticMarkup(<TimetableAgent {...props}/>)"
)
const today='2026-12-17', d1='2026-12-18', d2='2026-12-21'
const lesson=(date,p,s,c='1-1')=>[date,2,c,p,s,s,'수업·활동']
const rows=[lesson(today,1,'영어'),lesson(d1,1,'수학'),lesson(d1,2,'국어'),lesson(d1,3,'사회','1-2'),
  [d1,2,'1-1',4,'학년 행사','','행사'],[d1,2,'1-1',5,'지필고사','수학','고사'],
  [d1,2,'1-1',7,'학년 행사','','행사'],
  lesson(d2,2,'영어'),lesson(d2,3,'과학'),lesson('2027-01-04',2,'영어')]
const target=(subject,hours)=>({className:'1-1',subject,hours})
const report=computeHours(rows,[target('수학',5),target('영어',1)],today,today)
const source={date:today,report,register:{rows,cutoff:today,coverageEnd:report.coverageEnd,year:report.year},
  current:true,canConfirm:true}
const untouched=structuredClone(source)
const ask=(text,previous)=>answerAgent(source,text,previous)
const intent=reply=>reply.links?.find(a=>a.desk)?.desk
const desk=q=>intent(ask(q))
const destinations=q=>ask(q).links?.map(v=>v.destination)
let count=0
function test(label,fn){
  fn()
  console.log('  ✓ '+label)
  count++
}
test('무료 대화에서 교과 누계·부족분과 고사 포함 기준을 보여 준다',()=>{
  assert.match(ask('1학년 1반 수학 시수').text,/목표 5시간 · 3시간 부족/)
  assert.match(ask('1-1 수학').text,/목표 5시간 · 3시간 부족/)
  assert.match(ask('부족한 과목을 알려줘').title,/목표 대비 3시간 부족/)
  assert.match(ask('부족한 과목을 알려줘').text,/3시간 부족/)
  assert.match(ask('고사 시수 인정돼?').text,/지필고사/)
  assert.match(ask('12/18 수학 몇 시간?').text,/합계 2시간/)
  assert.match(ask('1-1 오늘 수업').text,/영어/)
  assert.match(ask('내일 1-1 시간표').text,/학년 행사 · 집계 제외/)
  assert.match(ask('내일 1-1 5교시').text,/지필고사 · 수학 인정/)
  assert.match(ask('1-2 12월 18일 금요일 시간표').text,/사회/)
  assert.match(ask('1-2 내일 6교시').text,/공강으로 판단하지 않아요/)
})
test('오늘·내일·요일·ISO·연도 경계와 학급 표기를 구분한다',()=>{
  for(const day of ['내일','12월 18일','2026-12-18','2026.12.18','12/18','이번 주 금요일','금요일','18일']) {
    assert.deepEqual(desk(day+' 1학년 1반 1교시 수학을 영어로 바꿔줘'),
      {tab:'edit',action:'change',date:d1,group:'1-1',period:1,subject:'영어'},day)
  }
  assert.equal(desk('다음 주 월요일 1-1 3교시 국어로 변경').date,d2)
  assert.equal(desk('1월 4일 1-1 2교시 국어로 바꿔줘').date,'2027-01-04')
})
test('같은 반 두 교시 교환과 보강 초안을 분리한다',()=>{
  assert.deepEqual(desk('1-1 내일 1, 2교시 교환해 줘'),
    {tab:'edit',action:'swap',date:d1,group:'1-1',period:1,otherDate:d1,otherPeriod:2})
  assert.deepEqual(desk('1-1 12월 18일 1교시랑 21일 3교시 맞바꿔줘'),
    {tab:'edit',action:'swap',date:d1,group:'1-1',period:1,otherDate:d2,otherPeriod:3})
  assert.deepEqual(desk('1-1 12월 18일 1교시 국어 보강'),
    {tab:'edit',action:'makeup',date:d1,group:'1-1',period:1,subject:'국어'})
  assert.match(ask('1-1 내일 1교시와 2교시 교환').text,/수학 → 국어[\s\S]*국어 → 수학/)
})
test('과목 변경에 빠진 값만 이어서 묻는다',()=>{
  const first=ask('과목 바꿔줘')
  assert.ok(first.pending)
  const next=ask('1-1 내일 1교시',first.pending)
  assert.ok(next.pending)
  assert.equal(intent(next),undefined)
  assert.deepEqual(intent(ask('국어로',next.pending)),
    {tab:'edit',action:'change',date:d1,group:'1-1',period:1,subject:'국어'})
  assert.ok(ask('내일 1-1 1교시 수학을 바꿔야 해').pending)
})
test('여러 과목을 바꿀 때 교시와 과목 쌍을 보존하고 불완전하면 전부 중단한다',()=>{
  const edit=ask('1-1 내일 1교시는 국어로, 2교시는 영어로 바꿔줘')
  assert.deepEqual(edit.plan.intents.map(d=>[d.date,d.period,d.subject]),[[d1,1,'국어'],[d1,2,'영어']])
  for(const q of ['1-1 내일 1교시 국어로, 2교시 바이올린으로 변경','1-1 내일 1교시 국어로, 4교시 영어로 변경',
    '1-1 내일 1교시 국어로, 1교시 영어로 변경','1-1 내일 1교시 국어로, 1-2 3교시 영어로 변경'])
    assert.equal(ask(q).plan,undefined,q)
  assert.equal(refineDraft(source,ask('1-1 내일 1교시 국어로 변경').plan,'영어로').plan.intents[0].subject,'영어')
})
test('교환 상대 탐색과 두 교시 지정, 보강 시수·제외 조건을 연속 대화로 구분한다',()=>{
  const initial=ask('교환 후보 찾아줘')
  const swap=ask('내일 1-1 1교시',initial.pending)
  assert.equal(swap.plan.kind,'swap')
  assert.equal(swap.plan.request.date,d1)
  assert.equal(refineDraft(source,swap.plan,'2교시로 해줘').plan.request.otherPeriod,2)
  assert.equal(ask('내일 1-1 1교시와 2교시 교환 요청서 만들어줘').plan.kind,'swap')
  assert.equal(ask('내일 1-1 1교시 교환 승인 현황').plan,undefined)
  const base=ask('1-1 수학 보강안 2시간 추천해줘')
  const more=refineDraft(source,base.plan,'금요일과 1교시 제외')
  assert.deepEqual(more.plan.intent.options,{className:'1-1',subject:'수학',limit:2,excludePeriods:[1],excludeWeekdays:[5]})
  assert.equal(refineDraft(source,more.plan,'교사 부담을 분산해줘').plan.intent.priority,'teacher')
  assert.equal(base.plan.intent.options.excludePeriods,undefined)
  assert.equal(refineDraft({...source,current:false},base.plan,'금요일 제외'),undefined)
})
test('Sonnet 초안은 확인된 위치만 검토하며 자유 응답·보호 교시·이전 판·판단 불가 조건은 거부한다',()=>{
  const line='변경 · 1-1 · 2026-12-18 · 2교시 · 수학'
  const prefix='시간표 초안\n'
  const note=prefix+line
  assert.equal(advisorDraft(source,note).plan.intents[0].period,2)
  assert.equal(advisorDraft(source,note.replace('변경','보강')).plan.intents[0].action,'makeup')
  assert.equal(advisorDraft(source,prefix+'후보 · 1-1 · 2026-12-18 · 1교시').plan.kind,'swap')
  assert.equal(advisorDraft(source,prefix+'교환 · 1-1 · 2026-12-18 · 1교시\n교환 · 1-1 · 2026-12-18 · 2교시').plan.request.otherPeriod,2)
  for(const bad of [line,prefix,note+'\n'+line,note.replace('변경','승인'),note.replace('2교시','4교시'),
    note.replace('수학','임의과목'),note.replace('수학','국어'),note.replace('2교시','02교시'),note+'\n실행']){
    assert.equal(advisorDraft(source,bad),undefined,bad)
  }
  for(const override of [{current:false},{canConfirm:false},{register:{...source.register,beforeApproval:new Map([[d1+'/1-1/2',rows[2]]])}}]){
    assert.equal(advisorDraft({...source,...override},note),undefined)
  }
})
test('날짜 오류·없는 반·과목 혼동·조건부·보호 교시에는 편집 초안을 제시하지 않는다',()=>{
  for(const q of ['13월 2일 1-1 1교시 영어로 변경','내일 목요일 1-1 1교시 영어로 변경',
    '2027-03-01 1-1 1교시 국어로 변경','내일 1-3 1교시 영어로 바꿔줘','내일 1-1 8교시 영어로 변경',
    '내일 1-1 1교시 1-2 3교시 교환','내일 1-1 1교시 중국어로 변경','내일 1-1 1교시 영어로 바꾸지 마',
    '내일 1-1 2교시 수학을 과학으로 바꿔줘','내일 1-1 1교시 수학으로 바꿔','내일 1-1 4교시 수학 보강',
    '내일 1-1 5교시와 2교시 교환','내일 1-1 1교시와 7교시 교환','내일 1-1 1교시와 1교시 교환',
    '내일 1-1 1교시 영어로 바꾸면 어때?','내일 1-1 1교시 바이올린으로 바꿔줘',
    '내일 1-1 1교시 영어회화로 바꿔줘','내일 1-1 2교시 수학여행으로 변경'])assert.equal(desk(q),undefined,q)
})
test('관리실 메뉴 전부와 검토용 조회·공개 범위를 연결한다',()=>{
  for(const [q,name] of Object.entries({'전체 시수':'summary','주간 시간표':'week','나이스 대조':'compare',
    '보강 추천':'makeup','나이스 내부 엑셀':'excel','교환 요청 모니터링':'exchange','편성 관리':'editor',
    '기본 주간표':'roster','시간표 가져오기':'import','학사 변경':'operations','운영 연습':'pilot',
    '학기 준비':'setup','담당 교사 확인':'assignment'}))assert.ok(destinations(q)?.includes(name),q)
  assert.deepEqual(desk('12/18~12/21 나이스 최신화'),{tab:'sync',date:d1,to:d2})
  assert.deepEqual(desk('다음 주 나이스 새로고침'),{tab:'sync',date:d2,to:'2026-12-27'})
  assert.deepEqual(desk('학년도 전체 공개'),{tab:'publish',date:'2026-03-01',to:'2027-02-28'})
  assert.deepEqual(desk('내일부터 교사에게 공개'),{tab:'publish',date:d1,to:'2027-02-28'})
  assert.equal(desk('1-1만 내일 공개'),undefined)
  assert.deepEqual(desk('12월 18일부터 21일까지 시간표 공개'),{tab:'publish',date:d1,to:d2})
  assert.deepEqual(desk('나이스 차이 반영'),{tab:'sync'})
  for(const q of ['나이스 학년도 전체 갱신','2026학년도 전체 나이스 업데이트','3월 1일부터 2월 28일까지 나이스 최신화']){
    assert.deepEqual(desk(q),{tab:'sync'})
  }
  assert.equal(desk('12/01~12/21 나이스 최신화'),undefined)
  assert.equal(desk('12/21~12/17 시간표 공개'),undefined)
  assert.equal(desk('수정하고 공개해줘'),undefined)
  const deskState={...source,register:{...source.register,desk:{pending:4,receivedAt:'2026-12-17T01:00:00Z',publishedAt:null}}}
  assert.match(answerAgent(deskState,'차이 확인').title,/4건/)
  assert.match(answerAgent(deskState,'교사 공개 상태').text,/아직/)
  assert.equal(intent(answerAgent(deskState,'나이스 차이 몇 건?')).refresh,undefined)
})
test('현재 권한·최신 상태를 벗어난 제안과 자동 저장은 없다',()=>{
  for(const text of ['교사 시간표 공개','시간표 공개','나이스 새로고침','내일 1-1 2교시 영어로 바꿔줘','나이스 내부 시간표']){
    assert.equal(intent(answerAgent({...source,canConfirm:false},text)),undefined)
    assert.equal(answerAgent({...source,current:false},text).links,undefined)
  }
  assert.equal(answerAgent({...source,canConfirm:false},'내부 엑셀').links,undefined)
  assert.deepEqual(source,untouched)
})
test('무료 대화 진입과 명시적 Sonnet 전환을 구분해 렌더링한다',()=>{
  const html=render(source)
  assert.match(html,/현재 시간표 조회 · 무료/)
  assert.match(html,/Sonnet 시수 분석 · 유료/)
  assert.match(html,/aria-label="시간표 질문"/)
  assert.doesNotMatch(render({...source,current:false}),/<textarea/)
  assert.doesNotMatch(render({...source,canConfirm:false}),/과목 바꾸기/)
})
test('연쇄 교환은 첫 수업과 희망 교시를 유지하며 지정을 바꿔도 맞교환으로 바뀌지 않는다',()=>{
  const reply=ask('1-1 내일 1교시를 2교시로 연쇄 교환해줘')
  assert.deepEqual(reply.plan,{kind:'swap',chain:true,request:{group:'1-1',date:d1,period:1,otherDate:d1,otherPeriod:2}})
  assert.equal(refineDraft(source,reply.plan,'3교시로').plan.chain,true)
  assert.equal(refineDraft(source,ask('1-1 내일 1교시 교환 후보').plan,'연쇄 교환으로 찾아줘').plan.chain,true)
  assert.ok(ask('연쇄 교환해줘').pending)
  for(const q of ['1-1 내일 1교시 2교시 3교시 연쇄 교환','1-1 내일 1교시를 1교시로 연쇄 교환',
    '1-1 내일 1교시 연쇄 교환하지 마','1-1 내일 1교시 1-2 2교시 연쇄 교환'])assert.equal(ask(q).plan,undefined,q)
})
test('학년 말 조정안의 범위·제외 조건과 권한을 확인한다',()=>{
  for(const q of ['학년 말 시수 자동 조정해줘','학년 말까지 부족한 시수 최대한 채워줘','전교 보강안 만들어줘']){
    const reply=ask(q)
    assert.equal(reply.plan?.annual,true,q)
    assert.equal(reply.sonnet,undefined)
    assert.equal(answerAgent({...source,canConfirm:false},q).plan,undefined)
  }
  const reply=ask('1-1 수학 학년 말 시수 조정해줘')
  const change=refineDraft(source,reply.plan,'금요일과 1교시 제외')
  assert.equal(change.plan.annual,true)
  assert.deepEqual(change.plan.intent.options,{className:'1-1',subject:'수학',excludeWeekdays:[5],excludePeriods:[1]})
  assert.equal(ask('학년 말 경제학 시수 자동 조정해줘').plan,undefined)
  assert.equal(ask('학년 말 시수 조정하지 마').plan,undefined)
  assert.equal(ask('학년 말 시수 알려줘').plan,undefined)
  assert.deepEqual(source,untouched)
})
test('학년 말 조정 대화에서 교사 부담·변경 최소·학급 우선순위와 후속 제외 조건을 유지한다',()=>{
  for(const [phrase,priority] of [['교사 부담 최소','teacher'],['수업이 적은 교사 우선','teacher'],
      ['기존 시간표는 최대한 유지','preserve'],['변경 최소화','preserve'],['부족 시수 우선','shortage'],['학급별 분산','class']]){
    const query='학년 말 시수 조정해줘, '+phrase
    const reply=ask(query)
    assert.equal(reply.plan?.intent.priority,priority,query)
    assert.equal(reply.plan.annual,true)
    assert.equal(reply.sonnet,undefined)
  }
  const plan=ask('1-1 우선 학년 말 시수 조정해줘 금요일 제외').plan
  assert.equal(ask('기존표 유지하면서 학년 말 시수 조정해줘').plan.intent.priority,'preserve')
  assert.equal(ask('학년 말 부족 시수 채워주고 기존 시간표 최대한 유지해줘').plan.intent.priority,'preserve')
  assert.equal(ask('학년 말 시수 조정 가능하면 기존표 유지').plan,undefined)
  assert.deepEqual(plan.intent,{priority:'shortage',preferredClass:'1-1',options:{excludeWeekdays:[5]}})
  const updated=refineDraft(source,plan,'교사 부담 최소화')
  assert.equal(updated.plan.intent.priority,'teacher')
  const changed=refineDraft(source,updated.plan,'부족 시수 우선')
  assert.deepEqual(changed.plan.intent,plan.intent)
  const only=ask('1-1만 학년 말 부족 시수 조정해줘').plan
  assert.equal(only.intent.options.className,'1-1')
  assert.equal(refineDraft(source,only,'1-2 우선').plan,undefined)
  assert.equal(ask('1-9 우선 학년 말 시수 조정').plan,undefined)
})
console.log('시간표 도우미 '+count+'건 전부 통과')
