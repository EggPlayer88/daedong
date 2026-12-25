import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { computeHours, optimizeMakeup, simulateWeekly, simulateMakeup, createAvailability, replacementInput,
  makeupProposals, weeklyProposals, render } = await loadBrowserModule(`
  import {renderToStaticMarkup} from 'react-dom/server'
  import {AutoProposal} from '../apps/workhub/src/timetable/studio/AutoProposal'
  export const render = props=>renderToStaticMarkup(<AutoProposal {...props}/>)
  export * from '../apps/workhub/src/timetable/studio/analysis'
  export * from '../apps/workhub/src/timetable/studio/optimizer'
  export * from '../apps/workhub/src/timetable/studio/makeup-plan'
  export * from '../apps/workhub/src/timetable/studio/availability'
`)

const dates = ['2026-12-16', '2026-12-17', '2026-12-18']
const [today, tomorrow, later] = dates
const row = (date, c = '1-1', p = 1, s = '과학') => [date,2,c,p,s,s,'수업·활동']
const goals = (c, values) => Object.entries(values).map(([subject, hours]) => ({ className:c, subject, hours }))
const make = (rows, targets) => computeHours(rows, targets, '2026-12-15', today)
const possible = { status:'available', teacherStatus:'available', roomStatus:'available', reason:'', teacher:'공강', room:'사용 가능' }
const free = () => possible
const clash = { ...possible, status:'conflict', teacherStatus:'conflict', reason:'교사 시간 충돌' }
const unknown = { ...possible, status:'unknown', roomStatus:'unknown', reason:'교실 미확인' }
const original = {className:'1-1', date:today, period:1, from:'과학', to:'수학'}
const base = make(dates.map(d => row(d)), goals('1-1',{수학:2, 음악:1, 과학:0}))
let count = 0
function check(title, test) {
  test()
  count++
  console.log('  ✓ '+title)
}

check('고사 시수로 생긴 여유는 일반 수업에서만 쓰며 수동 선택·자동안·주간 참고안 모두 고사를 지킨다', () => {
  const exam=[tomorrow,2,'1-1',1,'과학','과학','고사']
  const report=make([exam,row(later)],goals('1-1',{과학:1,수학:2}))
  const review=Object.assign(()=>possible,{weekly:()=>true})
  const blocked=simulateMakeup(report,[{...original,date:tomorrow}],review)
  assert.equal(blocked.errors.size,1)
  assert.equal(blocked.totals.size,2)
  const expected=[{...original,date:later}]
  assert.deepEqual(optimizeMakeup(report,[],review).added,expected)
  assert.deepEqual(simulateWeekly(report,review),expected)
  const onlyExam=make([exam],goals('1-1',{과학:0,수학:1}))
  assert.deepEqual(optimizeMakeup(onlyExam,[],review).added,[])
  assert.deepEqual(simulateWeekly(onlyExam,review),[])
})

check('일찍 배정한 과목도 다시 옮겨 담당 교사의 공강이 하루뿐인 과목까지 채운다', () => {
  const review = p => p.to === '음악' && p.date !== today ? clash : free()
  const before = structuredClone(base)
  const result = optimizeMakeup(base, [], review)
  assert.equal(result.deficit,3)
  assert.equal(result.remaining,0)
  assert.deepEqual(result.unresolved,[])
  assert.deepEqual(result.added.filter(p => p.to==='음악'), [{...original, to:'음악'}])
  assert.deepEqual(base, before)
  assert.deepEqual(result, optimizeMakeup(base, [], review))
})

check('세 교시와 두 부족 과목의 공강 조합 64가지를 전수 해와 비교한다', () => {
  for (let mask = 0; mask < 64; mask++) {
    const allowed = (i,to) => mask & (1 << (i + (to === '수학' ? 0 : 3)))
    const review = p => allowed(dates.indexOf(p.date),p.to) ? free() : clash
    const result = optimizeMakeup(base, [], review)
    let best = 0
    for (let code=0; code<27; code++) {
      const selection = dates.map((_,i) => ['','수학','음악'][Math.floor(code/3**i)%3])
      if (selection.some((s,i) => s && !allowed(i,s)) ||
        selection.filter(s=>s==='수학').length>2 || selection.filter(s=>s==='음악').length>1) continue
      best = Math.max(best,selection.filter(Boolean).length)
    }
    assert.equal(result.added.length,best,'공강 조합 '+mask)
    assert.equal(simulateMakeup(base,result.plan,review).errors.size,0)
    assert.equal(result.unresolved.reduce((sum,n)=>sum+n.hours,0),result.remaining)
  }
})

