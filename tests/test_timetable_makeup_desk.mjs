import assert from 'node:assert/strict'
import {loadBrowserModule} from './helpers/load-browser-module.mjs'
const {computeHours,simulateMakeup,makeupRows,render} = await loadBrowserModule(`
  import {renderToStaticMarkup} from 'react-dom/server'
  import {MakeupDesk} from '../apps/workhub/src/timetable/studio/MakeupDesk'
  export * from '../apps/workhub/src/timetable/studio/analysis'
  export * from '../apps/workhub/src/timetable/studio/makeup-plan'
  export function render(report,plan) {return renderToStaticMarkup(<MakeupDesk report={report} plan={plan}/> )}
`)

const row = (day,group,period,subject) => [day,2,group,period,subject,subject,'수업·활동']
const source = [
  row('2026-12-14','1-1',1,'도덕'), row('2026-12-15','1-1',1,'과학'),
  row('2026-12-16','1-1',1,'과학'), row('2026-12-17','1-1',2,'과학'), row('2026-12-17','1-1',3,'과학'),
  row('2026-12-18','1-1',2,'미술'), row('2026-12-18','1-1',3,'체육'),
  row('2026-12-19','1-1',2,'과학'), row('2026-12-20','1-1',3,'과학'),
  row('2026-12-16','2-1',1,'과학'), row('2026-12-17','2-1',1,'과학'),
  ['2026-12-16',2,'1-1',5,'행사','','행사'],
]
const target = (className,subject,hours) => ({className,subject,hours})
const goals = [target('1-1','도덕',4),target('1-1','사회',1),target('1-1','과학',4),
  target('1-1','미술',0),target('2-1','과학',1),target('2-1','도덕',2)]
const today='2026-12-16'
const report = computeHours(source,goals,'2026-12-14',today)
const first={date:today,className:'1-1',period:1,from:'과학',to:'도덕'}
const second={...first,date:'2026-12-17',period:2}
const third={...first,date:'2026-12-18',period:2,from:'미술'}
let n = 0
function check(name, run) { run(); console.log('  ✓ '+name); n++ }
check('부족분이 큰 순서로 표시하며 오늘 이후 같은 반 평일 수업만 제시한다',() => {
  const result = simulateMakeup(report,[])
  assert.deepEqual(result.priorities.map(i=>[i.className,i.subject]), [['1-1','도덕'],['2-1','도덕'],['1-1','사회']])
  const {choices,capacity} = result.candidates(result.priorities[0])
  assert.equal(result.deficit,6)
  assert.equal(result.remaining,6)
  assert.equal(capacity,3)
  assert.deepEqual(choices.map(x=>x.pick),[first,second,{...second,period:3},third])
  assert.equal(result.candidates(result.priorities[1]).capacity,1)
})
check('분산 추천은 이미 같은 과목이 있는 날을 피하고 하루 한 교시·초과 범위만 사용한다',()=>{
  const initial=simulateMakeup(report,[])
  const picks=initial.candidates(initial.priorities[0]).spread
  assert.deepEqual(picks,[first,second,third])
  assert.equal(simulateMakeup(report,picks).errors.size,0)
  const projected=computeHours([...source,row(today,'1-1',4,'도덕')],goals,'2026-12-14',today)
  const sim=simulateMakeup(projected,[third])
  const options=sim.candidates(sim.totals.get('1-1/도덕'))
  assert.deepEqual(options.spread,[second])
  assert.equal(options.choices.find(i=>i.pick.date===today).sameDay,true)
})
check('여러 교시의 교과별 증감과 잔여 부족을 계산하고 같은 날짜라도 학급이 다르면 독립적으로 허용한다',() => {
  const plan=[first,second,third,{...first,className:'2-1'}]
  const before=structuredClone({report,plan})
  const result=simulateMakeup(report,plan)
  assert.equal(result.errors.size,0)
  assert.equal(result.remaining,2)
  assert.equal(result.selected.size,4)
  assert.deepEqual(result.changes.map(i=>[i.className,i.subject,i.before,i.after]),[
    ['1-1','과학',6,4],['1-1','도덕',1,4],['1-1','미술',1,0],['2-1','과학',2,1],['2-1','도덕',0,1],
  ])
  assert.equal(result.changes.reduce((v,i)=>v+i.after-i.before,0),0)
  assert.deepEqual({report,plan},before)
})
check('시간표 한 칸을 두 과목에 쓰거나 다른 교과의 목표를 침범하거나 수신 과목을 과배정하지 않는다',() => {
  const plan=[first,{...first,to:'사회'},{...second,to:'사회'},{...second,period:3},{...third,to:'사회'}]
  const result=simulateMakeup(report,plan)
  assert.deepEqual([...result.errors],[[1,'중복 선택'],[3,'초과분 소진'],[4,'보강 대상 변경 또는 목표 충족']])
  assert.equal(result.remaining,4)
  const {choices,capacity}=result.candidates(result.priorities[0])
  assert.equal(capacity,1)
  assert.deepEqual(choices.map(x=>x.blocked),['','사회에 선택됨','초과분 소진',''])
  assert.throws(()=>makeupRows(report,plan))
})
check('날짜·원본·목표 변경이나 잘못된 교시·학급·미지정 과목을 거절한다',() => {
  const changed=computeHours(source,goals,'2026-12-14','2026-12-17')
  assert.deepEqual([...simulateMakeup(changed,[first,second]).errors.keys()],[0])
  const updated=computeHours(source,goals.filter(g=>g.subject!=='도덕'),'2026-12-14',today)
  assert.equal(simulateMakeup(updated,[first]).selected.size,0)
  const plan = [null, {...first,date:'2026-12-20'}, {...first,from:'미술'}, {...first,period:5},
    {...first,period:'1'}, {...first,to:'체육'}, {...first,className:'1-2'}, {...first,period:3,date:'2026-12-18',from:'체육'}]
  const result=simulateMakeup(report,plan)
  assert.equal(result.errors.size,plan.length)
  assert.equal(result.selected.size,0)
  assert.equal(result.remaining,6)
  assert.throws(()=>makeupRows(changed,[first,second]))
})
check('미확정 검토안 CSV는 날짜순이며 선택 전체를 반영한 전후 수치만 내보낸다',() => {
  assert.throws(()=>makeupRows(report,[]))
  const [header,a,b]=makeupRows(report,[second,first])
  assert.equal(header.length,a.length)
  assert.deepEqual(a,['미확정 검토안',2026,'2026-12-14','2026-12-20','1','1',today,1,'과학',4,6,4,'도덕',4,1,3,1])
  assert.equal(b[6],'2026-12-17')
})
check('첫 화면, 선택 후, 잘못된 보관 선택, 목표 없는 화면을 렌더링한다',() => {
  assert.match(render(report,[]),/부족한 학급·과목/)
  assert.match(render(report,[first]),/연간 예상 시수 변화/)
  assert.match(render(report,[first,first]),/중복 선택/)
  assert.match(render(report,[null]),/선택 정보 오류/)
  assert.match(render(computeHours(source,[],'2026-12-14'),[]),/연간 목표를 입력/)
})
console.log(`보강 검토안 ${n}건 전부 통과`)
