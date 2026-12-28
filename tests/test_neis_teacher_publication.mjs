import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const m=await loadBrowserModule(`
  import { renderToStaticMarkup } from 'react-dom/server'
  import { TeacherPublication, PublishedBoard } from '../apps/workhub/src/timetable/studio/TeacherPublication'
  export * from '../apps/workhub/src/timetable/studio/teacher-publication'
  export const board=(data,selected,daily=true)=>
    renderToStaticMarkup(<PublishedBoard data={data} selected={selected} today={selected} daily={daily} group="3-1" open={()=>{}}/>)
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

const publishedAt='2026-12-15T23:30:00.000000+00:00'
const stamped=read({...data,publishedAt})
assert.deepEqual(stamped,{published:[day],rows:[row],publishedAt})
for(const change of [{publishedAt:null},{publishedAt:[]},{publishedAt:'2026-12-16T08:30:00'},
  {publishedAt:'2026-02-30T08:30:00Z'},{publishedAt,internal:{}},{publishedAt,published:[],rows:[]}])
  assert.throws(()=>read({...data,...change}))
const old=m.board(read(data),day)
assert.doesNotMatch(old,/최종 공개|<time /)
assert.match(old,/교환 승인 후/)
const copy=m.board(stamped,day)
assert.match(copy,/학교 전체 학급표 최종 공개/)
assert.match(copy,/날짜별 반영 시점은 다를 수 있습니다/)
assert.match(copy,/12\.\s*16\.\s*08:30/)
assert.match(copy,/시간표 보기/)
assert.match(copy,/교사별/)
assert.match(m.board(stamped,'2026-12-18',false),/최종 공개/)
assert.match(m.board({...stamped,rows:[]},day),/최종 공개/)
assert.doesNotMatch(m.board(stamped,'2026-12-18'),/최종 공개|<time |교환 승인 후/)
console.log('  ✓ 공개된 날에만 학교 전체 공개 시각과 교환 안내, 이전 응답 지원 및 추가 필드 제한')

const html=m.render(member)
assert.match(html,/시간표를 불러오는 중/)
assert.match(html,/시간표 날짜/)
assert.doesNotMatch(html,/공개하기|편집|확정하기|엑셀|업로드|교사갑/)
console.log('  ✓ 첫 화면에는 기간·표시 방식 선택만 두고 관리 기능을 노출하지 않는다')

const saturday='2026-12-19'
const weekday=m.board(stamped,saturday,false)
assert.doesNotMatch(weekday,/토요일 일간 보기/)
assert.match(weekday,/3학년 1반 주간 시간표/)
const weekend=m.board(read({...data,published:[day,saturday],rows:[row,[saturday,'3-1',3,'주말 행사','행사']]}),day,false)
assert.match(weekend,/토요일 일간 보기/)
assert.match(weekend,/주말 행사/)
assert.doesNotMatch(weekend,/일요일 일간 보기/)
assert.match(m.board({published:[saturday],rows:[]},day,false),/편성된 수업이 없습니다/)
console.log('  ✓ 주말에 접속해도 빈 주말 열은 숨기고 공개된 주말 수업과 빈 공개일은 구분한다')