check('초과분 한도와 일별 분산을 지키며 부족한 시수가 더 큰 과목을 우선한다', () => {
  const report = make([row(today),row(today,'1-1',2),row(tomorrow),row(later),row(later,'1-1',2,'수학')],
    goals('1-1',{수학:6, 도덕:1, 과학:2}))
  const first = optimizeMakeup(report,[],free,{limit:1})
  assert.deepEqual(first.added,[original])
  const result = optimizeMakeup(report,[],free)
  assert.equal(result.added.length,2)
  assert.deepEqual(result.plan.map(p => p.date),[today,tomorrow])
  assert.ok(result.plan.every(p=>p.to==='수학'))
  assert.equal(result.remaining,4)
  assert.equal(result.unresolved.length,2)
})

check('기간 양끝·제외 날짜·교시·대상 학급·과목과 추가 시수만 적용하고 수동 선택을 보존한다', () => {
  const report = make([row(today),row(tomorrow),row(later),row(later,'1-1',2),row(later,'1-2')],
    [...goals('1-1',{수학:5, 음악:4, 과학:0}),...goals('1-2',{수학:1,과학:0})])
  const plan = [original], before = structuredClone(plan)
  const result = optimizeMakeup(report,plan,free,{ className:'1-1', subject:'음악', fromDate:tomorrow,
    untilDate:later, excludeDates:[tomorrow], excludePeriods:[1], limit:1 })
  assert.deepEqual(result.plan,[original,{...original,to:'음악',date:later,period:2}])
  assert.deepEqual(plan,before)
  assert.equal(result.remaining,8)
  assert.equal(result.unresolved.length,1)
  assert.equal(result.unresolved[0].subject,'음악')
  assert.deepEqual(optimizeMakeup(report,plan,free,{fromDate:tomorrow,untilDate:tomorrow}).added.map(p=>p.date),[tomorrow])
  assert.equal(optimizeMakeup(report,plan,free,{limit:0}).added.length,0)
})

check('잘못된 조건·중복·수동안 충돌·조회 실패 시 정보를 무시한 임의 배정을 하지 않는다', () => {
  for (const options of [{fromDate:'2026-02-29'}, {fromDate:tomorrow, untilDate:today}, {limit:-1}, {limit:2.1},
    {excludeDates:['잘못된 날짜']}, {excludePeriods:[0]}, {excludePeriods:[1.5]}]) {
    assert.ok(optimizeMakeup(base,[],free,options).blocked)
  }
  for (const [plan,review] of [[[original,original],free], [[original],()=>unknown], [[original],()=>clash],
    [[],undefined], [[],()=>{throw Error()}]]) {
    const result = optimizeMakeup(base,plan,review)
    assert.ok(result.blocked)
    assert.deepEqual(result.plan,plan)
    assert.deepEqual(result.added,[])
  }
})

check('교실 미확인·시작한 수업·학급 미확인인 교시를 추천에서 빼고 사유를 남긴다', () => {
  const result = optimizeMakeup(base, [], p => p.date===today ? unknown : clash)
  assert.equal(result.added.length,0)
  assert.equal(result.unresolved.length,2)
  assert.match(result.unresolved[0].reason,/교실 미확인/)
  assert.match(result.unresolved[0].reason,/교사 시간 충돌/)
  assert.match(result.unresolved[0].reason,/자료 부족 · 교실 미확인/)
  assert.match(result.unresolved[0].reason,/제약 충돌 · 교사 시간 충돌/)
  assert.equal(optimizeMakeup(base, [], ()=>({...possible, roomStatus:'unknown'})).added.length,0)
  assert.equal(optimizeMakeup(base, [], ()=>({...possible, teacherStatus:'unknown'})).added.length,0)
})

check('다른 학급의 초과 시수와 과거·주말·행사·목표 미설정 교시를 대체에 쓰지 않는다', () => {
  const report = make([row('2026-12-15'),row('2026-12-19'),row(today,'1-2'),row(today,'1-1',2,'동아리'),
    [today,2,'1-1',1,'축제','','행사']], [...goals('1-1',{수학:3,과학:0}),...goals('1-2',{과학:0})])
  const result = optimizeMakeup(report, [], free)
  assert.deepEqual(result.added,[])
  assert.match(result.unresolved[0].reason,/초과 교시/)
})

