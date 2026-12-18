import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { loadLedger, loadOutcomes, recordBatchSize, withOutcomes, pendingRecords, summarizeLedger, changed, render } =
  await loadBrowserModule(`
    import { renderToStaticMarkup } from 'react-dom/server'
    import { OperationLedger } from '../apps/workhub/src/timetable/studio/OperationLedger'
    export const render = props => renderToStaticMarkup(<OperationLedger {...props}/>)
    export * from '../apps/workhub/src/timetable/studio/operation-ledger'
    export * from '../apps/workhub/src/timetable/studio/operation-ledger-source'
  `)
const check = async (name, fn) => { await fn(); console.log('  ✓ ' + name) }
const date = '2026-09-10', period = {from:date,to:date}
const term = { id:'term', name:'2학기', from:'2026-08-01', until:'2027-03-01' }
const member = { id:'viewer', userId:'viewer-account', schoolId:'school', active:true, role:'teacher', validFrom:'2026-03-01', validThrough:'2027-02-28' }
const plan = {
  id:'plan', title:'시간표', termId:term.id, from:term.from, until:term.until,
  teachers:[{id:'t',name:'가교사',kind:'person'}],
  classes:[{id:'c',officialId:'official',grade:1,number:1,name:'1-1'},{id:'c2',officialId:null,grade:1,number:2,name:'1-2'}],
  courses:[
    {id:'a',name:'1-1 기가',subject:'기가',teacherId:'t',classId:'c',weeklyHours:1},
    {id:'b',name:'1-1 국어',subject:'국어',teacherId:'t',classId:'c',weeklyHours:1},
    {id:'d',name:'1-2 기가',subject:'기가',teacherId:'t',classId:'c2',weeklyHours:1},
  ],
  slots:[{id:'1',day:4,period:1,start:515,end:560}],
  lessons:[{id:'e',courseId:'a',slotId:'1'}], homerooms:[],
}
const register = {
  year:2026, cutoff:date, coverageEnd:'2027-02-28',
  rows:[[date,2,'1-1',1,'기술가정','기술·가정','수업·활동'],[date,2,'1-1',2,'수학','수학','고사'],
    [date,2,'1-1',3,'자기주도학습','','자기주도학습'], [date,2,'1-1',4,'도덕','도덕','수업·활동']],
}
const asOf = '2026-09-11T00:00:00.000Z', timeZone = 'Asia/Seoul'
const lesson = { id:'lesson',version:1,label:'1-1 기가 1회',time:{startsAt:'2026-09-09T23:35:00.000Z',endsAt:'2026-09-10T00:20:00.000Z'},
  teachers:[{id:'member',name:'가교사'}],groupNames:['1-1'],roomNames:[],state:'scheduled',canRequest:false,allowedTargets:[] }
const ref = { lessonId:'lesson',version:1,groups:[{id:'official',name:'1-1'}],rooms:[] }
const current = {id:'log',version:1,lessonId:'lesson',lessonVersion:1,outcome:'completed',note:'개인 메모',
  correctionReason:null,recordedBy:lesson.teachers[0],recordedAt:asOf}
const contracts = {teacher_roster_get:'teacher-roster.v1',timetable_operations_get:'timetable-operations.v1',
  timetable_operations_references:'timetable-operations.next.v1',timetable_execution_get:'timetable.execution-records.v1'}

function fixture(edit = () => {}) {
  const calls=[], live={...member}
  let pending=0, max=0
  const connection={
    info:()=>({basisDate:date,memberships:[live],schools:[{id:member.schoolId}]}),
    getIdentity:async()=>({userId:member.userId,approved:true}),
    async rpcVerified(name,args){
      const key=name.replace(/^workhub_/,'')
      assert.ok(contracts[key])
      calls.push(key)
      max=Math.max(max,++pending);await Promise.resolve();pending--
      const from=args.p_from, until=args.p_until
      const data={
        teacher_roster_get:()=>({revision:1,terms:[term],teachers:[],classes:[],members:[],plans:[{plan,state:'published',version:1}],links:[]}),
        timetable_operations_get:()=>({from,until,asOf,timeZone,canPublish:true,canRequest:true,drafts:[],requests:[],
          publications:[{...term,version:1,title:'운영표',publishedAt:asOf}],lessons:from<=date&&date<until?[lesson]:[]}),
        timetable_operations_references:()=>({from,until,asOf:args.p_source_as_of,lessons:[ref]}),
        timetable_execution_get:()=>({asOf,timeZone,lesson:{id:args.p_lesson_id,version:1,state:'scheduled',label:lesson.label,
          teacherIds:['member'],...lesson.time},allowedOutcomes:[],current:null,history:[],nextCursor:null}),
      }[key]()
      if(key==='timetable_operations_get')delete data.publications[0].name
      const response=structuredClone({contract:contracts[key],schoolId:member.schoolId,memberId:member.id,data})
      edit(key,response,live,calls)
      return response
    },
  }
  const ctx={connection,member,active:()=>true,progress:()=>{}}
  return {calls,max:()=>max,ctx,load:(span=period,r=register,original)=>loadLedger(ctx,span,r,original)}
}

