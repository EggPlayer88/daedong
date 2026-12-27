import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { reviewPublished, checkOverlap, compareOperatingSlots, loadComparisonLedger, loadLedger, loadOutcomes, recordBatchSize, withOutcomes, pendingRecords, summarizeLedger, changed, render,
  closeout, needsReview, renderCloseout, filterNames, reviewFilters, reviewSlots } =
  await loadBrowserModule(`
    import { renderToStaticMarkup } from 'react-dom/server'
    import { OperationLedger } from '../apps/workhub/src/timetable/studio/OperationLedger'
    import { LedgerCloseout } from '../apps/workhub/src/timetable/studio/LedgerCloseout'
    export const render = props => renderToStaticMarkup(<OperationLedger {...props}/>)
    export const renderCloseout = (summary, busy=false) => renderToStaticMarkup(
      <LedgerCloseout summary={summary} busy={busy} onInspect={()=>{}} onFilter={()=>{}}/>)
    export * from '../apps/workhub/src/timetable/studio/operation-status'
    export * from '../apps/workhub/src/timetable/studio/operation-ledger'
    export * from '../apps/workhub/src/timetable/studio/sync-operations'
    export * from '../apps/workhub/src/timetable/studio/operation-ledger-source'
    export * from '../apps/workhub/src/timetable/studio/ledger-closeout'
    export * from '../apps/workhub/src/timetable/studio/ledger-review'
  `)

{
  const date='2026-11-11', group='1-2'
  const common={date,group,planned:'수학',actual:'수학',state:'일치'}
  const slots=[{...common,period:1},{...common,period:2,exchange:'교환'},{...common,period:3},
    {...common,period:4,actual:'역사',state:'교과 차이'}, {...common,period:5,actual:'',state:'고사 인정'}]
  const result=compareOperatingSlots({slots,gaps:[]},{receiptDays:{[date]:'updated','2026-11-12':'kept'},
    apiSlots:[[date,group,1,'수학'],[date,group,2,'국어'],[date,group,4,'역사'],[date,group,6,'역사']]})
  assert.equal(result.matched,1)
  assert.equal(result.incomplete,1)
  assert.deepEqual(result.rows.map(r=>r.period),[2,3,4,5,6])
  for(const [index,hint] of ['교환 보존','미수신','시수표 검토','고사 인정','운영 수업 미확인'].entries()) {
    assert.ok(result.rows[index].advice.includes(hint))
  }
  assert.equal(slots[1].actual,'수학')
}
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

await check('고사일의 취소·타교과·중복·미식별은 고사 인정과 해당 마감 차이를 보류한다',async()=>{
  const exams={...register,rows:[[date,2,'1-1',1,'수학','수학','고사']]}
  for(const [kind,reason] of [['cancelled','운영 취소'],['different','교과 차이'],['duplicate','중복 배치'],['unknown','교과 미확인']]){
    const source=fixture((key,{data})=>{
      if(key==='timetable_operations_get'){
        if(kind==='cancelled')data.lessons[0].state='cancelled'
        if(kind==='duplicate')data.lessons.push({...lesson,id:'other'})
        if(kind==='unknown')data.lessons[0].label='다른 수업'
      }
      if(key==='timetable_operations_references'&&kind==='duplicate')data.lessons.push({...ref,lessonId:'other'})
      if(key==='timetable_execution_get'){
        data.current=current
        data.history=[current]
      }
    })
    const ledger=await source.load(period,exams)
    const [slot]=ledger.slots
    assert.equal(slot.state,'고사 운영 충돌')
    assert.equal(slot.examReason,reason)
    assert.ok(needsReview(slot,date)&&changed(slot))
    assert.equal(pendingRecords(ledger.slots).length,Number(kind==='different'))
    const checked=withOutcomes(ledger,await loadOutcomes(source.ctx,ledger.slots))
    const report=closeout(checked,period,date,'','')
    assert.deepEqual([report.examConflicts,report.exams,report.unknown],[1,0,1])
    assert.equal(report.unclear,Number(['duplicate','unknown'].includes(kind)))
    assert.match(renderCloseout(report),/고사 운영 충돌 1교시/)
    assert.ok(report.rows.every(r=>r.difference===null&&r.waiting===1))
    assert.equal(report.rows.length,kind==='different'?2:1)
    for(const {subject} of report.rows){
      const filter={group:'1-1',subject}
      assert.equal(reviewSlots(checked.slots,period,{...filter,filter:'미확인'}).length,1)
      assert.equal(reviewSlots(checked.slots,period,{...filter,filter:'차이 있음'}).length,0)
      assert.equal(closeout(checked,period,date,'1-1',subject).rows[0].difference,null)
    }
    const result=compareOperatingSlots(ledger,{apiSlots:[[date,'1-1',1,'수학']],receiptDays:{[date]:'updated'}})
    assert.equal(result.matched,0)
    assert.ok(result.rows[0].advice.includes(reason))
  }
})