check('2학년 수학에서 금요일과 1교시를 제외하고 다른 학년·과목으로 확대하지 않는다', () => {
  const groups = ['1-1','2-1','2-2','3-1']
  const report = make(groups.flatMap(c => [row(today,c,1),row(tomorrow,c,2),row(later,c,3)]),
    groups.flatMap(c => goals(c,{수학:2,미술:3,과학:0})))
  const result = optimizeMakeup(report,[],free,{grade:2, subject:'수학', excludeWeekdays:[5], excludePeriods:[1]})
  assert.deepEqual(result.added,['2-1','2-2'].map(className=>({...original, className, period:2, date:tomorrow})))
  assert.equal(result.unresolved.length,2)
  assert.equal(result.remaining,18)
  for (const o of [{grade:2,className:'2-1'},{grade:-1},{grade:2.4},{excludeWeekdays:[0]},{excludeWeekdays:[6]}]) {
    assert.ok(optimizeMakeup(report,[],free,o).blocked)
  }
})

check('교사가 동시에 두 반을 맡게 되면 먼저 고른 반까지 다른 날로 옮겨 두 반을 모두 채운다', () => {
  const report = make([row(today), row(tomorrow), row(today,'1-2')], ['1-1','1-2'].flatMap(c=>goals(c,{과학:0,수학:1})))
  const teacher = (p, peers) => [...peers].some(other=>other.date===p.date) ? clash : free()
  const result = optimizeMakeup(report, [], teacher)
  assert.deepEqual(result.plan, [{...original,date:tomorrow},{...original,className:'1-2'}])
  assert.equal(result.remaining,0)
  const manual = optimizeMakeup(report, [original], teacher)
  assert.deepEqual(manual.plan,[original])
  assert.equal(manual.remaining,1)
  const asymmetric = (p,peers) => p.className==='1-1' ? teacher(p,peers) : free()
  assert.deepEqual(optimizeMakeup(report,[],asymmetric).plan,result.plan)
})

