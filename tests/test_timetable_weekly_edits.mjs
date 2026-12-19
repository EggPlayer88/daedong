import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { editedWeek, stageWeek, pairChange, verifyDeskReceipt, computeHours, editImpact, maxWeekSteps } =
  await loadBrowserModule(`
    export * from '../apps/workhub/src/timetable/studio/weekly-edits'
    export * from '../apps/workhub/src/timetable/studio/analysis'
    export * from '../apps/workhub/src/timetable/studio/edit-impact'
    export * from '../apps/workhub/src/timetable/studio/desk'
  `)
const date='2026-12-17', later='2026-12-18', group='1-1'
const rows=[
  [date,2,group,1,'수학','수학','수업·활동'],[date,2,group,2,'영어','영어','고사'],
  [later,2,group,1,'과학','과학','수업·활동'],[later,2,'2-1',1,'영어','영어','수업·활동'],
  ['2026-12-21',2,group,1,'겨울방학','','휴업·방학'],
]
const initial={group,day:date,history:[],cursor:0}
const original=structuredClone(rows)
const swapped=stageWeek(initial,pairChange(rows[0],later,1,rows[2]))
const a=editedWeek(rows,swapped)
assert.deepEqual(a.plan.edits,[[date,group,1,'과학'],[later,group,1,'수학']])
assert.equal(a.open('2026-12-21'),false)
assert.equal(a.open('2026-12-22'),false)
assert.equal(a.open(date),true)
assert.equal(a.now.has(later+'/2-1/1'),false)
const undo={...swapped,cursor:0}
assert.deepEqual(editedWeek(rows,undo).plan.rows,[])
const second=stageWeek(swapped,pairChange(a.now.get(date+'/1-1/1'),later,1,a.now.get(later+'/1-1/1')))
assert.deepEqual(editedWeek(rows,second).plan.rows,[])
assert.deepEqual(original,rows)
console.log('  ✓ 학급 분리, 휴업·무수업일 구분, 연속 교환 후 원위치인 칸은 집계 제외')

const report=computeHours(rows,[{className:group,subject:'수학',hours:1}],date,date)
const impact=editImpact(report,rows,a.plan)
assert.deepEqual(impact.changes.map(c=>[c.subject,c.before,c.after,c.completed,c.current]),
  [['수학',1,1,1,0],['과학',1,1,0,1]])
const move=stageWeek(undo,pairChange(rows[0],later,4))
const b=editedWeek(rows,move)
assert.deepEqual(b.steps,[[[later,group,4,'수학']],[[date,group,1,'']]])
assert.equal(move.history.length,1)
assert.equal(b.now.has(date+'/1-1/1'),false)
assert.deepEqual(b.now.get(later+'/1-1/4'),[later,2,group,4,'수학','수학','수업·활동'])
assert.equal(b.open(date),false)
console.log('  ✓ 기준일을 넘긴 교환은 누계만 변경, 빈칸 이동은 배정 후 비우기 한 묶음')

const filled={...initial,cursor:maxWeekSteps-1,history:Array(maxWeekSteps-1).fill(swapped.history[0])}
assert.equal(stageWeek(filled,move.history[0]),filled)
assert.equal(stageWeek(filled,swapped.history[0]).cursor,maxWeekSteps)
const scope={memberId:'a',schoolId:'school',year:2026,version:4,contract:'desk.receipt.v1',action:'apply_batch',count:2}
const receipt=(extra={})=>verifyDeskReceipt({...scope,...extra},{id:'a',schoolId:'school'},2026,3,'apply_batch')
assert.equal(receipt(),2)
for(const wrong of [{action:'apply'},{action:'publish'},{memberId:'b'},{version:3},{schoolId:'elsewhere'}])
  assert.throws(()=>receipt(wrong))
console.log('  ✓ 일괄 처리 한도와 학교·소속·작업·시간표 판을 대조하는 접수증')
