import assert from 'node:assert/strict'
import {loadBrowserModule} from './helpers/load-browser-module.mjs'

const {computeHours,indexHours,defaults,sliceHours,gradeGaps,sumCells,pasteGrid} = await loadBrowserModule(`
  export * from '../apps/workhub/src/timetable/studio/analysis'
  export * from '../apps/workhub/src/timetable/studio/grid'
`)
const row=(day,term,c)=>[day,term,c,1,'도덕','도덕','수업·활동']
const report=computeHours([
  row('2026-06-01',1,'1-1'),row('2026-06-02',1,'1-1'),row('2026-06-03',1,'1-1'),
  row('2026-06-01',1,'1-2'),row('2026-06-01',1,'2-1'),row('2026-09-04',2,'1-1'),
],[
  {className:'1-1',subject:'도덕',hours:3},
  {className:'1-2',subject:'도덕',hours:2},
  {className:'2-2',subject:'도덕',hours:0},
  {className:'2-2',subject:'국어',hours:1},
],'2026-06-02')
const {value,firstPast}=indexHours(report)
const classes=['1-1','1-2','2-1','2-2']
const first=report.items[0]
assert.equal(value(first,'first'),3)
assert.equal(value(first,'second'),1)
assert.equal(firstPast.get('1-1/도덕'),2)
assert.equal(value(first,'remaining'),2)
assert.equal(value(first,'delta'),1)
console.log('  ✓ 학기 편성과 기준일 현재의 누계는 별도 계산')
const view=f=>sliceHours(report,classes,{...defaults,...f})
const all=view({subject:'도덕'})
assert.equal(gradeGaps(all.items,i=>i.projected),3)
assert.equal(gradeGaps(all.items,i=>i.target),1)
assert.equal(gradeGaps(view({scope:'2-1'}).items,i=>i.projected),null)
assert.deepEqual(view({scope:'2',status:'short'}).subjects,['국어'])
assert.equal(view({scope:'2-2',status:'met'}).items[0].projected,0)
assert.equal(view({scope:'1',subject:'국어'}).items.length,0)
assert.equal(sumCells(all.items.map(i=>i.target)),null)
assert.equal(sumCells([0,0]),0)
assert.equal(sumCells([]),null)
assert.equal(sumCells([1,-4]),-3)
console.log('  ✓ 같은 학년끼리 비교하고 미입력과 0을 구분')
const initial={'1-1/도덕':'4','1-2/도덕':'5','1-1/국어':'','1-2/국어':''}
const paste=(text,r=0,c=0)=>pasteGrid(initial,['도덕','국어'],classes.slice(0,2),r,c,text)
assert.deepEqual(paste('7\t\r\n0\t12\r\n'),{next:{...initial,'1-1/도덕':'7','1-1/국어':'0','1-2/국어':'12'},count:3})
assert.equal(paste('2000',1,1).next['1-2/국어'],'2000')
for(const invalid of ['7\t=1+2','8\n-1','\t','7.2','2001','0\t0\t0','7\n8\n9','2'.repeat(30001)])assert.throws(()=>paste(invalid))
assert.throws(()=>paste('7\t2',0,1))
assert.deepEqual(Object.values(initial),['4','5','',''])
console.log('  ✓ 붙여넣기 범위·수식·잘못된 값은 전체 거부하고 빈칸은 유지')