// 실제 판정기로 세 학급의 같은 시간 수업과 실습실 2학급 한도, 수업 고정을 함께 대조한다.
function sharedRoom() {
  const named = id => ({id, name:id})
  const groups = ['1-1','1-2','1-3']
  const report = make(groups.map(c=>row(today,c)),groups.flatMap(c=>goals(c,{과학:0,수학:1})))
  const lessonSlot = {id:'s',day:3,period:1,start:540,end:585}
  const plan = {
    termId:'term', from:'2026-09-01', until:'2027-01-01',
    teachers:[], classes:[], courses:[], lessons:[], slots:[lessonSlot, {...lessonSlot,id:'t',day:4}],
  }
  const basis = {
    termId:'term', unsupportedFeatures:[], unavailable:[], fixed:[],
    resources:[{id:'room',kind:'room',capacity:2}], lessons:[],
    slots:plan.slots.map(s=>({id:s.id,day:s.day,periods:1,startMinute:s.start,endMinute:s.end})),
  }
  const day = {
    roster:{date:today, available:true, timeZone:'Asia/Seoul',plans:[plan]},
    members:new Map(), basis, complete:true, lessons:[], references:[], asOf:'2026-12-15T23:00:00.000Z',
  }
  for (const c of groups) {
    const group = 'group'+c, teacher = '교사'+c
    plan.classes.push({id:c,officialId:group,grade:1,number:Number(c.slice(2))})
    basis.resources.push({id:group,kind:'class',capacity:1},{id:c,kind:'room',capacity:1})
    day.lessons.push({id:c,version:1, label:'과학', state:'scheduled',teachers:[named(teacher+'s')],
      time:{startsAt:today+'T00:00:00.000Z',endsAt:today+'T00:45:00.000Z'}})
    day.references.push({lessonId:c,version:1,groups:[named(group)],rooms:[named(c)]})
    for (const [slotId,subject] of [['s','과학'],['t','수학']]) {
      const id = c+slotId, member = teacher+slotId
      day.members.set(id,member)
      plan.teachers.push({id,kind:'person'})
      plan.courses.push({id,classId:c,name:subject,subject,teacherId:id})
      plan.lessons.push({courseId:id,slotId})
      basis.resources.push({id:member,kind:'teacher',capacity:1})
      basis.lessons.push({id,courseId:id,label:subject,periods:1,resourceIds:[group,member,slotId==='s'?c:'room'],allowedSlotIds:['s','t']})
    }
  }
  const run = () => optimizeMakeup(report, [], createAvailability(new Map([[today,day]])))
  return {run,day,basis,report}
}
function preview() {
  const {day,report}=sharedRoom()
  const empty={...day,weeklyOnly:true,complete:false,references:[],lessons:[],asOf:'2026-12-15T12:00:00.000Z'}
  const earlier=computeHours(report.rows,report.items.map(i=>({className:i.className,subject:i.subject,hours:i.target})),
    '2026-12-14','2026-12-15')
  const check=createAvailability(new Map([[today,empty]]))
  return {empty,earlier,check,report}
}
check('기본표에서만 찾은 공강은 별도 예시이고 오늘·운영표·부분 조회·미확인 상태를 사용하지 않는다', () => {
  const {empty,earlier,check,report}=preview()
  const before=structuredClone(earlier)
  const example=simulateWeekly(earlier,check)
  assert.equal(example.length,2)
  assert.equal(new Set(example.map(p=>p.className)).size,2)
  assert.deepEqual(earlier,before)
  assert.deepEqual(simulateWeekly(report,check),[])
  assert.deepEqual(simulateWeekly(earlier,free),[])
  assert.deepEqual(simulateWeekly(earlier,createAvailability(new Map())),[])
  assert.deepEqual(simulateWeekly(earlier,createAvailability(new Map([[today,sharedRoom().day]]))),[])
  assert.deepEqual(simulateWeekly(earlier,createAvailability(new Map([[today,{...empty,weeklyOnly:false}]]))),[])
  assert.deepEqual(optimizeMakeup(earlier,[],check).added,[])
  for(const candidate of example) {
    assert.equal(check(candidate,[]).status,'unknown')
    assert.equal(replacementInput(empty,candidate),undefined)
    assert.ok(optimizeMakeup(earlier,[candidate],check).blocked)
  }
})
check('기본표 예시도 학년·반·교과·기간·제외·목표 시수와 같은 날 중복 방지를 지킨다', () => {
  const {earlier,check}=preview()
  assert.deepEqual(simulateWeekly(earlier,check,{className:'1-1'}),[original])
  assert.equal(simulateWeekly(earlier,check,{grade:1,subject:'수학',limit:1}).length,1)
  for(const options of [{grade:2},{className:'1-2',grade:1},{subject:'국어'},{fromDate:tomorrow},
    {untilDate:'2026-12-15'},{excludeDates:[today]},{excludeWeekdays:[3]},{excludePeriods:[1]},{limit:0}]) {
    assert.deepEqual(simulateWeekly(earlier,check,options),[])
  }
  const sameDay=computeHours([row(today),row(today,'1-1',2,'수학')],goals('1-1',{수학:2,과학:0}),
    '2026-12-14','2026-12-15')
  assert.deepEqual(simulateWeekly(sameDay,check),[])
  const noDonor=computeHours([row(today)],goals('1-1',{수학:1,과학:1}),'2026-12-14','2026-12-15')
  assert.deepEqual(simulateWeekly(noDonor,check),[])
})
check('엑셀 참고안은 같은 두 교사의 연속 교시 중 양쪽 초과분에 여유가 있는 날을 먼저 검토한다', () => {
  const rows = [], targets = []
  for (const [c,p] of [['1-1',1],['1-3',2]]) {
    rows.push(row(tomorrow,c,p,'수학'),row(later,c,p,'디지털 리터러시'))
    for (let i=1;i<=4;i++) rows.push(row(today,c,i,i===1?'디지털 리터러시':'수학'))
    targets.push(...goals(c,{수학:c==='1-1'?0:3,'디지털 리터러시':0,'진로탐색':1}))
  }
  const report = make(rows,targets)
  const review = Object.assign(()=>unknown,{
    weekly:()=>true,
    excel:p=>({from:p.from==='수학'?'합성교사갑':'합성교사을',to:'합성교사병'}),
  })
  const expected = [['1-1',1],['1-3',2]].map(([className,period])=>({
    className,period,date:later,from:'디지털 리터러시',to:'진로탐색',
  }))
  assert.deepEqual(simulateWeekly(report,review),expected)
  const alternate = simulateWeekly(report,review,{excludeDates:[later]})
  assert.deepEqual(alternate,expected.map(p=>({...p,date:tomorrow,from:'수학'})))
  assert.deepEqual(optimizeMakeup(report,[],review).added,[])
})
check('당일 운영 수업·기본표 수업을 구분하고, 취소를 빼며 담당 소속 정보를 내보내지 않는다',()=>{
  const {day}=sharedRoom()
  const teacher={id:'교사1-1t'}
  for (const [id,state] of [['기존1','scheduled'],['기존2','cancelled']]) {
    day.lessons.push({id,state,version:1,label:'수학',teachers:[teacher],
      time:{startsAt:today+'T01:00:00.000Z',endsAt:today+'T01:45:00.000Z'}})
    day.references.push({lessonId:id,version:1,groups:[{id:'group1-2'}],rooms:[{id:'room'}]})
  }
  const live=createAvailability(new Map([[today,day]]))
  const shift=live.dailyWorkload(original,false)
  assert.equal(shift.hours,1)
  assert.notEqual(shift.from,shift.to)
  assert.equal(shift.to,live.assignee(original,false))
  assert.doesNotMatch(JSON.stringify(shift),/교사/)
  const {check:weekly}=preview()
  assert.equal(weekly.dailyWorkload(original,true).hours,0)
  assert.equal(weekly.dailyWorkload(original,false),undefined)
})
check('실제 자원 판정기로 교실 정원과 수업 고정·교사 불가·이미 시작한 교시를 차단한다', () => {
  const {day,basis,run} = sharedRoom()
  const first = run()
  assert.equal(first.added.length,2)
  assert.equal(first.remaining,1)
  basis.resources[0].capacity = 3
  assert.equal(run().added.length,3)
  basis.fixed.push({lessonId:'1-1s',slotId:'s'})
  basis.unavailable.push({resourceId:'교사1-2t',day:3,startMinute:540,endMinute:585})
  assert.deepEqual(run().added,[{...original,className:'1-3'}])
  day.asOf = day.lessons[0].time.startsAt
  assert.deepEqual(run().added,[])
  day.asOf = '2026-12-15T23:00:00.000Z'
  day.complete = false
  assert.deepEqual(run().added,[])
})
check('교사 분산안은 확정한 선택을 유지하고 같은 교사의 보강을 다른 날로 나눈다',()=>{
  const report=make([row(today),row(today,'1-2',2),row(tomorrow,'1-2',3),row(later,'1-2')],
    ['1-1','1-2'].flatMap(c=>goals(c,{과학:0,수학:1})))
  const review=Object.assign(()=>possible,{assignee:()=>42})
  const options={excludeDates:[later]}, plan=[original]
  const before=structuredClone(report)
  const choices=makeupProposals(report,plan,review,options)
  assert.deepEqual(choices.map(c=>c.title),['부족 우선','교사 분산'])
  assert.deepEqual(choices.map(c=>c.teacherPeak),[2,1])
  assert.deepEqual(choices[0].result,optimizeMakeup(report,plan,review,options))
  assert.equal(choices[1].result.added[0].date,tomorrow)
  for(const {result} of choices) {
    assert.equal(result.plan[0],original)
    assert.equal(result.remaining,0)
    assert.equal(simulateMakeup(report,result.plan,review).errors.size,0)
  }
  assert.deepEqual(plan,[original])
  assert.deepEqual(report,before)
  const html=render({report,plan,resources:{check:review},options,allow:true})
  assert.match(html,/교사 분산/)
  assert.match(html,/교사별 하루 최대 1교시/)
  assert.match(html,/검토안에 1시간 추가/)
  assert.equal(makeupProposals(report,plan,review,{excludeDates:[later,tomorrow]}).length,1)
})
check('시수 한도 안에서 다른 반도 보강하는 대안과 남은 과목을 다시 계산한다',()=>{
  const report=make([row(today),row(tomorrow),row(later,'1-2')],[...goals('1-1',{과학:0,수학:4}),...goals('1-2',{과학:0,수학:1})])
  const choices=makeupProposals(report,[],free,{limit:2})
  assert.deepEqual(choices.map(c=>[c.title,c.classes,c.result.remaining]),[['부족 우선',1,3],['학급 분산',2,3]])
  assert.deepEqual(choices[1].result.unresolved.map(r=>[r.className,r.subject,r.hours]),[['1-1','수학',3]])
  assert.equal(choices[1].teacherPeak,undefined)
  assert.equal(makeupProposals(report,[],free,{className:'1-1'}).length,1)
})
check('동시 교사 배정이 경합해 탐색 한도에 도달하면 검증한 교시만 표시하고 재검토를 안내한다',()=>{
  const groups=Array.from({length:9},(_,i)=>[1+Math.floor(i/3),1+i%3].join('-'))
  const report=make(groups.map(c=>row(today,c)),groups.flatMap(c=>goals(c,{과학:0,수학:1})))
  const review=(p,peers)=>[...peers].length?clash:possible
  const [candidate]=makeupProposals(report,[],review)
  assert.equal(candidate.limited,true)
  assert.equal(candidate.result.added.length,1)
  assert.equal(simulateMakeup(report,candidate.result.plan,review).errors.size,0)
  const html=render({report,plan:[],resources:{check:review},options:{},allow:true})
  assert.match(html,/탐색 한도 도달/)
  assert.doesNotMatch(html,/불가능|배정할 수 없/)
  const [recovered]=makeupProposals(report,[],review,{className:'1-1'})
  assert.ok(!recovered.limited)
  assert.equal(recovered.result.added.length,1)
})
check('기본표 대안은 읽기 전용으로 비교하고 확인되지 않은 교시를 검토안에 넣지 않는다',()=>{
  const report=make([row(tomorrow),row(later)],goals('1-1',{과학:0,수학:1}))
  const review=Object.assign(()=>unknown,{weekly:()=>true})
  const choices=weeklyProposals(report,review)
  assert.deepEqual(choices.map(c=>c.result[0].date),[tomorrow,later])
  assert.deepEqual(choices[0].result,simulateWeekly(report,review))
  assert.equal(makeupProposals(report,[],review)[0].result.added.length,0)
  const html=render({report,plan:[],resources:{check:review},options:{},allow:false,referenceOnly:true})
  assert.match(html,/다른 교시/)
  assert.doesNotMatch(html,/검토안에 .*시간 추가|승인 조건 확인/)
  assert.equal(weeklyProposals(report,review,{excludeDates:[tomorrow]}).length,1)
  assert.equal(weeklyProposals(report,review,{excludeDates:[tomorrow,later]}).length,0)
})
check('실제 교실 정원·고정 교시와 불가 교시가 대안에도 동일하게 적용된다',()=>{
  const {day,report,basis}=sharedRoom()
  const choices=()=>makeupProposals(report,[],createAvailability(new Map([[today,day]])))
  for(const choice of choices()){
    assert.equal(choice.teacherPeak,1)
    assert.equal(choice.result.added.length,2)
    assert.doesNotMatch(JSON.stringify(choice),/교사1-|member\//)
  }
  basis.fixed.push({lessonId:'1-1s',slotId:'s'})
  basis.unavailable.push({resourceId:'교사1-2t',day:3,startMinute:540,endMinute:585})
  const after=choices()
  assert.equal(after.length,1)
  assert.deepEqual(after[0].result.added,[{...original,className:'1-3'}])
})
check('9학급이 공강 교시를 공유해도 반별 초과분 총 144시간을 모두 분산하고 18시간을 미해결로 남긴다',()=>{
  const groups=Array.from({length:9},(_,i)=>[1+Math.floor(i/3),1+i%3].join('-'))
  // 학급당 94시간 중 78시간은 원과목 목표다. 나머지 16시간만 다른 여섯 과목에 나눌 수 있다.
  const targets=groups.flatMap(className=>Array.from({length:12},(_,i)=>({className,subject:'S'+i,hours:i<6?13:3})))
  const rows=groups.flatMap(c=>Array.from({length:94},(_,i)=>{
    const day=new Date(Date.parse(today)+86400000*Math.floor(i/7)).toISOString().slice(0,10)
    return row(day,c,1+i%7,'S'+i%6)
  }))
  const report=make(rows,targets)
  // 같은 과목은 한 교사가 아홉 반 모두 담당한다.
  const review=(p,peers)=>[...peers].some(q=>q.date===p.date&&q.period===p.period&&q.to===p.to)?clash:free()
  const result=optimizeMakeup(report,[],review)
  assert.equal(result.deficit,162)
  assert.equal(result.added.length,144)
  assert.equal(result.remaining,18)
  assert.equal(result.unresolved.reduce((sum,i)=>sum+i.hours,0),18)
  for(const group of groups) assert.equal(result.plan.filter(p=>p.className===group).length,16)
  assert.equal(new Set(result.plan.map(p=>[p.date,p.period,p.to].join('/'))).size,144)
  assert.equal(new Set(result.plan.map(p=>[p.className,p.date,p.to].join('/'))).size,144)
  const state=simulateMakeup(report,result.plan,review)
  assert.equal(state.errors.size,0)
  assert.ok(state.changes.every(i=>i.before>i.target?i.after===i.target:i.after<=i.target))
})
console.log('보강 최적화 '+count+'건 전부 통과')