await check('운영판·학급·교시·교과 약칭으로만 연결하고 고사와 미확인 시수를 구분한다',async()=>{
  const source=fixture()
  const ledger=await source.load()
  assert.deepEqual(ledger.slots.map(s=>[s.period,s.actual,s.state,s.result]),[
    [1,'기술·가정','일치','미조회'],[2,'','고사 인정',undefined],[4,'','운영 미확인',undefined],
  ])
  assert.equal(source.calls.includes('timetable_execution_get'),false)
  const totals=summarizeLedger(ledger.slots)
  assert.equal(totals.find(t=>t.subject==='기술·가정').unknown,1)
  assert.equal(totals.find(t=>t.subject==='수학').exams,1)
  assert.equal(totals.reduce((n,c)=>n+c.completed,0),0)
})

await check('이전 학급표와 승인 반영분이 다르면 운영표와 일치해도 나이스 확인 대상으로 표시한다',async()=>{
  const original=structuredClone(register)
  original.rows[0][5]='수학'
  const ledger=await fixture().load(period,register,original)
  assert.equal(changed(ledger.slots[0]),true)
  assert.equal(ledger.slots[0].state,'일치')
  assert.equal(register.rows[0][5],'기술·가정')
})

await check('실제 운영 수업의 판·교시와 일치하는 승인만 이동으로 표시하고 요청 사유는 남기지 않는다',async()=>{
  for (const version of [2,3]) {
    const source=fixture((key,{data})=>{
      if(key==='timetable_operations_get'){
        const before={...lesson,time:{startsAt:'2026-09-09T22:35:00.000Z',endsAt:'2026-09-09T23:20:00.000Z'},allowedTargets:[lesson.time]}
        const after={...lesson,version:2,allowedTargets:[lesson.time]}
        data.lessons[0].version=version
        data.requests=[{
          id:'request',version:3,proposalHash:'a'.repeat(64),kind:'move',state:'applied',reason:'개인 사유',
          requester:lesson.teachers[0],requesterIsViewer:false,createdAt:'2026-09-01T00:00:00.000Z',
          expiresAt:asOf,changes:[{before,after}],actions:[],
          participants:[{...lesson.teachers[0],response:'accepted',respondedAt:'2026-09-01T01:00:00.000Z'}],
        }]
      }
      if(key==='timetable_operations_references')data.lessons[0].version=version
    })
    const ledger=await source.load()
    assert.equal(ledger.slots[0].exchange,version===2?'이동':undefined)
    assert.doesNotMatch(JSON.stringify(ledger),/개인 사유/)
  }
})

await check('교과가 다른 실시 원장은 운영 교과에만 집계하고 메모·기록자·이력을 남기지 않는다',async()=>{
  for(const outcome of ['completed','not_performed','needs_review',null]){
    const source=fixture((key,{data})=>{
      if(key==='timetable_operations_get')data.lessons[0].label='1-1 국어'
      if(key==='timetable_execution_get'&&outcome){
        data.lesson.label='1-1 국어'
        data.current={...current,outcome}
        data.history=[data.current]
      }
    })
    const ledger=await source.load()
    assert.equal(ledger.slots[0].state,'교과 차이')
    const checked=withOutcomes(ledger,await loadOutcomes(source.ctx,ledger.slots))
    const totals=summarizeLedger(checked.slots)
    const korean=totals.find(t=>t.subject==='국어')
    assert.deepEqual([korean.completed,korean.missed,korean.unknown],
      [Number(outcome==='completed'),Number(outcome==='not_performed'),Number(outcome===null||outcome==='needs_review')])
    assert.equal(totals.find(t=>t.subject==='기술·가정').completed,0)
    assert.equal(pendingRecords(checked.slots).length,0)
    assert.doesNotMatch(JSON.stringify(checked),/개인 메모|가교사|history|recordedBy|correctionReason/)
  }
})

