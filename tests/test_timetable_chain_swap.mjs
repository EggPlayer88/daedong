import assert from 'node:assert/strict'
import {loadBrowserModule} from './helpers/load-browser-module.mjs'

const {computeHours,createSwapChecker,swapPairing,rankSwaps,rankChains,searchChains,chainHandoff,chainRequest,chainSummary,
  sameChain,recheckChain,agentWeek,editedWeek,render,results}=
  await loadBrowserModule(`
    import {renderToStaticMarkup} from 'react-dom/server'
    import {ChainReview,ChainResults} from '../apps/workhub/src/timetable/studio/chain-review'
    export const render=choice=>renderToStaticMarkup(<ChainReview choice={choice}/>)
    export const results=(result,report)=>renderToStaticMarkup(<ChainResults result={result} className="1-1" report={report}/>)
    export * from '../apps/workhub/src/timetable/studio/analysis'
    export * from '../apps/workhub/src/timetable/studio/swap-check'
    export * from '../apps/workhub/src/timetable/studio/agent-swap'
    export * from '../apps/workhub/src/timetable/studio/chain-swap'
    export * from '../apps/workhub/src/timetable/studio/agent-edit'
    export * from '../apps/workhub/src/timetable/studio/weekly-edits'
  `)

const today='2026-12-15', date='2026-12-16', later='2026-12-17', group='1-1'
const test=(name,run)=>{run();console.log('  ✓ '+name)}
function sample(dates=[date,date,date], provided){
  const subjects=provided??['수학','영어','국어','과학','미술','체육'].slice(0,dates.length)
  const cls={id:'class',grade:1,number:1,name:group}
  const teachers=subjects.map((s,i)=>({id:'t'+i,name:s+' 교사',kind:'person'}))
  const people=teachers.map((t,i)=>({id:'m'+i,name:t.name}))
  const rooms=subjects.map((s,i)=>({id:'r'+i,name:s+'실'}))
  const slots=dates.map((d,i)=>({id:'s'+i,period:i+1,day:new Date(d).getUTCDay(),start:540+i*55,end:585+i*55}))
  const courses=subjects.map((subject,i)=>({id:'c'+i,subject,name:subject,classId:cls.id,teacherId:teachers[i].id}))
  const plan={id:'plan',termId:'term',from:'2026-09-01',until:'2027-02-01',classes:[cls],teachers,slots,courses,
    lessons:courses.map((c,i)=>({id:'w'+i,courseId:c.id,slotId:slots[i].id}))}
  const basis={id:'basis',revision:1,termId:'term',sourceFingerprint:'sample',unsupportedFeatures:[],fixed:[],unavailable:[],
    resources:[cls,...people,...rooms].map(({id,name})=>({id,label:name,kind:id===cls.id?'class':id[0]==='m'?'teacher':'room',capacity:1})),
    slots:slots.map(s=>({id:s.id,day:s.day,startMinute:s.start,endMinute:s.end,periods:1})),
    lessons:courses.map((c,i)=>({id:'b'+i,courseId:c.id,label:c.name,periods:1,
      resourceIds:[people[i].id,cls.id,rooms[i].id],allowedSlotIds:slots.map(s=>s.id)}))}
  const times=slots.map((s,i)=>({startsAt:new Date(Date.parse(dates[i])+(s.start-540)*60000).toISOString(),
    endsAt:new Date(Date.parse(dates[i])+(s.end-540)*60000).toISOString()}))
  const lessons=courses.map((c,i)=>({id:'lesson'+i,version:i+1,label:c.name,teachers:[people[i]],roomNames:[rooms[i].name],
    time:times[i],groupNames:[group],state:'scheduled',canRequest:i===0,allowedTargets:[times[(i+1)%slots.length]]}))
  const data=new Map([...new Set(dates)].map(d=>{
    const daily=lessons.filter((_,i)=>dates[i]===d)
    return [d,{roster:{date:d,available:true,plans:[plan],timeZone:'Asia/Seoul'},
      members:new Map(teachers.map((t,i)=>[t.id,people[i].id])),basis,asOf:today+'T14:00:00.000Z',
      complete:true,lessons:daily,references:daily.map(l=>({lessonId:l.id,version:l.version,
        groups:[cls],rooms:[rooms[lessons.indexOf(l)]]}))}]
  }))
  const rows=subjects.map((s,i)=>[dates[i],2,group,i+1,s,s,'수업·활동'])
  const register={rows,year:2026,internal:{version:4,canConfirm:true}}
  const report=computeHours(rows,[],today)
  const pair=()=>swapPairing(register,report,{date,group,period:1},'chain')
  const check=()=>createSwapChecker(data,report)
  const rank=target=>rankChains(pair(),data,check(),target)
  const desk={version:4,subjects}
  return {rows,register,desk,report,pair,check,rank,data,day:data.get(date),basis,lessons,slots,plan,times,people,rooms}
}

