import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { yearAdjustment, computeHours, simulateMakeup, makeupProposals, render } = await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/studio/year-adjustment'
  export * from '../apps/workhub/src/timetable/studio/analysis'
  export * from '../apps/workhub/src/timetable/studio/makeup-plan'
  export { makeupProposals } from '../apps/workhub/src/timetable/studio/optimizer'
  import {YearAdjustment} from '../apps/workhub/src/timetable/studio/YearAdjustment'
  import {renderToStaticMarkup} from 'react-dom/server'
  export const render = props => renderToStaticMarkup(<YearAdjustment {...props}/>)
`)

let count = 0
function test(title, run) {
  run()
  count++
  console.log('  ✓ ' + title)
}
const days = ['2026-12-15','2026-12-16','2026-12-17','2026-12-18','2026-12-21']
const [today, wed, thu, fri] = days
const row = (date, c = '1-1', p = 1, s = '과학', kind = '수업·활동') => [date,2,c,p,s,s,kind]
const goals = (c, values = {과학:0,수학:1}) => Object.entries(values).map(([subject,hours]) => ({className:c,subject,hours}))
const report = (rows, targets) => computeHours(rows, targets, '2026-12-14', today)
const free = {status:'available',teacherStatus:'available',roomStatus:'available',reason:'',teacher:'공강',room:'사용 가능'}
const busy = {...free,status:'conflict',teacherStatus:'conflict',reason:'교사 충돌'}
const unknown = {...free,status:'unknown',roomStatus:'unknown',reason:'교실 미확인'}
const review = Object.assign((p,peers) => [...peers].some(q =>
  p.date===q.date && p.period===q.period && p.to===q.to) ? busy : free, { assignee: () => 37 })
const manual = {className:'1-1',date:today,period:1,from:'과학',to:'수학'}
const data = report([row(today),row(today,'1-2',2),row(wed,'1-2'),row(thu,'1-2'),row(fri,'1-2')],
  [...goals('1-1'),...goals('1-2',{과학:2,수학:3})])

test('같은 교사의 공강이 부족한 다섯 학급을 함께 재배치하여 최소 다섯 칸으로 전부 해결', () => {
  // 날짜 순으로 빈 교시부터 고르면 4반이 네 번째 날짜를 선점하면서 교환 후 재배치가 필요하다.
  const eligible = [[0,1],[0,1,2],[0,1,2],[0,3,4],[1,2,3,4]]
  const r = report(eligible.flatMap((list,i) => list.map(d => row(days[d],'1-'+(i+1)))),
    eligible.flatMap((list,i) => goals('1-'+(i+1),{수학:1,과학:list.length-1})))
  const snapshot = structuredClone(r)
  const a = yearAdjustment(r, [], review)
  assert.equal(a.blocked,'')
  assert.deepEqual([a.before,a.remaining,a.classes,a.teacherPeak,a.classPeak],[5,0,5,1,1])
  assert.deepEqual(a.unresolved,[])
  assert.equal(a.added.length,5)
  assert.equal(new Set(a.added.map(p => p.date)).size,5)
  assert.equal(a.courses.length,10)
  assert.ok(a.courses.every(c => c.after===c.target))
  assert.equal(simulateMakeup(r,a.next,review).errors.size,0)
  assert.deepEqual(yearAdjustment(r,[],review),a)
  assert.deepEqual(r,snapshot)
})

test('기존 선택을 보존하고 교사 쏠림을 피하며 같은 반의 초과분을 넘기지 않는다', () => {
  const fixed = [manual], snapshot = structuredClone(fixed)
  const a = yearAdjustment(data,fixed,review)
  assert.deepEqual([a.before,a.remaining,a.teacherPeak,a.classes],[3,1,1,1])
  assert.deepEqual(a.added.map(p => p.date),[wed,thu])
  assert.equal(a.next[0],manual)
  assert.deepEqual(a.next.slice(1),a.added)
  assert.deepEqual(a.courses.map(i => [i.className,i.subject,i.before,i.after,i.target]),
    [['1-2','과학',4,2,2],['1-2','수학',0,2,3]])
  assert.equal(a.unresolved.length,1)
  assert.equal(a.unresolved[0].hours,1)
  assert.match(a.unresolved[0].reason,/초과분/)
  assert.doesNotMatch(JSON.stringify(a),/37|교사 번호/)
  assert.deepEqual(fixed,snapshot)
})

test('학교 전체 잔여 시수와 기간·제외 교시·학급·최대 시수 조건을 함께 표시', () => {
  const a = yearAdjustment(data,[],review,'live',{
    className:'1-2',fromDate:today,untilDate:thu,excludeDates:[thu],excludePeriods:[2],limit:1,
  })
  assert.equal(a.before,4)
  assert.equal(a.remaining,3)
  assert.deepEqual(a.added,[{...manual,className:'1-2',date:wed}])
  assert.equal(a.unresolved.reduce((n,c) => n+c.hours,0),3)
  assert.match(a.unresolved.find(i=>i.className==='1-1').reason,/밖/)
  assert.match(a.unresolved.find(i=>i.className==='1-2').reason,/한도/)
  assert.equal(yearAdjustment(data,[],review,'live',{limit:0}).added.length,0)
  assert.equal(yearAdjustment(data,[],review,'live',{excludeWeekdays:[2,3,4,5]}).next,undefined)
})

test('기본표만 조회한 후보는 오늘을 제외하고 승인 검토안에는 넘기지 않는다', () => {
  const reference = Object.assign(() => unknown,{weekly:()=>true})
  for (const mode of ['live','reference']) {
    const a = yearAdjustment(data,[],reference,mode)
    assert.equal(a.reference,true)
    assert.equal(a.next,undefined)
    assert.equal(a.teacherPeak,undefined)
    assert.equal(a.added.length,2)
    assert.ok(a.added.every(p => p.date>today))
  }
  const readOnly = Object.assign(() => { throw Error('운영표 조회 금지') },{weekly:()=>true})
  assert.equal(yearAdjustment(data,[],readOnly,'reference').added.length,2)
  const mixed = Object.assign(p => p.className==='1-1' ? free : unknown, {weekly:()=>true})
  const live = yearAdjustment(data,[],mixed)
  assert.deepEqual(live.next,[manual])
  assert.equal(live.reference,false)
  assert.match(live.unresolved[0].reason,/교실 미확인/)
  assert.match(live.unresolved[0].reason,/자료 부족/)
  assert.equal(live.comparison.shortage.dailyPeak,undefined)
  assert.equal(live.comparison.teacher.dailyPeak,undefined)
})

test('자료 부족과 실제 제약 충돌을 구분하고 조회 복구 후 기존 교시만 다시 검토한다',()=>{
  const r=report([row(wed),row(thu),row(fri)],goals('1-1'))
  const blocked=p=>p.date===wed?unknown:busy
  const a=yearAdjustment(r,[],blocked)
  assert.match(a.unresolved[0].reason,/자료 부족 · 교실 미확인/)
  assert.match(a.unresolved[0].reason,/제약 충돌 · 교사 충돌/)
  assert.equal(a.limited,false)
  assert.equal(a.next,undefined)
  assert.equal(a.comparison,undefined)
  const props={intent:{priority:'teacher',options:{}},report:r,plan:[],allow:true}
  assert.match(render({...props,resources:{check:blocked,failed:true}}),/다시 확인/)
  assert.match(render({...props,resources:{check:blocked}}),/자료 부족.*제약 충돌/)
  const recovered=p=>p.date===wed?free:busy
  const b=yearAdjustment(r,[],recovered)
  assert.deepEqual(b.added,[{...manual,date:wed}])
  assert.deepEqual(b.comparison.teacher.different,[])
  assert.match(render({...props,resources:{check:recovered}}),/같은 교시를 골랐습니다/)
})

test('기존안 중복·자료 오류·조회 실패·권한 확인 전에는 변경을 전부 보류', () => {
  for (const args of [
    [data,[manual,manual],review], [data,[manual],review,'reference'], [data,[],review,'blocked'],
    [data,[manual],()=>unknown], [data,[],undefined], [data,[],()=>{throw Error()}],
    [data,[],review,'live',{limit:-1}], [data,[],review,'live',{fromDate:'2026-04-31'}],
    [data,[],review,'live',{className:''}], [{items:[],rows:null},[],review], [data,null,review],
  ]) {
    const a = yearAdjustment(...args)
    assert.ok(a.blocked)
    assert.deepEqual(a.added,[])
    assert.equal(a.next,undefined)
  }
})

test('고사·주말·과거·당일 중복 과목·다른 반의 초과분과 고정 교시를 피한다', () => {
  const r = report([row('2026-12-14'),row(wed,'1-1',1,'과학','고사'),
    row(thu),row(thu,'1-1',3,'수학'),row('2026-12-19'),row(fri),row(fri,'1-2')],
    [...goals('1-1',{수학:4,과학:0}),...goals('1-2',{과학:0})])
  const a = yearAdjustment(r,[],p => p.date===fri ? {...busy,reason:'고정 교시'} : free)
  assert.equal(a.next,undefined)
  assert.equal(a.remaining,3)
  assert.match(a.unresolved[0].reason,/같은 날.*고정 교시/)
  const empty = yearAdjustment(report([row(wed,'1-1',1,'과학','고사')],goals('1-1')),[],undefined)
  assert.equal(empty.blocked,'')
  assert.equal(empty.unresolved[0].hours,1)
  assert.match(empty.unresolved[0].reason,/초과 교시/)
})

test('교시가 달라도 교실 사용 구간이 겹치는 앞선 선택을 역검증한다', () => {
  const r = report([row(wed),row(wed,'1-2',2),row(thu,'1-2',2)],[...goals('1-1'),...goals('1-2')])
  const a = yearAdjustment(r,[],(p,peers) => p.period===1 && [...peers].some(q=>q.date===p.date) ?
    {...busy,roomStatus:'conflict',teacherStatus:'available',reason:'교실 충돌'} : free)
  assert.equal(a.remaining,0)
  assert.equal(a.next.find(p=>p.period===2).date,thu)
})

test('각각 가능한 두 학급이 동시에 보강할 때 발생한 충돌과 정보 누락을 구별한다',()=>{
  const r=report([row(wed),row(wed,'1-2')],[...goals('1-1'),...goals('1-2')])
  for(const [reason,condition] of [[/제약 충돌 · 교사 충돌/,busy],[/자료 부족 · 교실 미확인/,unknown]]){
    const check=(p,peers)=>[...peers].length?condition:free
    for(const a of [yearAdjustment(r,[],check),makeupProposals(r,[],check)[0].result]){
      assert.equal(a.added.length,1)
      assert.equal(a.remaining,1)
      assert.match(a.unresolved[0].reason,reason)
    }
  }
})

test('전 학년 만여 칸 중 남은 두 주만으로 9학급을 조정하고 후보·검사량을 제한한다', () => {
  const groups = Array.from({length:9},(_,i) => [1+Math.floor(i/3),1+i%3].join('-'))
  const past = Array.from({length:180},(_,i) =>
    new Date(Date.parse('2026-03-02')+86400000*(7*Math.floor(i/5)+i%5)).toISOString().slice(0,10))
  const rows = groups.flatMap(c => [...past,...days].flatMap(d =>
    Array.from({length:7},(_,i) => row(d,c,i+1))))
  const r = report(rows,groups.flatMap(c => goals(c,{과학:(past.length+days.length)*7-3,수학:4})))
  let checks = 0
  const a = yearAdjustment(r,[],(p,peers) => { checks++; return review(p,peers) })
  assert.deepEqual([a.before,a.remaining,a.added.length,a.classes],[36,9,27,9])
  assert.equal(a.limited,true)
  assert.equal(a.comparison.shortage.remaining,9)
  assert.equal(a.comparison.teacher.remaining,9)
  assert.equal(a.unresolved.reduce((n,c) => n+c.hours,0),9)
  assert.equal(simulateMakeup(r,a.next,review).errors.size,0)
  assert.ok(checks < 50000, '공강 확인 횟수 '+checks)
  const html=render({intent:{priority:'shortage',options:{}},report:r,plan:[],allow:true,resources:{check:review}})
  assert.match(html,/탐색 한도 도달/)
  assert.doesNotMatch(html,/불가능|배정할 수 없/)
})
test('6교시와 2교시 중 하루 총 수업이 적은 날을 일반·학년 말 보강 모두 우선한다',()=>{
  const r=report([row(wed),row(thu),row(fri)],goals('1-1'))
  const check=Object.assign(()=>free,{assignee:()=>37,dailyWorkload:p=>p.date===fri?undefined:
    {from:91,to:37,hours:p.date===wed?6:2}})
  const intent={priority:'teacher',options:{}}
  const result=yearAdjustment(r,[],check,'live',{},intent)
  assert.deepEqual([result.added[0].date,result.dailyPeak,result.teacherPeak],[thu,3,1])
  const ordinary=makeupProposals(r,[],check).find(c=>c.title==='교사 분산')
  assert.equal(ordinary.result.added[0].date,thu)
  assert.equal(ordinary.dailyPeak,3)
  const props={intent,report:r,plan:[],allow:true,resources:{check},onIntent:()=>{}}
  const html=render(props)
  assert.match(html,/학년 말 조정 기준/)
  assert.match(html,/수업이 늘어난 교사 · 하루 최대 3교시/)
  assert.doesNotMatch(html,/교사 37|교시 승인 검토<\/button>/)
  assert.match(render({...props,resources:{check:review}}),/수업 수 미확인/)
})
test('기존 검토안도 합산하고 같은 교사의 주고받는 교시는 순증가로 센다',()=>{
  const r=report([row(today),row(today,'1-2',2),row(wed,'1-2',1)],[...goals('1-1'),...goals('1-2')])
  const peak=p=>({to:37,from:41,hours:3})
  const check=Object.assign(()=>free,{assignee:()=>37,dailyWorkload:peak})
  const a=yearAdjustment(r,[manual],check,'live',{},{priority:'teacher'})
  assert.equal(a.added[0].date,wed)
  assert.equal(a.dailyPeak,4)
  check.dailyWorkload=p=>p.className==='1-1'?peak():{to:41,from:37,hours:6}
  const b=yearAdjustment(r,[manual],check,'live',{},{priority:'teacher'})
  assert.equal(b.added[0].date,today)
  assert.equal(b.dailyPeak,0)
})
test('추가 한도 내에서 부족 우선·교사 부담 최소·선호 학급을 구분하고 지정 반을 벗어나지 않는다',()=>{
  const r=report([row(wed),row(thu,'1-2')],[...goals('1-1',{과학:0,수학:3}),...goals('1-2')])
  const check=Object.assign(()=>free,{assignee:()=>37,dailyWorkload:p=>({from:1,to:37,hours:p.date===wed?6:2})})
  const choose=(priority,preferredClass,options={limit:1})=>yearAdjustment(r,[],check,'live',options,{priority,preferredClass})
  assert.equal(choose('shortage').added[0].date,wed)
  assert.equal(choose('teacher').added[0].date,thu)
  const {comparison}=choose('shortage')
  assert.deepEqual(choose('teacher').comparison,comparison)
  assert.deepEqual(comparison.shortage,{remaining:3,teacherPeak:1,dailyPeak:7,different:[{...manual,date:wed}]})
  assert.deepEqual(comparison.teacher,{remaining:3,teacherPeak:1,dailyPeak:3,different:[{...manual,className:'1-2',date:thu}]})
  const html=render({intent:{priority:'shortage',options:{limit:1}},report:r,plan:[],allow:true,resources:{check}})
  assert.match(html,/같은 조건의 보강안 비교/)
  assert.match(html,/하루 최대 7교시.*1-1 · 12\/16 1교시/)
  assert.match(html,/하루 최대 3교시.*1-2 · 12\/17 1교시/)
  assert.doesNotMatch(html,/교사 37|탐색 한도 도달/)
  assert.deepEqual(choose('shortage','1-2').comparison.teacher.different,[])
  assert.equal(choose('shortage','1-2').added[0].date,thu)
  assert.equal(choose('teacher','1-1').added[0].date,wed)
  assert.equal(choose('teacher','1-1',{}).added.length,2)
  assert.ok(choose('teacher','1-4').blocked)
  assert.ok(choose('teacher','1-1',{className:'1-2'}).blocked)
})
test('변경 최소는 수혜 시수를 유지하며 같은 반의 변경 날짜를 줄이고 학급 분산은 날짜를 나눈다',()=>{
  const r=report([row(wed),row(thu),row(thu,'1-1',2),row(fri)],goals('1-1',{과학:0,영어:1,수학:1}))
  const check=Object.assign(()=>free,{assignee:p=>p.to==='수학'?1:2})
  const a=yearAdjustment(r,[],check,'live',{},{priority:'preserve'})
  const b=yearAdjustment(r,[],check,'live',{},{priority:'class'})
  assert.deepEqual([a.remaining,b.remaining,a.classDays,b.classDays],[0,0,1,2])
  assert.deepEqual(a.added.map(p=>p.date),[thu,thu])
  assert.equal(yearAdjustment(r,[],check,'live',{limit:1},{priority:'preserve'}).added[0].date,fri)
  const many=report([row(wed),row(thu),row(fri,'1-2')],[...goals('1-1',{과학:0,수학:5}),...goals('1-2')])
  assert.equal(yearAdjustment(many,[],check,'live',{limit:2},{priority:'class'}).classes,2)
})
console.log('학년 말 자동 조정 '+count+'건 전부 통과')
