import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'
const { parseWorkspacePlan, eventCommand, eventFollowup, eventTarget, eventText, optionsFor,
  readFindings, replayWorkspacePlan, rowId, wantsEarlierEvidence } = await loadBrowserModule(['workspace-plan','event-completion','plan-control','goal-plan']
    .map(name => "export * from '../apps/workhub/src/assistant/" + name + ".ts'").join('\n'))

const date='2026-12-24', scope='school:teacher'
function fail() { assert.fail('무단 실행') }
const actions = { search:fail, prepareDraft:fail, findDraftPeople:fail, availableSearchKinds:['knowledge'],
  availablePages:['assistant','knowledge','messages','collections','tasks'] }
const member={id:'teacher',schoolId:'school',userId:'user',active:true,role:'teacher',
  validFrom:'2026-03-01',validThrough:'2027-02-28',departmentIds:[],gradeIds:[],subjectIds:[]}
const goal='현장체험학습'
const ask = '현장체험학습 학교 규정과 과거 자료에서 필수 제출 서류와 준비물 찾아서 안내 메시지와 수합 초안 만들어줘. 제출 기한은 내일'
const saved = {plan:parseWorkspacePlan(ask,date), scope, instanceId:'run'}
assert.deepEqual(saved.plan.steps.map(row=>row.command.kind),['search','task','collectionDraft','messageDraft'])
assert.equal(saved.plan.steps[2].command.firstTurn.dueDate,'2026-12-25')
for (const prompt of ['수학여행 준비물 확인해 주세요','졸업식 제출 서류 알려줘','교직원 연수 서류와 준비물 찾아줘'])
  assert.deepEqual(parseWorkspacePlan(prompt,date).steps.map(row=>row.command.kind),['search','task'],prompt)
for (const prefix of ['비가 오면 ', '취소할 ', '홍길동 선생님께 ', '메시지 초안: ', '예시: '])
  assert.ok(!parseWorkspacePlan(prefix+ask,date)?.goal)
assert.ok(!parseWorkspacePlan('현장체험학습 서류 확인하고 안내 메시지와 수합 초안 만들어서 보내줘',date)?.goal)
assert.equal(eventFollowup('이걸로 안내문 작성해 주세요'),'messageDraft')
assert.equal(eventFollowup('선택한 서류로 수합 준비해줘'),'collectionDraft')
for(const prompt of ['이걸로 수합 준비하지 마','“선택한 서류로 수합 준비해줘”','이걸로 안내 메시지 보내줘']) assert.equal(eventFollowup(prompt),undefined)
console.log('  ✓ 행사와 필요한 업무를 구분하고 인용·조건·발송 지시를 자동 실행하지 않는다')

const short={...saved,plan:parseWorkspacePlan('현장체험학습 서류와 준비물 확인해줘',date)}
const message=eventTarget(short,'messageDraft',date,scope,actions)
assert.equal(message.saved.plan.steps.length,3)
const extended=eventTarget(message.saved,'collectionDraft',date,scope,actions)
assert.equal(extended.saved.plan.steps.length,4)
assert.deepEqual(replayWorkspacePlan(extended.saved),extended.saved.plan)
assert.equal(short.plan.steps.length,2)
for(const page of ['assistant','knowledge','collections']) {
  const restricted={...actions,availablePages:actions.availablePages.filter(item=>item!==page)}
  assert.equal(eventTarget(saved,'collectionDraft',date,scope,restricted),undefined)
}
for(const denied of [{...saved,scope:'wrong'},{...saved,instanceId:''},
  {...saved,outcomes:{'step-3':{kind:'opened'}}},{...saved,outcomes:{'step-3':{kind:'recorded',results:[]}}}])
  assert.equal(eventTarget(denied,'collectionDraft',date,scope,actions),undefined)
const changed=structuredClone(extended.saved)
changed.plan.steps[3].prompt='수합 초안: 다른 수합'
assert.equal(eventTarget(changed,'collectionDraft',date,scope,actions),undefined)
assert.equal(eventTarget(saved,'messageDraft','2026-12-25',scope,actions),undefined)
console.log('  ✓ 교사가 추가한 초안만 원문에서 다시 준비하고 다른 날·다른 소속·기처리 단계는 열지 않는다')

const source={ id:'guide',schoolId:'school',authorMemberId:'owner',version:3,title:goal+' 안내',kind:'school_guide',
  effectiveFrom:'2026-03-01',effectiveThrough:'',status:'published',updatedAt:'2026-12-02T00:00:00Z',
  locator:'안내서 3쪽',body:'필수 제출 서류: 학부모 동의서\n준비물: 필기구, 물' }
const jobs=[]
const reader={
  get:async (memberId,id,version)=>{
    jobs.push([memberId,id,version])
    const older=version!==3
    return { source:{...source,id,version,body:older?'제출 서류: 활동 보고서':source.body},isCurrent:!older,canManage:false }
  },
  history:async (memberId,id,v)=>({items:[{version:v-1,status:'draft',isCurrent:false},{version:1,status:'published',isCurrent:false}],nextBeforeVersion:null}),
}
const item={kind:'knowledge',id:source.id,version:source.version}
const signal=new AbortController().signal
const get=(input,prior=false,service=reader)=>readFindings(service,input,goal,member,date,prior,signal)
const now=await get([item])
assert.deepEqual(jobs,[['teacher','guide',3]])
for (const prompt of [ask, ask.replace('과거 자료','지난 자료'), ask.replace('과거 자료','지난해 자료'),
  ask.replace('과거 자료','작년 사례'), ask.replace('과거 자료','전년도 문서'),
  '현장체험학습 학교 규정과 지난 문서를 보고 필요한 서류와 준비물 정리해줘',
  '현장체험학습 이전 판에서 제출 서류 확인해줘', '현장체험학습 지난 자료에서 준비물 알려줘']) {
  const plan = parseWorkspacePlan(prompt,date)
  assert.equal(plan?.goal,goal,prompt)
  const records = await get([item],wantsEarlierEvidence(plan.prompt))
  assert.equal(records.rows.find(row=>row.version===1)?.status,'reference',prompt)
  assert.deepEqual(jobs.slice(-2),[['teacher','guide',3],['teacher','guide',1]])
}
for (const prompt of ['현장체험학습 학교 규정에서 준비물 알려줘', '현장체험학습 지난 자료는 제외하고 서류 알려줘',
  '지난 주 현장체험학습 준비물 알려줘', '이전 판', '메시지 초안: '+ask,'“'+ask+'”','비가 오면 '+ask])
  assert.equal(wantsEarlierEvidence(prompt),false,prompt)