test('기초판이 같더라도 서로 다른 공개판이나 고정 수업을 섞어 연쇄 교환을 추천하지 않는다',()=>{
  const f=sample()
  const rules=Object.fromEntries(f.lessons.map(l=>[l.id,{scope:'a'.repeat(64),locked:false}]))
  for(const d of f.data.values())d.exchangeRules=rules
  const [before]=f.rank()
  assert.ok(before)
  assert.doesNotMatch(JSON.stringify(before),/aaaaaaaaaaaa/)
  rules[f.lessons[1].id].scope='b'.repeat(64)
  const split=searchChains(f.pair(),f.data,f.check())
  assert.equal(split.found,0)
  assert.match(split.conflict,/다른 판/)
  rules[f.lessons[1].id]={scope:'a'.repeat(64),locked:true}
  assert.equal(f.rank().length,0)
  for(const r of Object.values(rules)){ r.scope='c'.repeat(64); r.locked=false }
  assert.equal(sameChain(before,f.rank()[0]),false)
})

test('모든 맞교환이 막혀도 세 방향 모두 가능한 순환만 찾고 교과·담당·교실을 함께 보존한다',()=>{
  const f=sample()
  const before=structuredClone([f.register,f.data])
  assert.ok(rankSwaps(f.pair(),f.data,f.check()).every(c=>c.check.status==='blocked'))
  const choices=f.rank()
  assert.equal(choices.length,1)
  const [best]=choices
  assert.equal(best.status,'confirmed')
  assert.deepEqual(best.moves.map(m=>[m.from[3],m.to[3],m.teacher,m.room]),[
    [1,2,'수학 교사','수학실'],[2,3,'영어 교사','영어실'],[3,1,'국어 교사','국어실']])
  assert.deepEqual([best.load.before,best.load.after],[1,1])
  assert.equal(best.input,undefined)
  assert.doesNotMatch(JSON.stringify(choices),/lessonId|expectedVersion/)
  assert.deepEqual([f.register,f.data],before)
})
test('같은 반 교과별 부족 해소는 0시간이며 상위 다섯 안 표시와 탐색 중단을 구별한다',()=>{
  const f=sample([date,date,date,date])
  f.lessons.forEach(l=>l.allowedTargets=f.times)
  const report=computeHours(f.rows,[{className:group,subject:'수학',hours:4},{className:'1-2',subject:'수학',hours:9}],today)
  const search=steps=>searchChains(f.pair(),f.data,f.check(),undefined,steps)
  const full=search()
  assert.equal(full.found,12)
  assert.equal(full.choices.length,5)
  assert.equal(full.limited,false)
  assert.deepEqual(search(full.examined),full)
  const view=results(full,report)
  assert.match(view,/부족 시수 해소 0시간/)
  assert.match(view,/1과목의 연간 예상 부족 3시간 유지/)
  assert.match(view,/확인한 12안 중 5안/)
  assert.doesNotMatch(view,/탐색 한도|자료 부족/)
  assert.match(results(full,f.report),/목표 미설정/)
  for(const c of full.choices)assert.deepEqual(c.moves.map(m=>m.to[5]).sort(),c.moves.map(m=>m.from[5]).sort())
  for(const steps of [1,2]){
    const partial=search(steps)
    assert.equal(partial.examined,steps)
    assert.equal(partial.limited,true)
    assert.equal(partial.choices.length,steps-1)
    assert.match(results(partial,report),/탐색 한도 도달/)
    assert.doesNotMatch(results(partial,report),/교환이 없어요|불가능|자료 부족/)
  }
})
test('운영표 불일치·조회 실패는 자료 부족, 교사·교실·고정은 실제 충돌로 안내하고 일부 누락 때 검증한 순환만 남긴다',()=>{
  const f=sample()
  const show=()=>results(searchChains(f.pair(),f.data,f.check()),f.report)
  f.day.references[0].version++
  assert.match(show(),/자료 부족/)
  assert.doesNotMatch(show(),/교환이 없어요/)
  f.day.references[0].version--
  const thrown=searchChains(f.pair(),f.data,()=>{throw Error('lesson1')})
  assert.match(results(thrown,f.report),/자료 부족/)
  assert.doesNotMatch(results(thrown,f.report),/교환이 없어요|lesson1/)
  for(const [resourceId,reason] of [['m0',/담당 교사/],['r0',/교실 사용/]]){
    f.basis.unavailable=[{resourceId,day:3,startMinute:595,endMinute:640}]
    assert.match(show(),/제약 충돌/)
    assert.match(show(),reason)
    assert.doesNotMatch(show(),/자료 부족/)
  }
  f.basis.unavailable=[]
  f.basis.fixed=[{lessonId:'b1',slotId:'s1'}]
  assert.match(show(),/제약 충돌.*고정/)
  f.basis.fixed=[]
  assert.match(show(),/부족 시수 해소 0시간/)
  const other=sample([date,date,date,later])
  other.lessons[2].allowedTargets=[other.times[0]]
  other.data.delete(later)
  const partial=searchChains(other.pair(),other.data,other.check())
  assert.equal(partial.choices.length,1)
  assert.match(results(partial,other.report),/자료 부족/)
  assert.doesNotMatch(results(partial,other.report),/교환이 없어요/)
})
test('같은 희망 교시에서 교사별 수업 쏠림이 줄어드는 안을 우선하고 더 몰리는 교사도 표시한다',()=>{
  const f=sample([date,date,date,later])
  f.lessons[1].allowedTargets=[f.times[2],f.times[3]]
  f.lessons[2].allowedTargets=[f.times[0]]
  const extra=i=>{
    const id='extra'+i
    f.day.lessons.push({...f.lessons[i],id,time:{startsAt:date+'T06:00:00Z',endsAt:date+'T06:45:00Z'}})
    f.day.references.push({lessonId:id,version:f.lessons[i].version,groups:[{id:'other'+i}],rooms:[f.rooms[i]]})
  }
  extra(1)
  const choices=f.rank({date,period:2})
  assert.deepEqual(choices.map(c=>c.moves[1].to[3]),[4,3])
  assert.deepEqual(choices.map(c=>[c.load.eased,c.load.worsened]),[[1,0],[0,0]])
  assert.match(render(choices[0]),/영어 교사.*수업 쏠림 완화/)
  extra(3)
  const updated=f.rank({date,period:2})
  assert.deepEqual(updated.map(c=>c.moves[1].to[3]),[3,4])
  assert.deepEqual(updated.map(c=>[c.load.eased,c.load.worsened]),[[0,0],[1,1]])
  assert.match(render(updated[1]),/과학 교사.*수업 쏠림 증가/)
})
test('서로 다른 교사가 수학을 분담하면 1·3교시를 포함한 네 수업 순환이 가능하고 맞교환 후보는 그대로다',()=>{
  const f=sample([date,date,date,date],['수학','영어','수학','과학'])
  assert.deepEqual(swapPairing(f.register,f.report,{date,group,period:1}).others.map(r=>r[3]),[2,4])
  const [choice]=f.rank()
  assert.equal(choice?.status,'confirmed')
  assert.deepEqual(choice.moves.map(m=>m.to[3]),[2,3,4,1])
  assert.equal(chainRequest(choice,f.people[0].id)?.input.others.length,3)
  assert.ok(chainHandoff(choice,f.register,f.report))
  f.lessons[2].teachers=f.lessons[0].teachers
  assert.deepEqual(f.rank(),[])
})
test('네 교시가 필요하면 네 방향을 확인하고 지정한 도착 교시는 자동 대체하지 않는다',()=>{
  const f=sample([date,date,later,later])
  const [best]=f.rank({date,period:2})
  assert.deepEqual(best.moves.map(m=>m.to[3]),[2,3,4,1])
  assert.deepEqual(best.load.teachers[1].values,[{date,before:1,after:0},{date:later,before:0,after:1}])
  assert.deepEqual(best.load.teachers[3].values,[{date,before:0,after:1},{date:later,before:1,after:0}])
  assert.deepEqual(f.rank({date:later}),[])
  assert.deepEqual(f.rank({date,period:3}),[])
  assert.deepEqual(f.rank({date,period:2}),[best])
  f.data.get(later).asOf=today+'T15:00:00.000Z'
  assert.deepEqual(f.rank(),[])
})
test('신청자 수업과 날짜를 앞으로 돌려도 이동 순서와 수업 판을 보존하고 대리 신청은 막는다',()=>{
  for(const days of [[date,date,later],[date,date,later,later]])for(const own of days.keys()){
    const f=sample(days)
    f.lessons.forEach((l,i)=>l.canRequest=i===own)
    const [choice]=f.rank()
    const [first,...others]=[...f.lessons.slice(own),...f.lessons.slice(0,own)].map(l=>({lessonId:l.id,expectedVersion:l.version}))
    const id=f.people[own].id
    assert.deepEqual(chainRequest(choice,id),{date:days[own],input:{
      kind:'chain',...first,others,reason:'1-1 수업 '+days.length+'개 연쇄 교환',
    }})
    assert.equal(chainRequest(choice,'manager'),undefined)
    assert.equal(chainRequest(structuredClone(choice),id),undefined)
    assert.doesNotMatch(JSON.stringify(choice),/lesson\d|m\d|r\d|expectedVersion/)
    assert.doesNotMatch(JSON.stringify(chainHandoff(choice,f.register,f.report)),/lesson\d|m\d|r\d|expectedVersion/)
    f.lessons[own].canRequest=false
    const [viewOnly]=f.rank()
    assert.equal(chainRequest(viewOnly,id),undefined)
    assert.ok(chainSummary(viewOnly))
    assert.equal(recheckChain(choice,f.pair(),f.data,f.check()),undefined)
  }
})
test('교사·교실·허용 교시·승인 대기·고정·기초판·수업 길이·판이 하나라도 어긋나면 순환이 끊긴다',()=>{
  for(const change of [
    f=>f.basis.unavailable.push({resourceId:'m1',day:3,startMinute:650,endMinute:695}),
    f=>f.basis.unavailable.push({resourceId:'r2',day:3,startMinute:540,endMinute:585}),
    f=>f.basis.lessons[0].allowedSlotIds=['s0'],
    f=>f.lessons[2].allowedTargets=[],
    f=>f.day.pendingLessonIds=new Set(['lesson1']),
    f=>f.day.pendingCourses=[{date,className:group,period:2,from:'영어',to:'과학'}],
    f=>f.day.pendingReservations=[{start:f.times[1].startsAt,end:f.times[1].endsAt,teachers:['m0'],rooms:[]}],
    f=>f.day.pendingReservations=[{start:f.times[1].startsAt,end:f.times[1].endsAt,teachers:[],rooms:['r0']}],
    f=>f.basis.fixed=[{lessonId:'b2',slotId:'s2'}],
    f=>f.day.basis=null,
    f=>f.day.references[1].version++,
    f=>f.lessons[1].state='performed',
    f=>f.day.members.delete('t2'),
    f=>f.slots[2].end++,
    f=>f.day.references[0].rooms=[f.rooms[1]],
    f=>f.register.beforeApproval=new Map([[date+'/1-1/3',f.rows[2]]]),
    f=>f.rows[1][6]='고사',
    f=>f.report.rows[2][5]='체육',
    f=>f.rows[2][0]='2026-12-21',
    f=>f.rows[2][2]='2-1',
  ]){
    const f=sample()
    change(f)
    assert.deepEqual(f.rank(),[],String(change))
  }
})
test('기본표 참고안은 운영표와 섞지 않고 주간 편집으로도 넘기지 않는다',()=>{
  const f=sample([date,date,later])
  const unpublish=d=>Object.assign(d,{complete:false,weeklyOnly:true,lessons:[],references:[]})
  unpublish(f.day)
  assert.deepEqual(f.rank(),[])
  unpublish(f.data.get(later))
  const [best]=f.rank()
  assert.equal(best.status,'reference')
  assert.equal(best.load.reference,true)
  assert.equal(chainHandoff(best,f.register,f.report),undefined)
  assert.equal(chainRequest(best,'m0'),undefined)
  assert.equal(chainSummary(best),undefined)
  assert.doesNotMatch(render(best),/협의문/)
  f.basis.fixed=[{lessonId:'b1',slotId:'s1'}]
  assert.deepEqual(f.rank(),[])
})
test('협의안은 이동 교시와 집계 교과만 사용하며 동의 요청이나 내부 번호를 만들지 않는다',()=>{
  const f=sample([date,date,later,later])
  const [choice]=f.rank()
  assert.equal(chainSummary(choice),[
    '[연쇄 교환 협의안] 1-1',
    '수학 · 12/16 1교시 → 12/16 2교시',
    '영어 · 12/16 2교시 → 12/17 3교시',
    '국어 · 12/17 3교시 → 12/17 4교시',
    '과학 · 12/17 4교시 → 12/16 1교시',
    '가능 여부를 알려주세요. 아직 확정 전입니다.',
  ].join('\n'))
  assert.doesNotMatch(JSON.stringify(choice),/lesson\d|m\d|r\d|basis|09:00/)
  const view=render(choice)
  assert.match(view,/영어 · 영어 교사/)
  assert.match(view,/12\/16 1 → 0교시 · 12\/17 0 → 1교시/)
  assert.match(view,/협의문 미리보기/)
  assert.doesNotMatch(view,/lesson\d|\d\d:\d\d|basis|제출|승인 요청/)
  assert.equal(chainSummary(structuredClone(choice)),undefined)
  f.rows[0][4]='기타 원본'
  assert.equal(chainSummary(choice),undefined)
})
test('다시 확인은 조회 시각만 달라지면 유지하고 같은 표시 이름의 다른 수업·교실·교사와 승인 대기를 차단한다',()=>{
  const previous=sample().rank()[0]
  const verify=f=>recheckChain(previous,f.pair(),f.data,f.check())
  const fresh=sample()
  fresh.day.asOf=today+'T14:01:00.000Z'
  assert.ok(sameChain(previous,verify(fresh)))
  assert.equal(sameChain(previous,structuredClone(previous)),false)
  for(const change of [
    f=>{f.lessons[1].version++;f.day.references[1].version++},
    f=>{f.lessons[1].id='replacement';f.day.references[1].lessonId='replacement'},
    f=>f.basis.revision++,
    f=>f.basis.sourceFingerprint='new',
    f=>f.plan.id='new',
    f=>{f.people[0].id='m9';f.basis.resources.find(r=>r.id==='m0').id='m9'
      f.basis.lessons[0].resourceIds[0]='m9';f.day.members.set('t0','m9')},
    f=>{f.rooms[1].id='r9';f.basis.resources.find(r=>r.id==='r1').id='r9';f.basis.lessons[1].resourceIds[2]='r9'},
  ]){
    const f=sample()
    change(f)
    assert.deepEqual(f.rank()[0],previous,String(change))
    assert.equal(verify(f),undefined,String(change))
  }
  for(const change of [
    f=>f.day.pendingLessonIds=new Set(['lesson2']),
    f=>f.day.pendingCourses=[{date,className:group,period:2,from:'영어',to:'과학'}],
    f=>f.basis.fixed=[{lessonId:'b2',slotId:'s2'}],
    f=>f.day.pendingReservations=[{start:f.times[1].startsAt,end:f.times[1].endsAt,teachers:['m0'],rooms:[]}],
  ]){
    const f=sample()
    change(f)
    assert.equal(verify(f),undefined,String(change))
  }
})
test('상위 다섯 안에서 벗어나도 기존 순환만 다시 계산하며 교사 부담이 달라지면 중단한다',()=>{
  const f=sample([date,date,date,date,date,later])
  f.lessons.forEach(l=>l.allowedTargets=f.times)
  const choice=f.rank({date:later})[0]
  assert.ok(choice)
  assert.ok(!f.rank().some(c=>sameChain(choice,c)))
  const verify=()=>recheckChain(choice,f.pair(),f.data,f.check())
  assert.ok(sameChain(choice,verify()))
  f.data.get(later).lessons.push({...f.lessons[0],id:'extra',time:{startsAt:later+'T06:00:00Z',endsAt:later+'T06:45:00Z'}})
  f.data.get(later).references.push({...f.day.references[0],lessonId:'extra'})
  assert.ok(f.rank({date:later}).length)
  assert.equal(verify(),undefined)
})
test('낮은 하루 최대 부담을 우선하고 순서가 달라도 상위 다섯 안을 동일하게 제시한다',()=>{
  const f=sample([date,later,date,date,date,later])
  f.lessons.forEach(l=>l.allowedTargets=f.times)
  f.data.get(later).lessons.push({...f.lessons[0],id:'extra',time:{startsAt:later+'T05:00:00Z',endsAt:later+'T05:45:00Z'}})
  f.data.get(later).references.push({...f.day.references[0],lessonId:'extra'})
  const choices=f.rank()
  assert.equal(choices.length,5)
  assert.ok(choices.every(c=>c.load.after===1&&c.moves[0].to[0]===date))
  assert.equal(f.rank({date:later})[0].load.after,2)
  f.rows.reverse()
  assert.deepEqual(f.rank(),choices)
})
test('연쇄 교환 학급표를 한 번에 되돌리며 원과목·수업 판·목표 칸이 바뀌면 부분 편집을 차단한다',()=>{
  const f=sample()
  const [best]=f.rank()
  const handoff=chainHandoff(best,f.register,f.report)
  assert.equal(handoff.agentEdits.chain,true)
  assert.deepEqual(handoff.agentEdits.edits.map(e=>e[3]),['국어','수학','영어'])
  assert.doesNotMatch(JSON.stringify(handoff),/교사|실|lesson|teacher|room/)
  const open=(initial=handoff,desk=f.desk)=>agentWeek(initial,f.register,f.report,desk)
  const week=open()
  assert.equal(week.history.length,1)
  assert.deepEqual(editedWeek(f.rows,week).plan.edits,handoff.agentEdits.edits)
  assert.deepEqual(editedWeek(f.rows,{...week,cursor:0}).plan.edits,[])
  assert.equal(typeof open(handoff,{...f.desk,version:5}),'string')
  const broken=structuredClone(handoff)
  broken.agentEdits.edits[1][3]='과학'
  assert.equal(typeof open(broken,{...f.desk,subjects:[...f.desk.subjects,'과학']}),'string')
  f.register.internal.canConfirm=false
  assert.equal(chainHandoff(best,f.register,f.report),undefined)
  f.register.internal.canConfirm=true
  f.register.rows=structuredClone(f.rows)
  f.register.rows[1][4]='[보강]영어'
  assert.equal(chainHandoff(best,f.register,f.report),undefined)
  assert.equal(typeof open(),'string')
})
test('기본표가 같아도 운영 수업의 길이가 다르거나 교시가 겹치면 제외한다',()=>{
  const f=sample()
  const snapshot=f.check()
  const results=new Map()
  for(const a of f.rows)for(const b of f.rows)results.set(a[3]+'/'+b[3],snapshot(a,b))
  const swap=(a,b)=>results.get(a[3]+'/'+b[3])
  assert.equal(rankChains(f.pair(),f.data,swap).length,1)
  f.lessons[1].time.endsAt=date+'T01:35:00Z'
  assert.deepEqual(rankChains(f.pair(),f.data,swap),[])
  f.lessons[1].time=f.lessons[0].time
  assert.deepEqual(rankChains(f.pair(),f.data,swap),[])
})
test('깨진 자료와 중복 칸에는 후보를 제시하지 않는다',()=>{
  const f=sample(), p=f.pair()
  assert.deepEqual(rankChains(null,f.data,f.check()),[])
  assert.deepEqual(rankChains({...p,others:[...p.others,p.others[0]]},f.data,f.check()),[])
  assert.deepEqual(rankChains(p,new Map(),f.check()),[])
})
