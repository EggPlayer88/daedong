import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const m=await loadBrowserModule(`
  import { renderToStaticMarkup } from 'react-dom/server'
  import { TeacherPublication } from '../apps/workhub/src/timetable/studio/TeacherPublication'
  export * from '../apps/workhub/src/timetable/studio/teacher-publication'
  export const render=(member)=>
    renderToStaticMarkup(<TeacherPublication member={member} date="2026-12-17" connection={{}}/>)
`)
const member={schoolId:'s',id:'m',userId:'u',active:true,role:'teacher'}
const span=m.publicationWindow('2026-12-17')
assert.deepEqual(span,{year:2026,from:'2026-12-14',to:'2026-12-20'})
assert.deepEqual(m.publicationWindow('2026-03-01'),{year:2026,from:'2026-03-01',to:'2026-03-01'})
assert.deepEqual(m.publicationWindow('2026-02-28'),{year:2025,from:'2026-02-23',to:'2026-02-28'})
assert.throws(()=>m.publicationWindow('2026-02-29'))
console.log('  ✓ 주간 조회는 7일 이내이고 학년도 경계를 넘지 않는다')

const day='2026-12-17', row=[day,'3-1',1,'역사','수업·활동']
const data={contract:'teacher-publication.v1',schoolId:'s',memberId:'m',...span,published:[day],rows:[row]}
const read=raw=>m.teacherWeek(raw,member,span)
assert.deepEqual(read(data),{published:[day],rows:[row]})
for(const invalid of [
  {contract:'class-hours.v1'},{schoolId:'else'},{memberId:'else'},{year:2025},{from:'2026-12-15'},
  {internal:{}},{published:[]},{published:[day,day]},{published:[day,'2026-12-13']},
  {rows:[[...row,'교사갑']]},{rows:[row,row]},{rows:[[day,'학급',1,'역사','고사']]},
  {rows:[[day,'3-1',0,'국어','고사']]},{rows:[[day,'3-1',1,'국어','초안']]},{rows:null},
])assert.throws(()=>read({...data,...invalid}))
assert.throws(()=>read(null))
console.log('  ✓ 학교·소속·기간이 다르거나 미공개·초안·중복·비정상 행이면 표시하지 않는다')

const html=m.render(member)
assert.match(html,/시간표를 불러오는 중/)
assert.match(html,/시간표 날짜/)
assert.doesNotMatch(html,/공개하기|편집|확정하기|엑셀|업로드|교사갑/)
console.log('  ✓ 첫 화면에는 기간·표시 방식 선택만 두고 관리 기능을 노출하지 않는다')
