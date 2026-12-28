import assert from 'node:assert/strict'
import { loadBrowserModule } from './helpers/load-browser-module.mjs'

const { editImpact, computeHours, preview, warning, withApprovedCourses } = await loadBrowserModule(`
  import { renderToStaticMarkup } from 'react-dom/server'
  import { useEditImpact, PublicationWarning } from '../apps/workhub/src/timetable/studio/EditImpact'
  export { editImpact } from '../apps/workhub/src/timetable/studio/edit-impact'
  export { computeHours } from '../apps/workhub/src/timetable/studio/analysis'
  export { withApprovedCourses } from '../apps/workhub/src/timetable/studio/replacements'
  function Preview({rows, plan, context}) { return useEditImpact(rows, plan, context) }
  export const preview = props => renderToStaticMarkup(<Preview {...props}/>)
  export const warning = props => renderToStaticMarkup(<PublicationWarning {...props}/>)
`)
const past = '2026-12-16', today = '2026-12-17', next = '2026-12-18', group = '1-1'
const rows = [
  [past, 2, group, 1, '수학', '수학', '수업·활동'],
  [past, 2, group, 2, '수학', '수학', '고사'],
  [next, 2, group, 1, '[보강]과학', '과학', '수업·활동'],
  [next, 2, '2-1', 1, '영어', '영어', '수업·활동'],
]
const targets = ['수학','과학','영어'].map(subject=>({className:group,subject,hours:2}))
const report = computeHours(rows,targets,past,today)
const first = [past, group, 1, '수학', '[보강]영어', '과목 변경']
const second = [next, group, 1, '[보강]과학', '수학', '교환']
const patch = (...items)=>({rows:items, decisions:[], edits:items.map(([d,c,p,,s])=>[d,c,p,s])})
const context = {member:{id:'m'}, report, current:true, hoursStatus:'school'}
const render = (plan, override={}) => preview({rows, plan, context:{...context,...override}})
const source = structuredClone(rows)
const once = editImpact(report,rows,patch(first))
assert.deepEqual(once.changes.map(r=>[r.subject,r.before,r.after,r.target]), [['수학',2,1,2],['영어',0,1,2]])
assert.deepEqual(once.picks,[{className:group,date:past,period:1,from:'수학',to:'영어'}])
assert.deepEqual(rows, source)
assert.match(render(patch(first)),/1 부족/)
assert.match(render(patch(first),{hoursStatus:'custom'}),/개인 목표/)
assert.doesNotMatch(render(patch(first),{hoursStatus:'pending'}),/1 부족/)
assert.doesNotMatch(render(patch(first),{current:false}),/1 부족/)
assert.match(render(patch(second)),/교사·교실 미확인/)
console.log('  ✓ 학급과 교과별 목표·고사·별칭·과거 정정, 교사·교실 미조회와 승인 대기 구분')

const swap = patch([past, group, 1, '수학', '[보강]과학', '교환'],second)
assert.deepEqual(editImpact(report,rows,swap).changes.map(r=>[r.before,r.after,r.completed,r.current]),[[2,2,2,1],[1,1,0,1]])
const clear = patch([next,group,1,'[보강]과학','','비우기'])
assert.equal(editImpact(report,rows,clear).changes[0].after,0)
const add = patch([next,group,3,'','체육','보강'])
assert.equal(editImpact(report,rows,add).changes[0].target,null)
assert.match(render(add),/신규 배정 필요/)
assert.match(render(clear),/기존 배정 확인 필요/)
assert.ok(editImpact(report,rows,patch(first, first)).error)
assert.ok(editImpact(report,rows,patch([past,group,2,'수학','영어','고사'])).error)
assert.ok(editImpact(report,rows,patch([past,group,1,'수학','새 교과','정정'])).error)
console.log('  ✓ 누계 기준일을 넘긴 교환은 연간 합계를 유지하고, 빈칸·목표 없음·중복·보호 교시를 구별')

const approvedRows = structuredClone(rows)
approvedRows[2][5] = '수학'
const approved = computeHours(approvedRows,targets,past,today)
assert.match(render(patch(second),{report:approved}),/시수 변동 없음/)
assert.match(render(clear,{report:approved}),/승인한 교과와 다릅니다/)
const notice = (to,extra={}) => warning({rows,span:{from:past,to},context:{...context,report:approved,...extra}})
assert.equal(notice(today),'')
assert.match(notice(next),/공개 과학 \/ 승인 수학/)
assert.match(notice(next,{hoursStatus:'pending'}),/미확인/)
assert.equal(notice(next,{report}),'')
console.log('  ✓ 승인 일치 교시 중복 산정 방지, 승인과 다른 변경 경고, 선택 기간의 공개본과 승인 교과 차이 표시')

const existing={date:next,className:group,period:1,from:'수학',to:'과학'}
const same=withApprovedCourses(report,[existing])
for(const change of [patch(second),clear,swap]){
  assert.match(render(change,{report:same}),/1-1반 1교시.*승인.*과학/)
  assert.equal(editImpact(same,rows,change).changes,undefined)
}
assert.deepEqual(editImpact(same,rows,patch([next,group,1,'[보강]과학','과학','표기 정정'])).changes,[])
assert.match(editImpact(withApprovedCourses(report,[existing,existing]),rows,clear).error,/중복/)
assert.deepEqual(editImpact(same,rows,patch(first)),once)
console.log('  ✓ 일치한 승인 원장도 교환·직접 편집·삭제에서 확인하고 동일 교과 별칭과 다른 교시 편집은 허용')
