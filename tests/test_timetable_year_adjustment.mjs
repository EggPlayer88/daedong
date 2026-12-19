import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { yearAdjustment, computeHours, simulateMakeup } = await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/studio/year-adjustment'
  export * from '../apps/workhub/src/timetable/studio/analysis'
  export * from '../apps/workhub/src/timetable/studio/makeup-plan'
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
  assert.equal(a.unresolved.reduce((n,c) => n+c.hours,0),9)
  assert.equal(simulateMakeup(r,a.next,review).errors.size,0)
  assert.ok(checks < 50000, '공강 확인 횟수 '+checks)
})
console.log('학년 말 자동 조정 '+count+'건 전부 통과')