console.log('  ✓ 지난 문서·지난해 자료·이전 판 요청을 준비안과 원문 조회에 똑같이 적용하고 인용·조건·제외는 건너뛴다')
const data=await get([item],true)
assert.deepEqual(jobs.at(-1),['teacher','guide',1])
assert.equal(now.count,1)
assert.equal(data.count,2)
assert.equal(data.rows.find(row=>row.version===1).status,'reference')
assert.equal((await get([item],false,{get:async()=>({source,isCurrent:false})})).incomplete,true)
assert.equal((await get([item],false,{get:async()=>({source:{...source,schoolId:'other'},isCurrent:true})})).incomplete,true)
assert.equal((await get([{kind:'task',id:'other'}])).incomplete,true)
console.log('  ✓ 승인된 검색 원본과 직전 게시본을 구별하고 최신 판이 바뀌거나 범위가 다르면 중단한다')

const rows=[...data.rows,...now.rows]
const values=optionsFor(rows)
assert.deepEqual(values.map(row=>row.label),['학부모 동의서','필기구','물'])
const text=eventText(goal,rows,data.rows.map(rowId),'2026-12-25')
assert.match(text.message,/준비물 · 필기구, 물/)
assert.match(text.message,/2026-12-25/)
assert.equal(text.message.match(/학부모 동의서/g).length,1)
assert.match(text.instructions,/학부모 동의서/)
assert.doesNotMatch(text.instructions,/활동 보고서|준비물|필기구|원문|3쪽/)
const draft=eventCommand(saved.plan.steps[2].command,text)
assert.equal(draft.firstTurn.dueDate,'2026-12-25')
assert.deepEqual(draft.firstTurn.names,[])
assert.equal(eventCommand(draft,eventText(goal,rows,[rowId(values[1])])),undefined)
assert.deepEqual(eventText(goal,rows,[]),{message:'',instructions:''})
console.log('  ✓ 같은 항목은 한 번만 쓰고 지참 품목은 수합에 넣지 않으며 교사와 기한을 추정하지 않는다')

const comparison='현장체험학습 학교 규정과 안내문을 비교해서 필수 서류와 제출 기한 알려줘'
for(const text of [comparison, '현장체험학습 지침과 운영 계획에서 서류·기한·면제 대상 정리해줘',
  '현장체험학습 학교 규정에서 제출 의무와 면제 조건 비교해줘',
  '현장체험학습 규정과 지난 문서에서 제출 서류와 기한 대조해줘']) {
  const plan=parseWorkspacePlan(text,date)
  assert.equal(plan?.goal,goal,text)
  assert.deepEqual(plan.steps.map(step=>step.command.kind),['search','task'])
  assert.equal(wantsEarlierEvidence(text),text.includes('지난 문서'))
  assert.deepEqual(replayWorkspacePlan({...saved,plan}),plan)
}
for(const text of ['비가 오면 '+comparison, '예시: '+comparison, '“'+comparison+'”', comparison+' 그리고 바로 보내줘',
  '현장체험학습 서류 제출하지 않아도 될까?', '현장체험학습 안내문 비교하지 말고 바로 발송해줘'])
  assert.ok(!parseWorkspacePlan(text,date)?.goal,text)
const clauses = {
  guide: '학부모 동의서는 행사 7일 전까지 반드시 제출해야 한다.\n필수 제출 서류: 안전교육 확인서\n제출 서류: 사전 답사 보고서',
  memo: '학부모 동의서는 행사 3일 전까지 제출해야 합니다.\n숙박형인 경우에만 안전교육 확인서를 제출한다.\n사전 답사 보고서는 제출을 면제한다.\n교통 안전 점검표를 행사 5일 전까지 반드시 제출한다.',
}
const compared=await get([item,{...item,id:'memo',version:2}],false,{
  get:async (memberId,id,version)=>({source:{...source,id,version,body:clauses[id]},isCurrent:true,canManage:false})
})
assert.equal(compared.incomplete,false)
assert.equal(compared.rows.length,7)
assert.deepEqual(optionsFor(compared.rows).map(row=>row.label),['교통 안전 점검표'])
const proposal=eventText(goal,compared.rows,compared.rows.map(rowId))
for (const value of Object.values(proposal)) {
  assert.match(value,/교통 안전 점검표/)
  assert.doesNotMatch(value,/학부모|안전교육|사전 답사|[357]일|기한|까지|행사/)
}
assert.equal(eventCommand(saved.plan.steps[2].command,proposal).firstTurn.dueDate,'2026-12-25')
assert.deepEqual(optionsFor([now.rows[0],{...now.rows[0],status:'review'}]),[])
console.log('  ✓ 규정 비교 후 상충·조건·면제 항목을 선택값으로 넘겨도 초안에서 제외하고 문서 기한을 임의로 쓰지 않는다')