await check('취소와 재편성은 한 번만, 활성 중복·방과후·다른 학급·빈 교시·아직 끝나지 않은 수업은 보류한다',async()=>{
  for(const [kind,expected] of [['cancelled','취소'],['republished','일치'],['duplicate','중복 배치'],
    ['unknown','교과 미확인'],['wrongClass','운영 미확인'],['differentTime','운영 미확인'],['future','일치'],['draft','운영 미확인']]){
    const source=fixture((key,{data})=>{
      if(key==='teacher_roster_get'&&kind==='draft')data.plans[0].state='draft'
      if(key==='timetable_operations_get'){
        if(kind==='cancelled')data.lessons[0].state='cancelled'
        if(['republished','duplicate'].includes(kind))data.lessons.push({...lesson,id:'other',state:kind==='republished'?'cancelled':'scheduled'})
        if(kind==='unknown')data.lessons[0].label='국어 독서 (방과후)'
        if(kind==='differentTime')data.lessons[0].time.endsAt='2026-09-10T00:30:00.000Z'
        if(kind==='future')data.asOf=lesson.time.startsAt
      }
      if(key==='timetable_operations_references'){
        if(kind==='wrongClass')data.lessons[0].groups[0].id='c'
        if(['republished','duplicate'].includes(kind))data.lessons.push({...ref,lessonId:'other'})
      }
    })
    const ledger=await source.load()
    assert.equal(ledger.slots[0].state,expected,kind)
    assert.equal(ledger.gaps.length,Number(['wrongClass','differentTime','draft'].includes(kind)))
    assert.equal(pendingRecords(ledger.slots).length,Number(kind==='republished'))
  }
})

await check('합반은 학급별 한 번씩 집계하고 원장 조회는 수업당 한 번, 동시 2건·한 묶음 이내다',async()=>{
  const source=fixture((key,{data})=>{
    if(key==='timetable_operations_get')Object.assign(data.lessons[0],{label:'기가',groupNames:['1-1','1-2']})
    if(key==='timetable_operations_references')data.lessons[0].groups.push({id:'c2',name:'1-2'})
  })
  const {slots}=await source.load()
  assert.equal(slots.filter(s=>s.actual).length,2)
  assert.equal(pendingRecords(slots).length,1)
  const rows=Array.from({length:recordBatchSize+4},(_,n)=>({...slots[0],record:{...slots[0].record,id:'lesson'+n}}))
  const results=await loadOutcomes(source.ctx,rows)
  assert.equal(results.size,recordBatchSize)
  assert.equal(source.max(),2)
})

await check('12일씩 나누고 양쪽 완충일 중복 제외, 조회 중단과 잘못된 범위는 다음 조회를 막는다',async()=>{
  const source=fixture()
  const ledger=await source.load({from:'2026-08-30',to:'2026-09-14'})
  assert.equal(source.calls.filter(c=>c==='timetable_operations_get').length,2)
  assert.equal(ledger.slots[0].state,'일치')
  const stopped=fixture()
  stopped.ctx.active=()=>!stopped.calls.includes('timetable_operations_get')
  assert.equal(await stopped.load(),undefined)
  assert.equal(stopped.calls.at(-1),'timetable_operations_get')
  const invalid=fixture()
  await assert.rejects(invalid.load({from:'2025-12-01',to:date}),{code:'INVALID_INPUT'})
  assert.equal(invalid.calls.length,0)
})

await check('권한 회수, 소속 변경, 학급 판·실시 원장 판 불일치에 이전 결과를 섞지 않는다',async()=>{
  for(const [kind,code] of [['deny','FORBIDDEN'],['changed','CANCELLED'],['stale','CONFLICT'],['wrong','INVALID_RESPONSE']]){
    const source=fixture((key,{data},live,calls)=>{
      if(kind==='deny'&&key==='timetable_operations_get')data.canPublish=false
      if(kind==='changed'&&key==='timetable_operations_get')live.schoolId='other'
      if(kind==='stale'&&key==='teacher_roster_get'&&calls.length>1)data.revision++
      if(kind==='wrong'&&key==='timetable_operations_references')data.lessons[0].version++
    })
    await assert.rejects(source.load(),{code})
  }
  const stale=fixture((key,{data})=>{if(key==='timetable_execution_get')data.lesson.version++})
  const ledger=await stale.load()
  await assert.rejects(loadOutcomes(stale.ctx,ledger.slots),{code:'CONFLICT'})
})

await check('화면 진입만으로 조회하거나 명부 식별자를 표시하지 않는다',async()=>{
  const {ctx,calls}=fixture()
  const html=render({...ctx,register,date,current:true})
  assert.match(html,/운영표·실시 기록 대조/)
  assert.doesNotMatch(html,/viewer-account|viewer|가교사|개인 메모/)
  assert.equal(calls.length,0)
})