await check('고사와 동일 교과의 정상 수업·취소 이력은 중복 가산하지 않고 실제 미실시나 재확인 기록은 보류한다',async()=>{
  const exams={...register,rows:[[date,2,'1-1',1,'기술가정','기술·가정','고사']]}
  const source=fixture((key,{data})=>{
    if(key==='timetable_operations_get')data.lessons.push({...lesson,id:'old',state:'cancelled'})
    if(key==='timetable_operations_references')data.lessons.push({...ref,lessonId:'old'})
  })
  const ledger=await source.load(period,exams)
  assert.equal(ledger.slots[0].state,'고사 인정')
  assert.equal(ledger.slots[0].record.id,lesson.id)
  for(const outcome of [null,'completed','not_performed','needs_review']){
    const checked=withOutcomes(ledger,new Map([[lesson.id,outcome&&{outcome,corrected:false}]]))
    const report=closeout(checked,period,date,'','')
    const conflict=outcome==='not_performed'||outcome==='needs_review'
    assert.equal(report.rows.length,1)
    assert.equal(report.completed,0)
    assert.equal(report.exams,Number(!conflict))
    assert.equal(report.rows[0].difference,conflict?null:0)
    assert.equal(needsReview(checked.slots[0],date),conflict)
    if(conflict){
      const fixed=withOutcomes(checked,new Map([[lesson.id,{outcome:'completed',corrected:true}]]))
      assert.equal(closeout(fixed,period,date,'','').rows[0].difference,0)
    }
  }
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
  for (const [version,connected] of [[2,false],[3,false],[3,true]]) {
    const source=fixture((key,{data})=>{
      if(key==='timetable_operations_get'){
        const before={...lesson,time:{startsAt:'2026-09-09T22:35:00.000Z',endsAt:'2026-09-09T23:20:00.000Z'},allowedTargets:[lesson.time]}
        const after={...lesson,version:2,allowedTargets:[lesson.time]}
        data.lessons[0].version=version
        if(connected)data.exchangeRules={lesson:{scope:'a'.repeat(64),locked:false,exchangeVersion:2}}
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
    assert.equal(ledger.slots[0].exchange,version===2||connected?'이동':undefined)
    assert.doesNotMatch(JSON.stringify(ledger),/개인 사유/)
  }
})

await check('연쇄 교환으로 들어온 교시는 운영표 대조에서 하나의 연쇄 교환으로 구분한다',async()=>{
  const times=[{startsAt:'2026-09-09T22:35:00.000Z',endsAt:'2026-09-09T23:20:00.000Z'},lesson.time,
    {startsAt:'2026-09-10T00:35:00.000Z',endsAt:'2026-09-10T01:20:00.000Z'}]
  const cycle=times.map((time,i)=>({...lesson,id:i?'lesson-'+i:lesson.id,time,allowedTargets:[times[(i+1)%times.length]],
    teachers:i?[{id:'other-'+i,name:'다른 교사 '+i}]:lesson.teachers}))
  const createdAt='2026-09-01T00:00:00.000Z'
  const changes=cycle.map(before=>({before,after:{...before,version:2,time:before.allowedTargets[0]}}))
  const source=fixture((key,{data})=>{
    if(key==='timetable_operations_get'){
      data.lessons=[changes[0].after]
      data.requests=[{id:'request',version:4,proposalHash:'b'.repeat(64),kind:'chain',state:'applied',reason:'개인 사유',
        requester:lesson.teachers[0],requesterIsViewer:false,createdAt,expiresAt:times[0].startsAt,changes,actions:[],
        participants:cycle.map(l=>({...l.teachers[0],response:'accepted',respondedAt:createdAt}))}]
    }
    if(key==='timetable_operations_references')data.lessons[0].version=2
  })
  const ledger=await source.load()
  assert.equal(ledger.slots[0].exchange,'연쇄 교환')
  assert.doesNotMatch(JSON.stringify(ledger),/개인 사유|다른 교사/)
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
    const audit=closeout(checked,period,date,'','')
    const confirmed=outcome==='completed'||outcome==='not_performed'
    assert.equal(audit.rows.find(c=>c.subject==='기술·가정').difference,confirmed?-1:null)
    assert.equal(audit.rows.find(c=>c.subject==='국어').difference,confirmed?Number(outcome==='completed'):null)
    assert.equal(audit.unknown,confirmed?1:2)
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

await check('9학급 캠프 54칸은 일치한 행사만 제외하고 한 칸의 교과 변경이나 실제 운영 수업은 숨기지 않는다',async()=>{
  const events=Array.from({length:54},(_,i)=>[date,2,(1+Math.floor(i/18))+'-'+(1+Math.floor(i/6)%3),1+i%6,'캠프','','행사'])
  const camp={...register,rows:events}
  const apiSlots=events.map(([day,,group,p,raw])=>[day,group,p,raw])
  const desk={apiSlots,receiptDays:{[date]:'updated'}}
  const source=fixture((key,{data})=>{if(key==='timetable_operations_get')data.lessons=[]})
  const ledger=await loadComparisonLedger(source.ctx,period,camp)
  assert.equal(ledger.slots.length,0)
  const matched=compareOperatingSlots(ledger,desk)
  assert.deepEqual([matched.matched,matched.excluded,matched.rows.length],[0,54,0])
  const changed=structuredClone(desk)
  changed.apiSlots[33][3]='수학'
  const diff=compareOperatingSlots(ledger,changed)
  assert.equal(diff.excluded,53)
  assert.equal(diff.rows.length,1)
  assert.deepEqual([diff.rows[0].group,diff.rows[0].period,diff.rows[0].planned,diff.rows[0].api],['2-3',4,'캠프','수학'])
  const live=await loadComparisonLedger(fixture().ctx,period,camp)
  const conflict=compareOperatingSlots(live,desk)
  assert.deepEqual([conflict.excluded,conflict.rows.length],[53,1])
  assert.equal(conflict.rows[0].planned,'캠프')
  assert.match(conflict.rows[0].advice,/운영 수업 있음/)
  const gaps=compareOperatingSlots({...ledger,gaps:[{date,count:1,reason:'교시 미확인'}]},desk)
  assert.deepEqual([gaps.excluded,gaps.rows.length],[0,54])
  assert.ok(gaps.rows.every(r=>r.advice.includes('미연결')))
  assert.equal(compareOperatingSlots(ledger,desk).excluded,54)
})

await check('마지막 시수표 행 이후의 9학급 나이스 수업 18칸은 대조 전용으로 열고 학년·수신 기간·권한을 지킨다',async()=>{
  const end='2026-09-09'
  const earlier={...register,coverageEnd:end,cutoff:end,rows:[[end,2,'1-1',1,'기술가정','기술·가정','수업·활동']]}
  const pristine=structuredClone(earlier)
  const input={apiSlots:Array.from({length:18},(_,i)=>[date,(1+Math.floor(i/6))+'-'+(1+Math.floor(i/2)%3),1+i%2,'기술가정']),
    receiptDays:{[date]:'updated'}}
  const source=fixture()
  await assert.rejects(source.load(period,earlier),{code:'INVALID_INPUT'})
  for(const invalid of [{from:date,to:'2026-09-24'},{from:'2027-02-28',to:'2027-03-01'}])
    await assert.rejects(loadComparisonLedger(source.ctx,invalid,earlier),{code:'INVALID_INPUT'})
  assert.equal(source.calls.length,0)
  const ledger=await loadComparisonLedger(source.ctx,period,earlier)
  assert.equal(ledger.coverageEnd,end)
  const result=compareOperatingSlots(ledger,input)
  assert.equal(result.matched,0)
  assert.equal(result.rows.length,18)
  assert.equal(result.rows.filter(r=>r.actual).length,1)
  assert.ok(result.rows.every(r=>r.advice.includes('시수표 범위 밖')))
  assert.deepEqual(earlier,pristine)
  const denied=fixture((key,{data})=>{if(key==='timetable_operations_get')data.canPublish=false})
  await assert.rejects(loadComparisonLedger(denied.ctx,period,earlier),{code:'FORBIDDEN'})
})

await check('화면 진입만으로 조회하거나 명부 식별자를 표시하지 않는다',async()=>{
  const {ctx,calls}=fixture()
  const html=render({...ctx,register,date,current:true})+render({...ctx,register,date,current:true,openRequest:1})
  assert.match(html,/운영표·실시 기록 대조/)
  assert.doesNotMatch(html,/viewer-account|viewer|가교사|개인 메모/)
  assert.equal(calls.length,0)
})

await check('누계 기준일까지 원본·승인·실시를 나누고 인정 고사는 한 번만 집계한다',async()=>{
  const original=structuredClone(register)
  original.rows[0][5]='국어'
  const source=fixture((key,{data})=>{
    if(key==='timetable_execution_get'){
      data.current={...current,version:2,correctionReason:'비공개 사유'}
      data.history=[data.current,{...current,outcome:'not_performed'}]
    }
  })
  const ledger=await source.load(period,register,original)
  const checked=withOutcomes(ledger,await loadOutcomes(source.ctx,ledger.slots))
  const next='2026-09-11'
  checked.slots.push({...checked.slots[0],date:next,result:'미실시'})
  const result=closeout(checked,{from:date,to:next},date,'','')
  assert.deepEqual([result.to,result.planned,result.completed,result.exams,result.missed,result.unknown],[date,3,1,1,0,1])
  assert.equal(checked.slots[0].corrected,true)
  assert.equal(checked.slots[0].result,'실시')
  assert.deepEqual(checked.slots.map(s=>needsReview(s,date)),[true,false,true,false])
  const row=s=>result.rows.find(c=>c.subject===s)
  assert.deepEqual([row('국어').original,row('국어').planned,row('기술·가정').original,row('기술·가정').planned],[1,0,0,1])
  assert.deepEqual([row('수학').exams,row('수학').difference,row('도덕').difference],[1,0,null])
  const html=renderCloseout(result)
  assert.match(html,/마감 차이/)
  assert.match(html,/보류/)
  assert.doesNotMatch(html+JSON.stringify(checked),/비공개 사유|개인 메모|가교사|recordedBy|correctionReason/)
  assert.equal(original.rows[0][5],'국어')
})

await check('수업 미조회·미기록·재확인·누락은 감산하지 않고 미실시·취소는 편성 대조 차이만 계산한다',async()=>{
  const base=(await fixture().load()).slots[0]
  for (const [state,result,difference] of [
    ['일치','실시',0],['일치','미실시',-1],['취소',undefined,-1],['운영 미확인',undefined,null],
    ['일치','미조회',null],['일치','미기록',null],['일치','재확인',null],['일치','예정',null],
  ]) {
    const slot={...base,state,result,actual:result?base.actual:''}
    const report=closeout({slots:[slot],gaps:[]},period,date,'1-1',base.actual)
    assert.equal(report.rows[0].difference,difference)
    assert.equal(report.unknown,Number(difference===null))
    assert.equal(report.planned,1)
    assert.equal(needsReview(slot,date),result!=='실시')
    assert.equal(needsReview(slot,'2026-09-09'),false)
  }
})

await check('빈 고사 교과와 연결 보류는 필터로 숨겨도 차이를 확정하지 않고 누계 밖은 합산하지 않는다',async()=>{
  const legacy=structuredClone(register)
  legacy.rows[1][5]=''
  const ledger=await fixture().load(period,legacy)
  assert.equal(ledger.slots[1].state,'고사 과목 미확인')
  assert.equal(needsReview(ledger.slots[1],date),true)
  const clean={...ledger.slots[0],result:'실시'}
  const report=closeout({slots:[clean,ledger.slots[1]],gaps:[]},period,date,'1-1',clean.actual)
  assert.equal(report.rows[0].difference,null)
  assert.equal(report.unclear,1)
  const gaps=[{date,reason:'교시 미확인',count:2},{date:'2026-09-11',reason:'교시 미확인',count:1}]
  const held=closeout({slots:[clean],gaps},period,date,'','')
  assert.equal(held.rows[0].difference,null)
  assert.equal(held.gaps,2)
  assert.match(renderCloseout(held),/전체 차이 보류/)
  const empty=closeout({slots:[clean],gaps},period,'2026-09-09','','')
  assert.equal(empty.rows.length+empty.gaps,0)
  assert.match(renderCloseout(empty),/기준일 이후/)
})

await check('마감 목록은 미확인과 차이를 구분하고, 고사·미실시는 실제 해당 교시만 보여 준다',async()=>{
  const source=fixture()
  const [first,exam,missing]=(await source.load()).slots
  const slots=[
    {...first,actual:'국어',state:'교과 차이',result:'실시'}, exam, missing,
    {...first,period:5,result:'미실시'}, {...first,period:6,result:'실시'},
    {...first,period:7,result:undefined,state:'취소',actual:''},
    {...first,group:'1-2',result:'실시'}, {...first,date:'2026-09-11',result:'미실시'},
  ]
  const summary=closeout({slots,gaps:[]},{from:date,to:'2026-09-11'},date,'','')
  const before=structuredClone(summary)
  const matches=filter=>summary.rows.filter(reviewFilters[filter]).map(r=>r.subject)
  assert.deepEqual(matches('미확인'),['도덕'])
  assert.deepEqual(matches('차이 있음'),['국어','기술·가정'])
  assert.deepEqual(matches('고사 인정'),['수학'])
  assert.deepEqual(matches('미실시'),['기술·가정'])
  const row=(filter,subject)=>reviewSlots(slots,summary,{group:'1-1',subject,filter}).map(s=>s.period)
  assert.deepEqual(row('미확인','도덕'),[4])
  assert.deepEqual(row('차이 있음','도덕'),[])
  assert.deepEqual(row('차이 있음','기술·가정'),[1,5,7])
  assert.deepEqual(row('차이 있음','국어'),[1])
  assert.deepEqual(row('고사 인정','수학'),[2])
  assert.deepEqual(row('차이 있음','수학'),[])
  assert.deepEqual(row('미실시','기술·가정'),[5])
  assert.deepEqual(row('전체','기술·가정'),[1,5,6,7])
  const html=renderCloseout(summary)
  assert.match(html,/aria-label="마감 교과 필터"/)
  for(const name of filterNames) assert.ok(html.includes('aria-label="'+name+'"'))
  assert.match(html,/aria-label="1-1 수학 마감 교시 보기"/)
  assert.match(html,/마감 CSV/)
  assert.doesNotMatch(renderCloseout(summary,true),/<button(?![^>]*disabled)/)
  assert.deepEqual(summary,before)
  assert.equal(source.calls.includes('timetable_execution_get'),false)
})

await check('교과가 바뀐 미확인은 양쪽 교과에서 찾고 선택한 원장만 읽으며 확인 직후에도 결과를 유지한다',async()=>{
  const source=fixture((key,{data})=>{
    if(key==='timetable_execution_get'){
      data.current=current
      data.history=[current]
    }
  })
  const [first]=(await source.load()).slots
  const slots=[
    {...first,actual:'국어',state:'교과 차이'},
    {...first,period:4,original:'국어',planned:'도덕',actual:'도덕',record:{...first.record,id:'other'}},
    {...first,period:5,actual:'국어',result:'실시',record:{...first.record,id:'done'}},
  ]
  const summary=closeout({slots,gaps:[]},period,date,'','')
  const review={group:'1-1',subject:'국어',filter:'미확인'}
  assert.equal(summary.unknown,2)
  assert.equal(summary.rows.filter(reviewFilters['미확인']).length,3)
  assert.equal(summary.rows.filter(reviewFilters['차이 있음']).length,0)
  const focus=reviewSlots(slots,summary,review)
  assert.deepEqual(focus,[slots[0]])
  assert.deepEqual(reviewSlots(slots,summary,{...review,subject:'기술·가정'}),focus)
  assert.deepEqual(reviewSlots(slots,summary,{...review,subject:'도덕'}),[slots[1]])
  const outcomes=await loadOutcomes(source.ctx,focus)
  assert.deepEqual([...outcomes.keys()],['lesson'])
  const after=withOutcomes({slots,gaps:[]},outcomes).slots
  assert.deepEqual(reviewSlots(after,summary,review),[])
  const shown=reviewSlots(after,summary,{...review,checked:new Set(outcomes.keys())})
  assert.deepEqual(shown,[after[0]])
  assert.equal(shown[0].result,'실시')
  assert.equal(pendingRecords(shown).length,0)
  assert.equal(pendingRecords(after).length,1)
})

await check('운영 현황은 공개된 교시만 비교하고 미공개·고사·미연결과 교환을 구분한다',async()=>{
  const date='2026-12-17', group='1-1'
  const base={date,group,planned:'수학',actual:'수학',state:'일치'}
  const slots=[{...base,period:1,exchange:'교환'},{...base,period:2,state:'고사 운영 충돌'},
    {...base,period:3,state:'운영 미확인'},{...base,period:4,state:'취소',actual:''},
    {...base,period:5,date:'2026-12-18'},{...base,period:6,actual:'기술·가정'}]
  const pub={published:[date],rows:[[date,group,1,'역사','수업·활동'],[date,group,4,'수학','수업·활동'],
    [date,group,6,'기술·가정','수업·활동'],[date,group,7,'국어','수업·활동']]}
  const board=reviewPublished({slots,gaps:[{count:2}]},pub)
  assert.equal(board.unknown,4)
  assert.deepEqual(board.differences.map(r=>[r.period,r.next,r.origin]),[[1,'수학','교환'],[4,'취소',undefined]])
  assert.deepEqual(board.unpublished,[slots[4]])
  assert.deepEqual(board.exams,[slots[1]])
})
await check('운영 현황에서 교사 동명이인·취소·연속 시각은 겹침이 아니며 공동 사용 이름은 별도로 확인한다',async()=>{
  const span={from:'2026-12-17',to:'2026-12-17'}
  const time=h=>'2026-12-17T0'+h+':00:00.000Z'
  const make=(id,from,to,rooms=[],state='scheduled')=>({time:{startsAt:time(from),endsAt:time(to)},teachers:[{id,name:'동명'}],
    label:'국어',groupNames:[],roomNames:rooms,state})
  const lessons=[make('a',1,2,['실습실']),make('a',2,3),make('a',1,3,[],'cancelled'),make('b',1,2,['실습실']),make('b',1,2)]
  const overlaps=checkOverlap({lessons,timeZone:'Asia/Seoul'},span)
  assert.deepEqual(overlaps.map(v=>v.teacher),[false,true])
})
