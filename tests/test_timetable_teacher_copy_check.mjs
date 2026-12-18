import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { teacherCopyDiff, render } = await loadBrowserModule(`
  import { renderToStaticMarkup } from 'react-dom/server'
  import { TeacherCopyCheck } from '../apps/workhub/src/timetable/studio/TeacherCopyCheck'
  export { teacherCopyDiff } from '../apps/workhub/src/timetable/studio/TeacherCopyCheck'
  export function render(props) { return renderToStaticMarkup(<TeacherCopyCheck {...props}/>) }
`)
const [a,b,c]=['2026-12-16','2026-12-17','2026-12-18']
const days=[a,b,c], regular='수업·활동'
const register={year:2026,rows:[
  [a,2,'1-1',1,'[보강]영어','영어',regular],
  [a,2,'1-1',2,'과학','과학','고사'],
  [a,2,'1-1',3,'수학','수학',regular],
  [a,1,'1-1',4,'여름방학','','학기 경계'],
  [b,2,'1-1',1,'국어','국어',regular],
  [c,2,'1-1',2,'국어','국어',regular],
]}
const copy={published:[a,b],rows:[
  [a,'1-1',1,'영어',regular],
  [a,'1-1',2,'과학',regular],
  [a,'1-1',3,'국어',regular],
  [a,'2-1',1,'수학',regular],
  [a,'1-1',5,'국어',regular],
]}
const diff=teacherCopyDiff(register,copy,days,'1-1')
assert.equal(diff.matched,1)
assert.deepEqual(diff.unpublished,[c])
assert.deepEqual(diff.empty,[b])
assert.deepEqual(diff.differences.map(r=>[r.date,r.period,r.copy?.label,r.current?.label]),[
  [a,2,'과학','과학'], [a,3,'국어','수학'], [a,5,'국어',undefined], [b,1,undefined,'국어'],
])
assert.equal(teacherCopyDiff(register,copy,days,'').differences.length,5)
assert.equal(teacherCopyDiff(register,copy,[c],'1-1').differences.length,0)
assert.equal(teacherCopyDiff(register,copy,[a],'2-1').differences.length,1)
console.log('  ✓ 공개본의 누락·삭제·고사·승인 교과와 미공개 날짜·빈 날짜, 일간·주간·학급별 대조')
let calls=0
const html=render({days,register,member:{id:'m'},group:'1-1',server:{teacherPublication:()=>{calls++}}})
assert.equal(calls,0)
assert.match(html,/교사 공개본 비교/)
assert.doesNotMatch(html,/일치|미공개|영어/)
console.log('  ✓ 교사 공개본 조회 전에는 비교 결과를 미리 표시하지 않는다')
